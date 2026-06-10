/**
 * Session Manager — Interactive Terminal Sessions
 * Manages long-lived PTY processes (node, python, vim, etc.)
 * Each session has its own PTY, stdin/stdout streams, and lifecycle.
 */

const { randomUUID } = require('crypto');
const os = require('os');
const { Logger } = require('../../common/logger');

const log = new Logger({ context: { module: 'session-manager' } });

// Try to load node-pty
let nodePty = null;
try { nodePty = require('node-pty'); } catch (e) { log.debug('node-pty not available'); }

class SessionManager {
  constructor(config) {
    this.config = config;
    this.maxSessions = config.get('session.maxSessions', 5);
    this.defaultTimeout = config.get('session.timeout', 0); // 0 = no timeout
    this.defaultShell = config.get('session.shell', process.platform === 'win32' ? 'powershell.exe' : '/bin/bash');
    this.sessions = new Map(); // sessionId -> session
  }

  /**
   * Check if PTY is available
   */
  get ptyAvailable() {
    return nodePty !== null;
  }

  /**
   * Create a new interactive session
   * @param {object} opts - { command, cwd, env, cols, rows }
   * @param {function} onOutput - callback(data) for terminal output
   * @param {function} onExit - callback({ exitCode, signal }) when process exits
   * @returns {object} session info
   */
  create(opts, onOutput, onExit) {
    if (!nodePty) {
      throw new Error('node-pty not available — install with: npm install node-pty');
    }

    if (this.sessions.size >= this.maxSessions) {
      throw new Error(`Max sessions reached (${this.maxSessions}). Kill an existing session first.`);
    }

    const sessionId = randomUUID();
    const command = opts.command || this.defaultShell;
    const cols = opts.cols || 120;
    const rows = opts.rows || 40;

    // Parse command into program + args.
    // Enrich PATH with common tool directories so bare commands like "node",
    // "python", "vim" are found even when the daemon was started without a
    // full login shell environment.
    const enrichedPath = [
      '/opt/homebrew/bin',
      '/opt/homebrew/sbin',
      '/usr/local/bin',
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
      process.env.PATH || '',
    ].join(':');

    let program, args;
    if (!opts.command) {
      program = this.defaultShell;
      args = [];
    } else {
      const parts = command.split(/\s+/);
      if (parts[0].startsWith('/')) {
        program = parts[0];
        args = parts.slice(1);
      } else {
        // Bare command — wrap in shell so PATH is resolved at spawn time
        program = process.env.SHELL || this.defaultShell;
        args = ['-c', `exec ${command}`];
      }
    }

    log.info(`Creating session [${sessionId.slice(0, 8)}]: ${program} ${args.join(' ')}`);

    const ptyProc = nodePty.spawn(program, args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd: opts.cwd || process.cwd(),
      env: { ...process.env, PATH: enrichedPath, ...opts.env },
    });

    const session = {
      id: sessionId,
      proc: ptyProc,
      command,
      cwd: opts.cwd || process.cwd(),
      createdAt: Date.now(),
      cols,
      rows,
      onOutput,
      onExit,
    };

    this.sessions.set(sessionId, session);

    // Wire up output
    ptyProc.onData((data) => {
      if (session.onOutput) session.onOutput(data);
    });

    // Wire up exit
    ptyProc.onExit(({ exitCode, signal }) => {
      log.info(`Session [${sessionId.slice(0, 8)}] exited (code: ${exitCode}, signal: ${signal})`);
      this.sessions.delete(sessionId);
      if (session.onExit) session.onExit({ exitCode, signal });
    });

    // Optional timeout
    if (this.defaultTimeout > 0) {
      session.timer = setTimeout(() => {
        log.warn(`Session [${sessionId.slice(0, 8)}] timed out after ${this.defaultTimeout}ms`);
        this.kill(sessionId);
      }, this.defaultTimeout);
    }

    return {
      sessionId,
      command,
      pid: ptyProc.pid,
      cols,
      rows,
    };
  }

  /**
   * Send input to a session
   */
  write(sessionId, data) {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    session.proc.write(data);
    return true;
  }

  /**
   * Resize terminal
   */
  resize(sessionId, cols, rows) {
    const session = this.sessions.get(sessionId);
    if (!session) return false;
    try {
      session.proc.resize(cols, rows);
      session.cols = cols;
      session.rows = rows;
      return true;
    } catch (e) {
      log.warn(`Resize failed for ${sessionId.slice(0, 8)}: ${e.message}`);
      return false;
    }
  }

  /**
   * Kill a session
   */
  kill(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    if (session.timer) clearTimeout(session.timer);
    session.proc.kill();
    this.sessions.delete(sessionId);
    log.info(`Session killed: ${sessionId.slice(0, 8)}`);
    return true;
  }

  /**
   * Kill all sessions
   */
  killAll() {
    for (const [id] of this.sessions) {
      this.kill(id);
    }
  }

  /**
   * List active sessions
   */
  list() {
    const result = [];
    for (const [id, session] of this.sessions) {
      result.push({
        id,
        command: session.command,
        cwd: session.cwd,
        createdAt: session.createdAt,
        uptime: Date.now() - session.createdAt,
        cols: session.cols,
        rows: session.rows,
      });
    }
    return result;
  }

  /**
   * Get session count
   */
  get count() {
    return this.sessions.size;
  }
}

module.exports = { SessionManager };

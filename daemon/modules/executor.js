/**
 * Command Executor Engine
 * Supports: child_process, PTY (node-pty), Docker sandbox
 * Features: command filtering, resource limits, stdin forwarding
 */

const { spawn, execFile } = require('child_process');
const os = require('os');
const path = require('path');
const { Logger } = require('../../common/logger');

const log = new Logger({ context: { module: 'executor' } });

// Try to load optional dependencies
let nodePty = null;
let Dockerode = null;
try { nodePty = require('node-pty'); } catch (e) { log.debug('node-pty not available, PTY mode disabled'); }
try { Dockerode = require('dockerode'); } catch (e) { log.debug('dockerode not available, Docker sandbox disabled'); }

class CommandExecutor {
  constructor(config) {
    this.config = config;
    this.maxConcurrent = config.get('exec.maxConcurrent', 5);
    this.maxOutputSize = config.get('exec.maxOutputSize', 1024 * 1024);
    this.defaultTimeout = config.get('exec.timeout', 30000);
    this.defaultShell = config.get('exec.shell', process.platform === 'win32' ? 'cmd.exe' : '/bin/sh');
    this.whitelist = config.get('filter.whitelist', []);
    this.blacklist = config.get('filter.blacklist', []);
    this.dockerEnabled = config.get('docker.enabled', false);
    this.dockerImage = config.get('docker.image', 'alpine:latest');
    this.dockerMemoryLimit = config.get('docker.memoryLimit', '512m');
    this.dockerCpuLimit = config.get('docker.cpuLimit', 1.0);

    this.activeProcesses = new Map();  // id -> process handle
    this.docker = null;

    if (this.dockerEnabled && Dockerode) {
      this.docker = new Dockerode();
      log.info('Docker sandbox enabled');
    }
  }

  /**
   * Execute a command
   * @param {object} options - { id, command, cwd, timeout, stdin, env, pty, docker }
   * @param {function} onStdout - callback for stdout chunks
   * @param {function} onStderr - callback for stderr chunks
   * @returns {Promise<{stdout, stderr, exitCode, duration}>}
   */
  async execute(options, onStdout, onStderr) {
    const { id, command, cwd, timeout, stdin, env, pty, docker } = options;

    // Check concurrency limit
    if (this.activeProcesses.size >= this.maxConcurrent) {
      throw new Error(`Max concurrent commands reached (${this.maxConcurrent})`);
    }

    // Check command filter
    this._checkFilter(command);

    const startTime = Date.now();

    // Choose execution mode
    if (docker || (this.dockerEnabled && !pty)) {
      return this._executeDocker(id, command, { cwd, timeout, env, startTime }, onStdout, onStderr);
    } else if (pty && nodePty) {
      return this._executePty(id, command, { cwd, timeout, env, startTime, stdin }, onStdout, onStderr);
    } else {
      return this._executeShell(id, command, { cwd, timeout, env, startTime, stdin }, onStdout, onStderr);
    }
  }

  /**
   * Execute via shell (child_process.spawn)
   */
  _executeShell(id, command, opts, onStdout, onStderr) {
    return new Promise((resolve, reject) => {
      const isWin = process.platform === 'win32';
      const shell = isWin ? 'cmd.exe' : this.defaultShell;
      const shellArgs = isWin ? ['/c', command] : ['-c', command];

      const proc = spawn(shell, shellArgs, {
        cwd: opts.cwd || process.cwd(),
        env: { ...process.env, ...opts.env },
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: opts.timeout || this.defaultTimeout,
      });

      this.activeProcesses.set(id, { proc, type: 'shell' });

      let stdout = '';
      let stderr = '';

      proc.stdout.on('data', (chunk) => {
        const text = chunk.toString();
        stdout = this._truncateOutput(stdout + text);
        if (onStdout) onStdout(text);
      });

      proc.stderr.on('data', (chunk) => {
        const text = chunk.toString();
        stderr = this._truncateOutput(stderr + text);
        if (onStderr) onStderr(text);
      });

      // Handle stdin
      if (opts.stdin) {
        proc.stdin.write(opts.stdin);
        proc.stdin.end();
      }

      proc.on('close', (exitCode) => {
        this.activeProcesses.delete(id);
        const duration = Date.now() - opts.startTime;
        log.debug(`Shell exec ${id.slice(0, 8)} exit ${exitCode} (${duration}ms)`);
        resolve({ stdout, stderr, exitCode: exitCode ?? -1, duration });
      });

      proc.on('error', (err) => {
        this.activeProcesses.delete(id);
        const duration = Date.now() - opts.startTime;
        reject(new Error(`Execution error: ${err.message} (${duration}ms)`));
      });
    });
  }

  /**
   * Execute via PTY (node-pty) - supports interactive commands
   */
  _executePty(id, command, opts, onStdout, onStderr) {
    return new Promise((resolve, reject) => {
      const shell = this.defaultShell;
      const ptyProc = nodePty.spawn(shell, ['-c', command], {
        name: 'xterm-256color',
        cols: 120,
        rows: 40,
        cwd: opts.cwd || process.cwd(),
        env: { ...process.env, ...opts.env },
      });

      this.activeProcesses.set(id, { proc: ptyProc, type: 'pty' });

      let stdout = '';
      const startTime = opts.startTime;

      ptyProc.onData((data) => {
        stdout = this._truncateOutput(stdout + data);
        if (onStdout) onStdout(data);
      });

      // Handle stdin
      if (opts.stdin) {
        ptyProc.write(opts.stdin);
      }

      // Timeout
      const timer = setTimeout(() => {
        ptyProc.kill();
        this.activeProcesses.delete(id);
        const duration = Date.now() - startTime;
        resolve({ stdout, stderr: '', exitCode: -1, duration });
      }, opts.timeout || this.defaultTimeout);

      ptyProc.onExit(({ exitCode }) => {
        clearTimeout(timer);
        this.activeProcesses.delete(id);
        const duration = Date.now() - startTime;
        log.debug(`PTY exec ${id.slice(0, 8)} exit ${exitCode} (${duration}ms)`);
        resolve({ stdout, stderr: '', exitCode: exitCode ?? -1, duration });
      });
    });
  }

  /**
   * Execute in Docker sandbox
   */
  async _executeDocker(id, command, opts, onStdout, onStderr) {
    if (!this.docker) throw new Error('Docker not available');

    const startTime = opts.startTime;
    let stdout = '';
    let stderr = '';

    try {
      const container = await this.docker.createContainer({
        Image: this.dockerImage,
        Cmd: ['/bin/sh', '-c', command],
        WorkingDir: '/workspace',
        HostConfig: {
          Memory: this._parseMemory(this.dockerMemoryLimit),
          NanoCpus: this.dockerCpuLimit * 1e9,
          NetworkMode: 'none',  // No network access in sandbox
          AutoRemove: true,
        },
        NetworkDisabled: true,
      });

      this.activeProcesses.set(id, { container, type: 'docker' });

      // Timeout
      const timer = setTimeout(async () => {
        try { await container.kill(); } catch (e) {}
        this.activeProcesses.delete(id);
      }, opts.timeout || this.defaultTimeout);

      await container.start();
      const stream = await container.logs({ follow: true, stdout: true, stderr: true });

      stream.on('data', (chunk) => {
        const text = chunk.toString();
        // Docker multiplexed stream: first byte indicates stdout(1) or stderr(2)
        if (chunk[0] === 1) {
          stdout = this._truncateOutput(stdout + text.slice(8));
          if (onStdout) onStdout(text.slice(8));
        } else {
          stderr = this._truncateOutput(stderr + text.slice(8));
          if (onStderr) onStderr(text.slice(8));
        }
      });

      const result = await container.wait();
      clearTimeout(timer);
      this.activeProcesses.delete(id);

      const duration = Date.now() - startTime;
      log.debug(`Docker exec ${id.slice(0, 8)} exit ${result.StatusCode} (${duration}ms)`);
      return { stdout, stderr, exitCode: result.StatusCode, duration };

    } catch (e) {
      this.activeProcesses.delete(id);
      const duration = Date.now() - startTime;
      throw new Error(`Docker execution error: ${e.message} (${duration}ms)`);
    }
  }

  /**
   * Send stdin to a running process
   */
  sendStdin(id, data) {
    const handle = this.activeProcesses.get(id);
    if (!handle) return false;

    if (handle.type === 'pty') {
      handle.proc.write(data);
    } else if (handle.type === 'shell' && handle.proc.stdin.writable) {
      handle.proc.stdin.write(data);
    }
    return true;
  }

  /**
   * Send signal to a running process
   */
  sendSignal(id, signal = 'SIGTERM') {
    const handle = this.activeProcesses.get(id);
    if (!handle) return false;

    if (handle.type === 'docker') {
      handle.container.kill(signal).catch(e => log.warn(`Docker kill error: ${e.message}`));
    } else {
      handle.proc.kill(signal);
    }
    return true;
  }

  /**
   * Kill a running process
   */
  kill(id) {
    const handle = this.activeProcesses.get(id);
    if (!handle) return false;

    if (handle.type === 'docker') {
      handle.container.kill().catch(e => log.warn(`Docker kill error: ${e.message}`));
    } else if (handle.type === 'pty') {
      handle.proc.kill();
    } else {
      handle.proc.kill('SIGTERM');
      // Force kill after 5s
      setTimeout(() => {
        if (this.activeProcesses.has(id)) {
          handle.proc.kill('SIGKILL');
        }
      }, 5000);
    }

    log.info(`Process killed: ${id.slice(0, 8)}`);
    return true;
  }

  /**
   * Check command against whitelist/blacklist
   */
  _checkFilter(command) {
    // Whitelist mode: only allow listed commands
    if (this.whitelist.length > 0) {
      const allowed = this.whitelist.some(w => command.startsWith(w));
      if (!allowed) throw new Error(`Command not in whitelist: ${command}`);
    }

    // Blacklist mode: block dangerous commands
    for (const pattern of this.blacklist) {
      if (command.includes(pattern)) {
        throw new Error(`Command blocked by security policy: contains "${pattern}"`);
      }
    }
  }

  /**
   * Truncate output to max size
   */
  _truncateOutput(output) {
    if (output.length > this.maxOutputSize) {
      return output.slice(-this.maxOutputSize);
    }
    return output;
  }

  /**
   * Parse memory string (e.g., "512m") to bytes
   */
  _parseMemory(str) {
    const match = str.match(/^(\d+)([kmg]?)$/i);
    if (!match) return 512 * 1024 * 1024;
    const num = parseInt(match[1]);
    const unit = match[2].toLowerCase();
    switch (unit) {
      case 'k': return num * 1024;
      case 'm': return num * 1024 * 1024;
      case 'g': return num * 1024 * 1024 * 1024;
      default: return num;
    }
  }

  /**
   * Get active process count
   */
  get activeCount() {
    return this.activeProcesses.size;
  }

  /**
   * Kill all active processes
   */
  killAll() {
    for (const [id] of this.activeProcesses) {
      this.kill(id);
    }
  }
}

module.exports = { CommandExecutor };

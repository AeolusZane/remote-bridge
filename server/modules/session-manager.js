/**
 * Session Manager
 * Manages persistent terminal sessions with reconnect capability
 */

const { Logger } = require('../../common/logger');
const log = new Logger({ context: { module: 'session-manager' } });

class SessionManager {
  constructor(options = {}) {
    this.sessionTimeout = options.sessionTimeout || 3600000; // 1 hour
    this.sessions = new Map();  // sessionId -> Session

    // Cleanup expired sessions every minute
    this._cleanupInterval = setInterval(() => this._cleanup(), 60000);
  }

  /**
   * Create a new session
   */
  create(options = {}) {
    const id = options.id || `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const session = {
      id,
      daemonId: options.daemonId,
      user: options.user || 'unknown',
      createdAt: Date.now(),
      lastActivity: Date.now(),
      status: 'active',
      cwd: options.cwd || null,
      env: options.env || {},
      history: [],      // Command history within session
      output: [],       // Buffered output for replay
      maxOutputBuffer: options.maxOutputBuffer || 10000,
    };

    this.sessions.set(id, session);
    log.info(`Session created: ${id} (daemon: ${options.daemonId})`);
    return session;
  }

  /**
   * Get session by ID
   */
  get(id) {
    return this.sessions.get(id) || null;
  }

  /**
   * List all sessions
   */
  list(filter = {}) {
    let results = Array.from(this.sessions.values());
    if (filter.daemonId) results = results.filter(s => s.daemonId === filter.daemonId);
    if (filter.user) results = results.filter(s => s.user === filter.user);
    if (filter.status) results = results.filter(s => s.status === filter.status);
    return results;
  }

  /**
   * Record activity in session
   */
  recordActivity(id, data) {
    const session = this.sessions.get(id);
    if (!session) return;

    session.lastActivity = Date.now();

    // Add to history
    if (data.command) {
      session.history.push({
        command: data.command,
        timestamp: Date.now(),
        exitCode: data.exitCode,
      });
    }

    // Buffer output for replay
    if (data.output) {
      session.output.push({
        type: data.type || 'stdout',
        data: data.output,
        timestamp: Date.now(),
      });

      // Trim buffer
      while (session.output.length > session.maxOutputBuffer) {
        session.output.shift();
      }
    }
  }

  /**
   * Get session output buffer (for replay on reconnect)
   */
  getOutputBuffer(id, since = 0) {
    const session = this.sessions.get(id);
    if (!session) return [];
    return session.output.filter(o => o.timestamp > since);
  }

  /**
   * Attach to a session (reconnect)
   */
  attach(id) {
    const session = this.sessions.get(id);
    if (!session) return null;

    session.lastActivity = Date.now();
    session.status = 'active';
    log.info(`Session reattached: ${id}`);
    return session;
  }

  /**
   * Close a session
   */
  close(id) {
    const session = this.sessions.get(id);
    if (session) {
      session.status = 'closed';
      session.closedAt = Date.now();
      log.info(`Session closed: ${id}`);
    }
    return session;
  }

  /**
   * Cleanup expired sessions
   */
  _cleanup() {
    const now = Date.now();
    for (const [id, session] of this.sessions) {
      if (now - session.lastActivity > this.sessionTimeout) {
        log.info(`Session expired: ${id} (idle: ${Math.round((now - session.lastActivity) / 1000)}s)`);
        session.status = 'expired';
        this.sessions.delete(id);
      }
    }
  }

  /**
   * Get stats
   */
  getStats() {
    const sessions = Array.from(this.sessions.values());
    return {
      total: sessions.length,
      active: sessions.filter(s => s.status === 'active').length,
      closed: sessions.filter(s => s.status === 'closed').length,
    };
  }

  destroy() {
    clearInterval(this._cleanupInterval);
    this.sessions.clear();
  }
}

module.exports = { SessionManager };

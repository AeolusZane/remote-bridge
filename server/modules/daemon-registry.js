/**
 * Daemon Registry
 * Manages connected daemon instances, their metadata, health, and routing
 */

const { Logger } = require('../../common/logger');
const log = new Logger({ context: { module: 'daemon-registry' } });

class DaemonRegistry {
  constructor(options = {}) {
    this.maxDaemons = options.maxDaemons || 10;
    this.daemons = new Map();  // daemonId -> DaemonEntry
    this._healthInterval = setInterval(() => this._healthCheck(), 30000);
  }

  /**
   * Register a new daemon connection
   * @returns {object} daemon entry
   */
  register(ws, info) {
    const id = info.id || `daemon-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    if (this.daemons.size >= this.maxDaemons) {
      throw new Error(`Max daemon limit reached (${this.maxDaemons})`);
    }

    const entry = {
      id,
      ws,
      info: {
        hostname: info.hostname || 'unknown',
        platform: info.platform || 'unknown',
        arch: info.arch || 'unknown',
        user: info.user || 'unknown',
        nodeVersion: info.nodeVersion || 'unknown',
        tags: info.tags || [],
      },
      connectedAt: Date.now(),
      lastHeartbeat: Date.now(),
      status: 'online',
      activeCommands: 0,
      totalCommands: 0,
      metadata: info.metadata || {},
    };

    this.daemons.set(id, entry);
    log.info(`Daemon registered: ${id} (${entry.info.hostname})`);
    return entry;
  }

  /**
   * Unregister a daemon
   */
  unregister(id) {
    const entry = this.daemons.get(id);
    if (entry) {
      entry.status = 'offline';
      entry.disconnectedAt = Date.now();
      this.daemons.delete(id);
      log.info(`Daemon unregistered: ${id}`);
    }
    return entry;
  }

  /**
   * Update heartbeat
   */
  heartbeat(id) {
    const entry = this.daemons.get(id);
    if (entry) {
      entry.lastHeartbeat = Date.now();
      entry.status = 'online';
    }
  }

  /**
   * Get daemon by ID
   */
  get(id) {
    return this.daemons.get(id) || null;
  }

  /**
   * Get daemon by hostname
   */
  getByHostname(hostname) {
    for (const entry of this.daemons.values()) {
      if (entry.info.hostname === hostname) return entry;
    }
    return null;
  }

  /**
   * Get all daemons (with optional filter)
   */
  list(filter = {}) {
    let results = Array.from(this.daemons.values());
    if (filter.status) results = results.filter(d => d.status === filter.status);
    if (filter.tag) results = results.filter(d => d.info.tags.includes(filter.tag));
    return results.map(d => this._sanitize(d));
  }

  /**
   * Get count
   */
  get count() {
    return this.daemons.size;
  }

  /**
   * Get online count
   */
  get onlineCount() {
    let count = 0;
    for (const d of this.daemons.values()) {
      if (d.status === 'online') count++;
    }
    return count;
  }

  /**
   * Select best daemon for command execution
   * Strategy: least active commands, then oldest connection
   */
  selectBest(criteria = {}) {
    let candidates = Array.from(this.daemons.values())
      .filter(d => d.status === 'online');

    if (criteria.tag) {
      candidates = candidates.filter(d => d.info.tags.includes(criteria.tag));
    }
    if (criteria.daemonId) {
      return this.daemons.get(criteria.daemonId) || null;
    }
    if (criteria.hostname) {
      return this.getByHostname(criteria.hostname);
    }

    if (candidates.length === 0) return null;

    // Sort by active commands (asc), then by connectedAt (asc)
    candidates.sort((a, b) => {
      if (a.activeCommands !== b.activeCommands) return a.activeCommands - b.activeCommands;
      return a.connectedAt - b.connectedAt;
    });

    return candidates[0];
  }

  /**
   * Increment active command count
   */
  commandStarted(id) {
    const entry = this.daemons.get(id);
    if (entry) {
      entry.activeCommands++;
      entry.totalCommands++;
    }
  }

  /**
   * Decrement active command count
   */
  commandFinished(id) {
    const entry = this.daemons.get(id);
    if (entry && entry.activeCommands > 0) {
      entry.activeCommands--;
    }
  }

  /**
   * Health check - mark stale daemons as offline
   */
  _healthCheck() {
    const now = Date.now();
    const STALE_THRESHOLD = 60000; // 60s without heartbeat

    for (const [id, entry] of this.daemons) {
      if (now - entry.lastHeartbeat > STALE_THRESHOLD) {
        log.warn(`Daemon ${id} heartbeat stale (${Math.round((now - entry.lastHeartbeat) / 1000)}s)`);
        entry.status = 'stale';
      }
    }
  }

  /**
   * Remove sensitive data before sending to clients
   */
  _sanitize(entry) {
    return {
      id: entry.id,
      info: entry.info,
      status: entry.status,
      connectedAt: entry.connectedAt,
      lastHeartbeat: entry.lastHeartbeat,
      activeCommands: entry.activeCommands,
      totalCommands: entry.totalCommands,
      uptime: Date.now() - entry.connectedAt,
    };
  }

  destroy() {
    clearInterval(this._healthInterval);
    this.daemons.clear();
  }
}

module.exports = { DaemonRegistry };

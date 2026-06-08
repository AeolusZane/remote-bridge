/**
 * Command Queue
 * Manages pending commands, offline buffering, and replay on reconnect
 */

const { v4: uuidv4 } = require('uuid');
const { Logger } = require('../../common/logger');
const log = new Logger({ context: { module: 'command-queue' } });

class CommandQueue {
  constructor(options = {}) {
    this.maxQueueSize = options.maxQueueSize || 1000;
    this.defaultTimeout = options.defaultTimeout || 30000;

    // Active commands waiting for results
    this.pending = new Map();  // commandId -> PendingCommand

    // Offline queue (commands sent while daemon is disconnected)
    this.offlineQueue = [];    // QueuedCommand[]

    // Cleanup stale pending commands every 30s
    this._cleanupInterval = setInterval(() => this._cleanupStale(), 30000);
  }

  /**
   * Enqueue a command for execution
   * @returns {Promise} resolves with command result
   */
  enqueue(command, options = {}) {
    const id = options.id || uuidv4();
    const timeout = options.timeout || this.defaultTimeout;

    const entry = {
      id,
      command,
      cwd: options.cwd || null,
      daemonId: options.daemonId || null,
      user: options.user || 'unknown',
      createdAt: Date.now(),
      timeout,
      stdin: options.stdin || null,
      env: options.env || null,
      pty: options.pty || false,
    };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Command timed out after ${timeout}ms`));
      }, timeout + 10000); // Extra 10s buffer

      this.pending.set(id, {
        entry,
        resolve,
        reject,
        timer,
        streamHandlers: options.streamHandlers || null,
      });

      log.debug(`Command enqueued: ${id.slice(0, 8)} $ ${command}`);
    });
  }

  /**
   * Get the WebSocket message to send to daemon
   */
  getDaemonMessage(id) {
    const pending = this.pending.get(id);
    if (!pending) return null;

    return {
      type: 'command',
      id: pending.entry.id,
      command: pending.entry.command,
      cwd: pending.entry.cwd,
      timeout: pending.entry.timeout,
      stdin: pending.entry.stdin,
      env: pending.entry.env,
      pty: pending.entry.pty,
    };
  }

  /**
   * Queue command for offline replay
   */
  queueOffline(command) {
    if (this.offlineQueue.length >= this.maxQueueSize) {
      log.warn(`Offline queue full (${this.offlineQueue.length}), dropping oldest`);
      this.offlineQueue.shift();
    }

    this.offlineQueue.push({
      ...command,
      queuedAt: Date.now(),
    });

    log.info(`Command queued offline: ${command.command} (queue size: ${this.offlineQueue.length})`);
  }

  /**
   * Get all offline queued commands (for replay)
   */
  drainOfflineQueue() {
    const queued = [...this.offlineQueue];
    this.offlineQueue = [];
    return queued;
  }

  /**
   * Resolve a pending command with result
   */
  resolve(id, result) {
    const pending = this.pending.get(id);
    if (!pending) {
      log.warn(`No pending command for result: ${id}`);
      return false;
    }

    clearTimeout(pending.timer);
    this.pending.delete(id);

    pending.resolve({
      id,
      stdout: result.stdout || '',
      stderr: result.stderr || '',
      exitCode: result.exitCode ?? -1,
      duration: result.duration || (Date.now() - pending.entry.createdAt),
    });

    log.debug(`Command resolved: ${id.slice(0, 8)} exit ${result.exitCode}`);
    return true;
  }

  /**
   * Reject a pending command
   */
  reject(id, error) {
    const pending = this.pending.get(id);
    if (!pending) return false;

    clearTimeout(pending.timer);
    this.pending.delete(id);
    pending.reject(error);
    return true;
  }

  /**
   * Reject all pending commands (e.g., on daemon disconnect)
   */
  rejectAll(reason) {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason || 'Daemon disconnected'));
    }
    this.pending.clear();
  }

  /**
   * Handle streaming output
   */
  handleStream(id, stream, data) {
    const pending = this.pending.get(id);
    if (pending && pending.streamHandlers) {
      const handler = pending.streamHandlers[stream];
      if (handler) handler(data);
    }
  }

  /**
   * Get pending count
   */
  get pendingCount() {
    return this.pending.size;
  }

  /**
   * Get offline queue count
   */
  get offlineCount() {
    return this.offlineQueue.length;
  }

  /**
   * Cleanup stale pending commands
   */
  _cleanupStale() {
    const now = Date.now();
    for (const [id, pending] of this.pending) {
      const age = now - pending.entry.createdAt;
      if (age > pending.entry.timeout + 30000) {
        log.warn(`Stale command cleaned up: ${id.slice(0, 8)} (age: ${Math.round(age / 1000)}s)`);
        clearTimeout(pending.timer);
        pending.reject(new Error('Command stale'));
        this.pending.delete(id);
      }
    }
  }

  destroy() {
    clearInterval(this._cleanupInterval);
    this.rejectAll('Queue destroyed');
    this.offlineQueue = [];
  }
}

module.exports = { CommandQueue };

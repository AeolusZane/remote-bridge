/**
 * PID File Lock
 * Ensures only one instance of the process is running
 */

const fs = require('fs');
const path = require('path');
const { Logger } = require('./logger');

const log = new Logger({ context: { module: 'pid-lock' } });

class PidLock {
  constructor(pidFile) {
    this.pidFile = path.resolve(pidFile || './bridge.pid');
  }

  acquire() {
    // Ensure directory exists
    const dir = path.dirname(this.pidFile);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    // Check existing lock
    if (fs.existsSync(this.pidFile)) {
      const existingPid = parseInt(fs.readFileSync(this.pidFile, 'utf-8').trim());
      if (this._isRunning(existingPid)) {
        throw new Error(`Another instance is already running (PID: ${existingPid}). Remove ${this.pidFile} if stale.`);
      }
      log.warn(`Stale PID file found (PID ${existingPid} not running), overwriting`);
    }

    // Write current PID
    fs.writeFileSync(this.pidFile, String(process.pid));
    log.info(`PID lock acquired: ${this.pidFile} (PID: ${process.pid})`);

    // Cleanup on exit
    const cleanup = () => this.release();
    process.on('exit', cleanup);
    process.on('SIGINT', () => { cleanup(); process.exit(0); });
    process.on('SIGTERM', () => { cleanup(); process.exit(0); });
  }

  release() {
    try {
      if (fs.existsSync(this.pidFile)) {
        const storedPid = parseInt(fs.readFileSync(this.pidFile, 'utf-8').trim());
        if (storedPid === process.pid) {
          fs.unlinkSync(this.pidFile);
          log.info('PID lock released');
        }
      }
    } catch (e) {
      log.warn(`Failed to release PID lock: ${e.message}`);
    }
  }

  _isRunning(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      return e.code !== 'ESRCH';
    }
  }
}

module.exports = { PidLock };

/**
 * Audit Logger
 * Records all commands, auth events, and system actions to SQLite
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const { Logger } = require('../../common/logger');

const log = new Logger({ context: { module: 'audit' } });

class AuditLog {
  constructor(dbPath) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this._initSchema();
    log.info(`Audit database initialized: ${dbPath}`);
  }

  _initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL DEFAULT (datetime('now')),
        event_type TEXT NOT NULL,
        user TEXT,
        daemon_id TEXT,
        command TEXT,
        exit_code INTEGER,
        duration_ms INTEGER,
        ip_address TEXT,
        details TEXT,
        severity TEXT DEFAULT 'info'
      );

      CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_log(timestamp);
      CREATE INDEX IF NOT EXISTS idx_audit_event ON audit_log(event_type);
      CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user);
      CREATE INDEX IF NOT EXISTS idx_audit_daemon ON audit_log(daemon_id);

      CREATE TABLE IF NOT EXISTS command_history (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL DEFAULT (datetime('now')),
        user TEXT NOT NULL,
        daemon_id TEXT NOT NULL,
        command TEXT NOT NULL,
        cwd TEXT,
        status TEXT DEFAULT 'pending',
        stdout TEXT,
        stderr TEXT,
        exit_code INTEGER,
        duration_ms INTEGER,
        completed_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_cmd_timestamp ON command_history(timestamp);
      CREATE INDEX IF NOT EXISTS idx_cmd_daemon ON command_history(daemon_id);
      CREATE INDEX IF NOT EXISTS idx_cmd_status ON command_history(status);
    `);

    // Prepared statements for performance
    this._insertAudit = this.db.prepare(`
      INSERT INTO audit_log (event_type, user, daemon_id, command, exit_code, duration_ms, ip_address, details, severity)
      VALUES (@event_type, @user, @daemon_id, @command, @exit_code, @duration_ms, @ip_address, @details, @severity)
    `);

    this._insertCommand = this.db.prepare(`
      INSERT INTO command_history (id, user, daemon_id, command, cwd, status)
      VALUES (@id, @user, @daemon_id, @command, @cwd, @status)
    `);

    this._updateCommand = this.db.prepare(`
      UPDATE command_history
      SET status = @status, stdout = @stdout, stderr = @stderr,
          exit_code = @exit_code, duration_ms = @duration_ms,
          completed_at = datetime('now')
      WHERE id = @id
    `);
  }

  // Log an audit event
  logEvent(event) {
    try {
      this._insertAudit.run({
        event_type: event.type,
        user: event.user || null,
        daemon_id: event.daemonId || null,
        command: event.command || null,
        exit_code: event.exitCode ?? null,
        duration_ms: event.duration ?? null,
        ip_address: event.ip || null,
        details: event.details ? JSON.stringify(event.details) : null,
        severity: event.severity || 'info',
      });
    } catch (e) {
      log.error(`Failed to write audit log: ${e.message}`);
    }
  }

  // Record a command execution
  recordCommand(cmd) {
    try {
      this._insertCommand.run({
        id: cmd.id,
        user: cmd.user,
        daemon_id: cmd.daemonId,
        command: cmd.command,
        cwd: cmd.cwd || null,
        status: 'pending',
      });
    } catch (e) {
      log.error(`Failed to record command: ${e.message}`);
    }
  }

  // Update command result
  updateCommand(id, result) {
    try {
      this._updateCommand.run({
        id,
        status: result.exitCode === 0 ? 'success' : 'failed',
        stdout: result.stdout || '',
        stderr: result.stderr || '',
        exit_code: result.exitCode ?? -1,
        duration_ms: result.duration ?? null,
      });
    } catch (e) {
      log.error(`Failed to update command: ${e.message}`);
    }
  }

  // Query command history
  getHistory(options = {}) {
    const { limit = 50, offset = 0, daemonId, user, status, since } = options;
    let sql = 'SELECT * FROM command_history WHERE 1=1';
    const params = {};

    if (daemonId) { sql += ' AND daemon_id = @daemonId'; params.daemonId = daemonId; }
    if (user) { sql += ' AND user = @user'; params.user = user; }
    if (status) { sql += ' AND status = @status'; params.status = status; }
    if (since) { sql += ' AND timestamp >= @since'; params.since = since; }

    sql += ' ORDER BY timestamp DESC LIMIT @limit OFFSET @offset';
    params.limit = limit;
    params.offset = offset;

    return this.db.prepare(sql).all(params);
  }

  // Get a single command
  getCommand(id) {
    return this.db.prepare('SELECT * FROM command_history WHERE id = @id').get({ id });
  }

  // Query audit events
  getAuditLog(options = {}) {
    const { limit = 50, offset = 0, eventType, user, severity, since } = options;
    let sql = 'SELECT * FROM audit_log WHERE 1=1';
    const params = {};

    if (eventType) { sql += ' AND event_type = @eventType'; params.eventType = eventType; }
    if (user) { sql += ' AND user = @user'; params.user = user; }
    if (severity) { sql += ' AND severity = @severity'; params.severity = severity; }
    if (since) { sql += ' AND timestamp >= @since'; params.since = since; }

    sql += ' ORDER BY timestamp DESC LIMIT @limit OFFSET @offset';
    params.limit = limit;
    params.offset = offset;

    return this.db.prepare(sql).all(params);
  }

  // Stats for dashboard
  getStats() {
    return {
      totalCommands: this.db.prepare('SELECT COUNT(*) as count FROM command_history').get().count,
      successCommands: this.db.prepare("SELECT COUNT(*) as count FROM command_history WHERE status='success'").get().count,
      failedCommands: this.db.prepare("SELECT COUNT(*) as count FROM command_history WHERE status='failed'").get().count,
      pendingCommands: this.db.prepare("SELECT COUNT(*) as count FROM command_history WHERE status='pending'").get().count,
      totalAuditEvents: this.db.prepare('SELECT COUNT(*) as count FROM audit_log').get().count,
    };
  }

  close() {
    this.db.close();
  }
}

module.exports = { AuditLog };

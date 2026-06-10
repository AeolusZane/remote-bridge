/**
 * Configuration Loader
 * Loads from .env file, environment variables, and config file with hot-reload support
 */

const fs = require('fs');
const path = require('path');
const { Logger } = require('./logger');

const log = new Logger({ context: { module: 'config' } });

class Config {
  constructor() {
    this._data = {};
    this._watchers = [];
    this._filePath = null;
  }

  load(options = {}) {
    // Load .env file
    const envPath = options.envPath || path.join(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      this._loadEnvFile(envPath);
      log.info(`Loaded .env from ${envPath}`);
    }

    // Load config file (JSON or YAML)
    this._filePath = options.configPath || path.join(process.cwd(), 'config.json');
    if (fs.existsSync(this._filePath)) {
      this._loadConfigFile(this._filePath);
      log.info(`Loaded config from ${this._filePath}`);
    }

    // Build merged config: defaults < file < env
    this._data = this._merge(this._defaults(), this._fromFile(), this._fromEnv());
    return this;
  }

  _defaults() {
    return {
      server: { port: 3000, host: '0.0.0.0' },
      auth: { jwtSecret: 'change-me', jwtExpiresIn: '24h', jwtRefreshExpiresIn: '7d', authToken: 'default-token', adminUser: 'admin', adminPassword: 'admin' },
      security: { rateLimitWindow: 60000, rateLimitMax: 100, ipWhitelist: [] },
      daemon: { server: 'ws://localhost:3000/ws', token: '', jwtToken: '', reconnectDelay: 3000, reconnectJitter: 2000 },
      exec: { timeout: 30000, maxBuffer: 10 * 1024 * 1024, shell: '/bin/sh', maxConcurrent: 5, maxOutputSize: 1024 * 1024 },
      docker: { enabled: false, image: 'alpine:latest', memoryLimit: '512m', cpuLimit: 1.0 },
      filter: { whitelist: [], blacklist: ['rm -rf /', 'mkfs', 'dd if=/dev/zero', ':(){:|:&};:'] },
      file: { enabled: true, maxSize: 100 * 1024 * 1024, chunkSize: 64 * 1024, uploadDir: './uploads', downloadDir: './downloads' },
      db: { path: './data/bridge.db', walMode: true },
      log: { level: 'info', format: 'text' },
      metrics: { enabled: true, path: '/metrics' },
      health: { path: '/healthz' },
      tenancy: { maxDaemons: 10, sessionTimeout: 3600000, queueSize: 1000 },
      ops: { pidFile: './bridge.pid', daemonPidFile: './bridge-daemon.pid', configWatch: true, autoUpdate: false, shutdownTimeout: 30000 },
    };
  }

  _loadEnvFile(filePath) {
    const content = fs.readFileSync(filePath, 'utf-8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
      if (!process.env[key]) process.env[key] = val;
    }
  }

  _loadConfigFile(filePath) {
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      this._fileData = JSON.parse(raw);
    } catch (e) {
      log.warn(`Failed to load config file: ${e.message}`);
      this._fileData = {};
    }
  }

  _fromFile() {
    return this._fileData || {};
  }

  _fromEnv() {
    const env = process.env;
    const cfg = {};

    // Server
    if (env.SERVER_PORT) cfg.server = { ...cfg.server, port: parseInt(env.SERVER_PORT) };
    if (env.SERVER_HOST) cfg.server = { ...cfg.server, host: env.SERVER_HOST };

    // Auth
    if (env.JWT_SECRET) cfg.auth = { ...cfg.auth, jwtSecret: env.JWT_SECRET };
    if (env.JWT_EXPIRES_IN) cfg.auth = { ...cfg.auth, jwtExpiresIn: env.JWT_EXPIRES_IN };
    if (env.AUTH_TOKEN) cfg.auth = { ...cfg.auth, authToken: env.AUTH_TOKEN };
    if (env.AUTH_ADMIN_PASSWORD) cfg.auth = { ...cfg.auth, adminPassword: env.AUTH_ADMIN_PASSWORD };
    if (env.AUTH_ADMIN_USER) cfg.auth = { ...cfg.auth, adminUser: env.AUTH_ADMIN_USER };

    // Security
    if (env.RATE_LIMIT_WINDOW_MS) cfg.security = { ...cfg.security, rateLimitWindow: parseInt(env.RATE_LIMIT_WINDOW_MS) };
    if (env.RATE_LIMIT_MAX_REQUESTS) cfg.security = { ...cfg.security, rateLimitMax: parseInt(env.RATE_LIMIT_MAX_REQUESTS) };
    if (env.IP_WHITELIST) cfg.security = { ...cfg.security, ipWhitelist: env.IP_WHITELIST.split(',').map(s => s.trim()).filter(Boolean) };

    // Daemon
    if (env.BRIDGE_SERVER) cfg.daemon = { ...cfg.daemon, server: env.BRIDGE_SERVER };
    if (env.BRIDGE_TOKEN) cfg.daemon = { ...cfg.daemon, token: env.BRIDGE_TOKEN };
    if (env.BRIDGE_JWT_TOKEN) cfg.daemon = { ...cfg.daemon, jwtToken: env.BRIDGE_JWT_TOKEN };

    // Exec
    if (env.EXEC_TIMEOUT) cfg.exec = { ...cfg.exec, timeout: parseInt(env.EXEC_TIMEOUT) };
    if (env.EXEC_MAX_BUFFER) cfg.exec = { ...cfg.exec, maxBuffer: parseInt(env.EXEC_MAX_BUFFER) };
    if (env.EXEC_SHELL) cfg.exec = { ...cfg.exec, shell: env.EXEC_SHELL };
    if (env.MAX_CONCURRENT_COMMANDS) cfg.exec = { ...cfg.exec, maxConcurrent: parseInt(env.MAX_CONCURRENT_COMMANDS) };
    if (env.MAX_OUTPUT_SIZE) cfg.exec = { ...cfg.exec, maxOutputSize: parseInt(env.MAX_OUTPUT_SIZE) };

    // Docker
    if (env.DOCKER_ENABLED) cfg.docker = { ...cfg.docker, enabled: env.DOCKER_ENABLED === 'true' };
    if (env.DOCKER_IMAGE) cfg.docker = { ...cfg.docker, image: env.DOCKER_IMAGE };
    if (env.DOCKER_MEMORY_LIMIT) cfg.docker = { ...cfg.docker, memoryLimit: env.DOCKER_MEMORY_LIMIT };

    // Filter
    if (env.COMMAND_WHITELIST) cfg.filter = { ...cfg.filter, whitelist: env.COMMAND_WHITELIST.split(',').map(s => s.trim()).filter(Boolean) };
    if (env.COMMAND_BLACKLIST) cfg.filter = { ...cfg.filter, blacklist: env.COMMAND_BLACKLIST.split(',').map(s => s.trim()).filter(Boolean) };

    // File
    if (env.FILE_TRANSFER_ENABLED) cfg.file = { ...cfg.file, enabled: env.FILE_TRANSFER_ENABLED === 'true' };
    if (env.FILE_MAX_SIZE) cfg.file = { ...cfg.file, maxSize: parseInt(env.FILE_MAX_SIZE) };
    if (env.FILE_UPLOAD_DIR) cfg.file = { ...cfg.file, uploadDir: env.FILE_UPLOAD_DIR };
    if (env.FILE_DOWNLOAD_DIR) cfg.file = { ...cfg.file, downloadDir: env.FILE_DOWNLOAD_DIR };

    // DB
    if (env.DB_PATH) cfg.db = { ...cfg.db, path: env.DB_PATH };

    // Log
    if (env.LOG_LEVEL) cfg.log = { ...cfg.log, level: env.LOG_LEVEL };
    if (env.LOG_FORMAT) cfg.log = { ...cfg.log, format: env.LOG_FORMAT };

    // Ops
    if (env.PID_FILE) cfg.ops = { ...cfg.ops, pidFile: env.PID_FILE };
    if (env.GRACEFUL_SHUTDOWN_TIMEOUT) cfg.ops = { ...cfg.ops, shutdownTimeout: parseInt(env.GRACEFUL_SHUTDOWN_TIMEOUT) };

    return cfg;
  }

  _merge(...objects) {
    const result = {};
    for (const obj of objects) {
      for (const [key, val] of Object.entries(obj)) {
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          result[key] = { ...(result[key] || {}), ...val };
        } else {
          result[key] = val;
        }
      }
    }
    return result;
  }

  get(path, defaultValue) {
    const keys = path.split('.');
    let current = this._data;
    for (const key of keys) {
      if (current == null || typeof current !== 'object') return defaultValue;
      current = current[key];
    }
    return current !== undefined ? current : defaultValue;
  }

  getAll() {
    return { ...this._data };
  }

  // Watch config file for changes (hot-reload)
  watch(callback) {
    if (!this._filePath || !fs.existsSync(this._filePath)) return;

    let debounceTimer = null;
    fs.watchFile(this._filePath, { interval: 2000 }, () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        log.info('Config file changed, reloading...');
        this._loadConfigFile(this._filePath);
        this._data = this._merge(this._defaults(), this._fromFile(), this._fromEnv());
        if (callback) callback(this._data);
      }, 500);
    });

    this._watchers.push(this._filePath);
  }

  destroy() {
    for (const filePath of this._watchers) {
      fs.unwatchFile(filePath);
    }
    this._watchers = [];
  }
}

// Singleton
const config = new Config();
module.exports = config;

/**
 * Remote Bridge - Production Server
 *
 * Main entry point that wires together:
 * - Express HTTP server (API + Web Console + File Transfer)
 * - WebSocket hub (Daemon connections + Web client connections)
 * - Auth (JWT + RBAC + Legacy token)
 * - Rate limiter
 * - Audit log (SQLite)
 * - Daemon registry
 * - Command queue
 * - Session manager
 * - Prometheus metrics
 * - Health checks
 */

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { WebSocketServer } = require('ws');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const promClient = require('prom-client');

// Modules
const { Logger } = require('../common/logger');
const config = require('../common/config');
const { PidLock } = require('../common/pid-lock');
const { AuthManager } = require('./modules/auth');
const { RateLimiter } = require('./modules/rate-limiter');
const { AuditLog } = require('./modules/audit-log');
const { DaemonRegistry } = require('./modules/daemon-registry');
const { CommandQueue } = require('./modules/command-queue');
const { SessionManager } = require('./modules/session-manager');

// ============================================================
// Initialize
// ============================================================
config.load();
const log = new Logger({ level: config.get('log.level'), format: config.get('log.format'), context: { module: 'server' } });

const PORT = config.get('server.port', 3000);
const HOST = config.get('server.host', '0.0.0.0');

// PID lock
const pidLock = new PidLock(config.get('ops.pidFile', './bridge.pid'));
try { pidLock.acquire(); } catch (e) { log.fatal(e.message); process.exit(1); }

// Prometheus metrics
const metrics = {
  commandsTotal: new promClient.Counter({ name: 'bridge_commands_total', help: 'Total commands executed', labelNames: ['status'] }),
  commandDuration: new promClient.Histogram({ name: 'bridge_command_duration_seconds', help: 'Command execution duration', buckets: [0.1, 0.5, 1, 5, 10, 30, 60] }),
  activeConnections: new promClient.Gauge({ name: 'bridge_active_connections', help: 'Active daemon connections' }),
  pendingCommands: new promClient.Gauge({ name: 'bridge_pending_commands', help: 'Commands waiting for result' }),
  wsMessagesTotal: new promClient.Counter({ name: 'bridge_ws_messages_total', help: 'WebSocket messages processed', labelNames: ['direction'] }),
  fileTransferBytes: new promClient.Counter({ name: 'bridge_file_transfer_bytes', help: 'File transfer bytes', labelNames: ['direction'] }),
  httpRequests: new promClient.Counter({ name: 'bridge_http_requests_total', help: 'HTTP requests', labelNames: ['method', 'path', 'status'] }),
};
promClient.collectDefaultMetrics();

// Core modules
const auth = new AuthManager(config);
const rateLimiter = new RateLimiter({
  windowMs: config.get('security.rateLimitWindow', 60000),
  maxRequests: config.get('security.rateLimitMax', 100),
});
const audit = new AuditLog(config.get('db.path', './data/bridge.db'));
const registry = new DaemonRegistry({ maxDaemons: config.get('tenancy.maxDaemons', 10) });
const cmdQueue = new CommandQueue({
  maxQueueSize: config.get('tenancy.queueSize', 1000),
  defaultTimeout: config.get('exec.timeout', 30000),
});
const sessions = new SessionManager({ sessionTimeout: config.get('tenancy.sessionTimeout', 3600000) });

// ============================================================
// Express App
// ============================================================
const app = express();
app.use(express.json({ limit: '10mb' }));

// Web 控制台路由：/ → 简单页，/admin → 完整控制台
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'simple.html')));
app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

// IP whitelist middleware
const ipWhitelist = config.get('security.ipWhitelist', []);
if (ipWhitelist.length > 0) {
  app.use((req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress;
    if (!ipWhitelist.some(w => ip.includes(w))) {
      return res.status(403).json({ error: 'IP not whitelisted' });
    }
    next();
  });
}

// HTTP metrics middleware
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    metrics.httpRequests.inc({ method: req.method, path: req.route?.path || req.path, status: res.statusCode });
  });
  next();
});

// Rate limiter on API routes
app.use('/api', rateLimiter.middleware());

// File upload setup
const uploadDir = config.get('file.uploadDir', './uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
const upload = multer({
  dest: uploadDir,
  limits: { fileSize: config.get('file.maxSize', 100 * 1024 * 1024) },
});

// ============================================================
// Auth API
// ============================================================
app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const tokens = await auth.login(username, password);
    audit.logEvent({ type: 'auth.login', user: username, ip: req.ip });
    res.json(tokens);
  } catch (e) {
    audit.logEvent({ type: 'auth.login_failed', user: req.body.username, ip: req.ip, severity: 'warning' });
    res.status(401).json({ error: e.message });
  }
});

app.post('/api/auth/refresh', (req, res) => {
  try {
    const { refreshToken } = req.body;
    const tokens = auth.refresh(refreshToken);
    res.json(tokens);
  } catch (e) {
    res.status(401).json({ error: e.message });
  }
});

app.post('/api/auth/register', auth.middleware('admin'), async (req, res) => {
  try {
    const { username, password, role } = req.body;
    await auth.registerUser(username, password, role);
    audit.logEvent({ type: 'auth.register', user: req.auth.user, details: { newUser: username, role } });
    res.json({ message: `User ${username} registered with role ${role}` });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ============================================================
// Status & Daemon API
// ============================================================
app.get('/api/status', auth.middleware('daemon:read'), (req, res) => {
  res.json({
    server: { uptime: process.uptime(), version: '2.0.0', node: process.version },
    daemons: { total: registry.count, online: registry.onlineCount },
    commands: { pending: cmdQueue.pendingCount, offline: cmdQueue.offlineCount },
    sessions: sessions.getStats(),
    stats: audit.getStats(),
  });
});

// Info for registering a local agent (daemon) — used by the simple web console
app.get('/api/register-info', auth.middleware('daemon:read'), (req, res) => {
  const os = require('os');
  let lanIp = null;
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) { lanIp = a.address; break; }
    }
    if (lanIp) break;
  }
  res.json({
    host: lanIp || req.hostname || 'localhost',
    port: PORT,
    token: config.get('auth.authToken', ''),
  });
});

app.get('/api/daemons', auth.middleware('daemon:read'), (req, res) => {
  res.json(registry.list(req.query));
});

app.get('/api/daemons/:id', auth.middleware('daemon:read'), (req, res) => {
  const daemon = registry.get(req.params.id);
  if (!daemon) return res.status(404).json({ error: 'Daemon not found' });
  res.json(registry._sanitize(daemon));
});

// ============================================================
// Command API
// ============================================================
app.post('/api/command', auth.middleware('command:send'), async (req, res) => {
  const { command, timeout, cwd, daemonId, hostname, tag, pty, sessionId } = req.body;

  if (!command) return res.status(400).json({ error: 'command is required' });

  // Select daemon
  const daemon = registry.selectBest({ daemonId, hostname, tag });
  if (!daemon) return res.status(503).json({ error: 'No daemon available' });

  // Check command filter
  const blacklist = config.get('filter.blacklist', []);
  if (blacklist.some(b => command.includes(b))) {
    audit.logEvent({ type: 'command.blocked', user: req.auth.user, command, severity: 'warning' });
    return res.status(403).json({ error: 'Command blocked by security policy' });
  }

  const cmdId = uuidv4();

  // Record in audit
  audit.recordCommand({ id: cmdId, user: req.auth.user, daemonId: daemon.id, command, cwd });
  audit.logEvent({ type: 'command.sent', user: req.auth.user, daemonId: daemon.id, command });

  // Track in registry
  registry.commandStarted(daemon.id);
  metrics.pendingCommands.set(cmdQueue.pendingCount + 1);

  // Session tracking
  if (sessionId) {
    sessions.recordActivity(sessionId, { command });
  }

  try {
    // Enqueue and send to daemon
    const resultPromise = cmdQueue.enqueue(command, {
      id: cmdId,
      timeout: timeout || config.get('exec.timeout', 30000),
      cwd,
      daemonId: daemon.id,
      user: req.auth.user,
      pty,
    });

    // Send to daemon via WebSocket
    const msg = cmdQueue.getDaemonMessage(cmdId);
    if (daemon.ws && daemon.ws.readyState === 1) {
      daemon.ws.send(JSON.stringify(msg));
      metrics.wsMessagesTotal.inc({ direction: 'outbound' });
    } else {
      cmdQueue.reject(cmdId, new Error('Daemon WebSocket not ready'));
      registry.commandFinished(daemon.id);
      return res.status(503).json({ error: 'Daemon connection not ready' });
    }

    const result = await resultPromise;

    // Update audit
    audit.updateCommand(cmdId, result);
    registry.commandFinished(daemon.id);
    metrics.pendingCommands.set(cmdQueue.pendingCount);
    metrics.commandsTotal.inc({ status: result.exitCode === 0 ? 'success' : 'failed' });
    metrics.commandDuration.observe(result.duration / 1000);

    audit.logEvent({
      type: 'command.completed',
      user: req.auth.user,
      daemonId: daemon.id,
      command,
      exitCode: result.exitCode,
      duration: result.duration,
    });

    if (sessionId) {
      sessions.recordActivity(sessionId, { output: result.stdout, type: 'stdout', exitCode: result.exitCode });
    }

    res.json(result);
  } catch (e) {
    registry.commandFinished(daemon.id);
    metrics.pendingCommands.set(cmdQueue.pendingCount);
    metrics.commandsTotal.inc({ status: 'error' });
    audit.logEvent({ type: 'command.error', user: req.auth.user, command, details: { error: e.message }, severity: 'error' });
    res.status(504).json({ error: e.message, id: cmdId });
  }
});

// ============================================================
// History API
// ============================================================
app.get('/api/history', auth.middleware('history:read'), (req, res) => {
  const { limit, offset, daemonId, user, status, since } = req.query;
  const history = audit.getHistory({
    limit: parseInt(limit) || 50,
    offset: parseInt(offset) || 0,
    daemonId, user, status, since,
  });
  res.json(history);
});

app.get('/api/history/:id', auth.middleware('history:read'), (req, res) => {
  const cmd = audit.getCommand(req.params.id);
  if (!cmd) return res.status(404).json({ error: 'Command not found' });
  res.json(cmd);
});

app.get('/api/audit', auth.middleware('admin'), (req, res) => {
  const { limit, offset, eventType, user, severity, since } = req.query;
  const logs = audit.getAuditLog({
    limit: parseInt(limit) || 50,
    offset: parseInt(offset) || 0,
    eventType, user, severity, since,
  });
  res.json(logs);
});

// ============================================================
// Session API
// ============================================================
app.post('/api/sessions', auth.middleware('command:send'), (req, res) => {
  const { daemonId, hostname, tag, cwd } = req.body;
  const daemon = registry.selectBest({ daemonId, hostname, tag });
  if (!daemon) return res.status(503).json({ error: 'No daemon available' });

  const session = sessions.create({ daemonId: daemon.id, user: req.auth.user, cwd });
  res.json({ sessionId: session.id, daemonId: daemon.id });
});

app.get('/api/sessions', auth.middleware('command:read'), (req, res) => {
  res.json(sessions.list(req.query));
});

app.get('/api/sessions/:id', auth.middleware('command:read'), (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  res.json(session);
});

app.get('/api/sessions/:id/output', auth.middleware('command:read'), (req, res) => {
  const since = parseInt(req.query.since) || 0;
  const output = sessions.getOutputBuffer(req.params.id, since);
  res.json(output);
});

app.delete('/api/sessions/:id', auth.middleware('command:send'), (req, res) => {
  const session = sessions.close(req.params.id);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  res.json({ message: 'Session closed' });
});

// ============================================================
// File Transfer API
// ============================================================
app.post('/api/files/upload', auth.middleware('file:transfer'), upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  const daemonId = req.body.daemonId;
  const targetPath = req.body.path || '.';
  const daemon = registry.selectBest({ daemonId });

  if (!daemon) {
    fs.unlinkSync(req.file.path);
    return res.status(503).json({ error: 'No daemon available' });
  }

  const transferId = uuidv4();
  metrics.fileTransferBytes.inc({ direction: 'upload' }, req.file.size);

  // Send file transfer command to daemon
  daemon.ws.send(JSON.stringify({
    type: 'file_upload',
    id: transferId,
    filename: req.file.originalname,
    size: req.file.size,
    path: targetPath,
    data: fs.readFileSync(req.file.path).toString('base64'),
  }));

  // Cleanup temp file
  fs.unlinkSync(req.file.path);

  audit.logEvent({ type: 'file.upload', user: req.auth.user, daemonId: daemon.id, details: { filename: req.file.originalname, size: req.file.size } });
  res.json({ transferId, filename: req.file.originalname, size: req.file.size });
});

app.post('/api/files/download', auth.middleware('file:transfer'), async (req, res) => {
  const { daemonId, path: filePath } = req.body;
  const daemon = registry.selectBest({ daemonId });

  if (!daemon) return res.status(503).json({ error: 'No daemon available' });

  const transferId = uuidv4();

  // Request file from daemon
  daemon.ws.send(JSON.stringify({
    type: 'file_download_request',
    id: transferId,
    path: filePath,
  }));

  // Wait for file data (with timeout)
  try {
    const fileData = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('File transfer timeout')), 60000);
      const handler = (msg) => {
        if (msg.type === 'file_download_response' && msg.id === transferId) {
          clearTimeout(timer);
          daemon.ws.removeListener('file_transfer', handler);
          if (msg.error) reject(new Error(msg.error));
          else resolve(msg);
        }
      };
      if (!daemon._fileHandlers) daemon._fileHandlers = [];
      daemon._fileHandlers.push(handler);
    });

    metrics.fileTransferBytes.inc({ direction: 'download' }, fileData.size || 0);
    audit.logEvent({ type: 'file.download', user: req.auth.user, daemonId: daemon.id, details: { path: filePath } });

    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`);
    res.send(Buffer.from(fileData.data, 'base64'));
  } catch (e) {
    res.status(504).json({ error: e.message });
  }
});

app.post('/api/files/list', auth.middleware('file:transfer'), async (req, res) => {
  const { daemonId, path: dirPath } = req.body;
  const daemon = registry.selectBest({ daemonId });

  if (!daemon) return res.status(503).json({ error: 'No daemon available' });

  const reqId = uuidv4();
  daemon.ws.send(JSON.stringify({ type: 'file_list', id: reqId, path: dirPath || '.' }));

  try {
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('List directory timeout')), 15000);
      if (!daemon._fileHandlers) daemon._fileHandlers = [];
      const handler = (msg) => {
        if (msg.type === 'file_list_result' && msg.id === reqId) {
          clearTimeout(timer);
          const idx = daemon._fileHandlers.indexOf(handler);
          if (idx !== -1) daemon._fileHandlers.splice(idx, 1);
          if (msg.error) reject(new Error(msg.error));
          else resolve(msg);
        }
      };
      daemon._fileHandlers.push(handler);
    });
    res.json({ path: result.path || dirPath || '.', files: result.files || [] });
  } catch (e) {
    res.status(504).json({ error: e.message });
  }
});

// ============================================================
// Observability
// ============================================================
app.get(config.get('health.path', '/healthz'), (req, res) => {
  const health = {
    status: 'ok',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    daemons: { connected: registry.onlineCount, total: registry.count },
    memory: process.memoryUsage(),
    pendingCommands: cmdQueue.pendingCount,
  };
  const statusCode = registry.onlineCount > 0 ? 200 : 503;
  res.status(statusCode).json(health);
});

app.get(config.get('metrics.path', '/metrics'), async (req, res) => {
  res.setHeader('Content-Type', promClient.register.contentType);
  res.end(await promClient.register.metrics());
});

// ============================================================
// HTTP Server + WebSocket
// ============================================================
const server = http.createServer(app);

// Daemon WebSocket
const daemonWss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
// Web client WebSocket
const webWss = new WebSocketServer({ noServer: true, perMessageDeflate: false });

server.on('upgrade', (req, socket, head) => {
  const pathname = req.url.split('?')[0];
  if (pathname === '/ws') {
    daemonWss.handleUpgrade(req, socket, head, (ws) => daemonWss.emit('connection', ws, req));
  } else if (pathname === '/ws/web') {
    webWss.handleUpgrade(req, socket, head, (ws) => webWss.emit('connection', ws, req));
  } else {
    socket.destroy();
  }
});

// ---------- Daemon WebSocket Handler ----------
daemonWss.on('connection', (ws, req) => {
  const ip = req.socket.remoteAddress;
  log.info(`Daemon WS connection from ${ip}`);

  let daemonEntry = null;

  ws.once('message', (data) => {
    try {
      const msg = JSON.parse(data);

      // Auth handshake
      if (msg.type !== 'auth') {
        ws.send(JSON.stringify({ type: 'auth_error', message: 'Expected auth message' }));
        ws.close();
        return;
      }

      const authResult = auth.verifyWS(msg.token);
      if (!authResult) {
        ws.send(JSON.stringify({ type: 'auth_error', message: 'Invalid token' }));
        ws.close();
        audit.logEvent({ type: 'daemon.auth_failed', ip, severity: 'warning' });
        return;
      }

      // Register daemon
      try {
        daemonEntry = registry.register(ws, {
          ...msg.daemonInfo,
          id: msg.daemonInfo?.id,
          tags: msg.daemonInfo?.tags,
        });
      } catch (e) {
        ws.send(JSON.stringify({ type: 'auth_error', message: e.message }));
        ws.close();
        return;
      }

      ws.send(JSON.stringify({ type: 'auth_ok', daemonId: daemonEntry.id }));
      metrics.activeConnections.set(registry.onlineCount);
      audit.logEvent({ type: 'daemon.connected', daemonId: daemonEntry.id, ip });
      broadcastToWeb({ type: 'daemon_connected', daemon: registry._sanitize(daemonEntry) });

      // Replay offline queue
      const offlineCmds = cmdQueue.drainOfflineQueue();
      if (offlineCmds.length > 0) {
        log.info(`Replaying ${offlineCmds.length} offline commands to daemon ${daemonEntry.id}`);
        for (const cmd of offlineCmds) {
          ws.send(JSON.stringify({ type: 'command', ...cmd }));
        }
      }

    } catch (e) {
      log.error(`Daemon auth error: ${e.message}`);
      ws.close();
    }
  });

  ws.on('message', (data) => {
    if (!daemonEntry) return;
    metrics.wsMessagesTotal.inc({ direction: 'inbound' });

    try {
      const msg = JSON.parse(data);
      handleDaemonMessage(daemonEntry, msg, ws);
    } catch (e) {
      log.error(`Invalid daemon message: ${e.message}`);
    }
  });

  ws.on('close', () => {
    if (daemonEntry) {
      registry.unregister(daemonEntry.id);
      metrics.activeConnections.set(registry.onlineCount);
      cmdQueue.rejectAll('Daemon disconnected');
      audit.logEvent({ type: 'daemon.disconnected', daemonId: daemonEntry.id });
      broadcastToWeb({ type: 'daemon_disconnected', daemonId: daemonEntry.id });
    }
  });

  ws.on('error', (err) => {
    log.error(`Daemon WS error: ${err.message}`);
  });
});

function handleDaemonMessage(daemonEntry, msg, ws) {
  switch (msg.type) {
    case 'heartbeat':
      registry.heartbeat(daemonEntry.id);
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'heartbeat_ack' }));
      }
      break;

    case 'command_result':
      cmdQueue.resolve(msg.id, msg);
      audit.updateCommand(msg.id, msg);
      broadcastToWeb({ type: 'command_result', ...msg, daemonId: daemonEntry.id });
      break;

    case 'command_stream':
      cmdQueue.handleStream(msg.id, msg.stream, msg.data);
      broadcastToWeb({ type: 'command_stream', ...msg, daemonId: daemonEntry.id });
      break;

    case 'file_download_response':
    case 'file_list_result':
      // Route to waiting handler(s)
      if (daemonEntry._fileHandlers) {
        for (const handler of daemonEntry._fileHandlers) {
          handler(msg);
        }
      }
      break;

    case 'daemon_info_update':
      if (daemonEntry.info) {
        Object.assign(daemonEntry.info, msg.info);
      }
      broadcastToWeb({ type: 'daemon_info_update', daemonId: daemonEntry.id, info: msg.info });
      break;

    // ---- Interactive Session Messages ----
    case 'session_created':
      broadcastToWeb({ type: 'session_created', ...msg, daemonId: daemonEntry.id });
      break;

    case 'session_output':
      broadcastToWeb({ type: 'session_output', ...msg, daemonId: daemonEntry.id });
      break;

    case 'session_exit':
      broadcastToWeb({ type: 'session_exit', ...msg, daemonId: daemonEntry.id });
      break;

    case 'session_error':
      broadcastToWeb({ type: 'session_error', ...msg, daemonId: daemonEntry.id });
      break;

    case 'session_list_result':
      broadcastToWeb({ type: 'session_list_result', ...msg, daemonId: daemonEntry.id });
      break;
  }
}

// ---------- Web Client WebSocket Handler ----------
const webClients = new Set();

webWss.on('connection', (ws) => {
  webClients.add(ws);

  // Send initial state
  ws.send(JSON.stringify({
    type: 'init',
    daemons: registry.list(),
    stats: audit.getStats(),
    sessions: sessions.list(),
    recentHistory: audit.getHistory({ limit: 20 }),
  }));

  // Handle messages from web clients
  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data);
      handleWebMessage(ws, msg);
    } catch (e) {
      log.error(`Invalid web message: ${e.message}`);
    }
  });

  ws.on('close', () => webClients.delete(ws));
  ws.on('error', () => webClients.delete(ws));
});

function broadcastToWeb(msg) {
  const data = JSON.stringify(msg);
  for (const client of webClients) {
    if (client.readyState === 1) client.send(data);
  }
}

function handleWebMessage(ws, msg) {
  // Route session commands to daemon
  switch (msg.type) {
    case 'session_create':
    case 'session_input':
    case 'session_resize':
    case 'session_kill':
    case 'session_list': {
      const daemon = msg.daemonId ? registry.get(msg.daemonId) : registry.selectBest();
      if (!daemon?.ws || daemon.ws.readyState !== 1) {
        ws.send(JSON.stringify({ type: 'error', message: 'No daemon available' }));
        return;
      }
      daemon.ws.send(JSON.stringify(msg));
      break;
    }
  }
}

// ============================================================
// Config hot-reload
// ============================================================
if (config.get('ops.configWatch', true)) {
  config.watch((newConfig) => {
    log.info('Config reloaded');
    broadcastToWeb({ type: 'config_reloaded' });
  });
}

// ============================================================
// Graceful Shutdown
// ============================================================
const shutdownTimeout = config.get('ops.shutdownTimeout', 30000);

function gracefulShutdown(signal) {
  log.info(`Received ${signal}, starting graceful shutdown...`);

  // Stop accepting new connections
  server.close(() => {
    log.info('HTTP server closed');
  });

  // Close all daemon connections
  for (const daemon of registry.list()) {
    const entry = registry.get(daemon.id);
    if (entry?.ws) {
      entry.ws.send(JSON.stringify({ type: 'server_shutdown', reason: 'Graceful shutdown' }));
      entry.ws.close();
    }
  }

  // Cleanup
  const timer = setTimeout(() => {
    log.warn('Forced shutdown after timeout');
    process.exit(1);
  }, shutdownTimeout);

  // Wait for pending commands
  const checkPending = setInterval(() => {
    if (cmdQueue.pendingCount === 0) {
      clearInterval(checkPending);
      clearTimeout(timer);
      log.info('All commands completed, shutting down');

      cmdQueue.destroy();
      registry.destroy();
      sessions.destroy();
      rateLimiter.destroy();
      audit.close();
      pidLock.release();
      config.destroy();

      process.exit(0);
    }
  }, 500);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

// ============================================================
// Start
// ============================================================
auth.init().then(() => {
  server.listen(PORT, HOST, () => {
    log.info(`
╔══════════════════════════════════════════════════╗
║     Remote Bridge - Production Server v2.0       ║
╠══════════════════════════════════════════════════╣
║  HTTP API:    http://${HOST}:${PORT}               ║
║  Web (简单):  http://${HOST}:${PORT}/               ║
║  Web (完整):  http://${HOST}:${PORT}/admin          ║
║  Daemon WS:   ws://${HOST}:${PORT}/ws              ║
║  Health:      http://${HOST}:${PORT}/healthz        ║
║  Metrics:     http://${HOST}:${PORT}/metrics        ║
║  Auth:        JWT + RBAC + Legacy Token           ║
║  Database:    SQLite (WAL mode)                   ║
╚══════════════════════════════════════════════════╝
    `);
  });
});

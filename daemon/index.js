/**
 * Remote Bridge - Production Daemon
 *
 * Main entry point for the local daemon that:
 * - Connects to cloud server via WebSocket
 * - Authenticates with JWT or legacy token
 * - Receives and executes commands (shell / PTY / Docker)
 * - Handles file transfers
 * - Manages heartbeat and auto-reconnect
 * - Registers as system service (systemd / launchd)
 */

const os = require('os');
const WebSocket = require('ws');

const { Logger } = require('../common/logger');
const config = require('../common/config');
const { PidLock } = require('../common/pid-lock');
const { CommandExecutor } = require('./modules/executor');
const { FileTransfer } = require('./modules/file-transfer');
const { SessionManager } = require('./modules/session-manager');

let nodePty;
try {
  nodePty = require('node-pty');
  // Ensure the native spawn-helper is executable (npx cache may lose +x)
  try {
    const { execSync } = require('child_process');
    const p = require('path').dirname(require.resolve('node-pty/package.json'));
    execSync(`chmod +x "${p}/prebuilds/"*/spawn-helper 2>/dev/null || true`, { shell: true });
  } catch (_) {}
} catch (_) { nodePty = null; }

// ============================================================
// Initialize
// ============================================================
config.load();
const log = new Logger({ level: config.get('log.level'), format: config.get('log.format'), context: { module: 'daemon' } });

// Global exception handlers — prevent silent crashes
process.on('uncaughtException', (err) => {
  log.error(`UNCAUGHT EXCEPTION: ${err.message}\n${err.stack}`);
});
process.on('unhandledRejection', (reason, promise) => {
  log.error(`UNHANDLED REJECTION: ${reason instanceof Error ? reason.message + '\n' + reason.stack : reason}`);
});

// PID lock — support multiple daemons via DAEMON_ID env var
const daemonId_env = process.env.DAEMON_ID || '';
const defaultPidFile = daemonId_env ? `./bridge-daemon-${daemonId_env}.pid` : './bridge-daemon.pid';
const pidLock = new PidLock(config.get('ops.daemonPidFile', config.get('ops.pidFile', defaultPidFile)));
try { pidLock.acquire(); } catch (e) { log.fatal(e.message); process.exit(1); }

// Modules
const executor = new CommandExecutor(config);
const fileTransfer = new FileTransfer(config);
const sessionManager = new SessionManager(config);

// Connection state
const SERVER_URL = config.get('daemon.server', 'ws://localhost:3000/ws');
const AUTH_TOKEN = config.get('daemon.jwtToken') || config.get('daemon.token') || config.get('auth.authToken', '');
const RECONNECT_DELAY = config.get('daemon.reconnectDelay', 3000);
const RECONNECT_JITTER = config.get('daemon.reconnectJitter', 2000);
const HEARTBEAT_INTERVAL = 10000;

let ws = null;
let reconnectTimer = null;
let heartbeatTimer = null;
let daemonId = null;
let connected = false;
let reconnectAttempts = 0;

// ============================================================
// Daemon Info
// ============================================================
function getDaemonInfo() {
  const tags = [];
  if (daemonId_env) tags.push(daemonId_env);
  
  return {
    id: daemonId || daemonId_env || `daemon-${os.hostname()}-${Date.now().toString(36)}`,
    hostname: os.hostname(),
    platform: `${os.type()} ${os.release()}`,
    arch: os.arch(),
    user: os.userInfo().username,
    nodeVersion: process.version,
    cpus: os.cpus().length,
    memory: Math.round(os.totalmem() / (1024 * 1024 * 1024)) + 'GB',
    uptime: os.uptime(),
    tags,
    ptyAvailable: sessionManager.ptyAvailable,
    activeSessions: sessionManager.count,
    metadata: {
      cwd: process.cwd(),
      pid: process.pid,
      daemonId: daemonId_env || null,
    },
  };
}

// ============================================================
// WebSocket Connection
// ============================================================
function connect() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  if (daemonId_env) {
  log.info(`Daemon ID: ${daemonId_env}`);
}
log.info(`Connecting to ${SERVER_URL}...`);

  try {
    ws = new WebSocket(SERVER_URL, {
      perMessageDeflate: false,
      handshakeTimeout: 10000,
    });
  } catch (e) {
    log.error(`WebSocket creation failed: ${e.message}`);
    scheduleReconnect();
    return;
  }

  ws.on('open', () => {
    log.info('WebSocket connected, authenticating...');

    ws.send(JSON.stringify({
      type: 'auth',
      token: AUTH_TOKEN,
      daemonInfo: getDaemonInfo(),
    }));
  });

  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data);
      handleMessage(msg);
    } catch (e) {
      log.error(`Invalid message: ${e.message}`);
    }
  });

  ws.on('close', (code, reason) => {
    connected = false;
    stopHeartbeat();
    log.warn(`Disconnected (code: ${code}, reason: ${reason || 'none'})`);
    log.debug(`WS close stack trace: ${new Error().stack}`);
    scheduleReconnect();
  });

  ws.on('error', (err) => {
    log.error(`WebSocket error: ${err.message}`);
  });

  ws.on('pong', () => {
    // WebSocket ping/pong keepalive
  });
}

function scheduleReconnect() {
  if (reconnectTimer) clearTimeout(reconnectTimer);

  reconnectAttempts++;
  // Exponential backoff with jitter, capped at 60s
  const baseDelay = Math.min(RECONNECT_DELAY * Math.pow(1.5, reconnectAttempts - 1), 60000);
  const jitter = Math.random() * RECONNECT_JITTER;
  const delay = baseDelay + jitter;

  log.info(`Reconnecting in ${Math.round(delay)}ms (attempt ${reconnectAttempts})...`);
  reconnectTimer = setTimeout(connect, delay);
}

// ============================================================
// Heartbeat
// ============================================================
function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'heartbeat',
        timestamp: Date.now(),
        activeCommands: executor.activeCount,
        systemInfo: {
          loadAvg: os.loadavg(),
          freeMemory: os.freemem(),
          uptime: os.uptime(),
        },
      }));
    }
  }, HEARTBEAT_INTERVAL);
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

// ============================================================
// Message Handler
// ============================================================
function handleMessage(msg) {
  switch (msg.type) {
    case 'auth_ok':
      connected = true;
      reconnectAttempts = 0;
      daemonId = msg.daemonId;
      log.info(`Authenticated! Daemon ID: ${daemonId}`);
      log.info(`Hostname: ${os.hostname()} | Platform: ${os.type()} ${os.release()} (${os.arch()})`);
      log.info('Ready to receive commands');
      startHeartbeat();
      break;

    case 'auth_error':
      log.fatal(`Authentication failed: ${msg.message}`);
      process.exit(1);

    case 'command':
      handleCommand(msg);
      break;

    case 'command_stdin':
      executor.sendStdin(msg.id, msg.data);
      break;

    case 'command_signal':
      executor.sendSignal(msg.id, msg.signal);
      break;

    case 'command_kill':
      executor.kill(msg.id);
      break;

    case 'file_upload':
      handleFileUpload(msg);
      break;

    case 'file_download_request':
      handleFileDownload(msg);
      break;

    case 'file_list':
      handleFileList(msg);
      break;

    case 'heartbeat_ack':
      // Server acknowledged heartbeat
      break;

    case 'server_shutdown':
      log.warn(`Server shutting down: ${msg.reason || 'unknown'}`);
      break;

    case 'ping':
      sendSafe({ type: 'pong', timestamp: Date.now() });
      break;

    // ---- Interactive Session Messages ----
    case 'session_create':
      handleSessionCreate(msg);
      break;

    case 'session_input':
      sessionManager.write(msg.sessionId, msg.data);
      break;

    case 'session_resize':
      sessionManager.resize(msg.sessionId, msg.cols, msg.rows);
      break;

    case 'session_kill':
      sessionManager.kill(msg.sessionId);
      break;

    case 'session_list':
      sendSafe({ type: 'session_list_result', sessions: sessionManager.list() });
      break;

    default:
      log.debug(`Unknown message type: ${msg.type}`);
  }
}

// ============================================================
// Command Execution
// ============================================================
async function handleCommand(msg) {
  const { id, command, cwd, timeout, stdin, env, pty, docker } = msg;

  log.info(`Executing [${id.slice(0, 8)}]: ${command}`);

  try {
    const result = await executor.execute(
      { id, command, cwd, timeout, stdin, env, pty, docker },
      // stdout stream handler
      (data) => sendSafe({ type: 'command_stream', id, stream: 'stdout', data }),
      // stderr stream handler
      (data) => sendSafe({ type: 'command_stream', id, stream: 'stderr', data }),
    );

    sendSafe({
      type: 'command_result',
      id,
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      duration: result.duration,
    });

    log.info(`Completed [${id.slice(0, 8)}]: exit ${result.exitCode} (${result.duration}ms)`);
    log.debug(`Active processes: ${executor.activeCount}, WS state: ${ws ? ws.readyState : 'null'}`);
  } catch (e) {
    log.error(`Failed [${id.slice(0, 8)}]: ${e.message}`);
    sendSafe({
      type: 'command_result',
      id,
      stdout: '',
      stderr: e.message,
      exitCode: -1,
      duration: 0,
    });
  }
}

// ============================================================
// Interactive Session Handlers
// ============================================================
function handleSessionCreate(msg) {
  const { id, command, cwd, env, cols, rows } = msg;

  try {
    const result = sessionManager.create(
      { command, cwd, env, cols, rows },
      // Output callback — stream terminal data back
      (data) => sendSafe({ type: 'session_output', sessionId: result.sessionId, data }),
      // Exit callback — notify server
      ({ exitCode, signal }) => {
        sendSafe({ type: 'session_exit', sessionId: result.sessionId, exitCode, signal });
      },
    );

    sendSafe({ type: 'session_created', id, ...result });
    log.info(`Session created [${result.sessionId.slice(0, 8)}]: ${result.command} (PID: ${result.pid})`);
  } catch (e) {
    sendSafe({ type: 'session_error', id, error: e.message });
    log.error(`Session create failed: ${e.message}`);
  }
}

// ============================================================
// File Transfer Handlers
// ============================================================
async function handleFileUpload(msg) {
  try {
    const result = await fileTransfer.receiveFile(msg);
    sendSafe({ type: 'file_upload_result', id: msg.id, ...result });
  } catch (e) {
    sendSafe({ type: 'file_upload_result', id: msg.id, success: false, error: e.message });
  }
}

async function handleFileDownload(msg) {
  try {
    const result = await fileTransfer.prepareFile(msg);
    sendSafe(result);
  } catch (e) {
    sendSafe({ type: 'file_download_response', id: msg.id, error: e.message });
  }
}

function handleFileList(msg) {
  try {
    const files = fileTransfer.listDirectory(msg.path);
    sendSafe({ type: 'file_list_result', id: msg.id, path: require('path').resolve(msg.path || '.'), files });
  } catch (e) {
    sendSafe({ type: 'file_list_result', id: msg.id, error: e.message });
  }
}

// ============================================================
// Utilities
// ============================================================
function sendSafe(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

// ============================================================
// Graceful Shutdown
// ============================================================
function cleanup(signal) {
  log.info(`Received ${signal}, shutting down...`);

  // Kill all running commands and sessions
  executor.killAll();
  sessionManager.killAll();

  // Close WebSocket
  if (ws) {
    sendSafe({ type: 'daemon_shutdown', reason: `Received ${signal}` });
    ws.close();
  }

  stopHeartbeat();
  clearTimeout(reconnectTimer);
  fileTransfer.destroy();
  pidLock.release();
  config.destroy();

  log.info('Shutdown complete');
  process.exit(0);
}

process.on('SIGINT', () => cleanup('SIGINT'));
process.on('SIGTERM', () => cleanup('SIGTERM'));

// Note: uncaughtException/unhandledRejection handlers already defined at top of file
// They log errors but don't exit — daemon should stay alive for next command

// ============================================================
// Config hot-reload
// ============================================================
if (config.get('ops.configWatch', true)) {
  config.watch(() => {
    log.info('Config reloaded');
    // Send updated daemon info
    sendSafe({ type: 'daemon_info_update', info: getDaemonInfo() });
  });
}

// ============================================================
// Start
// ============================================================
log.info(`
╔══════════════════════════════════════════════════╗
║     Remote Bridge - Production Daemon v2.0       ║
╠══════════════════════════════════════════════════╣
║  Server:     ${SERVER_URL.padEnd(36)} ║
║  Hostname:   ${os.hostname().slice(0, 36).padEnd(36)} ║
║  Platform:   ${(os.type() + ' ' + os.release()).slice(0, 36).padEnd(36)} ║
║  PID:        ${String(process.pid).padEnd(36)} ║
║  Docker:     ${(config.get('docker.enabled') ? 'Enabled' : 'Disabled').padEnd(36)} ║
║  PTY:        ${(nodePty ? 'Available' : 'Not available').padEnd(36)} ║
╚══════════════════════════════════════════════════╝
`);

connect();

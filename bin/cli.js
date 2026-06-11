#!/usr/bin/env node

/**
 * Remote Bridge CLI
 * Unified command-line interface for server and daemon management
 *
 * Usage:
 *   remote-bridge server [options]    Start the cloud server
 *   remote-bridge daemon [options]    Start the local daemon
 *   remote-bridge status              Check server status
 *   remote-bridge exec <command>      Execute a command remotely
 *   remote-bridge history [options]   View command history
 *   remote-bridge user <action>       User management
 */

const path = require('path');
const fs = require('fs');

const args = process.argv.slice(2);
const command = args[0];

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const [key, ...vals] = arg.slice(2).split('=');
      flags[key] = vals.length ? vals.join('=') : true;
    } else {
      // positional[0] 是命令本身（stop/exec/...），positional[1] 起为子参数
      positional.push(arg);
    }
  }
  return { flags, positional };
}

const { flags, positional } = parseFlags(args);

// Set environment from flags
if (flags.port) process.env.SERVER_PORT = flags.port;
if (flags.host) process.env.SERVER_HOST = flags.host;
if (flags.token) process.env.AUTH_TOKEN = flags.token;
if (flags.server) process.env.BRIDGE_SERVER = flags.server;
if (flags['log-level']) process.env.LOG_LEVEL = flags['log-level'];
if (flags['log-format']) process.env.LOG_FORMAT = flags['log-format'];
if (flags.config) {
  // Load config from specified file
  process.env.BRIDGE_CONFIG = flags.config;
}
if (flags.env) {
  // Load .env from specified path
  require('dotenv').config({ path: flags.env });
}

switch (command) {
  case 'server':
    console.log('Starting Remote Bridge Server...');
    require('../server/index.js');
    break;

  case 'daemon':
    console.log('Starting Remote Bridge Daemon...');
    require('../daemon/index.js');
    break;

  case 'status':
    checkStatus();
    break;

  case 'exec':
    execRemote(positional.slice(1).join(' '));
    break;

  case 'history':
    viewHistory();
    break;

  case 'user':
    manageUser(positional[1]);
    break;

  case 'install-service':
    installService(positional[1] || 'daemon');
    break;

  case 'stop':
    stopProcess(positional[1] || 'daemon');
    break;

  case 'help':
  case undefined:
    showHelp();
    break;

  default:
    console.error(`Unknown command: ${command}`);
    showHelp();
    process.exit(1);
}

// ============================================================
// Commands
// ============================================================

async function checkStatus() {
  const server = flags.server || 'http://localhost:3000';
  const token = flags.token || process.env.AUTH_TOKEN || '';

  try {
    const res = await fetch(`${server}/api/status`, {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    const data = await res.json();
    console.log('\nRemote Bridge Status');
    console.log('─'.repeat(40));
    console.log(`Server:       ${server}`);
    console.log(`Version:      ${data.server?.version || 'unknown'}`);
    console.log(`Uptime:       ${Math.round(data.server?.uptime || 0)}s`);
    console.log(`Daemons:      ${data.daemons?.online || 0}/${data.daemons?.total || 0} online`);
    console.log(`Commands:     ${data.commands?.pending || 0} pending`);
    console.log(`Sessions:     ${data.sessions?.active || 0} active`);
    console.log(`Total cmds:   ${data.stats?.totalCommands || 0} (${data.stats?.successCommands || 0} ok, ${data.stats?.failedCommands || 0} failed)`);
  } catch (e) {
    console.error(`Failed to connect to ${server}: ${e.message}`);
    process.exit(1);
  }
}

async function execRemote(command) {
  if (!command) {
    console.error('Usage: remote-bridge exec <command>');
    process.exit(1);
  }

  const server = flags.server || 'http://localhost:3000';
  const token = flags.token || process.env.AUTH_TOKEN || '';
  const timeout = parseInt(flags.timeout) || 30000;

  try {
    const res = await fetch(`${server}/api/command`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ command, timeout, cwd: flags.cwd }),
    });
    const data = await res.json();

    if (!res.ok) {
      console.error(`Error: ${data.error}`);
      process.exit(1);
    }

    if (data.stdout) process.stdout.write(data.stdout);
    if (data.stderr) process.stderr.write(data.stderr);
    if (flags.verbose) {
      console.error(`\n[exit ${data.exitCode}, ${data.duration}ms]`);
    }
    process.exit(data.exitCode || 0);
  } catch (e) {
    console.error(`Failed: ${e.message}`);
    process.exit(1);
  }
}

async function viewHistory() {
  const server = flags.server || 'http://localhost:3000';
  const token = flags.token || process.env.AUTH_TOKEN || '';
  const limit = parseInt(flags.limit) || 20;

  try {
    const res = await fetch(`${server}/api/history?limit=${limit}`, {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    const history = await res.json();

    console.log(`\nCommand History (last ${limit})`);
    console.log('─'.repeat(80));

    for (const cmd of history) {
      const status = cmd.status === 'success' ? '✓' : cmd.status === 'failed' ? '✗' : '○';
      const duration = cmd.duration_ms ? ` (${cmd.duration_ms}ms)` : '';
      console.log(`${status} [${cmd.timestamp}] ${cmd.command}${duration}`);
      if (flags.verbose && cmd.stderr) {
        console.log(`  stderr: ${cmd.stderr.slice(0, 200)}`);
      }
    }
  } catch (e) {
    console.error(`Failed: ${e.message}`);
    process.exit(1);
  }
}

async function manageUser(action) {
  const server = flags.server || 'http://localhost:3000';
  const token = flags.token || process.env.AUTH_TOKEN || '';

  switch (action) {
    case 'add': {
      const username = flags.username || flags.u;
      const password = flags.password || flags.p;
      const role = flags.role || 'operator';
      if (!username || !password) {
        console.error('Usage: remote-bridge user add --username=<name> --password=<pass> [--role=admin|operator|viewer]');
        process.exit(1);
      }
      try {
        const res = await fetch(`${server}/api/auth/register`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password, role }),
        });
        const data = await res.json();
        console.log(res.ok ? data.message : `Error: ${data.error}`);
      } catch (e) {
        console.error(`Failed: ${e.message}`);
      }
      break;
    }
    default:
      console.log('Usage: remote-bridge user add --username=<name> --password=<pass> [--role=admin|operator|viewer]');
  }
}

function installService(type) {
  const isServer = type === 'server';
  const serviceName = `remote-bridge-${type}`;
  const scriptPath = path.resolve(__dirname, '..', isServer ? 'server/index.js' : 'daemon/index.js');
  const workDir = path.resolve(__dirname, '..');

  if (process.platform === 'linux') {
    const unit = `[Unit]
Description=Remote Bridge ${isServer ? 'Server' : 'Daemon'}
After=network.target

[Service]
Type=simple
User=${process.env.USER || 'root'}
WorkingDirectory=${workDir}
ExecStart=/usr/bin/node ${scriptPath}
Restart=always
RestartSec=5
Environment=NODE_ENV=production
EnvironmentFile=${workDir}/.env

[Install]
WantedBy=multi-user.target
`;
    const unitPath = `/etc/systemd/system/${serviceName}.service`;
    console.log(`Systemd service unit:\n`);
    console.log(unit);
    console.log(`\nTo install:`);
    console.log(`  sudo tee ${unitPath} < ${serviceName}.service`);
    console.log(`  sudo systemctl daemon-reload`);
    console.log(`  sudo systemctl enable --now ${serviceName}`);

    // Write unit file
    fs.writeFileSync(`${serviceName}.service`, unit);
    console.log(`\nService file written to ./${serviceName}.service`);

  } else if (process.platform === 'darwin') {
    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.remotebridge.${type}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>${scriptPath}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${workDir}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${workDir}/logs/${type}.log</string>
  <key>StandardErrorPath</key>
  <string>${workDir}/logs/${type}.err</string>
</dict>
</plist>`;
    const plistPath = `com.remotebridge.${type}.plist`;
    fs.writeFileSync(plistPath, plist);
    console.log(`Launchd plist written to ./${plistPath}`);
    console.log(`\nTo install:`);
    console.log(`  cp ${plistPath} ~/Library/LaunchAgents/`);
    console.log(`  launchctl load ~/Library/LaunchAgents/${plistPath}`);

  } else {
    console.log('Service installation not supported on this platform');
    console.log('Use Task Scheduler (Windows) or pm2 to manage the process');
  }
}

function stopProcess(type) {
  const pidFile = type === 'server'
    ? (flags['pid-file'] || './bridge.pid')
    : (flags['pid-file'] || './bridge-daemon.pid');

  if (!fs.existsSync(pidFile)) {
    console.error(`Not running (no PID file at ${pidFile}).`);
    process.exit(1);
  }

  const pid = parseInt(fs.readFileSync(pidFile, 'utf-8').trim(), 10);
  try {
    process.kill(pid, 0); // check if exists
    process.kill(pid, 'SIGTERM');
    console.log(`Stopped ${type} (PID ${pid}).`);
    // Wait briefly then force kill
    setTimeout(() => {
      try { process.kill(pid, 'SIGKILL'); } catch (_) {}
      try { fs.unlinkSync(pidFile); } catch (_) {}
    }, 3000);
  } catch (e) {
    if (e.code === 'ESRCH') {
      console.log(`Process ${pid} not found, removing stale PID file.`);
      try { fs.unlinkSync(pidFile); } catch (_) {}
    } else {
      console.error(`Failed to stop: ${e.message}`);
      process.exit(1);
    }
  }
}

function showHelp() {
  console.log(`
Remote Bridge v2.0 - Production Remote Command Bridge

USAGE:
  remote-bridge <command> [options]

COMMANDS:
  server              Start the server
  daemon              Start the local daemon
  stop [type]         Stop server or daemon (default: daemon)
  status              Check server status
  exec <command>      Execute a command on remote daemon
  history             View command history
  user add            Add a new user
  install-service     Generate systemd/launchd service file
  help                Show this help

OPTIONS:
  --server=<url>      Server URL (default: http://localhost:3000)
  --token=<token>     Auth token
  --port=<port>       Server port (default: 3000)
  --host=<host>       Server host (default: 0.0.0.0)
  --log-level=<lvl>   Log level: trace|debug|info|warn|error
  --log-format=<fmt>  Log format: text|json
  --config=<path>     Config file path
  --env=<path>        .env file path
  --timeout=<ms>      Command timeout (default: 30000)
  --cwd=<path>        Working directory for command
  --verbose           Show extra details
  --limit=<n>         Limit results (default: 20)

EXAMPLES:
  # Start server
  remote-bridge server --port=8080 --token=my-secret

  # Start daemon
  remote-bridge daemon --server=ws://cloud:8080/ws --token=my-secret

  # Execute remote command
  remote-bridge exec "ls -la" --server=http://cloud:8080 --token=my-secret

  # View history
  remote-bridge history --limit=50 --verbose

  # Install as system service
  remote-bridge install-service daemon
  remote-bridge install-service server
`);
}

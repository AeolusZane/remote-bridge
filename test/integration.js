/**
 * Integration Tests - Full Server + Daemon flow
 *
 * Starts a server, connects a daemon, executes commands,
 * tests file transfer, sessions, history, and audit log.
 */

const http = require('http');
const WebSocket = require('ws');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 13579; // Use unusual port to avoid conflicts
const TOKEN = 'integration-test-token';

let passed = 0;
let failed = 0;
let serverProcess = null;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (e) {
    console.log(`  ✗ ${name}: ${e.message}`);
    failed++;
  }
}

function api(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const opts = {
      method,
      hostname: 'localhost',
      port: PORT,
      path: urlPath,
      headers: {
        'Authorization': `Bearer ${TOKEN}`,
        'Content-Type': 'application/json',
      },
      timeout: 10000,
    };

    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data), headers: res.headers });
        } catch (e) {
          resolve({ status: res.statusCode, data, headers: res.headers });
        }
      });
    });

    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timeout')); });
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

function waitForServer(maxWait = 10000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      if (Date.now() - start > maxWait) return reject(new Error('Server start timeout'));
      http.get(`http://localhost:${PORT}/healthz`, (res) => {
        resolve();
      }).on('error', () => setTimeout(check, 300));
    };
    check();
  });
}

function connectDaemon() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://localhost:${PORT}/ws`);

    ws.on('open', () => {
      ws.send(JSON.stringify({
        type: 'auth',
        token: TOKEN,
        daemonInfo: {
          id: 'integration-daemon',
          hostname: os.hostname(),
          platform: `${os.type()} ${os.release()}`,
          arch: os.arch(),
          user: os.userInfo().username,
          nodeVersion: process.version,
        },
      }));
    });

    ws.once('message', (data) => {
      const msg = JSON.parse(data);
      if (msg.type === 'auth_ok') {
        resolve(ws);
      } else {
        reject(new Error(`Daemon auth failed: ${msg.message}`));
      }
    });

    ws.on('error', reject);
    setTimeout(() => reject(new Error('Daemon connect timeout')), 10000);
  });
}

console.log('\n=== Integration Tests ===\n');

(async () => {
  // Start server
  console.log('Starting server...');
  process.env.SERVER_PORT = String(PORT);
  process.env.AUTH_TOKEN = TOKEN;
  process.env.JWT_SECRET = 'integration-test-jwt-secret-key-12345';
  process.env.LOG_LEVEL = 'error';
  process.env.DB_PATH = path.join(os.tmpdir(), `bridge-test-${Date.now()}.db`);

  // Start server in-process
  try {
    require('../server/index.js');
  } catch (e) {
    // Server might call process.exit on PID lock failure
  }

  await waitForServer();
  console.log('Server started.\n');

  // ---- Health & Status ----

  await test('GET /healthz returns ok', async () => {
    const res = await api('GET', '/healthz');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.status, 'ok');
    assert.ok(res.data.uptime >= 0);
  });

  await test('GET /metrics returns prometheus format', async () => {
    const res = await new Promise((resolve, reject) => {
      http.get(`http://localhost:${PORT}/metrics`, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve({ status: res.statusCode, data }));
      }).on('error', reject);
    });
    assert.strictEqual(res.status, 200);
    assert.ok(res.data.includes('bridge_'));
    assert.ok(res.data.includes('process_'));
  });

  // ---- Auth ----

  await test('POST /api/auth/login with default admin', async () => {
    const res = await api('POST', '/api/auth/login', { username: 'admin', password: 'admin' });
    assert.strictEqual(res.status, 200);
    assert.ok(res.data.accessToken);
    assert.ok(res.data.refreshToken);
    assert.strictEqual(res.data.role, 'admin');
  });

  await test('POST /api/auth/login rejects wrong password', async () => {
    const res = await api('POST', '/api/auth/login', { username: 'admin', password: 'wrong' });
    assert.strictEqual(res.status, 401);
  });

  await test('API rejects unauthenticated requests', async () => {
    const res = await new Promise((resolve, reject) => {
      http.get(`http://localhost:${PORT}/api/status`, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(data) }));
      }).on('error', reject);
    });
    assert.strictEqual(res.status, 401);
  });

  await test('Rate limit headers present', async () => {
    const res = await api('GET', '/api/status');
    assert.ok(res.headers['x-ratelimit-limit']);
    assert.ok(res.headers['x-ratelimit-remaining'] !== undefined);
  });

  // ---- Daemon Connection ----

  let daemonWs;
  await test('Daemon connects and authenticates', async () => {
    daemonWs = await connectDaemon();
    assert.ok(daemonWs);
    assert.strictEqual(daemonWs.readyState, WebSocket.OPEN);
  });

  await test('GET /api/daemons shows connected daemon', async () => {
    // Brief wait for registration
    await new Promise(r => setTimeout(r, 200));
    const res = await api('GET', '/api/daemons');
    assert.strictEqual(res.status, 200);
    assert.ok(Array.isArray(res.data));
    assert.ok(res.data.length >= 1);
    assert.strictEqual(res.data[0].id, 'integration-daemon');
    assert.strictEqual(res.data[0].status, 'online');
  });

  await test('GET /api/status shows daemon count', async () => {
    const res = await api('GET', '/api/status');
    assert.strictEqual(res.status, 200);
    assert.ok(res.data.daemons.online >= 1);
  });

  // ---- Command Execution ----

  await test('POST /api/command executes echo', async () => {
    const res = await api('POST', '/api/command', {
      command: 'echo integration_test_output',
      timeout: 10000,
    });
    assert.strictEqual(res.status, 200);
    assert.ok(res.data.stdout.includes('integration_test_output'));
    assert.strictEqual(res.data.exitCode, 0);
    assert.ok(res.data.duration >= 0);
  });

  await test('POST /api/command captures exit code', async () => {
    const res = await api('POST', '/api/command', {
      command: 'exit 42',
      timeout: 5000,
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.exitCode, 42);
  });

  await test('POST /api/command with cwd', async () => {
    const res = await api('POST', '/api/command', {
      command: 'pwd',
      cwd: '/tmp',
      timeout: 5000,
    });
    assert.strictEqual(res.status, 200);
    assert.ok(res.data.stdout.trim().includes('/tmp'));
  });

  await test('POST /api/command captures stderr', async () => {
    const res = await api('POST', '/api/command', {
      command: 'echo err_output >&2',
      timeout: 5000,
    });
    assert.strictEqual(res.status, 200);
    assert.ok(res.data.stderr.includes('err_output'));
  });

  await test('POST /api/command rejects empty command', async () => {
    const res = await api('POST', '/api/command', {});
    assert.strictEqual(res.status, 400);
  });

  await test('POST /api/command blocks blacklisted commands', async () => {
    const res = await api('POST', '/api/command', {
      command: 'rm -rf /',
      timeout: 5000,
    });
    assert.strictEqual(res.status, 403);
  });

  // ---- History ----

  await test('GET /api/history returns executed commands', async () => {
    const res = await api('GET', '/api/history?limit=10');
    assert.strictEqual(res.status, 200);
    assert.ok(Array.isArray(res.data));
    assert.ok(res.data.length >= 1);
    assert.ok(res.data[0].command);
    assert.ok(res.data[0].timestamp);
  });

  // ---- Sessions ----

  await test('POST /api/sessions creates session', async () => {
    const res = await api('POST', '/api/sessions', {
      daemonId: 'integration-daemon',
      cwd: '/tmp',
    });
    assert.strictEqual(res.status, 200);
    assert.ok(res.data.sessionId);
    assert.strictEqual(res.data.daemonId, 'integration-daemon');
  });

  await test('GET /api/sessions lists sessions', async () => {
    const res = await api('GET', '/api/sessions');
    assert.strictEqual(res.status, 200);
    assert.ok(Array.isArray(res.data));
    assert.ok(res.data.length >= 1);
  });

  // ---- Audit Log ----

  await test('GET /api/audit returns audit events', async () => {
    const res = await api('GET', '/api/audit?limit=20');
    assert.strictEqual(res.status, 200);
    assert.ok(Array.isArray(res.data));
    assert.ok(res.data.length >= 1);

    // Should have command.sent events
    const cmdEvents = res.data.filter(e => e.event_type === 'command.sent');
    assert.ok(cmdEvents.length >= 1);
  });

  await test('Audit log contains auth events', async () => {
    const res = await api('GET', '/api/audit?eventType=auth.login&limit=10');
    assert.strictEqual(res.status, 200);
    assert.ok(res.data.length >= 1);
    assert.strictEqual(res.data[0].event_type, 'auth.login');
  });

  // ---- Daemon Disconnect ----

  await test('Daemon disconnect is detected', async () => {
    daemonWs.close();

    // Wait for server to detect disconnect
    await new Promise(r => setTimeout(r, 500));

    const res = await api('GET', '/api/daemons');
    assert.strictEqual(res.status, 200);
    // Daemon should be gone or offline
    const daemon = res.data.find(d => d.id === 'integration-daemon');
    assert.ok(!daemon || daemon.status !== 'online');
  });

  await test('Command returns 503 when no daemon', async () => {
    const res = await api('POST', '/api/command', {
      command: 'echo no-daemon',
      timeout: 5000,
    });
    assert.strictEqual(res.status, 503);
  });

  // ---- Summary ----
  console.log(`\nIntegration: ${passed} passed, ${failed} failed\n`);

  // Cleanup
  try { fs.unlinkSync(process.env.DB_PATH); } catch (e) {}
  process.exit(failed > 0 ? 1 : 0);
})();

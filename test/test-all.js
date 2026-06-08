/**
 * Basic integration tests for Remote Bridge
 */

const http = require('http');

const SERVER = 'http://localhost:3000';
const TOKEN = process.env.AUTH_TOKEN || 'my-secret-token-change-me';

let passed = 0;
let failed = 0;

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

function assert(condition, msg) {
  if (!condition) throw new Error(msg || 'Assertion failed');
}

async function api(method, path, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, SERVER);
    const opts = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      headers: {
        'Authorization': `Bearer ${TOKEN}`,
        'Content-Type': 'application/json',
      },
    };

    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) });
        } catch (e) {
          resolve({ status: res.statusCode, data });
        }
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function run() {
  console.log('\nRemote Bridge - Integration Tests\n');
  console.log(`Server: ${SERVER}`);
  console.log(`Token:  ${TOKEN.slice(0, 8)}...\n`);

  // Health check
  await test('Health endpoint responds', async () => {
    const res = await api('GET', '/healthz');
    assert(res.status === 200 || res.status === 503, `Expected 200/503, got ${res.status}`);
    assert(res.data.status === 'ok', 'Health status should be ok');
  });

  // Auth
  await test('Auth - login with default admin', async () => {
    const res = await api('POST', '/api/auth/login', { username: 'admin', password: 'admin' });
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(res.data.accessToken, 'Should return accessToken');
    assert(res.data.refreshToken, 'Should return refreshToken');
  });

  await test('Auth - reject invalid credentials', async () => {
    const res = await api('POST', '/api/auth/login', { username: 'admin', password: 'wrong' });
    assert(res.status === 401, `Expected 401, got ${res.status}`);
  });

  // Status
  await test('Status endpoint', async () => {
    const res = await api('GET', '/api/status');
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(res.data.server, 'Should have server info');
    assert(res.data.daemons !== undefined, 'Should have daemons info');
  });

  // Daemons
  await test('Daemons list', async () => {
    const res = await api('GET', '/api/daemons');
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(Array.isArray(res.data), 'Should return array');
  });

  // Command (will fail if no daemon, but should return proper error)
  await test('Command - no daemon returns 503', async () => {
    const res = await api('POST', '/api/command', { command: 'echo hello' });
    assert(res.status === 503 || res.status === 200, `Expected 503/200, got ${res.status}`);
  });

  // History
  await test('History endpoint', async () => {
    const res = await api('GET', '/api/history?limit=5');
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(Array.isArray(res.data), 'Should return array');
  });

  // Sessions
  await test('Sessions list', async () => {
    const res = await api('GET', '/api/sessions');
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(Array.isArray(res.data), 'Should return array');
  });

  // Metrics
  await test('Metrics endpoint', async () => {
    const res = await new Promise((resolve, reject) => {
      http.get(`${SERVER}/metrics`, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve({ status: res.statusCode, data }));
      }).on('error', reject);
    });
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    assert(res.data.includes('bridge_'), 'Should contain bridge metrics');
  });

  // Rate limit headers
  await test('Rate limit headers present', async () => {
    const res = await new Promise((resolve, reject) => {
      const req = http.request({
        hostname: 'localhost',
        port: 3000,
        path: '/api/status',
        headers: { 'Authorization': `Bearer ${TOKEN}` },
      }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
      });
      req.on('error', reject);
      req.end();
    });
    assert(res.headers['x-ratelimit-limit'], 'Should have X-RateLimit-Limit header');
    assert(res.headers['x-ratelimit-remaining'] !== undefined, 'Should have X-RateLimit-Remaining header');
  });

  // Summary
  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch(e => {
  console.error('Test runner error:', e.message);
  process.exit(1);
});

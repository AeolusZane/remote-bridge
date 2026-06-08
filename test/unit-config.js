/**
 * Unit Tests - Config
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (e) {
    console.log(`  ✗ ${name}: ${e.message}`);
    failed++;
  }
}

console.log('\n=== Config Unit Tests ===\n');

// Create a fresh Config instance for testing (avoid singleton pollution)
function createConfig() {
  // Clear require cache to get fresh instance
  delete require.cache[require.resolve('../common/config')];
  const Config = require('../common/config');
  return Config;
}

test('loads with default values', () => {
  const config = createConfig();
  config.load({ envPath: '/nonexistent', configPath: '/nonexistent' });

  assert.strictEqual(config.get('server.port', 3000), 3000);
  assert.strictEqual(config.get('server.host', '0.0.0.0'), '0.0.0.0');
  assert.strictEqual(config.get('exec.timeout', 30000), 30000);
});

test('get returns default for missing paths', () => {
  const config = createConfig();
  config.load({ envPath: '/nonexistent', configPath: '/nonexistent' });

  assert.strictEqual(config.get('nonexistent.path', 'fallback'), 'fallback');
  assert.strictEqual(config.get('deep.nested.missing', 42), 42);
});

test('reads environment variables', () => {
  process.env.SERVER_PORT = '9999';
  process.env.LOG_LEVEL = 'debug';

  const config = createConfig();
  config.load({ envPath: '/nonexistent', configPath: '/nonexistent' });

  assert.strictEqual(config.get('server.port'), 9999);
  assert.strictEqual(config.get('log.level'), 'debug');

  delete process.env.SERVER_PORT;
  delete process.env.LOG_LEVEL;
});

test('loads .env file', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-'));
  const envPath = path.join(tmpDir, '.env');
  fs.writeFileSync(envPath, 'TEST_VAR_123=hello_world\nSERVER_PORT=8888\n');

  const config = createConfig();
  config.load({ envPath, configPath: '/nonexistent' });

  assert.strictEqual(process.env.TEST_VAR_123, 'hello_world');
  assert.strictEqual(config.get('server.port'), 8888);

  // Cleanup
  fs.unlinkSync(envPath);
  fs.rmdirSync(tmpDir);
  delete process.env.TEST_VAR_123;
  delete process.env.SERVER_PORT;
});

test('loads JSON config file', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-'));
  const configPath = path.join(tmpDir, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({
    server: { port: 7777 },
    custom: { key: 'value' },
  }));

  const config = createConfig();
  config.load({ envPath: '/nonexistent', configPath });

  assert.strictEqual(config.get('server.port'), 7777);
  assert.strictEqual(config.get('custom.key'), 'value');

  fs.unlinkSync(configPath);
  fs.rmdirSync(tmpDir);
});

test('getAll returns full config object', () => {
  const config = createConfig();
  config.load({ envPath: '/nonexistent', configPath: '/nonexistent' });

  const all = config.getAll();
  assert.ok(all.server);
  assert.ok(all.auth);
  assert.ok(all.exec);
  assert.ok(all.docker);
});

test('destroy cleans up watchers', () => {
  const config = createConfig();
  config.load({ envPath: '/nonexistent', configPath: '/nonexistent' });
  config.destroy();
  // Should not throw
});

console.log(`\nConfig: ${passed} passed, ${failed} failed\n`);
module.exports = { passed, failed };

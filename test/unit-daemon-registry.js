/**
 * Unit Tests - Daemon Registry
 */

const assert = require('assert');
const { DaemonRegistry } = require('../server/modules/daemon-registry');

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

console.log('\n=== Daemon Registry Unit Tests ===\n');

test('register and get daemon', () => {
  const reg = new DaemonRegistry({ maxDaemons: 5 });
  const mockWs = { readyState: 1 };

  const entry = reg.register(mockWs, {
    id: 'test-daemon-1',
    hostname: 'test-host',
    platform: 'Linux',
    arch: 'x64',
    user: 'deploy',
  });

  assert.strictEqual(entry.id, 'test-daemon-1');
  assert.strictEqual(entry.info.hostname, 'test-host');
  assert.strictEqual(entry.status, 'online');

  const found = reg.get('test-daemon-1');
  assert.ok(found);
  assert.strictEqual(found.id, 'test-daemon-1');

  reg.destroy();
});

test('unregister removes daemon', () => {
  const reg = new DaemonRegistry();
  const mockWs = { readyState: 1 };

  reg.register(mockWs, { id: 'd1', hostname: 'h1' });
  assert.strictEqual(reg.count, 1);

  reg.unregister('d1');
  assert.strictEqual(reg.count, 0);
  assert.strictEqual(reg.get('d1'), null);

  reg.destroy();
});

test('list returns sanitized entries', () => {
  const reg = new DaemonRegistry();
  const mockWs = { readyState: 1 };

  reg.register(mockWs, { id: 'd1', hostname: 'h1' });
  reg.register(mockWs, { id: 'd2', hostname: 'h2' });

  const list = reg.list();
  assert.strictEqual(list.length, 2);
  assert.ok(list[0].id);
  assert.ok(list[0].info);
  assert.ok(list[0].uptime !== undefined);
  // Should not expose ws
  assert.strictEqual(list[0].ws, undefined);

  reg.destroy();
});

test('enforces max daemon limit', () => {
  const reg = new DaemonRegistry({ maxDaemons: 2 });
  const mockWs = { readyState: 1 };

  reg.register(mockWs, { id: 'd1', hostname: 'h1' });
  reg.register(mockWs, { id: 'd2', hostname: 'h2' });

  assert.throws(() => {
    reg.register(mockWs, { id: 'd3', hostname: 'h3' });
  }, /Max daemon limit/);

  reg.destroy();
});

test('selectBest returns daemon with least active commands', () => {
  const reg = new DaemonRegistry();
  const mockWs = { readyState: 1 };

  reg.register(mockWs, { id: 'd1', hostname: 'h1' });
  reg.register(mockWs, { id: 'd2', hostname: 'h2' });

  reg.commandStarted('d1');
  reg.commandStarted('d1');
  reg.commandStarted('d1');

  const best = reg.selectBest();
  assert.strictEqual(best.id, 'd2');

  reg.destroy();
});

test('selectBest by hostname', () => {
  const reg = new DaemonRegistry();
  const mockWs = { readyState: 1 };

  reg.register(mockWs, { id: 'd1', hostname: 'alpha' });
  reg.register(mockWs, { id: 'd2', hostname: 'beta' });

  const found = reg.selectBest({ hostname: 'beta' });
  assert.strictEqual(found.id, 'd2');

  reg.destroy();
});

test('selectBest by daemonId', () => {
  const reg = new DaemonRegistry();
  const mockWs = { readyState: 1 };

  reg.register(mockWs, { id: 'd1', hostname: 'h1' });
  reg.register(mockWs, { id: 'd2', hostname: 'h2' });

  const found = reg.selectBest({ daemonId: 'd1' });
  assert.strictEqual(found.id, 'd1');

  reg.destroy();
});

test('heartbeat updates lastHeartbeat', () => {
  const reg = new DaemonRegistry();
  const mockWs = { readyState: 1 };

  reg.register(mockWs, { id: 'd1', hostname: 'h1' });
  const before = reg.get('d1').lastHeartbeat;

  reg.heartbeat('d1');
  const after = reg.get('d1').lastHeartbeat;
  assert.ok(after >= before);
  reg.destroy();
});

test('commandStarted and commandFinished track counts', () => {
  const reg = new DaemonRegistry();
  const mockWs = { readyState: 1 };

  reg.register(mockWs, { id: 'd1', hostname: 'h1' });

  reg.commandStarted('d1');
  reg.commandStarted('d1');
  assert.strictEqual(reg.get('d1').activeCommands, 2);
  assert.strictEqual(reg.get('d1').totalCommands, 2);

  reg.commandFinished('d1');
  assert.strictEqual(reg.get('d1').activeCommands, 1);
  assert.strictEqual(reg.get('d1').totalCommands, 2);

  reg.destroy();
});

test('onlineCount reflects status', () => {
  const reg = new DaemonRegistry();
  const mockWs = { readyState: 1 };

  reg.register(mockWs, { id: 'd1', hostname: 'h1' });
  reg.register(mockWs, { id: 'd2', hostname: 'h2' });

  assert.strictEqual(reg.onlineCount, 2);

  reg.unregister('d1');
  assert.strictEqual(reg.onlineCount, 1);

  reg.destroy();
});

test('list with status filter', () => {
  const reg = new DaemonRegistry();
  const mockWs = { readyState: 1 };

  reg.register(mockWs, { id: 'd1', hostname: 'h1' });
  reg.register(mockWs, { id: 'd2', hostname: 'h2' });

  const online = reg.list({ status: 'online' });
  assert.strictEqual(online.length, 2);

  const offline = reg.list({ status: 'offline' });
  assert.strictEqual(offline.length, 0);

  reg.destroy();
});

test('selectBest returns null when no daemons', () => {
  const reg = new DaemonRegistry();
  assert.strictEqual(reg.selectBest(), null);
  reg.destroy();
});

test('getByHostname returns null for unknown', () => {
  const reg = new DaemonRegistry();
  assert.strictEqual(reg.getByHostname('nonexistent'), null);
  reg.destroy();
});

console.log(`\nDaemon Registry: ${passed} passed, ${failed} failed\n`);
module.exports = { passed, failed };

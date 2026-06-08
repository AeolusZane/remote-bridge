/**
 * Unit Tests - Session Manager
 */

const assert = require('assert');
const { SessionManager } = require('../server/modules/session-manager');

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

console.log('\n=== Session Manager Unit Tests ===\n');

test('create session', () => {
  const mgr = new SessionManager();
  const session = mgr.create({ daemonId: 'd1', user: 'admin', cwd: '/home' });

  assert.ok(session.id);
  assert.strictEqual(session.daemonId, 'd1');
  assert.strictEqual(session.user, 'admin');
  assert.strictEqual(session.status, 'active');
  assert.strictEqual(session.cwd, '/home');

  mgr.destroy();
});

test('get session by id', () => {
  const mgr = new SessionManager();
  const created = mgr.create({ daemonId: 'd1' });
  const found = mgr.get(created.id);

  assert.ok(found);
  assert.strictEqual(found.id, created.id);

  mgr.destroy();
});

test('get returns null for unknown', () => {
  const mgr = new SessionManager();
  assert.strictEqual(mgr.get('nonexistent'), null);
  mgr.destroy();
});

test('list sessions', () => {
  const mgr = new SessionManager();
  mgr.create({ daemonId: 'd1', user: 'alice' });
  mgr.create({ daemonId: 'd2', user: 'bob' });

  const all = mgr.list();
  assert.strictEqual(all.length, 2);

  const filtered = mgr.list({ user: 'alice' });
  assert.strictEqual(filtered.length, 1);
  assert.strictEqual(filtered[0].user, 'alice');

  mgr.destroy();
});

test('recordActivity updates lastActivity', () => {
  const mgr = new SessionManager();
  const session = mgr.create({ daemonId: 'd1' });
  const before = session.lastActivity;

  mgr.recordActivity(session.id, { command: 'ls -la' });

  assert.ok(session.lastActivity >= before);
  assert.strictEqual(session.history.length, 1);
  assert.strictEqual(session.history[0].command, 'ls -la');

  mgr.destroy();
});

test('recordActivity buffers output', () => {
  const mgr = new SessionManager();
  const session = mgr.create({ daemonId: 'd1', maxOutputBuffer: 5 });

  for (let i = 0; i < 10; i++) {
    mgr.recordActivity(session.id, { output: `line ${i}`, type: 'stdout' });
  }

  // Buffer should be trimmed to maxOutputBuffer
  assert.strictEqual(session.output.length, 5);
  assert.ok(session.output[0].data.includes('line 5')); // Oldest trimmed

  mgr.destroy();
});

test('getOutputBuffer returns output since timestamp', () => {
  const mgr = new SessionManager();
  const session = mgr.create({ daemonId: 'd1' });

  mgr.recordActivity(session.id, { output: 'first' });
  const since = Date.now() - 1; // Subtract 1ms to avoid same-ms issue
  mgr.recordActivity(session.id, { output: 'second' });

  const buffer = mgr.getOutputBuffer(session.id, since);
  assert.ok(buffer.length >= 1);
  assert.ok(buffer.some(b => b.data.includes('second')));

  mgr.destroy();
});

test('close session changes status', () => {
  const mgr = new SessionManager();
  const session = mgr.create({ daemonId: 'd1' });

  mgr.close(session.id);
  assert.strictEqual(session.status, 'closed');
  assert.ok(session.closedAt);

  mgr.destroy();
});

test('attach reactivates session', () => {
  const mgr = new SessionManager();
  const session = mgr.create({ daemonId: 'd1' });

  mgr.close(session.id);
  assert.strictEqual(session.status, 'closed');

  mgr.attach(session.id);
  assert.strictEqual(session.status, 'active');

  mgr.destroy();
});

test('getStats returns correct counts', () => {
  const mgr = new SessionManager();
  mgr.create({ daemonId: 'd1' });
  const s2 = mgr.create({ daemonId: 'd2' });
  mgr.close(s2.id);

  const stats = mgr.getStats();
  assert.strictEqual(stats.total, 2);
  assert.strictEqual(stats.active, 1);
  assert.strictEqual(stats.closed, 1);

  mgr.destroy();
});

test('list with daemonId filter', () => {
  const mgr = new SessionManager();
  mgr.create({ daemonId: 'd1' });
  mgr.create({ daemonId: 'd1' });
  mgr.create({ daemonId: 'd2' });

  const d1Sessions = mgr.list({ daemonId: 'd1' });
  assert.strictEqual(d1Sessions.length, 2);

  mgr.destroy();
});

test('custom session id', () => {
  const mgr = new SessionManager();
  const session = mgr.create({ id: 'my-custom-id', daemonId: 'd1' });

  assert.strictEqual(session.id, 'my-custom-id');
  assert.ok(mgr.get('my-custom-id'));

  mgr.destroy();
});

console.log(`\nSession Manager: ${passed} passed, ${failed} failed\n`);
module.exports = { passed, failed };

setTimeout(() => process.exit(0), 1000);

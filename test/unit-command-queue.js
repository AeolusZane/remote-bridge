/**
 * Unit Tests - Command Queue
 */

const assert = require('assert');
const { CommandQueue } = require('../server/modules/command-queue');

let passed = 0;
let failed = 0;

function test(name, fn) {
  if (fn.constructor.name === 'AsyncFunction') {
    return fn().then(() => {
      console.log(`  ✓ ${name}`);
      passed++;
    }).catch(e => {
      console.log(`  ✗ ${name}: ${e.message}`);
      failed++;
    });
  }
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (e) {
    console.log(`  ✗ ${name}: ${e.message}`);
    failed++;
  }
}

console.log('\n=== Command Queue Unit Tests ===\n');

(async () => {

  await test('enqueue creates pending command', () => {
    const queue = new CommandQueue({ defaultTimeout: 5000 });
    const promise = queue.enqueue('echo hello', { id: 'cmd-1' });

    assert.strictEqual(queue.pendingCount, 1);

    // Resolve it
    queue.resolve('cmd-1', { stdout: 'hello\n', stderr: '', exitCode: 0, duration: 50 });
    queue.destroy();
    return promise;
  });

  await test('resolve returns result', async () => {
    const queue = new CommandQueue({ defaultTimeout: 5000 });
    const promise = queue.enqueue('ls', { id: 'cmd-2' });

    queue.resolve('cmd-2', { stdout: 'file1\nfile2\n', stderr: '', exitCode: 0, duration: 100 });

    const result = await promise;
    assert.strictEqual(result.exitCode, 0);
    assert.strictEqual(result.stdout, 'file1\nfile2\n');
    assert.strictEqual(result.duration, 100);

    queue.destroy();
  });

  await test('reject throws error', async () => {
    const queue = new CommandQueue({ defaultTimeout: 5000 });
    const promise = queue.enqueue('bad-cmd', { id: 'cmd-3' });

    queue.reject('cmd-3', new Error('Command not found'));

    try {
      await promise;
      assert.fail('Should have thrown');
    } catch (e) {
      assert.ok(e.message.includes('Command not found'));
    }

    queue.destroy();
  });

  await test('getDaemonMessage returns correct payload', () => {
    const queue = new CommandQueue({ defaultTimeout: 5000 });
    const p = queue.enqueue('df -h', { id: 'cmd-4', cwd: '/tmp', timeout: 10000 });
    p.catch(() => {}); // Prevent unhandled rejection

    const msg = queue.getDaemonMessage('cmd-4');
    assert.strictEqual(msg.type, 'command');
    assert.strictEqual(msg.id, 'cmd-4');
    assert.strictEqual(msg.command, 'df -h');
    assert.strictEqual(msg.cwd, '/tmp');
    assert.strictEqual(msg.timeout, 10000);

    queue.reject('cmd-4', new Error('cleanup'));
    queue.destroy();
  });

  await test('rejectAll clears all pending', async () => {
    const queue = new CommandQueue({ defaultTimeout: 5000 });
    const p1 = queue.enqueue('cmd-a', { id: 'a' }).catch(() => {});
    const p2 = queue.enqueue('cmd-b', { id: 'b' }).catch(() => {});

    assert.strictEqual(queue.pendingCount, 2);

    queue.rejectAll('Server shutdown');
    assert.strictEqual(queue.pendingCount, 0);

    await Promise.all([p1, p2]);
    queue.destroy();
  });

  await test('offline queue stores and drains', () => {
    const queue = new CommandQueue();

    queue.queueOffline({ command: 'echo 1', id: 'q1' });
    queue.queueOffline({ command: 'echo 2', id: 'q2' });

    assert.strictEqual(queue.offlineCount, 2);

    const drained = queue.drainOfflineQueue();
    assert.strictEqual(drained.length, 2);
    assert.strictEqual(drained[0].command, 'echo 1');
    assert.strictEqual(queue.offlineCount, 0);

    queue.destroy();
  });

  await test('offline queue respects max size', () => {
    const queue = new CommandQueue({ maxQueueSize: 3 });

    queue.queueOffline({ command: 'cmd1' });
    queue.queueOffline({ command: 'cmd2' });
    queue.queueOffline({ command: 'cmd3' });
    queue.queueOffline({ command: 'cmd4' }); // Should drop oldest

    assert.strictEqual(queue.offlineCount, 3);
    const drained = queue.drainOfflineQueue();
    assert.strictEqual(drained[0].command, 'cmd2'); // cmd1 was dropped

    queue.destroy();
  });

  await test('resolve returns false for unknown id', () => {
    const queue = new CommandQueue();
    const result = queue.resolve('nonexistent', { stdout: '', stderr: '', exitCode: 0 });
    assert.strictEqual(result, false);
    queue.destroy();
  });

  await test('handleStream calls stream handler', () => {
    const queue = new CommandQueue({ defaultTimeout: 5000 });
    const chunks = [];

    const p = queue.enqueue('long-cmd', {
      id: 's1',
      streamHandlers: {
        stdout: (data) => chunks.push(data),
      },
    });
    p.catch(() => {}); // Prevent unhandled rejection

    queue.handleStream('s1', 'stdout', 'chunk1');
    queue.handleStream('s1', 'stdout', 'chunk2');

    assert.strictEqual(chunks.length, 2);
    assert.strictEqual(chunks[0], 'chunk1');
    assert.strictEqual(chunks[1], 'chunk2');

    queue.reject('s1', new Error('cleanup'));
    queue.destroy();
  });

  console.log(`\nCommand Queue: ${passed} passed, ${failed} failed\n`);
})();

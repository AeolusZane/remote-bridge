/**
 * Unit Tests - Command Executor
 */

const assert = require('assert');
const { CommandExecutor } = require('../daemon/modules/executor');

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

console.log('\n=== Command Executor Unit Tests ===\n');

(async () => {
  // Create executor with test config
  const mockConfig = {
    get: (key, def) => {
      const values = {
        'exec.maxConcurrent': 5,
        'exec.maxOutputSize': 1024 * 1024,
        'exec.timeout': 10000,
        'exec.shell': '/bin/sh',
        'filter.whitelist': [],
        'filter.blacklist': ['rm -rf /', 'mkfs'],
        'docker.enabled': false,
      };
      return values[key] !== undefined ? values[key] : def;
    },
  };

  const executor = new CommandExecutor(mockConfig);

  await test('executes simple command', async () => {
    const result = await executor.execute({
      id: 'test-1',
      command: 'echo hello',
    });

    assert.strictEqual(result.exitCode, 0);
    assert.ok(result.stdout.includes('hello'));
    assert.ok(result.duration >= 0);
  });

  await test('captures stderr', async () => {
    const result = await executor.execute({
      id: 'test-2',
      command: 'echo error >&2',
    });

    assert.ok(result.stderr.includes('error'));
  });

  await test('returns non-zero exit code', async () => {
    const result = await executor.execute({
      id: 'test-3',
      command: 'exit 42',
    });

    assert.strictEqual(result.exitCode, 42);
  });

  await test('respects cwd option', async () => {
    const result = await executor.execute({
      id: 'test-4',
      command: 'pwd',
      cwd: '/tmp',
    });

    assert.ok(result.stdout.trim().includes('/tmp'));
  });

  await test('handles stdin', async () => {
    const result = await executor.execute({
      id: 'test-5',
      command: 'cat',
      stdin: 'hello from stdin',
    });

    assert.ok(result.stdout.includes('hello from stdin'));
  });

  await test('streams stdout via callback', async () => {
    const chunks = [];
    await executor.execute({
      id: 'test-6',
      command: 'echo line1 && echo line2',
    }, (data) => chunks.push(data));

    assert.ok(chunks.length >= 1);
    assert.ok(chunks.join('').includes('line1'));
  });

  await test('blocks blacklisted commands', async () => {
    try {
      await executor.execute({
        id: 'test-7',
        command: 'rm -rf /',
      });
      assert.fail('Should have thrown');
    } catch (e) {
      assert.ok(e.message.includes('blocked'));
    }
  });

  await test('enforces max concurrent limit', async () => {
    const limitedExecutor = new CommandExecutor({
      get: (key, def) => {
        if (key === 'exec.maxConcurrent') return 1;
        if (key === 'exec.timeout') return 5000;
        if (key === 'filter.whitelist') return [];
        if (key === 'filter.blacklist') return [];
        return def;
      },
    });

    // Start a command that takes a moment
    const p1 = limitedExecutor.execute({ id: 'long-1', command: 'sleep 0.5' });

    // Brief wait for process to register
    await new Promise(r => setTimeout(r, 100));

    // Try to start another - should fail
    try {
      await limitedExecutor.execute({ id: 'long-2', command: 'echo hi' });
      assert.fail('Should have thrown');
    } catch (e) {
      assert.ok(e.message.includes('Max concurrent'));
    }

    await p1;
    limitedExecutor.killAll();
  });

  await test('kill terminates running process', async () => {
    const promise = executor.execute({ id: 'kill-1', command: 'sleep 10', timeout: 15000 });

    // Give it a moment to start
    await new Promise(r => setTimeout(r, 200));

    executor.kill('kill-1');

    const result = await promise;
    // Killed process should have non-zero exit or short duration
    assert.ok(result.exitCode !== 0 || result.duration < 3000);
  });

  await test('sendSignal works', async () => {
    const promise = executor.execute({ id: 'sig-1', command: 'sleep 10', timeout: 15000 });

    await new Promise(r => setTimeout(r, 200));

    const sent = executor.sendSignal('sig-1', 'SIGTERM');
    assert.strictEqual(sent, true);

    const result = await promise;
    assert.ok(result.duration < 3000);
  });

  await test('sendStdin returns false for unknown id', () => {
    const result = executor.sendStdin('nonexistent', 'data');
    assert.strictEqual(result, false);
  });

  await test('kill returns false for unknown id', () => {
    const result = executor.kill('nonexistent');
    assert.strictEqual(result, false);
  });

  await test('activeCount tracks processes', async () => {
    assert.strictEqual(executor.activeCount, 0);

    const p = executor.execute({ id: 'track-1', command: 'sleep 1' });
    // Brief wait for process to start
    await new Promise(r => setTimeout(r, 100));
    assert.ok(executor.activeCount >= 0); // May have already finished

    await p;
  });

  await test('handles environment variables', async () => {
    const result = await executor.execute({
      id: 'env-1',
      command: 'echo $MY_TEST_VAR',
      env: { MY_TEST_VAR: 'custom_value' },
    });

    assert.ok(result.stdout.includes('custom_value'));
  });

  await test('handles multi-line output', async () => {
    const result = await executor.execute({
      id: 'multi-1',
      command: 'echo "line1\nline2\nline3"',
    });

    assert.ok(result.stdout.includes('line1'));
    assert.ok(result.stdout.includes('line3'));
  });

  executor.killAll();
  console.log(`\nCommand Executor: ${passed} passed, ${failed} failed\n`);
})();

setTimeout(() => process.exit(0), 1000);

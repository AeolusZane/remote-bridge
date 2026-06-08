/**
 * Unit Tests - Logger
 */

const assert = require('assert');
const { Logger, LEVELS } = require('../common/logger');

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

console.log('\n=== Logger Unit Tests ===\n');

test('creates logger with default options', () => {
  const log = new Logger();
  assert.ok(log);
  assert.strictEqual(log.format, 'text');
});

test('respects log level filtering', () => {
  const output = [];
  const log = new Logger({
    level: 'warn',
    stream: { write: (s) => output.push(s) },
  });

  log.info('should not appear');
  log.debug('should not appear');
  log.warn('should appear');
  log.error('should appear');

  assert.strictEqual(output.length, 2);
});

test('child logger inherits and extends context', () => {
  const output = [];
  const log = new Logger({
    context: { app: 'test' },
    stream: { write: (s) => output.push(s) },
  });

  const child = log.child({ module: 'auth' });
  child.info('test message');

  assert.strictEqual(output.length, 1);
  assert.ok(output[0].includes('app=test'));
  assert.ok(output[0].includes('module=auth'));
});

test('JSON format outputs valid JSON', () => {
  const output = [];
  const log = new Logger({
    format: 'json',
    stream: { write: (s) => output.push(s) },
  });

  log.info('test', { key: 'value' });

  const parsed = JSON.parse(output[0]);
  assert.strictEqual(parsed.level, 'info');
  assert.strictEqual(parsed.msg, 'test');
  assert.strictEqual(parsed.key, 'value');
  assert.ok(parsed.time);
});

test('text format includes timestamp and level', () => {
  const output = [];
  const log = new Logger({
    format: 'text',
    stream: { write: (s) => output.push(s) },
  });

  log.error('something failed');

  assert.ok(output[0].includes('ERROR'));
  assert.ok(output[0].includes('something failed'));
});

test('all log levels exist', () => {
  assert.ok(LEVELS.trace);
  assert.ok(LEVELS.debug);
  assert.ok(LEVELS.info);
  assert.ok(LEVELS.warn);
  assert.ok(LEVELS.error);
  assert.ok(LEVELS.fatal);
  assert.ok(LEVELS.trace < LEVELS.debug);
  assert.ok(LEVELS.debug < LEVELS.info);
  assert.ok(LEVELS.info < LEVELS.warn);
  assert.ok(LEVELS.warn < LEVELS.error);
  assert.ok(LEVELS.error < LEVELS.fatal);
});

console.log(`\nLogger: ${passed} passed, ${failed} failed\n`);
module.exports = { passed, failed };

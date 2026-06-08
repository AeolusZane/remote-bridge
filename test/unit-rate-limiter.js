/**
 * Unit Tests - Rate Limiter
 */

const assert = require('assert');
const { RateLimiter } = require('../server/modules/rate-limiter');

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

console.log('\n=== Rate Limiter Unit Tests ===\n');

test('allows requests within limit', () => {
  const limiter = new RateLimiter({ windowMs: 60000, maxRequests: 10 });

  for (let i = 0; i < 10; i++) {
    const result = limiter.check('user1');
    assert.strictEqual(result.allowed, true);
    assert.strictEqual(result.remaining, 10 - i - 1);
  }

  limiter.destroy();
});

test('blocks requests exceeding limit', () => {
  const limiter = new RateLimiter({ windowMs: 60000, maxRequests: 3 });

  limiter.check('user2');
  limiter.check('user2');
  limiter.check('user2');

  const result = limiter.check('user2');
  assert.strictEqual(result.allowed, false);
  assert.strictEqual(result.remaining, 0);
  assert.ok(result.resetAt > Date.now());

  limiter.destroy();
});

test('separate keys have separate buckets', () => {
  const limiter = new RateLimiter({ windowMs: 60000, maxRequests: 2 });

  limiter.check('userA');
  limiter.check('userA');
  const blocked = limiter.check('userA');
  assert.strictEqual(blocked.allowed, false);

  // Different key should still be allowed
  const allowed = limiter.check('userB');
  assert.strictEqual(allowed.allowed, true);

  limiter.destroy();
});

test('resetAt is in the future', () => {
  const limiter = new RateLimiter({ windowMs: 5000, maxRequests: 1 });

  const result = limiter.check('user3');
  assert.ok(result.resetAt > Date.now());
  assert.ok(result.resetAt <= Date.now() + 6000);

  limiter.destroy();
});

test('destroy clears all state', () => {
  const limiter = new RateLimiter({ windowMs: 60000, maxRequests: 1 });

  limiter.check('user4');
  limiter.destroy();

  // After destroy, new check should work (fresh bucket)
  const result = limiter.check('user4');
  assert.strictEqual(result.allowed, true);

  limiter.destroy();
});

console.log(`\nRate Limiter: ${passed} passed, ${failed} failed\n`);
module.exports = { passed, failed };

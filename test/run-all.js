/**
 * Test Runner - Runs all unit tests and reports summary
 */

const path = require('path');

const testFiles = [
  'unit-logger.js',
  'unit-config.js',
  'unit-rate-limiter.js',
  'unit-daemon-registry.js',
  'unit-session-manager.js',
  'unit-file-transfer.js',
  'unit-executor.js',
];

let totalPassed = 0;
let totalFailed = 0;

console.log('\n╔══════════════════════════════════════════════════╗');
console.log('║     Remote Bridge - Test Suite                   ║');
console.log('╚══════════════════════════════════════════════════╝');

async function runAll() {
  for (const file of testFiles) {
    try {
      const result = require(path.join(__dirname, file));
      if (result && typeof result.passed === 'number') {
        totalPassed += result.passed;
        totalFailed += result.failed;
      }
    } catch (e) {
      console.log(`\n  ✗ Failed to load ${file}: ${e.message}\n`);
      totalFailed++;
    }
  }

  // Wait for async tests to complete
  await new Promise(r => setTimeout(r, 3000));

  console.log('\n╔══════════════════════════════════════════════════╗');
  console.log(`║  Total: ${totalPassed} passed, ${totalFailed} failed${' '.repeat(Math.max(0, 30 - String(totalPassed).length - String(totalFailed).length))}║`);
  console.log('╚══════════════════════════════════════════════════╝\n');

  if (totalFailed > 0) {
    process.exit(1);
  }
}

runAll();

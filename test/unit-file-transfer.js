/**
 * Unit Tests - File Transfer
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { FileTransfer } = require('../daemon/modules/file-transfer');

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

console.log('\n=== File Transfer Unit Tests ===\n');

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-ft-test-'));
  const uploadDir = path.join(tmpDir, 'uploads');
  const downloadDir = path.join(tmpDir, 'downloads');

  const mockConfig = {
    get: (key, def) => {
      const values = {
        'file.maxSize': 10 * 1024 * 1024,
        'file.chunkSize': 1024,
        'file.downloadDir': downloadDir,
        'file.uploadDir': uploadDir,
      };
      return values[key] !== undefined ? values[key] : def;
    },
  };

  const ft = new FileTransfer(mockConfig);

  await test('receiveFile writes file to disk', async () => {
    const content = 'Hello, Remote Bridge!';
    const data = Buffer.from(content).toString('base64');

    const result = await ft.receiveFile({
      id: 'ft-1',
      filename: 'test.txt',
      size: content.length,
      path: downloadDir,
      data,
    });

    assert.strictEqual(result.success, true);
    assert.ok(fs.existsSync(result.path));
    assert.strictEqual(fs.readFileSync(result.path, 'utf-8'), content);
  });

  await test('receiveFile creates directories', async () => {
    const nestedDir = path.join(downloadDir, 'nested', 'deep');
    const content = 'nested file';
    const data = Buffer.from(content).toString('base64');

    const result = await ft.receiveFile({
      id: 'ft-2',
      filename: 'deep.txt',
      size: content.length,
      path: nestedDir,
      data,
    });

    assert.strictEqual(result.success, true);
    assert.ok(fs.existsSync(result.path));
  });

  await test('receiveFile handles chunked transfer', async () => {
    const content = 'A'.repeat(3000);
    const chunkSize = 1024;
    const totalChunks = Math.ceil(content.length / chunkSize);

    for (let i = 0; i < totalChunks; i++) {
      const start = i * chunkSize;
      const end = Math.min(start + chunkSize, content.length);
      const chunk = Buffer.from(content.slice(start, end)).toString('base64');

      const result = await ft.receiveFile({
        id: 'ft-chunked',
        filename: 'chunked.bin',
        size: content.length,
        path: downloadDir,
        totalChunks,
        chunkIndex: i,
        chunk,
      });

      if (i < totalChunks - 1) {
        assert.strictEqual(result.success, true);
        assert.strictEqual(result.receivedChunks, i + 1);
      } else {
        assert.strictEqual(result.success, true);
        assert.ok(result.path);
        assert.strictEqual(fs.readFileSync(result.path, 'utf-8'), content);
      }
    }
  });

  await test('prepareFile reads file for download', async () => {
    const testFile = path.join(tmpDir, 'download-test.txt');
    fs.writeFileSync(testFile, 'download me');

    const result = await ft.prepareFile({
      id: 'dl-1',
      path: testFile,
    });

    assert.strictEqual(result.type, 'file_download_response');
    assert.strictEqual(result.id, 'dl-1');
    assert.ok(result.size > 0);
    assert.ok(result.data); // base64 encoded

    const decoded = Buffer.from(result.data, 'base64').toString('utf-8');
    assert.strictEqual(decoded, 'download me');
  });

  await test('prepareFile returns error for missing file', async () => {
    const result = await ft.prepareFile({
      id: 'dl-2',
      path: '/nonexistent/file.txt',
    });

    assert.ok(result.error);
    assert.ok(result.error.includes('not found'));
  });

  await test('listDirectory returns file entries', async () => {
    // Create some test files
    fs.writeFileSync(path.join(tmpDir, 'file1.txt'), 'content1');
    fs.writeFileSync(path.join(tmpDir, 'file2.txt'), 'content2');

    const entries = ft.listDirectory(tmpDir);
    assert.ok(entries.length >= 2);

    const file1 = entries.find(e => e.name === 'file1.txt');
    assert.ok(file1);
    assert.strictEqual(file1.isDirectory, false);
    assert.ok(file1.size > 0);
    assert.ok(file1.modified);
  });

  await test('listDirectory throws for missing dir', () => {
    assert.throws(() => {
      ft.listDirectory('/nonexistent/dir');
    }, /not found/);
  });

  await test('checksum computes sha256', async () => {
    const testFile = path.join(tmpDir, 'checksum-test.txt');
    fs.writeFileSync(testFile, 'checksum content');

    const hash = ft.checksum(testFile, 'sha256');
    assert.ok(hash);
    assert.strictEqual(hash.length, 64); // SHA256 hex length

    // Same content should produce same hash
    const hash2 = ft.checksum(testFile, 'sha256');
    assert.strictEqual(hash, hash2);
  });

  await test('checksum throws for missing file', () => {
    assert.throws(() => {
      ft.checksum('/nonexistent/file');
    }, /not found/);
  });

  // Cleanup
  ft.destroy();
  fs.rmSync(tmpDir, { recursive: true, force: true });

  console.log(`\nFile Transfer: ${passed} passed, ${failed} failed\n`);
})();

setTimeout(() => process.exit(0), 1000);

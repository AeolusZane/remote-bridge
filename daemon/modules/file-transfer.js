/**
 * File Transfer Module
 * Handles bidirectional file transfer between server and daemon
 * Supports chunked transfer for large files with resume capability
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Logger } = require('../../common/logger');

const log = new Logger({ context: { module: 'file-transfer' } });

class FileTransfer {
  constructor(config) {
    this.maxFileSize = config.get('file.maxSize', 100 * 1024 * 1024);
    this.chunkSize = config.get('file.chunkSize', 64 * 1024);
    this.downloadDir = config.get('file.downloadDir', './downloads');
    this.uploadDir = config.get('file.uploadDir', './uploads');

    // Ensure directories exist
    for (const dir of [this.downloadDir, this.uploadDir]) {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    }

    // Active transfers
    this.transfers = new Map();  // transferId -> TransferState
  }

  /**
   * Handle incoming file upload from server
   * (Server is sending a file to this daemon)
   */
  async receiveFile(msg) {
    const { id, filename, size, path: targetPath, data, chunk, totalChunks, chunkIndex } = msg;

    // Single chunk transfer (small files)
    if (data) {
      const buffer = Buffer.from(data, 'base64');
      const destPath = path.resolve(targetPath || this.downloadDir, filename);
      const destDir = path.dirname(destPath);
      if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });

      fs.writeFileSync(destPath, buffer);
      log.info(`File received: ${filename} (${buffer.length} bytes) -> ${destPath}`);
      return { success: true, path: destPath, size: buffer.length };
    }

    // Chunked transfer (large files)
    if (totalChunks) {
      let transfer = this.transfers.get(id);
      if (!transfer) {
        transfer = {
          id,
          filename,
          totalSize: size,
          totalChunks,
          receivedChunks: 0,
          chunks: new Array(totalChunks),
          destPath: path.resolve(targetPath || this.downloadDir, filename),
        };
        this.transfers.set(id, transfer);
      }

      transfer.chunks[chunkIndex] = Buffer.from(chunk, 'base64');
      transfer.receivedChunks++;

      if (transfer.receivedChunks === transfer.totalChunks) {
        // All chunks received, assemble file
        const destDir = path.dirname(transfer.destPath);
        if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });

        const buffer = Buffer.concat(transfer.chunks);
        fs.writeFileSync(transfer.destPath, buffer);
        this.transfers.delete(id);

        log.info(`File assembled: ${filename} (${buffer.length} bytes) -> ${transfer.destPath}`);
        return { success: true, path: transfer.destPath, size: buffer.length };
      }

      return { success: true, receivedChunks: transfer.receivedChunks, totalChunks: transfer.totalChunks };
    }

    throw new Error('Invalid file transfer message');
  }

  /**
   * Prepare file for download (send to server)
   * (Server requested a file from this daemon)
   */
  async prepareFile(msg) {
    const { id, path: filePath } = msg;
    const absPath = path.resolve(filePath);

    if (!fs.existsSync(absPath)) {
      return { id, error: `File not found: ${filePath}` };
    }

    const stat = fs.statSync(absPath);
    if (stat.size > this.maxFileSize) {
      return { id, error: `File too large: ${stat.size} bytes (max: ${this.maxFileSize})` };
    }

    // For small files, send directly
    if (stat.size <= this.chunkSize * 4) {
      const data = fs.readFileSync(absPath).toString('base64');
      log.info(`File prepared for download: ${filePath} (${stat.size} bytes)`);
      return {
        type: 'file_download_response',
        id,
        filename: path.basename(absPath),
        size: stat.size,
        data,
      };
    }

    // For large files, return chunk info
    const totalChunks = Math.ceil(stat.size / this.chunkSize);
    const fileData = fs.readFileSync(absPath);

    return {
      type: 'file_download_response',
      id,
      filename: path.basename(absPath),
      size: stat.size,
      totalChunks,
      getChunk: (index) => {
        const start = index * this.chunkSize;
        const end = Math.min(start + this.chunkSize, fileData.length);
        return fileData.slice(start, end).toString('base64');
      },
    };
  }

  /**
   * List files in a directory
   */
  listDirectory(dirPath) {
    const absPath = path.resolve(dirPath || '.');
    if (!fs.existsSync(absPath)) {
      throw new Error(`Directory not found: ${dirPath}`);
    }

    const entries = fs.readdirSync(absPath, { withFileTypes: true });
    return entries.map(entry => {
      const fullPath = path.join(absPath, entry.name);
      try {
        const stat = fs.statSync(fullPath);
        return {
          name: entry.name,
          path: fullPath,
          isDirectory: entry.isDirectory(),
          size: stat.size,
          modified: stat.mtime.toISOString(),
        };
      } catch (e) {
        return { name: entry.name, path: fullPath, isDirectory: entry.isDirectory(), error: e.message };
      }
    });
  }

  /**
   * Compute file checksum
   */
  checksum(filePath, algorithm = 'sha256') {
    const absPath = path.resolve(filePath);
    if (!fs.existsSync(absPath)) throw new Error(`File not found: ${filePath}`);

    const hash = crypto.createHash(algorithm);
    hash.update(fs.readFileSync(absPath));
    return hash.digest('hex');
  }

  destroy() {
    this.transfers.clear();
  }
}

module.exports = { FileTransfer };

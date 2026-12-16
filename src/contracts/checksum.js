const fs = require('fs');
const crypto = require('crypto');

/**
 * Checksums determinísticos (Agent-First): JSON canônico (chaves ordenadas) em SHA-256
 * e hash de arquivos em streaming para manifestos de artefatos.
 */

function stableStringify(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const keys = Object.keys(value)
    .filter(k => value[k] !== undefined)
    .sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function computeBlueprintChecksum(blueprint) {
  return sha256Hex(stableStringify(blueprint || {}));
}

function computeJsonChecksum(obj) {
  return sha256Hex(stableStringify(obj || {}));
}

function sha256Buffer(buf) {
  if (!buf) return null;
  return sha256Hex(buf);
}

function sha256File(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const hash = crypto.createHash('sha256');
    const fd = fs.openSync(filePath, 'r');
    try {
      const chunk = Buffer.allocUnsafe(1024 * 1024);
      let bytesRead = 0;
      while ((bytesRead = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
        hash.update(bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead));
      }
    } finally {
      fs.closeSync(fd);
    }
    return hash.digest('hex');
  } catch {
    return null;
  }
}

function normalizeChecksumInput(value) {
  if (!value) return null;
  const s = String(value).trim().toLowerCase();
  const m = s.match(/^(?:sha256:)?([a-f0-9]{64})$/);
  return m ? m[1] : s;
}

module.exports = {
  stableStringify,
  sha256Hex,
  sha256Buffer,
  sha256File,
  computeBlueprintChecksum,
  computeJsonChecksum,
  normalizeChecksumInput
};

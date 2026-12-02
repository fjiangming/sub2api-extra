'use strict';

const PART_BYTES = 8 * 1024 ** 2;

function replayIncrementBytes(uploadedBytes) {
  // Leave malformed checkpoints eligible for the existing validator instead
  // of hiding them behind an unreachable coalescing threshold.
  if (!Number.isSafeInteger(uploadedBytes) || uploadedBytes < 0) return PART_BYTES;
  // A cold resume verifies the entire confirmed prefix. Amortize that work
  // over new data, without changing multipart size or sealing an open file.
  return Math.max(PART_BYTES, Math.min(1024 ** 3, Math.ceil(uploadedBytes / 8 / PART_BYTES) * PART_BYTES));
}

function validCheckpoint(file, parts) {
  if (!Number.isSafeInteger(file.bytes) || file.bytes < 1 || !Array.isArray(parts) ||
    (parts.length && !file.upload_id) || parts.length !== (file.uploaded_parts ?? 0)) return false;
  let bytes = 0;
  for (const [index, part] of parts.entries()) {
    if (part.number !== index + 1 || !Number.isSafeInteger(part.bytes) || part.bytes < 1 || part.bytes > PART_BYTES ||
      typeof part.etag !== 'string' || !part.etag || part.etag.length > 4096 ||
      typeof part.sha256 !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(part.sha256) ||
      bytes + part.bytes > file.bytes || part.bytes !== PART_BYTES && bytes + part.bytes !== file.bytes) return false;
    bytes += part.bytes;
  }
  return bytes === (file.uploaded_bytes ?? 0);
}

module.exports = { PART_BYTES, validCheckpoint, replayIncrementBytes };

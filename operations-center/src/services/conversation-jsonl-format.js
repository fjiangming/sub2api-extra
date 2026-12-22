'use strict';

const crypto = require('node:crypto');
const { isUtf8 } = require('node:buffer');

function dayAt(at, timezone) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

function objectKey(prefix, day, model, at, id) {
  const name = model.normalize('NFKC').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'unknown-model';
  const directory = name === model && !['.', '..'].includes(name) ? name : `${name}-${crypto.createHash('sha256').update(model).digest('hex').slice(0, 16)}`;
  const stamp = new Date(at).toISOString().replace(/[-:.]/g, '');
  return [prefix, day, directory, `${name}-${day}-${stamp}-${id.slice(0, 16)}.jsonl`].filter(Boolean).join('/');
}

// Encode one JSON value in bounded pieces; a JSONL record always ends with one LF.
function* jsonChunks(value) {
  if (typeof value === 'string' && value.length > 16384) {
    yield '"';
    for (let offset = 0; offset < value.length;) {
      let end = Math.min(offset + 16384, value.length);
      if (end < value.length && /[\uD800-\uDBFF]/.test(value[end - 1])) end--;
      yield JSON.stringify(value.slice(offset, end)).slice(1, -1);
      offset = end;
    }
    yield '"';
  } else if (Array.isArray(value)) {
    yield '[';
    for (let index = 0; index < value.length; index++) {
      if (index) yield ',';
      yield* jsonChunks(value[index] ?? null);
    }
    yield ']';
  } else if (value && typeof value === 'object') {
    yield '{'; let first = true;
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined) continue;
      if (!first) yield ',';
      first = false; yield JSON.stringify(key); yield ':'; yield* jsonChunks(item);
    }
    yield '}';
  } else yield JSON.stringify(value);
}

function* jsonlChunks(envelope) { yield* jsonChunks(envelope); yield '\n'; }
function jsonlBytes(envelope) {
  let bytes = 0;
  for (const chunk of jsonlChunks(envelope)) bytes += Buffer.byteLength(chunk);
  return bytes;
}

const EMPTY_V4_BYTES = jsonlBytes({ request_id: '0'.repeat(32), request: '', response: '' });
// The timestamp is validated when a v5 line is planned or written.
const REQUEST_TIME_BYTES = Buffer.byteLength(',"request_time":"1970-01-01T00:00:00.000Z"');
const STATUS_CODE_PREFIX_BYTES = Buffer.byteLength(',"status_code":');
const MAX_SIZE_HINT_INPUT = 16 * 1024 ** 2;
const COUNT_CHUNK = 64 * 1024;

function originalLineBytes(v4Bytes, version, status) {
  if (!Number.isSafeInteger(v4Bytes) || v4Bytes <= 0) return 0;
  if (version === 5) return v4Bytes + REQUEST_TIME_BYTES;
  if (version === 6 && Number.isInteger(status) && status >= 0 && status <= 599) {
    return v4Bytes + REQUEST_TIME_BYTES + STATUS_CODE_PREFIX_BYTES + String(status).length;
  }
  return version === 4 ? v4Bytes : 0;
}

function originalV4JsonlBytes(event, raw) {
  const length = raw.request.length + raw.response.length;
  if (length > MAX_SIZE_HINT_INPUT || raw.frames.length || !['JSON', 'SSE'].includes(event.protocol) ||
    (event.encoding && event.encoding !== 'identity') || !/^[a-f0-9]{32}$/.test(event.request_id) ||
    !isUtf8(raw.request) || !isUtf8(raw.response)) return 0;
  let bytes = EMPTY_V4_BYTES;
  // JSON escapes only ASCII bytes in valid UTF-8. Map each byte to one
  // Latin-1 code unit for counting, even across split UTF-8 sequences.
  for (const body of [raw.request, raw.response]) {
    const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body);
    for (let offset = 0; offset < buffer.length; offset += COUNT_CHUNK) {
      bytes += JSON.stringify(buffer.toString('latin1', offset, offset + COUNT_CHUNK)).length - 2;
    }
  }
  return bytes;
}

module.exports = { dayAt, objectKey, jsonChunks, jsonlChunks, jsonlBytes, originalV4JsonlBytes, originalLineBytes };

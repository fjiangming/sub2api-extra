'use strict';

const { decodeBody } = require('./conversation-redaction');
const { inspectCompletion } = require('./conversation-completion');

// Structural diagnostics, not a buyer acceptance verdict. Never reconstruct or alter model output.
function inspectConversationQuality(raw, metadata = {}, { maxBytes = 8 * 1024 ** 2 } = {}) {
  const result = { parsed: true, parseError: '', turnCountsKnown: false, userTurns: 0, assistantTurns: 0, linkedContext: false,
    thinkingRequested: false, reasoningRequested: false,
    requestThinking: false, requestSignature: false, responseThinking: false, responseSignature: false,
    encryptedReasoning: false, reasoningSummary: false, thinkingWithoutSignature: false };
  let remaining = maxBytes;
  const thinking = new Map();
  function content(parts, side, identity) {
    if (!Array.isArray(parts)) return;
    for (const [index, part] of parts.entries()) {
      if (!part || typeof part !== 'object') continue;
      if (part.type === 'thinking') {
        const text = typeof part.thinking === 'string' && part.thinking.length > 0;
        const signature = typeof part.signature === 'string' && part.signature.length > 0;
        result[side + 'Thinking'] ||= text; result[side + 'Signature'] ||= signature;
        thinking.set(identity + ':' + index, { text, signature });
      }
      if (part.type === 'reasoning') {
        result.encryptedReasoning ||= typeof part.encrypted_content === 'string' && part.encrypted_content.length > 0;
        result.reasoningSummary ||= part.summary?.some(item => typeof item.text === 'string' && item.text.length > 0) || false;
      }
    }
  }
  function request(value, identity) {
    const data = value?.type === 'response.create' ? value.response || value : value;
    if (!data || typeof data !== 'object') throw new Error('format');
    result.linkedContext ||= Boolean(data.previous_response_id || data.conversation);
    result.thinkingRequested ||= ['enabled', 'adaptive'].includes(data.thinking?.type);
    result.reasoningRequested ||= Boolean(data.reasoning?.effort || data.reasoning_effort);
    result.turnCountsKnown ||= Array.isArray(data.messages) || Array.isArray(data.input) || typeof data.input === 'string';
    const messages = data.messages || (Array.isArray(data.input) ? data.input : typeof data.input === 'string' ? [{ role: 'user', content: data.input }] : []);
    if (!Array.isArray(messages)) throw new Error('format');
    for (const [index, message] of messages.entries()) {
      if (!message || typeof message !== 'object') continue;
      // A user container containing only tool results is not another human turn.
      if (message.role === 'user' && (typeof message.content === 'string' && message.content.length || Array.isArray(message.content) && message.content.some(part => part?.type !== 'tool_result'))) result.userTurns++;
      if (message.role === 'assistant') result.assistantTurns++;
      content(message.content, 'request', identity + ':message:' + index);
    }
    content(data.input, 'request', identity + ':input');
  }
  function response(value, identity) {
    if (!value || typeof value !== 'object') throw new Error('format');
    content(value.content || value.message?.content, 'response', identity + ':content');
    const data = value.response || value;
    content(data.output, 'response', identity + ':output');
    if (value.item) content([value.item], 'response', identity + ':item');
    if (value.type === 'content_block_start' && value.content_block?.type === 'thinking') {
      const block = value.content_block, text = Boolean(block.thinking), signature = Boolean(block.signature);
      result.responseThinking ||= text; result.responseSignature ||= signature;
      thinking.set(identity + ':stream:' + value.index, { text, signature });
    }
    if (value.type === 'content_block_delta') {
      const delta = value.delta || {}, key = identity + ':stream:' + value.index, state = thinking.get(key) || { text: false, signature: false };
      if (delta.type === 'thinking_delta' && delta.thinking) { state.text = true; result.responseThinking = true; }
      if (delta.type === 'signature_delta' && delta.signature) { state.signature = true; result.responseSignature = true; }
      thinking.set(key, state);
    }
    if (/^response\.reasoning_summary_(?:text|part)\./.test(value.type || '')) result.reasoningSummary = true;
    if (/^response\.reasoning_text\./.test(value.type || '') && value.delta) result.responseThinking = true;
    for (const choice of value.choices || []) {
      const message = choice.delta || choice.message || {};
      result.responseThinking ||= Boolean(message.reasoning_content || message.reasoning);
    }
  }
  const read = (bytes, encoding = '') => { const text = decodeBody(bytes, encoding, remaining); remaining -= Buffer.byteLength(text); return text.replace(/^\uFEFF/, ''); };
  function responses(text, identity) {
    if (!text.trim()) return;
    if (/^(?:\s|:[^\r\n]*(?:\r?\n))*?(?:data:|event:)/.test(text)) {
      let parts = [];
      for (const line of text.split(/\r\n|\n|\r/)) {
        if (!line) { if (parts.length) { const body = parts.join('\n'); if (body.trim() !== '[DONE]') response(JSON.parse(body), identity); } parts = []; }
        else if (line === 'data' || line.startsWith('data:')) parts.push(line === 'data' ? '' : line.slice(line.startsWith('data: ') ? 6 : 5));
      }
      if (parts.length) throw new Error('framing');
    } else {
      try { response(JSON.parse(text), identity); }
      catch (error) { if (!(error instanceof SyntaxError)) throw error; for (const line of text.split(/\r?\n/)) if (line.trim()) response(JSON.parse(line), identity); }
    }
  }
  try {
    if (raw.request.length) request(JSON.parse(read(raw.request)), 'request');
    responses(read(raw.response, metadata.encoding), 'response');
    for (const [index, frame] of raw.frames.entries()) {
      if (frame.binary) throw new Error('binary');
      if (frame.direction === 'out') request(JSON.parse(read(frame.body)), 'frame:' + index);
      else responses(read(frame.body), 'websocket');
    }
    result.thinkingWithoutSignature = [...thinking.values()].some(state => state.text && !state.signature);
  } catch (error) {
    result.parsed = false;
    result.parseError = /RESOURCE|MEMORY|ERR_BUFFER_TOO_LARGE/.test(error.code || error.message || '') ? 'resource' :
      error.message === 'binary' ? 'binary' : error.message === 'framing' ? 'incomplete_event' : 'invalid_format';
  }
  result.upstreamStatus = inspectCompletion(raw, metadata, { maxOutputBytes: maxBytes }).upstream_status;
  return result;
}

module.exports = { inspectConversationQuality };

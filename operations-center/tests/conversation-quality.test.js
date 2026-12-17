'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { inspectConversationQuality } = require('../src/services/conversation-quality');
const raw = (request, response) => ({ request: Buffer.from(JSON.stringify(request)), response: Buffer.from(response), frames: [] });

test('diagnostics distinguish human turns from tool results and preserve genuine Anthropic thinking and signatures', () => {
  const source = raw({ messages: [{ role: 'user', content: 'one' }, { role: 'assistant', content: [{ type: 'thinking', thinking: 'private reasoning', signature: 'genuine-signature' }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'result' }] }, { role: 'user', content: 'two' }] },
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"thought"}}\n\nevent: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig"}}\n\n');
  const before = JSON.stringify(source), result = inspectConversationQuality(source);
  assert(result.parsed); assert.equal(result.userTurns, 2); assert.equal(result.assistantTurns, 1);
  assert(result.requestThinking && result.requestSignature && result.responseThinking && result.responseSignature);
  assert.equal(result.thinkingWithoutSignature, false); assert.equal(JSON.stringify(source), before);
});

test('signatures on another thinking block cannot conceal a missing signature', () => {
  const source = raw({ messages: [{ role: 'assistant', content: [{ type: 'thinking', thinking: 'first' }, { type: 'thinking', thinking: 'second', signature: 'sig' }] }] }, '{}');
  assert.equal(inspectConversationQuality(source).thinkingWithoutSignature, true);
});

test('Anthropic start text and a later signature belong to the same stream block', () => {
  const source = raw({}, 'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"initial thought"}}\n\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"signed"}}\n\n');
  const result = inspectConversationQuality(source);
  assert(result.responseThinking && result.responseSignature); assert.equal(result.thinkingWithoutSignature, false);
});

test('offline audit opens SQLite read-only and emits aggregate diagnostics, never conversation text or IDs', async t => {
  const { fixture, event } = require('./conversation-logs-fixture'), { audit } = require('../scripts/conversation-quality-audit.cjs');
  const f = fixture(); t.after(() => f.close()); f.store.ingest(event('audit-secret-id'));
  const before = f.store.db.prepare('SELECT original,masked,fingerprint FROM cl_records').get();
  const result = await audit({ directory: f.directory, limit: 1, delayMs: 0 });
  assert.equal(result.sampled, 1); assert.equal(result.acceptanceRate, null);
  assert(!JSON.stringify(result).includes('alice@example.com')); assert(!JSON.stringify(result).includes('audit-secret-id'));
  assert.deepEqual(f.store.db.prepare('SELECT original,masked,fingerprint FROM cl_records').get(), before);
  const skipped = await audit({ directory: f.directory, limit: 1, maxStoredBytes: 1, delayMs: 0 }); assert.equal(skipped.skipped.tooLarge, 1);
  await assert.rejects(audit({ directory: f.directory, limit: 201 }));
});

test('Responses linked context, encrypted reasoning and summaries are not misreported as plaintext chain of thought', () => {
  const source = raw({ model: 'gpt', previous_response_id: 'resp_previous', input: 'continue' },
    'data: {"type":"response.completed","response":{"object":"response","id":"resp_1","status":"completed","output":[{"type":"reasoning","encrypted_content":"encrypted","summary":[{"type":"summary_text","text":"summary"}]}]}}\n\n');
  const result = inspectConversationQuality(source);
  assert(result.parsed && result.linkedContext && result.encryptedReasoning && result.reasoningSummary);
  assert.equal(result.responseThinking, false); assert.equal(result.userTurns, 1); assert.equal(result.upstreamStatus, 'completed');
});

test('mentions inside user/tool text never count as real thinking; invalid/resource-limited input stays unknown', () => {
  const source = raw({ messages: [{ role: 'user', content: '{"type":"thinking","signature":"fake"}' }] }, '{"object":"chat.completion","choices":[{"index":0,"message":{"content":"reasoning_content"},"finish_reason":"stop"}]}');
  const result = inspectConversationQuality(source); assert(result.parsed); assert.equal(result.responseThinking, false); assert.equal(result.requestSignature, false);
  assert.equal(inspectConversationQuality(source, {}, { maxBytes: 1 }).parsed, false);
  assert.equal(inspectConversationQuality(source, {}, { maxBytes: 1 }).parseError, 'resource');
  assert.equal(inspectConversationQuality({ ...source, request: Buffer.from('{broken') }).parsed, false);
});

test('unknown request structures do not masquerade as short human conversations and request flags remain separate from output', () => {
  assert.equal(inspectConversationQuality(raw({}, '{}')).turnCountsKnown, false);
  const result = inspectConversationQuality(raw({ messages: [{ role: 'user', content: 'hello' }], thinking: { type: 'adaptive' }, reasoning: { effort: 'high' } }, '{}'));
  assert(result.turnCountsKnown && result.thinkingRequested && result.reasoningRequested);
  assert.equal(result.responseThinking, false);
});

test('native Responses, Claude and Gemini structures expose prompts, tools and visible text without conversion', () => {
  const toolOnly = raw({ messages: [{ role: 'user', content: 'find it' }] }, JSON.stringify({ object: 'chat.completion', choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', tool_calls: [{ id: 'call_1', type: 'function' }] } }] }));
  const toolResult = inspectConversationQuality(toolOnly, { protocol: 'JSON' });
  assert(toolResult.toolCallsPresent && toolResult.toolOnlyResponse && toolResult.assistantResponseTurns === 1);
  assert.equal(toolResult.chainIncomplete, false);
  const interrupted = raw({}, 'event: message_start\ndata: {"type":"message_start","message":{"type":"message"}}\n\nevent: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}\n\n');
  assert.equal(inspectConversationQuality(interrupted, { protocol: 'SSE' }).chainIncomplete, true);

  const responses = raw({
    instructions: 'You are a careful assistant',
    tools: [{ type: 'function', name: 'lookup' }],
    input: [{ role: 'user', content: [{ type: 'input_text', text: 'hello' }] }],
    reasoning: { effort: 'high' }
  }, 'data: {"type":"response.output_item.added","item":{"type":"function_call","call_id":"c1","name":"lookup","arguments":"{}"}}\n\ndata: {"type":"response.output_text.delta","delta":"done"}\n\ndata: {"type":"response.completed","response":{"id":"r1","status":"completed","output":[]}}\n\n');
  const responseResult = inspectConversationQuality(responses, { protocol: 'SSE' });
  assert(responseResult.parsed && responseResult.developerPromptPresent && responseResult.toolDefinitionsPresent);
  assert(responseResult.toolCallsPresent && responseResult.assistantTextPresent);
  assert.equal(responseResult.toolOnlyResponse, false); assert.equal(responseResult.chainIncomplete, false);

  const claude = raw({ system: 'system', tools: [{ name: 'lookup' }], messages: [{ role: 'user', content: 'hello' }] },
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t1","name":"lookup","input":{}}}\n\nevent: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"text","text":"final"}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n');
  const claudeResult = inspectConversationQuality(claude, { protocol: 'SSE' });
  assert(claudeResult.parsed && claudeResult.systemPromptPresent && claudeResult.toolDefinitionsPresent);
  assert(claudeResult.toolCallsPresent && claudeResult.assistantTextPresent);

  const gemini = raw({ systemInstruction: { parts: [{ text: 'system' }] }, tools: [{ functionDeclarations: [{ name: 'lookup' }] }],
    contents: [{ role: 'user', parts: [{ text: 'hello' }] }] },
    JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'lookup', args: {} } }, { text: 'final' }] }, finishReason: 'STOP' }] }));
  const geminiResult = inspectConversationQuality(gemini, { protocol: 'JSON' });
  assert(geminiResult.parsed && geminiResult.systemPromptPresent && geminiResult.toolDefinitionsPresent);
  assert(geminiResult.toolCallsPresent && geminiResult.assistantTextPresent);
});

test('real loopback S3 JSONL keeps Claude thinking and signatures byte-for-byte; diagnostics never modify delivery', async t => {
  const { fixture, event } = require('./conversation-logs-fixture'), { s3Receiver } = require('./conversation-s3-fixture');
  const { ConversationPushStore } = require('../src/conversation-push-store'), { ConversationPushService } = require('../src/services/conversation-push-service');
  const crypto = require('node:crypto'), receiver = await s3Receiver(), f = fixture();
  f.store.configure({ ...f.store.policy(), mode: 'original', retention: 0 });
  const push = new ConversationPushStore(f.store).initialize(), service = new ConversationPushService(push);
  t.after(async () => { await service.stop(); await receiver.close(); f.close(); });
  const policy = push.policy(); push.configure({ ...policy, enabled: true, source: 'original', allowPrivateNetwork: true,
    s3: { ...policy.s3, enabled: true, endpoint: receiver.url, bucket: 'quality-test', accessKeyId: 'fictional', secretAccessKey: 'fictional' } });
  const request = '{ "model":"claude-test", "messages":[{"role":"assistant","content":[{"type":"thinking","thinking":"original thought","signature":"original-signature"}]},{"role":"user","content":"continue"}] }';
  const response = 'event: message_start\ndata: {"type":"message_start","message":{"type":"message","role":"assistant"}}\n\nevent: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"real thought"}}\n\nevent: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"real-signature"}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n';
  f.store.ingest(event('quality-delivery', { protocol: 'SSE', request: Buffer.from(request).toString('base64'), response: Buffer.from(response).toString('base64') }));
  const input = { filter: {}, destinations: ['s3'] }, preview = push.preview(input);
  push.enqueue({ ...input, batchId: crypto.randomUUID(), previewToken: preview.previewToken }); await service.jsonl.tick();
  assert.equal(receiver.completed.length, 1);
  const received = JSON.parse(receiver.completed[0].body.toString()); assert.equal(received.request, request); assert.equal(received.response, response);
  const result = inspectConversationQuality({ request: Buffer.from(received.request), response: Buffer.from(received.response), frames: [] });
  assert(result.requestThinking && result.requestSignature && result.responseThinking && result.responseSignature); assert.equal(result.thinkingWithoutSignature, false);
});

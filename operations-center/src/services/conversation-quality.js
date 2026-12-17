'use strict';

const { decodeBody } = require('./conversation-redaction');
const { inspectCompletion } = require('./conversation-completion');

const text = value => typeof value === 'string' && /\S/.test(value);
const list = value => Array.isArray(value) ? value : [];
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const hasText = value => text(value) || list(value?.parts || value).some(item => text(item) || text(item?.text));
function definitions(value) {
  return list(value).some(tool => {
    if (!object(tool)) return false;
    const declarations = tool.functionDeclarations || tool.function_declarations;
    if (declarations) return list(declarations).some(fn => text(fn?.name));
    return text(tool.name) || text(tool.function?.name) || text(tool.type) && tool.type !== 'function' ||
      ['codeExecution','code_execution','googleSearch','google_search','urlContext','url_context','fileSearch','retrieval'].some(key => object(tool[key]));
  });
}

// Only inspect native protocol fields. Values in user text and tool outputs are never parsed as events.
function inspectConversationQuality(raw, metadata = {}, { maxBytes = 8 * 1024 ** 2, onReference } = {}) {
  const result = { parsed: true, parseError: '', turnCountsKnown: false, userTurns: 0, assistantTurns: 0, linkedContext: false,
    protocol: metadata.protocol || 'unknown', systemPromptPresent: false, developerPromptPresent: false,
    toolDefinitionsPresent: false, requestToolCallsPresent: false, toolCallsPresent: false, toolResultsPresent: false,
    assistantTextPresent: false, finalAssistantTextPresent: false, toolOnlyResponse: false, chainIncomplete: false,
    thinkingRequested: false, reasoningRequested: false, encryptedReasoningRequested: false,
    requestThinking: false, requestSignature: false, responseThinking: false, responseSignature: false,
    assistantResponseTurns: 0,
    requestEncryptedReasoning: false, responseEncryptedReasoning: false, encryptedReasoning: false, reasoningSummary: false,
    thinkingWithoutSignature: false, requestThinkingWithoutSignature: false, responseThinkingWithoutSignature: false };
  let remaining = maxBytes, known = false, requests = 0, stream = 0, responseTurnSeen = false, toolStop = false, finalText = false, explicitFinal = false;
  const thinking = new Map(), phases = new Map();
  const reference = (kind, id) => { if (text(id) && id.length <= 512) onReference?.(kind, id); };
  function signature(item, side) {
    const google = item.extra_content?.google;
    const signed = [item.signature, item.thoughtSignature, item.thought_signature, google?.thought_signature, google?.thoughtSignature]
      .some(value => text(value) && value !== 'skip_thought_signature_validator');
    result[side + 'Signature'] ||= signed;
    return signed;
  }
  function claudeThinking(item, side, key) {
    if (thinking.size >= 4096 && !thinking.has(key)) throw new Error('resource');
    const block = thinking.get(key) || { side, text: false, signed: false };
    block.text ||= text(item.thinking);
    block.signed ||= signature(item, side);
    result[side + 'Thinking'] ||= block.text;
    thinking.set(key, block);
  }
  function tool(item, side) {
    if (side === 'request') result.requestToolCallsPresent = true;
    else {
      result.toolCallsPresent = true;
      reference('call', item.call_id || item.id || item.functionCall?.id || item.function_call?.id);
    }
    signature(item, side);
  }
  function visible(value, phase) {
    if (!text(value)) return;
    result.assistantTextPresent = true;
    if (phase !== 'commentary') finalText = true;
    if (phase === 'final_answer') explicitFinal = true;
  }
  function part(item, side, key, phase) {
    if (!object(item)) return;
    const type = item.type || '';
    const call = item.functionCall || item.function_call;
    if (['tool_use','function_call','custom_tool_call','tool_call','server_tool_use','mcp_tool_use'].includes(type) || object(call)) tool(item, side);
    if (side === 'request' && (['tool_result','function_call_output','custom_tool_call_output','tool_result_message'].includes(type) ||
      item.functionResponse || item.function_response || ['tool','function'].includes(item.role))) {
      result.toolResultsPresent = true;
      reference('result', item.tool_use_id || item.tool_call_id || item.call_id || item.functionResponse?.id || item.function_response?.id);
    }
    if (type === 'thinking' || type === 'thinking_delta' || type === 'signature_delta') claudeThinking(item, side, key);
    if (type === 'reasoning') {
      result[side + 'EncryptedReasoning'] ||= text(item.encrypted_content);
      result.reasoningSummary ||= hasText(item.summary);
      result[side + 'Thinking'] ||= hasText(item.content);
      signature(item, side);
    }
    if (item.thought === true) result[side + 'Thinking'] ||= text(item.text);
    if (item.thoughtSignature || item.thought_signature) signature(item, side);
    if (side === 'response' && item.thought !== true && ['','text','output_text','text_delta','output_text_delta'].includes(type)) {
      visible(item.text || item.delta, phase);
    }
  }
  function message(value, side, key) {
    if (!object(value)) return;
    const parts = value.content || value.parts;
    if (side === 'response' && text(parts)) visible(parts, value.phase);
    for (const [i,item] of list(parts).entries()) part(item, side, key + ':' + i, value.phase);
    for (const call of list(value.tool_calls)) if (object(call) && (call.id || call.function || call.extra_content || call.type)) tool(call, side);
    if (object(value.function_call)) tool(value.function_call, side);
    result[side + 'Thinking'] ||= text(value.reasoning_content) || text(value.reasoning);
  }
  function request(value) {
    const data = value?.type === 'response.create' ? value.response || value : value?.request || value;
    if (!object(data)) throw new Error('format');
    requests++;
    reference('previous', data.previous_response_id);
    result.linkedContext ||= text(data.previous_response_id) || text(data.conversation) || text(data.conversation?.id);
    result.thinkingRequested ||= ['enabled','adaptive'].includes(data.thinking?.type);
    const effort = data.reasoning?.effort || data.reasoning_effort;
    result.reasoningRequested ||= text(effort) && !['none','disabled'].includes(effort);
    result.encryptedReasoningRequested ||= list(data.include).includes('reasoning.encrypted_content');
    result.systemPromptPresent ||= hasText(data.system) || hasText(data.systemInstruction) || hasText(data.system_instruction);
    result.developerPromptPresent ||= hasText(data.instructions);
    result.toolDefinitionsPresent ||= definitions(data.tools) || definitions(data.functions);
    if (text(data.input)) { known = true; result.userTurns++; }
    const messages = data.messages || data.contents || data.input;
    for (const [i,entry] of list(messages).entries()) {
      if (!object(entry)) continue;
      if (['item_reference','compaction'].includes(entry.type)) result.linkedContext = true;
      const parts = entry.content || entry.parts;
      const role = entry.role || (data.contents && entry.parts ? 'user' : '');
      if (role === 'system' || role === 'developer') {
        if (hasText(parts)) result[role + 'PromptPresent'] = true;
        continue;
      }
      if (role === 'user' && (text(parts) || list(parts).some(p => text(p) || text(p?.text) ||
        p?.inlineData || p?.fileData || ['image','image_url','input_image','input_audio','input_file','document'].includes(p?.type)))) {
        known = true;
        result.userTurns++;
      }
      if (role === 'assistant' || role === 'model') {
        known = true;
        result.assistantTurns++;
      }
      const key = 'request:' + requests + ':' + i;
      part(entry, 'request', key);
      message(entry, 'request', key);
    }
  }
  function response(value) {
    const type = value.type || '';
    const data = value.response || value;
    const present = value => Array.isArray(value) ? value.length > 0 : Boolean(value);
    responseTurnSeen ||= Boolean(present(value.choices) || present(value.candidates) || present(data.output) || value.content || value.message || value.item ||
      /^content_block_|^response\.(?:output|content_part)/.test(type));
    if (type === 'message_start') stream++;
    if (type === 'message' || type === 'message_start') message(value.message || value, 'response', 'message:' + stream);
    if (['tool_use','pause_turn'].includes(value.stop_reason || value.delta?.stop_reason)) toolStop = true;
    if (type === 'content_block_start' || type === 'content_block_delta') {
      part(value.content_block || value.delta, 'response', 'stream:' + stream + ':' + value.index);
    }
    if (data.object === 'response' || type === 'response.completed') reference('response', data.id);
    const output = item => {
      if (!object(item)) return;
      if (item.type === 'message' || item.role === 'assistant') {
        if (item.role && item.role !== 'assistant') return;
        if (item.phase && item.id && phases.size < 1024) phases.set(item.id, item.phase);
        message(item, 'response', 'output');
      } else part(item, 'response', 'output-item');
    };
    list(data.output).forEach(output);
    if (/^response\.output_item\.(?:added|done)$/.test(type)) output(value.item || value.output_item);
    if (/^response\.reasoning_summary_(?:text|part)\./.test(type)) result.reasoningSummary ||= text(value.delta || value.text || value.part?.text);
    if (/^response\.reasoning_text\./.test(type)) result.responseThinking ||= text(value.delta || value.text);
    if (/^response\.output_text\.(?:delta|done)$/.test(type)) visible(value.delta || value.text, value.phase || phases.get(value.item_id));
    if (/^response\.content_part\.(?:added|done)$/.test(type)) part(value.part, 'response', 'part', phases.get(value.item_id));
    for (const choice of list(value.choices)) {
      message(choice.delta || choice.message, 'response', 'choice:' + choice.index);
      if (['tool_calls','function_call'].includes(choice.finish_reason)) toolStop = true;
    }
    for (const candidate of list(data.candidates)) message(candidate.content || candidate, 'response', 'candidate:' + candidate.index);
  }
  const read = bytes => {
    const value = decodeBody(bytes, '', remaining);
    remaining -= Buffer.byteLength(value);
    return JSON.parse(value);
  };
  try {
    if (raw.request.length) request(read(raw.request));
    for (const frame of raw.frames || []) if (frame.direction === 'out') {
      if (frame.binary) throw new Error('binary');
      const value = read(frame.body);
      if (value.type === 'response.create' || value.messages || value.input || value.contents) request(value);
    }
  } catch (error) {
    result.parseError = /resource|RESOURCE|MEMORY|ERR_BUFFER_TOO_LARGE/.test(error.code || error.message || '') ? 'resource' :
      error.message === 'binary' ? 'binary' : 'invalid_format';
  }
  const completion = inspectCompletion(raw, metadata, { maxOutputBytes: remaining, onDocument: response });
  result.upstreamStatus = completion.upstream_status;
  result.upstreamEvidence = completion.upstream_evidence;
  if (result.upstreamStatus === 'unverified') result.parseError ||= result.upstreamEvidence;
  result.parsed = !result.parseError;
  if (result.parsed) {
    result.assistantResponseTurns = Number(responseTurnSeen);
    result.turnCountsKnown = known && requests === 1 && !result.linkedContext;
    for (const block of thinking.values()) if (block.text && !block.signed) {
      result[block.side + 'ThinkingWithoutSignature'] = true;
      result.thinkingWithoutSignature = true;
    }
    result.encryptedReasoning = result.requestEncryptedReasoning || result.responseEncryptedReasoning;
    result.toolOnlyResponse = result.toolCallsPresent && !result.assistantTextPresent;
    result.chainIncomplete = ['failed','incomplete'].includes(result.upstreamStatus);
    result.finalAssistantTextPresent = result.upstreamStatus === 'completed' && finalText && !toolStop && (!result.toolCallsPresent || explicitFinal);
  }
  result.turnStatus = !result.parsed ? 'unverified' : result.chainIncomplete ? 'interrupted' :
    result.upstreamStatus !== 'completed' ? 'unknown' : result.finalAssistantTextPresent ? 'final_text' :
      result.toolCallsPresent || toolStop ? 'tool_step' : 'no_final_text';
  return result;
}

module.exports = { inspectConversationQuality };

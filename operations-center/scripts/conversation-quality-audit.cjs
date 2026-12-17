'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { ConversationLogStore } = require('../src/conversation-log-store');
const { inspectConversationQuality } = require('../src/services/conversation-quality');
const { modelAllowed } = require('../src/services/conversation-models');

async function audit({ directory, limit = 30, model, maxStoredBytes = 16 * 1024 ** 2, delayMs = 100 } = {}) {
  if (!directory || !Number.isInteger(limit) || limit < 1 || limit > 200) throw new Error('Provide data directory and a sample size from 1 to 200');
  if (model !== undefined && (typeof model !== 'string' || model.length > 160)) throw new Error('Invalid model filter');
  const store = new ConversationLogStore(path.resolve(directory));
  store.db = new Database(path.join(store.directory, 'archive.sqlite'), { readonly: true, fileMustExist: true });
  store.db.pragma('query_only = ON'); store.db.pragma('busy_timeout = 1');
  const groups = Object.create(null), skipped = { tooLarge: 0, missing: 0, failed: 0, excluded: 0 };
  try {
    store.key = fs.readFileSync(path.join(store.directory, 'archive.key'));
    const policy = store.policy();
    const rows = store.db.prepare(`SELECT id,model,user_id,protocol,encoding,bytes,at,status,complete FROM cl_record_metadata
      ${model ? 'WHERE model=?' : ''} ORDER BY at DESC,id LIMIT ?`).all(...(model ? [model] : []), limit);
    for (const row of rows) {
      if (policy.excludedUserIds.includes(row.user_id) || !modelAllowed(policy, row.model)) { skipped.excluded++; continue; }
      if (row.bytes > maxStoredBytes) { skipped.tooLarge++; continue; }
      try {
        const body = store.db.prepare('SELECT original FROM cl_records WHERE id=?').get(row.id)?.original;
        if (!body) { skipped.missing++; continue; }
        const packed = store.open(body, row.id + ':original');
        const raw = { request: Buffer.from(packed.request, 'base64'), response: Buffer.from(packed.response, 'base64'),
          frames: (packed.frames || []).map(frame => ({ ...frame, body: Buffer.from(frame.body, 'base64') })) };
        const value = inspectConversationQuality(raw, row), group = groups[row.model] ||= { samples: 0, firstAt: row.at, lastAt: row.at,
          parsed: 0, parseErrors: {}, turnCountsKnown: 0, transportUnconfirmed: 0, oneOrFewerUserTurns: 0, linkedContext: 0,
          systemPromptPresent: 0, developerPromptPresent: 0, toolDefinitionsPresent: 0, requestToolCallsPresent: 0, toolCallsPresent: 0, toolResultsPresent: 0,
          assistantTextPresent: 0, finalAssistantTextPresent: 0, toolOnlyResponse: 0, chainIncomplete: 0, assistantResponseTurns: 0, assistantTurns: 0, userTurns: 0,
          thinkingRequested: 0, reasoningRequested: 0, requestThinking: 0, requestSignature: 0,
          responseThinking: 0, responseSignature: 0, requestSignature: 0, encryptedReasoning: 0, reasoningSummary: 0, thinkingWithoutSignature: 0, completed: 0 };
        group.samples++; group.firstAt = Math.min(group.firstAt, row.at); group.lastAt = Math.max(group.lastAt, row.at);
        for (const key of ['parsed', 'linkedContext', 'systemPromptPresent', 'developerPromptPresent', 'toolDefinitionsPresent', 'requestToolCallsPresent', 'toolCallsPresent', 'toolResultsPresent',
          'assistantTextPresent', 'finalAssistantTextPresent', 'toolOnlyResponse', 'chainIncomplete', 'assistantResponseTurns', 'thinkingRequested', 'reasoningRequested', 'requestThinking', 'requestSignature',
          'responseThinking', 'responseSignature', 'encryptedReasoning', 'reasoningSummary', 'thinkingWithoutSignature']) group[key] += Number(value[key]);
        group.userTurns += value.userTurns; group.assistantTurns += value.assistantTurns;
        if (value.parseError) group.parseErrors[value.parseError] = (group.parseErrors[value.parseError] || 0) + 1;
        group.turnCountsKnown += Number(value.parsed && value.turnCountsKnown);
        group.transportUnconfirmed += Number(!row.complete); group.oneOrFewerUserTurns += Number(value.parsed && value.turnCountsKnown && value.userTurns <= 1);
        group.completed += Number(value.upstreamStatus === 'completed');
      } catch { skipped.failed++; }
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
    return { sampled: rows.length, skipped, groups, acceptanceRate: null };
  } finally { store.db.close(); }
}

if (require.main === module) audit({ directory: process.argv[2], limit: Number(process.argv[3] || 30), model: process.argv[4] }).then(value => console.log(JSON.stringify(value, null, 2))).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { audit };

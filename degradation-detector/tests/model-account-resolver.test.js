'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { ModelAccountResolver, targetMatchesSub2Api } = require('../src/model-account-resolver');
const { testConfig } = require('./helpers');

function run({ target_url = 'https://sub2api.example.test/v1', status = 'completed', age = 0 } = {}) {
  const finished = Date.now() - age;
  return {
    id: 1,
    channel: 'fingerpoint',
    status,
    created_at: finished,
    finished_at: finished,
    snapshot_json: JSON.stringify({ account_trace_prefix: 'dd_0123456789abcdef0123456789abcdef', target_url }),
    account_json: '{}'
  };
}

test('model account resolver matches one main-site account and persists admin-only provenance', async t => {
  const config = testConfig(t);
  const saved = [];
  const modelStore = { setAccount: (id, account) => saved.push({ id, account }) };
  const pool = { query: async (_sql, args) => {
    assert.deepEqual(args[0], ['detector:dd\\_0123456789abcdef0123456789abcdef']);
    return { rows: [{ prefix: 'detector:dd\\_0123456789abcdef0123456789abcdef', request_id: 'detector:dd_0123456789abcdef0123456789abcdef_1', account_id: '42', account_name: 'OpenAI 主账号' }] };
  } };
  const resolver = new ModelAccountResolver(config, { modelStore, pool });
  const account = await resolver.resolveRun(run());
  assert.deepEqual(account, { id: '42', name: 'OpenAI 主账号', email: null, status: 'matched', source: 'sub2api_usage_logs' });
  assert.equal(saved.length, 1);
  await resolver.close();
});

test('model account resolver does not guess when multiple accounts are recorded', async t => {
  const config = testConfig(t);
  const pool = { query: async () => ({ rows: [
    { prefix: 'detector:dd\\_0123456789abcdef0123456789abcdef', account_id: '42', account_name: '账号 A' },
    { prefix: 'detector:dd\\_0123456789abcdef0123456789abcdef', account_id: '43', account_name: '账号 B' }
  ] }) };
  const resolver = new ModelAccountResolver(config, { pool });
  assert.equal((await resolver.resolveRun(run())).status, 'ambiguous');
  await resolver.close();
});

test('model account resolver reports waiting, unavailable and not-applicable states', async t => {
  const config = testConfig(t);
  const pending = new ModelAccountResolver(config, { pool: { query: async () => ({ rows: [] }) } });
  assert.equal((await pending.resolveRun(run({ status: 'running' }))).status, 'waiting');
  await pending.close();

  const old = new ModelAccountResolver(config, { pool: { query: async () => ({ rows: [] }) } });
  assert.equal((await old.resolveRun(run({ age: 31_000 }))).status, 'not_found');
  await old.close();

  const unavailable = new ModelAccountResolver(config, { pool: null });
  assert.equal((await unavailable.resolveRun(run())).status, 'unavailable');
  await unavailable.close();

  const external = new ModelAccountResolver(config, { pool: { query: async () => { throw new Error('should not query'); } } });
  assert.equal((await external.resolveRun(run({ target_url: 'https://relay.example.com/v1' }))).status, 'not_applicable');
  await external.close();
});

test('target matching is origin-scoped', () => {
  assert.equal(targetMatchesSub2Api('https://sub2api.example.test/v1/responses', 'https://sub2api.example.test'), true);
  assert.equal(targetMatchesSub2Api('https://sub2api.example.test.evil/v1', 'https://sub2api.example.test'), false);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { randomUUID } = require('node:crypto');
const {
  PoolGuardOAuthProbeService,
  signature
} = require('../src/services/pool-guard-oauth-probe');

const at = Date.parse('2026-12-30T00:00:00.000Z');
const version = '2026-12-29T23:59:00.000Z';
const token = 'p'.repeat(48);

function fixture(t, { mode = 'success', cooldownMs = 15000, tokenValue = token } = {}) {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE sub2api_monitored_accounts(
    account_id TEXT PRIMARY KEY, name TEXT, platform TEXT, account_type TEXT,
    status TEXT, metadata_json TEXT NOT NULL DEFAULT '{}', last_seen_at TEXT,
    missing_since TEXT
  )`);
  db.prepare(`INSERT INTO sub2api_monitored_accounts
    (account_id,name,platform,account_type,status,metadata_json,last_seen_at)
    VALUES ('42','完整 OAuth 账号名称','openai','oauth','active',?,?)`)
    .run(JSON.stringify({ groupIds: ['7'], updatedAt: version }), version);

  const calls = [];
  const sub2api = {
    async sse(endpoint, options) {
      calls.push({ endpoint, options });
      await options.onEvent({ type: 'test_start', model: 'gpt-test' });
      if (mode === 'revoked') {
        await options.onEvent({ type: 'error', code: 'UPSTREAM_ERROR', status: 401,
          error: 'Token revoked (401): Encountered invalidated oauth token for user, failing request' });
        await options.onEvent({ type: 'test_complete', success: false });
        return;
      }
      await options.onEvent({ type: 'content', text: 'probe output' });
      await options.onEvent({ type: 'test_complete', success: true });
    }
  };
  const service = new PoolGuardOAuthProbeService({ db, sub2api, config: {
    poolGuardProbeToken: tokenValue,
    poolGuardProbeCooldownMs: cooldownMs,
    poolGuardProbeTimeoutMs: 5000,
    poolGuardProbeMaxConcurrency: 2,
    poolGuardProbeMaxResponseChars: 4096,
    poolGuardProbeClockSkewMs: 30000
  }, now: () => at, performanceNow: () => 100 });
  t.after(() => db.close());
  return { db, service, calls };
}

function input(overrides = {}) {
  return {
    requestId: randomUUID(), sessionId: randomUUID(), accountId: '42', groupId: '7',
    platform: 'openai', model: 'gpt-test', version,
    prompt: '请返回一段足够长的检测文本', purpose: 'pelican', ...overrides
  };
}

function request(body, secret = token, timestamp = at, nonce = 'nonce-abcdefghijklmnop') {
  const headers = {
    'x-pool-guard-timestamp': String(timestamp),
    'x-pool-guard-nonce': nonce,
    'x-pool-guard-signature': signature(secret, {
      timestamp, nonce, method: 'POST', path: '/api/internal/pool-guard/oauth-probe', body
    })
  };
  return { method: 'POST', path: '/api/internal/pool-guard/oauth-probe', get(name) {
    return headers[String(name).toLowerCase()];
  } };
}

test('OAuth probe is fail-closed without a dedicated token and authenticates with timestamped HMAC', async t => {
  const disabled = fixture(t, { tokenValue: '' });
  assert.equal(disabled.service.enabled, false);
  assert.equal(disabled.service.authenticate(request(input()), input()), false);
  await assert.rejects(disabled.service.probe(input()), { code: 'POOL_GUARD_PROBE_DISABLED' });

  const f = fixture(t);
  const body = input();
  assert.equal(f.service.authenticate(request(body), body), true);
  assert.equal(f.service.authenticate(request(body), body), false, 'nonce replay must be rejected');
  const restarted = new PoolGuardOAuthProbeService({ db: f.db, sub2api: { sse: async () => {} }, config: {
    poolGuardProbeToken: token, poolGuardProbeClockSkewMs: 30000
  }, now: () => at });
  assert.equal(restarted.authenticate(request(body, token, at, 'nonce-restarted-12345'), body), true);
  const restartedAgain = new PoolGuardOAuthProbeService({ db: f.db, sub2api: { sse: async () => {} }, config: {
    poolGuardProbeToken: token, poolGuardProbeClockSkewMs: 30000
  }, now: () => at });
  assert.equal(restartedAgain.authenticate(request(body, token, at, 'nonce-restarted-12345'), body), false,
    'nonce replay must remain rejected after a service restart');
  assert.equal(f.service.authenticate(request(body, 'x'.repeat(48), at, 'nonce-qrstuvwxyz1234'), body), false);
  assert.equal(f.service.authenticate(request(body, token, at - 60000, 'nonce-zzzzzzzzzzzzzzzz'), body), false);
});

test('OAuth probe validates type, platform, group and version before calling Sub2API', async t => {
  const f = fixture(t);
  for (const [patch, code] of [
    [{ accountId: '999' }, 'POOL_GUARD_ACCOUNT_NOT_FOUND'],
    [{ accountId: '42', platform: 'anthropic' }, 'POOL_GUARD_PLATFORM_MISMATCH'],
    [{ accountId: '42', groupId: '8' }, 'POOL_GUARD_GROUP_MISMATCH'],
    [{ accountId: '42', version: '2026-12-29T23:58:00.000Z' }, 'POOL_GUARD_ACCOUNT_CHANGED']
  ]) {
    await assert.rejects(f.service.probe(input(patch)), { code });
  }
  f.db.prepare('UPDATE sub2api_monitored_accounts SET account_type=? WHERE account_id=?').run('apikey', '42');
  await assert.rejects(f.service.probe(input()), { code: 'POOL_GUARD_OAUTH_ONLY' });
  assert.equal(f.calls.length, 0);
});

test('OAuth probe calls only the existing admin test endpoint and never returns credentials', async t => {
  const f = fixture(t);
  const result = await f.service.probe(input());
  assert.equal(result.status, 'succeeded');
  assert.equal(result.accountName, '完整 OAuth 账号名称');
  assert.equal(result.responseText, 'probe output');
  assert.equal(f.calls[0].endpoint, '/api/v1/admin/accounts/42/test');
  assert.deepEqual(f.calls[0].options.body, { model_id: 'gpt-test', prompt: input().prompt, mode: '' });
  assert.doesNotMatch(JSON.stringify(result), /credentials|\btoken\b|base_url|authorization|secret/i);
});

test('Token revoked (401) is returned as a safe, machine-readable failure', async t => {
  const f = fixture(t, { mode: 'revoked', cooldownMs: 0 });
  const result = await f.service.probe(input());
  assert.equal(result.status, 'failed');
  assert.equal(result.errorCode, 'OAUTH_TOKEN_REVOKED');
  assert.equal(result.upstreamStatus, 401);
  assert.match(result.errorMessage, /OAuth 401/);
  assert.doesNotMatch(JSON.stringify(result), /access_token|refresh_token|base_url/i);
});

test('the same Fingerpoint session may take multiple samples, other sessions respect account cooldown', async t => {
  const f = fixture(t);
  const sessionId = randomUUID();
  for (let index = 0; index < 3; index += 1) {
    const result = await f.service.probe(input({ sessionId, requestId: randomUUID(), purpose: 'fingerprint' }));
    assert.equal(result.status, 'succeeded');
  }
  await assert.rejects(f.service.probe(input({ sessionId: randomUUID() })), { code: 'POOL_GUARD_PROBE_COOLDOWN' });
  assert.equal(f.calls.length, 3);
});

test('OAuth probe accepts fresher database snapshots than periodic catalog sync and honors per-request timeoutSeconds', async t => {
  const f = fixture(t, { cooldownMs: 0 });
  const fresher = '2026-12-29T23:59:30.000Z';
  const result = await f.service.probe(input({ version: fresher, timeoutSeconds: 450 }));
  assert.equal(result.status, 'succeeded');
  assert.equal(f.calls[0].options.timeoutMs, 450000);
});

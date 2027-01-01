'use strict';

const { PGlite } = require('@electric-sql/pglite');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { PoolGuardStore } = require('../src/pool-guard-store');
const { PoolGuardService } = require('../src/services/pool-guard/service');
const { PoolGuardSource } = require('../src/services/pool-guard/source');
const { globalSchema, groupSchema } = require('../src/services/pool-guard/settings');

async function fixture({ realTime = false, withWrites = false, sharedOAuth = false } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oc-guard-test-'));
  const db = new PGlite();
  let epoch = Date.now();
  const now = () => realTime ? Date.now() : epoch;
  const iso = offset => new Date(now() + offset).toISOString();
  const config = loadConfig({ NODE_ENV: 'test', OPERATIONS_CENTER_ADMIN_PASSWORD: 'test-guard-local-only',
    SUB2API_BASE_URL: 'https://test.invalid', SUB2API_DATABASE_URL: 'postgresql://example@localhost/guard-test',
    OPERATIONS_CENTER_DATA_DIR: directory });
  await db.exec(`CREATE TABLE groups(id bigint PRIMARY KEY,name text,platform text DEFAULT 'openai',status text DEFAULT 'active',deleted_at timestamptz);
    CREATE TABLE accounts(id bigint PRIMARY KEY,name text,notes text,platform text DEFAULT 'openai',type text DEFAULT 'apikey',
      status text DEFAULT 'active',schedulable boolean DEFAULT true,credentials jsonb DEFAULT '{}',extra jsonb DEFAULT '{}',
      priority int DEFAULT 20,concurrency int DEFAULT 5,rate_multiplier numeric DEFAULT 1,expires_at timestamptz,
      updated_at timestamptz DEFAULT now(),last_used_at timestamptz,parent_account_id bigint,rate_limit_reset_at timestamptz,
      overload_until timestamptz,temp_unschedulable_until timestamptz,error_message text,proxy_id bigint,proxy_fallback_origin_id bigint,deleted_at timestamptz);
    CREATE TABLE account_groups(group_id bigint,account_id bigint,PRIMARY KEY(group_id,account_id));
    INSERT INTO groups(id,name) VALUES(11,'Codex 主力'),(12,'GPT 标准'),(13,'供应商专线'),(14,'未关联分组');
    INSERT INTO groups(id,name,status) VALUES(15,'已停用','disabled');
    INSERT INTO accounts(id,name,type,status,schedulable) VALUES
      (1101,'华东 01','oauth','active',true),(1102,'华南 02','oauth','active',true),
      (1103,'云端常开','apikey','active',true),(1104,'星港备用','apikey','active',false),
      (1105,'新加坡备用','apikey','active',false),(1106,'共享线路','apikey','active',false),
      (1201,'华北 05','oauth','error',false),(1202,'上游接力','apikey','active',true),
      (1301,'直连北区','apikey','active',true),(1302,'直连南区','apikey','active',true),
      (1303,'海外备用','apikey','active',false),(1501,'独立未绑定','oauth','inactive',false);
    UPDATE accounts SET notes='购买成本：5' WHERE id=1101;
    INSERT INTO account_groups VALUES(11,1101),(11,1102),(11,1103),(11,1104),(11,1105),(11,1106),
      (12,1106),(12,1201),(12,1202),(13,1301),(13,1302),(13,1303);
    UPDATE accounts SET credentials='{"plan_type":" Plus ","access_token":"not-public-secret"}' WHERE type='oauth';
    UPDATE accounts SET credentials='{"api_key":"fake-key-private","base_url":"https://fixture-supplier.invalid","model_mapping":{"gpt-test":"gpt-test"}}' WHERE type='apikey';
    UPDATE accounts SET error_message='Token revoked (401): Encountered invalidated oauth token for user, failing request HIDDEN-TAIL' WHERE id=1201;`);
  if (sharedOAuth) await db.exec(`INSERT INTO accounts(id,name,type,status,schedulable)
    VALUES(1601,'共享 OAuth','oauth','active',false);
    INSERT INTO account_groups VALUES(11,1601),(12,1601);
    UPDATE accounts SET credentials='{"plan_type":" Plus ","access_token":"not-public-secret"}' WHERE id=1601;`);
  const usage = (used = 92) => ({ codex_usage_updated_at: iso(-60000), codex_5h_used_percent: used,
    codex_5h_reset_at: iso(3600000), codex_7d_used_percent: 28, codex_7d_reset_after_seconds: 7200,
    codex_credits_snapshot: { credits: { balance: '12.75' }, fetched_at: Math.floor((now() - 60000) / 1000) },
    codex_reset_credit_snapshot: { available_count: 2, credits: [{ expires_at: iso(172800000) }] } });
  const update = (id, q) => db.query('UPDATE accounts SET extra=$1::jsonb WHERE id=$2', [JSON.stringify(q), id]);
  await update('1101', usage()); await update('1102', usage(30));
  if (sharedOAuth) await update('1601', usage(30));
  const state = { available: true, directory: true, sent: [], attempts: [], probes: [], edits: [], queries: [], stamp: 'a'.repeat(64),
    channels: [{ id: 'a', type: 'bark', name: '站长手机', enabled: true, credentials: { key: 'not-public-secret' }, config: {} },
      { id: 'b', type: 'bark', name: '夜班手机', enabled: true, config: { group: 'private-channel-config' } },
      { id: 'c', type: 'telegram', name: '运维值班群', enabled: true }, { id: 'off', type: 'email', name: '旧邮箱', enabled: false }] };
  const pool = { configured: () => state.available, connect: async () => ({
    query(sql, args) { state.queries.push(sql); return db.query(sql, args); }, release() {}
  }) };
  const provider = {
    integrationToken: 'fixture-only',
    listNotificationChannels: async () => {
      if (!state.directory) throw new Error('disconnected');
      return { items: state.channels };
    },
    dispatchNotification: async (event, channels) => {
      const channelId = channels[0];
      state.attempts.push({ event, channels });
      if (state.failed === channelId) return { items: [{ status: 'rejected' }] };
      if (state.lost === channelId) throw new Error('lost');
      state.sent.push({ event, channels });
      return { items: [{ status: 'fulfilled', value: { channelId, status: 'delivered' } }] };
    },
    getRequestErrorMappings: async () => ({ source: 'verified_mapping_history', items: ['1103','1104','1105','1202','1301','1302','1303'].map(accountId =>
      ({ accountId, providerId: accountId, keyId: 'fixture-key', scope: 'history', validFrom: iso(-3600000), validTo: null })) }),
    getFinancialBalances: async () => ({ items: ['1103','1104','1105','1202','1301','1302','1303'].map(id =>
      ({ id, name: '供应商 ' + id, available: 180, currency: 'USD', capturedAt: iso(-10000), complete: true })) })
  };
  const detector = { configured: () => withWrites, async requestJob(kind, id, account, gid, global, p) {
    state.probes.push({ kind, id, aid: account.id, gid });
    const result = { id, accountId: account.id, version: account.version, stamp: state.stamp, library: 'fixture-library' };
    if (p.probe.fingerprint) result.fingerprint = { pass: state.bad !== account.id,
      rounds: [{ valid: true, verdict: 'candidate_match', candidate: p.model }] };
    if (p.probe.pelican) result.pelican = { verdict: 'normal', inputTokens: 50, outputTokens: 1800, duration: 8000,
      firstMs: ['1105','1302'].includes(account.id) ? 3000 : 440 };
    return result;
  } };
  const writer = { configured: () => withWrites, allowed: () => withWrites,
    async change(action) {
      state.edits.push(action);
      if (state.reject) throw new Error('conflict');
      const field = ['enable','restore','disable'].includes(action.kind) ? 'schedulable' : 'priority';
      const version = iso(1).replace('Z', '000Z');
      await db.query(`UPDATE accounts SET ${field}=$1,updated_at=$2 WHERE id=$3`, [action.to, version, action.aid]);
      return version;
    } };
  const store = new PoolGuardStore(directory, { now }).initialize();
  const source = new PoolGuardSource({ pool, config });
  const telemetry = { db: {}, lastError: null };
  const service = new PoolGuardService({ source, config, store, provider, now, telemetry, writer, detector });
  const cfg = () => store.config(source.scope());
  const guard = () => ({ scope: cfg().scope, revision: cfg().revision });
  const command = (kind, fields = {}) => service.command({ ...guard(), kind, ...fields }, 'tester');
  const save = (fields, groupId) => service.save({ ...guard(), kind: groupId ? 'group' : 'global', ...(groupId ? { groupId } : {}),
    value: groupId ? { ...(cfg().groups[groupId] || groupSchema.parse({})), ...fields } :
      { ...(cfg().global || globalSchema.parse({})), ...fields } }, 'tester');
  const settle = async () => {
    await Promise.all([service.quality.pending, service.actions.pending, service.walletPending]);
    await service.notifications.pending;
    await service.notifications.drain(source.scope());
  };
  return { directory, db, now, iso, usage, update, state, pool, source, config, provider, detector, store, service, telemetry,
    cfg, guard, command, save, advance(ms) { epoch += ms; }, settle,
    async close() { await service.stop(); store.close(); await db.close(); await fs.rm(directory, { recursive: true, force: true }); } };
}

module.exports = { fixture };

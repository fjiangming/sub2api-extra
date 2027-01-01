'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { deflateRawSync, inflateRawSync } = require('node:zlib');
const Database = require('better-sqlite3');
const { AppError } = require('./errors');
const { globalSchema, groupSchema } = require('./services/pool-guard/settings');

const fail = (message = '配置或主站已变更，请刷新后重试') => {
  throw new AppError('POOL_GUARD_CONFLICT', message, { status: 409 });
};

function migrateQualityAge(data) {
  for (const group of Object.values(data.groups || {})) {
    const probe = group?.probe;
    if (!probe || typeof probe !== 'object') continue;
    if (!Object.hasOwn(probe, 'maxAgeMinutes') && Object.hasOwn(probe, 'maxAgeHours')) {
      const hours = Number(probe.maxAgeHours);
      probe.maxAgeMinutes = Number.isFinite(hours) ? hours * 60 : 1440;
    }
    delete probe.maxAgeHours;
  }
}

function normalizeGroupDefaults(data) {
  const defaults = groupSchema.parse({});
  for (const [gid, group] of Object.entries(data.groups || {})) {
    if (!group || typeof group !== 'object') continue;
    const probe = group.probe && typeof group.probe === 'object' ? group.probe : {};
    data.groups[gid] = {
      ...defaults,
      ...group,
      probe: { ...defaults.probe, ...probe }
    };
  }
}

function activeJobTimeoutMs(cfg, gid = null) {
  if (gid) {
    const seconds = Number(cfg?.groups?.[gid]?.probe?.timeoutSeconds);
    return Math.max(330000, Number.isFinite(seconds) ? (seconds + 60) * 1000 : 330000);
  }
  let maxSeconds = 120;
  for (const group of Object.values(cfg?.groups || {})) {
    const seconds = Number(group?.probe?.timeoutSeconds);
    if (Number.isFinite(seconds) && seconds > maxSeconds) maxSeconds = seconds;
  }
  return Math.max(330000, (maxSeconds + 60) * 1000);
}

class PoolGuardStore {
  constructor(directory, { now = Date.now } = {}) {
    this.directory = directory;
    this.now = now;
    this.instance = randomUUID();
  }

  initialize() {
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const filename = path.join(this.directory, 'pool-guard.sqlite');
    this.db = new Database(filename);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = FULL');
    this.db.pragma('busy_timeout = 1000');
    this.db.exec(`CREATE TABLE IF NOT EXISTS pg_settings(
        site TEXT PRIMARY KEY, scope TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL,
        config TEXT NOT NULL, runtime TEXT NOT NULL, writer TEXT, until_at INTEGER);
      CREATE TABLE IF NOT EXISTS pg_event(id INTEGER PRIMARY KEY AUTOINCREMENT,
        site TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL, acknowledged INTEGER);
      CREATE INDEX IF NOT EXISTS pg_event_site ON pg_event(site,id DESC);
      CREATE TABLE IF NOT EXISTS pg_delivery(site TEXT NOT NULL, event_id INTEGER NOT NULL REFERENCES pg_event(id) ON DELETE CASCADE,
        channel TEXT NOT NULL, name TEXT, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
        next_at INTEGER NOT NULL, reason TEXT, PRIMARY KEY(event_id,channel));
      CREATE INDEX IF NOT EXISTS pg_due ON pg_delivery(site,status,next_at);
      CREATE TABLE IF NOT EXISTS pg_frame(id INTEGER PRIMARY KEY,site TEXT NOT NULL,gid TEXT NOT NULL,at INTEGER NOT NULL,data BLOB NOT NULL);
      CREATE INDEX IF NOT EXISTS pg_frame_site ON pg_frame(site,gid,at DESC);
      CREATE TABLE IF NOT EXISTS pg_job(id TEXT PRIMARY KEY,site TEXT NOT NULL,gid TEXT NOT NULL,aid TEXT NOT NULL,
        at INTEGER NOT NULL,cost INTEGER NOT NULL,profile TEXT NOT NULL,result TEXT);
      CREATE INDEX IF NOT EXISTS pg_job_recent ON pg_job(site,at DESC);
      CREATE INDEX IF NOT EXISTS pg_job_group ON pg_job(site,gid,aid,at DESC);
      CREATE TABLE IF NOT EXISTS pg_action(id TEXT PRIMARY KEY,site TEXT NOT NULL,gid TEXT NOT NULL,aid TEXT NOT NULL,
        at INTEGER NOT NULL,status TEXT NOT NULL,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS pg_action_site ON pg_action(site,at DESC);
      CREATE TABLE IF NOT EXISTS pg_reserve_consent(site TEXT NOT NULL,gid TEXT NOT NULL,aid TEXT NOT NULL,
        version TEXT NOT NULL,PRIMARY KEY(site,gid,aid));
      CREATE TABLE IF NOT EXISTS pg_account_cost(site TEXT NOT NULL,account_id TEXT NOT NULL,
        cost TEXT NOT NULL,updated_at INTEGER NOT NULL,actor TEXT,PRIMARY KEY(site,account_id));
      CREATE UNIQUE INDEX IF NOT EXISTS pg_claim ON pg_action(site,aid) WHERE status='claimed';`);
    try { fs.chmodSync(filename, 0o600); } catch { /* Windows uses directory ACLs. */ }
    return this;
  }

  atomic(fn) { return this.db.transaction(fn).immediate(); }

  config(site, guard = null) {
    let row = this.db.prepare('SELECT scope,revision,config FROM pg_settings WHERE site=?').get(site);
    if (!row) {
      this.db.prepare("INSERT OR IGNORE INTO pg_settings(site,scope,revision,config,runtime) VALUES(?,?,0,?,'{}')")
        .run(site, randomUUID(), JSON.stringify({ global: globalSchema.parse({}), groups: {} }));
      row = this.db.prepare('SELECT scope,revision,config FROM pg_settings WHERE site=?').get(site);
    }
    if (guard && (guard.scope !== row.scope || guard.revision !== row.revision)) fail();
    const data = JSON.parse(row.config);
    migrateQualityAge(data);
    normalizeGroupDefaults(data);
    // Older installations predate per-request OAuth 401 alerts. Keep their
    // existing policy while making the new default explicit on read.
    data.global = { ...globalSchema.parse({}), ...data.global };
    data.global.oauth401EveryRequest = data.global.oauth401EveryRequest !== false;
    if (!Object.hasOwn(data.global, 'oauth401AccountIds')) data.global.oauth401AccountIds = null;
    return { scope: row.scope, revision: row.revision, ...data };
  }

  runtime(site, value) {
    if (value === undefined) return JSON.parse(this.db.prepare('SELECT runtime FROM pg_settings WHERE site=?').get(site).runtime);
    this.db.prepare('UPDATE pg_settings SET runtime=? WHERE site=?').run(JSON.stringify(value), site);
  }

  save(site, command, actor, versions = new Map()) {
    return this.atomic(() => {
      const cfg = this.config(site, command);
      const runtime = this.runtime(site);
      const id = command.groupId;
      const old = id ? cfg.groups[id] || groupSchema.parse({}) : cfg.global;
      const value = command.kind === 'freeze' ? { ...old, frozen: true } : command.value;
      if (id) cfg.groups[id] = value; else cfg.global = value;
      if (id) {
        const newlySelected = value.reserveIds.filter(aid => !old.reserveIds.includes(aid));
        for (const aid of old.reserveIds) if (!value.reserveIds.includes(aid)) {
          this.db.prepare('DELETE FROM pg_reserve_consent WHERE site=? AND gid=? AND aid=?').run(site, id, aid);
        }
        for (const aid of newlySelected) {
          if (!versions.get(aid)) fail('冷备账号版本未确认');
          this.pinReserve(site, id, aid, versions.get(aid));
        }
      } else if ((!old.send && value.send) || (!old.enabled && value.enabled)) {
        runtime.latches = {};
      }
      if (id && ((!old.quotaEnabled && value.quotaEnabled) || (!old.enabled && value.enabled))) {
        for (const key of Object.keys(runtime.latches || {})) if (key.startsWith('g:' + id + ':')) delete runtime.latches[key];
      }
      if (id) delete runtime.memory?.[id]; else runtime.memory = {};
      this.runtime(site, runtime);
      const changed = Object.keys(value).filter(k => JSON.stringify(old[k]) !== JSON.stringify(value[k]));
      this.db.prepare('UPDATE pg_settings SET revision=revision+1,config=? WHERE site=?')
        .run(JSON.stringify({ global: cfg.global, groups: cfg.groups }), site);
      this.append(site, { category: 'config', level: '记录', title: command.kind === 'freeze' ? '全站冻结' : '保障策略已更新',
        groupId: id || null, actor, message: `${id ? '分组 #' + id : '全站'} · v${cfg.revision + 1} · ${changed.join('、') || '参数未变'}` });
      return this.config(site);
    });
  }

  saveGroups(site, command, actor, versionsByGroup = new Map()) {
    return this.atomic(() => {
      const cfg = this.config(site, command);
      const runtime = this.runtime(site);
      const summary = [];
      for (const item of command.items) {
        const id = item.groupId;
        const old = cfg.groups[id] || groupSchema.parse({});
        const value = item.value;
        const versions = versionsByGroup.get(id) || new Map();
        cfg.groups[id] = value;
        const newlySelected = value.reserveIds.filter(aid => !old.reserveIds.includes(aid));
        for (const aid of old.reserveIds) if (!value.reserveIds.includes(aid)) {
          this.db.prepare('DELETE FROM pg_reserve_consent WHERE site=? AND gid=? AND aid=?').run(site, id, aid);
        }
        for (const aid of newlySelected) {
          if (!versions.get(aid)) fail('冷备账号版本未确认');
          this.pinReserve(site, id, aid, versions.get(aid));
        }
        if ((!old.quotaEnabled && value.quotaEnabled) || (!old.enabled && value.enabled)) {
          for (const key of Object.keys(runtime.latches || {})) if (key.startsWith('g:' + id + ':')) delete runtime.latches[key];
        }
        delete runtime.memory?.[id];
        const changed = Object.keys(value).filter(k => JSON.stringify(old[k]) !== JSON.stringify(value[k]));
        if (changed.length) summary.push(`#${id}(${changed.join('、')})`);
      }
      this.runtime(site, runtime);
      this.db.prepare('UPDATE pg_settings SET revision=revision+1,config=? WHERE site=?')
        .run(JSON.stringify({ global: cfg.global, groups: cfg.groups }), site);
      this.append(site, {
        category: 'config', level: '记录', title: '批量保障策略已更新',
        groupId: command.items.length === 1 ? command.items[0].groupId : null, actor,
        message: `${command.items.length} 个分组 · v${cfg.revision + 1} · ${summary.slice(0, 20).join('；') || '参数未变'}${summary.length > 20 ? ' 等' : ''}`
      });
      return this.config(site);
    });
  }

  pinReserve(site, gid, aid, version) {
    this.db.prepare('INSERT OR REPLACE INTO pg_reserve_consent VALUES(?,?,?,?)').run(site, gid, aid, version);
  }

  consents(site) {
    const byGroup = {};
    for (const row of this.db.prepare('SELECT gid,aid,version FROM pg_reserve_consent WHERE site=?').all(site)) {
      (byGroup[row.gid] ??= {})[row.aid] = row.version;
    }
    return byGroup;
  }

  accountCosts(site) {
    return new Map(this.db.prepare('SELECT account_id,cost FROM pg_account_cost WHERE site=?').all(site)
      .map(row => [String(row.account_id), Number(row.cost)]).filter(([, cost]) => Number.isFinite(cost) && cost >= 0));
  }

  setAccountCost(site, accountId, cost, actor = null) {
    if (cost == null) {
      this.db.prepare('DELETE FROM pg_account_cost WHERE site=? AND account_id=?').run(site, accountId);
      return null;
    }
    const value = Number(cost);
    if (!Number.isFinite(value) || value < 0) fail('购买成本必须是大于等于 0 的数字');
    this.db.prepare(`INSERT INTO pg_account_cost(site,account_id,cost,updated_at,actor) VALUES(?,?,?,?,?)
      ON CONFLICT(site,account_id) DO UPDATE SET cost=excluded.cost,updated_at=excluded.updated_at,actor=excluded.actor`)
      .run(site, accountId, String(value), this.now(), actor);
    return value;
  }

  acquire(site, ms = 45000) {
    return this.db.prepare(`UPDATE pg_settings SET writer=?,until_at=? WHERE site=? AND
      (writer IS NULL OR writer=? OR until_at<=?)`).run(this.instance, this.now() + ms, site, this.instance, this.now()).changes === 1;
  }

  append(site, data, channels = []) {
    const at = this.now();
    const id = this.db.prepare('INSERT INTO pg_event(site,at,data) VALUES(?,?,?)').run(site, at, JSON.stringify(data)).lastInsertRowid;
    const add = this.db.prepare("INSERT INTO pg_delivery(site,event_id,channel,name,status,next_at) VALUES(?,?,?,?,'pending',?)");
    for (const key of new Set(data.channelIds || [])) add.run(site, id, key, channels.find(c => c.id === key)?.name ?? null, at);
    return String(id);
  }

  ack(site, command, actor) {
    this.atomic(() => {
      this.config(site, command);
      const row = this.db.prepare('SELECT data FROM pg_event WHERE site=? AND id=?').get(site, command.event);
      const data = row && JSON.parse(row.data);
      const runtime = this.runtime(site);
      const latch = runtime.latches?.['revoked:' + data?.accountId];
      if (!data?.cycle || data.cycle !== latch?.cycle || latch.ack) fail('该撤销事件已结束或已确认');
      latch.ack = true;
      this.runtime(site, runtime);
      this.db.prepare("UPDATE pg_event SET acknowledged=? WHERE site=? AND json_extract(data,'$.cycle')=?")
        .run(this.now(), site, data.cycle);
      this.append(site, { category: 'config', level: '记录', actor, accountId: data.accountId, groupId: data.groupId,
        title: '已确认撤销告警', message: '事件 #' + command.event + ' 已停止复报，未修改主站账户。' });
    });
  }

  events(site, limit = 200) {
    const recent = this.db.prepare('SELECT * FROM pg_event WHERE site=? ORDER BY id DESC LIMIT ?').all(site, limit);
    const pinned = this.db.prepare(`SELECT * FROM pg_event WHERE site=?
      AND COALESCE(json_extract(data,'$.perRequest'), 0) != 1 ORDER BY id DESC LIMIT 100`).all(site);
    const byId = new Map();
    for (const row of [...recent, ...pinned]) byId.set(row.id, row);
    const events = [...byId.values()].sort((a, b) => b.id - a.id);
    if (!events.length) return [];
    const deliveries = this.db.prepare(`SELECT event_id,channel,name,status,attempts,reason,next_at AS nextAt
      FROM pg_delivery WHERE site=? AND event_id >= ? ORDER BY event_id DESC`).all(site, events.at(-1).id);
    const receipts = new Map();
    for (const row of deliveries) {
      if (!receipts.has(row.event_id)) receipts.set(row.event_id, []);
      receipts.get(row.event_id).push(row);
    }
    return events.map(row => ({ ...JSON.parse(row.data), id: String(row.id), at: row.at,
      acknowledged: row.acknowledged, deliveries: receipts.get(row.id) || [] }));
  }

  claim(site) {
    return this.atomic(() => {
      const now = this.now();
      this.db.prepare(`UPDATE pg_delivery SET status='uncertain',reason='发送中断，结果未知' WHERE site=? AND status='sending'
        AND next_at<=?`).run(site, now);
      const row = this.db.prepare(`SELECT d.*,e.at,e.data FROM pg_delivery d JOIN pg_event e ON e.id=d.event_id
        WHERE d.site=? AND d.status='pending' AND d.next_at<=? ORDER BY d.next_at,d.event_id LIMIT 1`).get(site, now);
      if (!row) return null;
      this.db.prepare("UPDATE pg_delivery SET status='sending',attempts=attempts+1,next_at=? WHERE event_id=? AND channel=?")
        .run(now + 300000, row.event_id, row.channel);
      return { ...row, attempts: row.attempts + 1, data: JSON.parse(row.data) };
    });
  }

  receipt(row, status, reason, name = null) {
    const retry = status === 'failed' && row.attempts < 3;
    this.db.prepare(`UPDATE pg_delivery SET status=?,reason=?,next_at=?,name=COALESCE(name,?)
      WHERE event_id=? AND channel=? AND status='sending'`)
      .run(retry ? 'pending' : status, reason, this.now() + (retry ? row.attempts * 60000 : 0), name, row.event_id, row.channel);
  }

  retry(site, command, actor) {
    this.atomic(() => {
      this.config(site, command);
      const affected = this.db.prepare(`UPDATE pg_delivery SET status='pending',reason=null,next_at=? WHERE
        site=? AND event_id=? AND status IN ('failed','uncertain','skipped')`).run(this.now(), site, command.event);
      if (!affected.changes) fail('没有可以重试的失败渠道');
      this.append(site, { actor, category: 'config', level: '记录', title: '重新投递失败渠道', message: '事件 #' + command.event });
    });
  }

  deliveryStats(site) {
    const rows = this.db.prepare(`SELECT status,count(*) AS count FROM pg_delivery WHERE site=? AND
      status<>'sent' GROUP BY status`).all(site);
    return Object.fromEntries(rows.map(r => [r.status, r.count]));
  }

  channelConfirmed(site, channel, updatedAt = 0) {
    const row = this.db.prepare(`SELECT d.status,d.next_at AS at FROM pg_delivery d
      WHERE d.site=? AND d.channel=? ORDER BY event_id DESC LIMIT 1`).get(site, channel);
    return row?.status === 'sent' && row.at >= updatedAt && row.at <= this.now() && this.now() - row.at < 86400000;
  }

  frame(site, input) {
    if (input.accounts.length > 500) return;
    const raw = JSON.stringify(input);
    if (raw.length > 500000) return;
    const data = deflateRawSync(raw, { level: 1 });
    if (data.length <= 64000) this.db.prepare('INSERT INTO pg_frame(site,gid,at,data) VALUES(?,?,?,?)')
      .run(site, input.group.id, input.now, data);
  }

  frames(site, group) {
    return this.db.prepare('SELECT data FROM pg_frame WHERE site=? AND gid=? ORDER BY at DESC LIMIT 60')
      .all(site, group).reverse().map(row => JSON.parse(inflateRawSync(row.data, { maxOutputLength: 2000000 }).toString()));
  }

  jobs(site) {
    return this.db.prepare(`SELECT id,gid,aid,at,cost,profile,result FROM pg_job
      WHERE site=? AND at>=? ORDER BY at DESC LIMIT 10000`).all(site, this.now() - 7 * 86400000)
      .map(job => ({ ...job, result: job.result ? JSON.parse(job.result) : null }));
  }

  startJob(site, cfg, { id, gid, aid, at, cost, profile }) {
    this.atomic(() => {
      const current = this.config(site, cfg);
      const pending = this.db.prepare('SELECT gid,at FROM pg_job WHERE site=? AND result IS NULL').all(site);
      if (pending.some(row => at - row.at < activeJobTimeoutMs(current, row.gid))) fail('已有巡检任务正在执行');
      this.db.prepare('INSERT INTO pg_job VALUES(?,?,?,?,?,?,?,NULL)').run(id, site, gid, aid, at, cost, profile);
    });
  }

  finishJob(site, id, result) {
    this.db.prepare('UPDATE pg_job SET result=? WHERE site=? AND id=? AND result IS NULL').run(JSON.stringify(result), site, id);
  }

  invalidateJob(site, id) {
    this.db.prepare('UPDATE pg_job SET result=? WHERE site=? AND id=? AND result IS NOT NULL')
      .run(JSON.stringify({ failed: true, reason: '线路、凭据或检测版本已变更，待重测' }), site, id);
  }

  activeActions(site) {
    const rows = this.db.prepare("SELECT * FROM pg_action WHERE site=? AND status IN ('claimed','applied','conflict') ORDER BY at").all(site);
    return rows.map(row => ({ ...JSON.parse(row.data), actionId: row.id, gid: row.gid, aid: row.aid, at: row.at, status: row.status }));
  }

  actionGate(site, cfg, gid, plan, jobId) {
    const at = this.now();
    const usage = this.db.prepare('SELECT max(at) AS lastChange FROM pg_action WHERE site=? AND gid=?')
      .get(site, gid);
    if (usage.lastChange && at - usage.lastChange < cfg.groups[gid].cooldownSeconds * 1000) return '分组变更冷却中';
    if (plan.kind === 'tune' && jobId && this.db.prepare(`SELECT 1 FROM pg_action
      WHERE site=? AND gid=? AND aid=? AND json_extract(data,'$.jobId')=? AND json_extract(data,'$.kind')='tune' LIMIT 1`)
      .get(site, gid, plan.id, jobId)) return '本次质量证据已用于调优，请等待新巡检';
    return null;
  }

  startAction(site, cfg, action) {
    this.atomic(() => {
      this.config(site, cfg);
      const at = this.now();
      if (!this.acquire(site)) fail('其他实例正在管理该主站');
      const gate = this.actionGate(site, cfg, action.gid, { kind: action.kind, id: action.aid }, action.jobId);
      if (gate) fail(gate);
      if (action.kind === 'enable') {
        const groups = action.scope === 'account' ? [...new Set(action.affectedGroupIds || [action.gid])] : [action.gid];
        if (groups.some(gid => this.db.prepare('SELECT version FROM pg_reserve_consent WHERE site=? AND gid=? AND aid=?')
          .get(site, gid, action.aid)?.version !== action.versionBefore)) fail('共享账号的全部分组都必须先确认冷备版本');
      }
      const prior = this.activeActions(site).filter(a => a.aid === action.aid);
      if (action.parent ? prior.length !== 1 || prior[0].actionId !== action.parent || prior[0].status !== 'applied' : prior.length) {
        fail('账号托管状态已变化');
      }
      this.db.prepare("INSERT INTO pg_action VALUES(?,?,?,?,?,'claimed',?)")
        .run(action.actionId, site, action.gid, action.aid, at, JSON.stringify(action));
    });
  }

  actionStatus(site, id, status, data) {
    this.db.prepare('UPDATE pg_action SET status=?, data=COALESCE(?,data) WHERE site=? AND id=?')
      .run(status, data ? JSON.stringify(data) : null, site, id);
  }

  prune(site) {
    const now = this.now();
    this.atomic(() => {
      const current = this.config(site);
      this.db.prepare('DELETE FROM pg_frame WHERE site=? AND at<?').run(site, now - 86400000);
      this.db.prepare('DELETE FROM pg_frame WHERE id IN (SELECT id FROM pg_frame WHERE site=? ORDER BY at DESC LIMIT -1 OFFSET 3000)').run(site);
      const stale = this.db.prepare('SELECT id,gid,at FROM pg_job WHERE site=? AND result IS NULL').all(site);
      const mark = this.db.prepare('UPDATE pg_job SET result=? WHERE site=? AND id=? AND result IS NULL');
      const reason = JSON.stringify({ failed: true, reason: '任务中断，未自动重试' });
      for (const row of stale) {
        if (now - row.at >= activeJobTimeoutMs(current, row.gid)) mark.run(reason, site, row.id);
      }
      this.db.prepare('DELETE FROM pg_job WHERE site=? AND at<?').run(site, now - 30 * 86400000);
      this.db.prepare("DELETE FROM pg_action WHERE site=? AND status IN ('released','failed') AND at<?").run(site, now - 90 * 86400000);
      this.db.prepare('DELETE FROM pg_event WHERE site=? AND at<?').run(site, now - 90 * 86400000);
    });
  }

  close() {
    if (!this.db?.open) return;
    this.db.prepare('UPDATE pg_settings SET writer=NULL,until_at=NULL WHERE writer=?').run(this.instance);
    this.db.close();
  }
}
module.exports = { PoolGuardStore, fail };

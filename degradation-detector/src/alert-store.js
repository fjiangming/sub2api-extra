'use strict';

const LEVELS = ['passive', 'active', 'timeSensitive', 'critical'];
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const minutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));

function validateSchedule(schedule) {
  if (schedule == null) return { enabled: false, timezone: 'Asia/Shanghai', periods: [] };
  if (typeof schedule !== 'object' || Array.isArray(schedule) || typeof schedule.enabled !== 'boolean') throw new Error('提醒分时配置无效');
  const timezone = String(schedule.timezone || 'Asia/Shanghai');
  try { new Intl.DateTimeFormat('en-GB', { timeZone: timezone }); } catch { throw new Error('提醒时区无效'); }
  const periods = schedule.periods;
  if (schedule.enabled && (!Array.isArray(periods) || periods.length < 1 || periods.length > 24)) throw new Error('提醒分时段需要配置 1 至 24 个时段');
  const segments = [];
  for (const period of periods || []) {
    if (!period || !CLOCK.test(period.start || '') || !CLOCK.test(period.end || '') || !LEVELS.includes(period.level)) throw new Error('提醒分时段字段无效');
    const start = minutes(period.start), end = minutes(period.end);
    if (start === end) throw new Error('提醒分时段开始和结束时间不能相同');
    if (start < end) segments.push([start, end]); else segments.push([start, 1440], [0, end]);
  }
  segments.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < segments.length; i += 1) if (segments[i][0] < segments[i - 1][1]) throw new Error('提醒分时段不能重叠');
  return { enabled: Boolean(schedule.enabled), timezone, periods: (periods || []).map(p => ({ start: p.start, end: p.end, level: p.level })) };
}

function resolveLevel(schedule, now = new Date(), fallback = 'active') {
  if (!schedule?.enabled) return fallback;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: schedule.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const current = Number(values.hour) * 60 + Number(values.minute);
  const match = schedule.periods.find(period => {
    const start = minutes(period.start), end = minutes(period.end);
    return start < end ? current >= start && current < end : current >= start || current < end;
  });
  return match?.level || fallback;
}

function parse(value, fallback) { try { return JSON.parse(value); } catch { return fallback; } }

class AlertStore {
  constructor(store) {
    this.store = store;
    this.db = store.db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS alert_settings (
        id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0,
        timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai', default_level TEXT NOT NULL DEFAULT 'active',
        level_schedule_json TEXT NOT NULL DEFAULT '{"enabled":false,"timezone":"Asia/Shanghai","periods":[]}',
        cooldown_minutes INTEGER NOT NULL DEFAULT 60, recovery_enabled INTEGER NOT NULL DEFAULT 0,
        channel_ids_json TEXT NOT NULL DEFAULT '[]', updated_by TEXT, updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS alert_group_rules (
        platform_id TEXT NOT NULL DEFAULT '', group_id TEXT NOT NULL, group_name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0,
        detectors_json TEXT NOT NULL DEFAULT '["iq","fingerprint"]', cooldown_minutes INTEGER,
        channel_ids_json TEXT NOT NULL DEFAULT '[]', updated_at INTEGER NOT NULL,
        PRIMARY KEY(platform_id, group_id)
      );
      CREATE TABLE IF NOT EXISTS alert_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, dedupe_key TEXT NOT NULL UNIQUE,
        detector TEXT NOT NULL, platform_id TEXT NOT NULL DEFAULT '', group_id TEXT NOT NULL, group_name TEXT NOT NULL, run_id TEXT,
        outcome TEXT NOT NULL, level TEXT NOT NULL, status TEXT NOT NULL, suppressed_reason TEXT,
        payload_json TEXT NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS alert_events_group_idx ON alert_events(group_id, detector, created_at DESC);
      CREATE TABLE IF NOT EXISTS alert_deliveries (
        id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL REFERENCES alert_events(id) ON DELETE CASCADE,
        channel_id TEXT NOT NULL, status TEXT NOT NULL, response_json TEXT, error_message TEXT, created_at INTEGER NOT NULL
      );
    `);
    this.#migrateLegacyRules();
    this.#ensureColumn('alert_events', 'platform_id', "TEXT NOT NULL DEFAULT ''");
    this.db.exec('CREATE INDEX IF NOT EXISTS alert_group_rules_platform_idx ON alert_group_rules(platform_id, group_name COLLATE NOCASE)');
    this.db.prepare('INSERT OR IGNORE INTO alert_settings(id,updated_at) VALUES (1,?)').run(Date.now());
  }

  #ensureColumn(table, name, declaration) {
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.some(column => column.name === name)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${declaration}`);
  }

  #migrateLegacyRules() {
    const columns = this.db.prepare('PRAGMA table_info(alert_group_rules)').all();
    if (!columns.length || columns.some(column => column.name === 'platform_id')) return;
    this.db.transaction(() => {
      this.db.exec(`
        CREATE TABLE alert_group_rules_v2 (
          platform_id TEXT NOT NULL DEFAULT '', group_id TEXT NOT NULL, group_name TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 0, detectors_json TEXT NOT NULL DEFAULT '["iq","fingerprint"]',
          cooldown_minutes INTEGER, channel_ids_json TEXT NOT NULL DEFAULT '[]', updated_at INTEGER NOT NULL,
          PRIMARY KEY(platform_id, group_id)
        );
        INSERT INTO alert_group_rules_v2(group_id,group_name,enabled,detectors_json,cooldown_minutes,channel_ids_json,updated_at)
          SELECT group_id,group_name,enabled,detectors_json,cooldown_minutes,channel_ids_json,updated_at FROM alert_group_rules;
        DROP TABLE alert_group_rules;
        ALTER TABLE alert_group_rules_v2 RENAME TO alert_group_rules;
      `);
    })();
  }

  settings() {
    const row = this.db.prepare('SELECT * FROM alert_settings WHERE id=1').get();
    return {
      enabled: Boolean(row.enabled), timezone: row.timezone, defaultLevel: LEVELS.includes(row.default_level) ? row.default_level : 'active',
      levelSchedule: parse(row.level_schedule_json, { enabled: false, timezone: row.timezone, periods: [] }),
      cooldownMinutes: Math.max(0, Number(row.cooldown_minutes) || 0), recoveryEnabled: Boolean(row.recovery_enabled),
      channelIds: parse(row.channel_ids_json, []), updatedBy: row.updated_by || '', updatedAt: row.updated_at
    };
  }

  saveSettings(input, updatedBy = '') {
    input = input || {};
    const current = this.settings();
    const timezone = String(input.timezone || current.timezone || 'Asia/Shanghai');
    try { new Intl.DateTimeFormat('en-GB', { timeZone: timezone }); } catch { throw new Error('提醒时区无效'); }
    const submittedLevel = input.defaultLevel ?? input.default_level;
    if (submittedLevel != null && !LEVELS.includes(submittedLevel)) throw new Error('提醒级别无效');
    const defaultLevel = submittedLevel == null ? current.defaultLevel : submittedLevel;
    const schedule = validateSchedule(input.levelSchedule ?? input.level_schedule ?? current.levelSchedule);
    const cooldownMinutes = Math.min(10080, Math.max(0, Number(input.cooldownMinutes ?? input.cooldown_minutes ?? current.cooldownMinutes) || 0));
    const channelIds = [...new Set((Array.isArray(input.channelIds) ? input.channelIds : Array.isArray(input.channel_ids) ? input.channel_ids : current.channelIds).map(String).filter(Boolean))].slice(0, 100);
    this.db.prepare(`UPDATE alert_settings SET enabled=?, timezone=?, default_level=?, level_schedule_json=?, cooldown_minutes=?, recovery_enabled=?, channel_ids_json=?, updated_by=?, updated_at=? WHERE id=1`)
      .run(input.enabled === true ? 1 : 0, timezone, defaultLevel, JSON.stringify(schedule), cooldownMinutes, (input.recoveryEnabled ?? input.recovery_enabled) === true ? 1 : 0, JSON.stringify(channelIds), String(updatedBy || '').slice(0, 120), Date.now());
    return this.settings();
  }

  rules() { return this.db.prepare('SELECT * FROM alert_group_rules ORDER BY platform_id, group_name COLLATE NOCASE').all().map(this.#publicRule); }
  rule(groupId, platformId = '') {
    const id = String(groupId), platform = String(platformId || '');
    const row = this.db.prepare('SELECT * FROM alert_group_rules WHERE platform_id=? AND group_id=?').get(platform, id)
      || (platform ? this.db.prepare('SELECT * FROM alert_group_rules WHERE platform_id=? AND group_id=?').get('', id) : null);
    return row ? this.#publicRule(row) : null;
  }
  saveRule(input) {
    input = input || {};
    const platformId = String(input.platformId ?? input.platform_id ?? '').trim().toLowerCase();
    if (platformId && !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(platformId)) throw new Error('主站模型平台编号无效');
    const groupId = String(input.groupId ?? input.group_id ?? '').trim(); if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,99}$/.test(groupId)) throw new Error('分组编号无效');
    const submittedDetectors = Array.isArray(input.detectors) ? input.detectors : [];
    if (submittedDetectors.some(value => !['iq', 'fingerprint', 'pelican'].includes(value))) throw new Error('检测类型无效');
    const detectors = [...new Set(submittedDetectors)];
    const channels = [...new Set((Array.isArray(input.channelIds) ? input.channelIds : Array.isArray(input.channel_ids) ? input.channel_ids : []).map(String).filter(Boolean))].slice(0, 100);
    const rawCooldown = input.cooldownMinutes ?? input.cooldown_minutes;
    const cooldown = rawCooldown == null ? null : Math.min(10080, Math.max(0, Number(rawCooldown) || 0));
    this.db.prepare(`INSERT INTO alert_group_rules(platform_id,group_id,group_name,enabled,detectors_json,cooldown_minutes,channel_ids_json,updated_at) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(platform_id,group_id) DO UPDATE SET group_name=excluded.group_name,enabled=excluded.enabled,detectors_json=excluded.detectors_json,cooldown_minutes=excluded.cooldown_minutes,channel_ids_json=excluded.channel_ids_json,updated_at=excluded.updated_at`)
      .run(platformId, groupId, String(input.groupName ?? input.group_name ?? groupId).slice(0, 200), input.enabled === true ? 1 : 0, JSON.stringify(detectors), cooldown, JSON.stringify(channels), Date.now());
    return this.rule(groupId, platformId);
  }
  replaceRules(inputs) {
    const transaction = this.db.transaction(() => {
      this.db.prepare('DELETE FROM alert_group_rules').run();
      return (inputs || []).map(input => this.saveRule(input));
    });
    return transaction();
  }
  saveAll(settingsInput, rules, updatedBy = '') {
    const transaction = this.db.transaction(() => {
      const settings = this.saveSettings(settingsInput, updatedBy);
      this.db.prepare('DELETE FROM alert_group_rules').run();
      const savedRules = (rules || []).map(input => this.saveRule(input));
      return { settings, rules: savedRules };
    });
    return transaction();
  }
  deleteRule(groupId, platformId = null) {
    if (platformId == null) return this.db.prepare('DELETE FROM alert_group_rules WHERE group_id=?').run(String(groupId));
    return this.db.prepare('DELETE FROM alert_group_rules WHERE platform_id=? AND group_id=?').run(String(platformId), String(groupId));
  }

  recent(groupId, detector, since, platformId = '') { return this.db.prepare('SELECT * FROM alert_events WHERE platform_id=? AND group_id=? AND detector=? AND created_at>=? ORDER BY id DESC LIMIT 1').get(String(platformId || ''), String(groupId), detector, since); }
  findEvent(dedupeKey) { return this.db.prepare('SELECT * FROM alert_events WHERE dedupe_key=?').get(String(dedupeKey)); }
  insertEvent(event) {
    const result = this.db.prepare(`INSERT INTO alert_events(dedupe_key,detector,platform_id,group_id,group_name,run_id,outcome,level,status,suppressed_reason,payload_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(event.dedupeKey, event.detector, String(event.platformId || ''), event.groupId, event.groupName, event.runId == null ? null : String(event.runId), event.outcome, event.level, event.status, event.suppressedReason || null, JSON.stringify(event.payload || {}), event.createdAt || Date.now());
    this.db.prepare('DELETE FROM alert_events WHERE id <= (SELECT COALESCE(MAX(id), 0) - 10000 FROM alert_events)').run();
    return this.db.prepare('SELECT * FROM alert_events WHERE id=?').get(result.lastInsertRowid);
  }
  addDelivery(eventId, channelId, result) {
    this.db.prepare('INSERT INTO alert_deliveries(event_id,channel_id,status,response_json,error_message,created_at) VALUES(?,?,?,?,?,?)')
      .run(eventId, String(channelId), result?.status || 'failed', result ? JSON.stringify(result).slice(0, 10000) : null, result?.error ? String(result.error).slice(0, 500) : null, Date.now());
  }
  events(limit = 100) {
    return this.db.prepare('SELECT * FROM alert_events ORDER BY id DESC LIMIT ?').all(Math.min(500, Math.max(1, Number(limit) || 100))).map(row => ({ ...row, payload: parse(row.payload_json, {}) }));
  }
  deliveries(eventId) { return this.db.prepare('SELECT * FROM alert_deliveries WHERE event_id=? ORDER BY id').all(eventId); }

  #publicRule(row) { return { platformId: row.platform_id || '', groupId: row.group_id, groupName: row.group_name, enabled: Boolean(row.enabled), detectors: parse(row.detectors_json, []), cooldownMinutes: row.cooldown_minutes == null ? null : Number(row.cooldown_minutes), channelIds: parse(row.channel_ids_json, []) }; }
}

module.exports = { AlertStore, LEVELS, resolveLevel, validateSchedule };

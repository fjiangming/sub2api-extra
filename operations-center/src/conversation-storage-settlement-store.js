'use strict';

const crypto = require('node:crypto');
const { z } = require('zod');
const { DateTime } = require('luxon');
const { platformIdSchema, target, invalid } = require('./services/conversation-push-policy');
const { decimal } = require('./conversation-storage-billing-store');

const scopeSchema = z.object({ platform: platformIdSchema, cutoff: z.string().max(35) }).strict();
const moneySchema = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/);
const createSchema = scopeSchema.extend({ requestId: z.string().uuid(), previewToken: z.string().regex(/^[a-f0-9]{64}$/),
  actualAmount: moneySchema, note: z.string().trim().max(1000).default('') });
const editSchema = z.object({ version: z.number().int().positive(), actualAmount: moneySchema, note: z.string().trim().max(1000).default('') }).strict();
const listSchema = z.object({ platform: platformIdSchema.optional(), page: z.coerce.number().int().min(1).max(1000000).default(1) }).strict();
const availableSql = `FROM cl_push_storage_usage u WHERE u.platform_id=? AND u.delivered_at<?
  AND NOT EXISTS(SELECT 1 FROM cl_push_storage_settlement_items i WHERE i.usage_id=u.id)`;
const signed = value => { const n = BigInt(value || 0); return n < 0n ? '-' + decimal(-n) : decimal(n); };
const micros = amount => { const [whole, fraction = ''] = amount.split('.'); return BigInt(whole) * 1000000n + BigInt(fraction.padEnd(2, '0')) * 10000n; };
function parse(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) throw invalid('结算参数无效，金额须为非负人民币且最多两位小数');
  return result.data;
}
function publicRow(row) {
  const unpriced = Number(row.valuation_unpriced || 0), known = row.valuation_micros ?? row.system_micros;
  return { id: row.id, requestId: row.request_id, platform: row.platform_id, platformName: row.platform_name,
    startAt: row.start_at === null ? null : Number(row.start_at), endAt: Number(row.end_at), createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
    version: Number(row.version), actualAmount: decimal(row.actual_micros), systemAmount: unpriced ? null : decimal(known),
    difference: unpriced ? null : signed(BigInt(row.actual_micros) - BigInt(known)), note: row.note, ...JSON.parse(row.snapshot_json),
    originalSystemAmount: decimal(row.system_micros), knownSystemAmount: decimal(known), unpricedFiles: unpriced,
    priceAdjustments: Number(row.valuation_adjustments || 0), priceUpdatedAt: Number(row.valuation_at || 0), modelsBasis: 'original_settlement' };
}

const valuedColumns = 's.*,v.known_micros valuation_micros,v.unpriced valuation_unpriced,v.adjustments valuation_adjustments,v.updated_at valuation_at';
const valuedTables = 'cl_push_storage_settlements s LEFT JOIN cl_push_storage_settlement_valuations v ON v.settlement_id=s.id';

class ConversationStorageSettlementStore {
  constructor(push) { this.push = push; this.db = push.db; this.now = push.now; }
  initialize() {
    this.db.exec(`CREATE TABLE IF NOT EXISTS cl_push_storage_settlements(
      id TEXT PRIMARY KEY,request_id TEXT NOT NULL UNIQUE,digest TEXT NOT NULL,platform_id TEXT NOT NULL,platform_name TEXT NOT NULL,
      start_at INTEGER,end_at INTEGER NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,version INTEGER NOT NULL,
      actual_micros INTEGER NOT NULL CHECK(actual_micros>=0),system_micros INTEGER NOT NULL CHECK(system_micros>=0),
      note TEXT NOT NULL,snapshot_json TEXT NOT NULL,UNIQUE(platform_id,end_at));
      CREATE INDEX IF NOT EXISTS cl_storage_settlement_time ON cl_push_storage_settlements(platform_id,end_at DESC);
      CREATE TABLE IF NOT EXISTS cl_push_storage_settlement_items(
        usage_id TEXT PRIMARY KEY,settlement_id TEXT NOT NULL REFERENCES cl_push_storage_settlements(id),amount_micros INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS cl_storage_settlement_items ON cl_push_storage_settlement_items(settlement_id);
      CREATE TABLE IF NOT EXISTS cl_push_storage_settlement_revisions(
        settlement_id TEXT NOT NULL REFERENCES cl_push_storage_settlements(id),version INTEGER NOT NULL,
        actual_micros INTEGER NOT NULL,note TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(settlement_id,version));`);
    return this;
  }
  scope(input) {
    const value = parse(scopeSchema, input);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(value.cutoff)) throw invalid('截止时间须包含秒和时区');
    const date = DateTime.fromISO(value.cutoff, { setZone: true }), endAt = date.toMillis();
    if (!date.isValid || !Number.isSafeInteger(endAt) || endAt <= 0 || endAt > this.now()) throw invalid('结算截止时间无效或晚于当前时间');
    return { platform: value.platform, endAt };
  }
  latest(platform) { return this.db.prepare('SELECT * FROM cl_push_storage_settlements WHERE platform_id=? ORDER BY end_at DESC LIMIT 1').get(platform); }
  snapshot({ platform, endAt }) {
    if (this.push.pricing.repricing(platform)) throw invalid('该平台正在追溯重算价格，完成后才可预览或确认结算', 'STORAGE_SETTLEMENT_REPRICING', 409);
    const previous = this.latest(platform), startAt = previous?.end_at ?? null;
    if (startAt !== null && endAt <= startAt) throw invalid('截止时间须晚于该平台上一批结算，不能重复或交叉结算', 'STORAGE_SETTLEMENT_ORDER', 409);
    const name = target(this.push.policy(), platform)?.name || this.db.prepare('SELECT platform_name FROM cl_push_storage_usage WHERE platform_id=? ORDER BY delivered_at DESC LIMIT 1').get(platform)?.platform_name;
    if (!name && !previous) throw invalid('推送平台不存在');
    const row = this.db.prepare(`SELECT COUNT(*) files,COALESCE(SUM(u.bytes),0) bytes,COALESCE(SUM(u.records),0) records,
      COALESCE(SUM(u.amount_micros),0) amount,SUM(CASE WHEN u.amount_micros IS NULL THEN 1 ELSE 0 END) unpriced,
      SUM(CASE WHEN u.delivered_at<? THEN 1 ELSE 0 END) late_files,MIN(u.delivered_at) first_delivery,MAX(u.delivered_at) last_delivery,
      COALESCE(MAX(u.rowid),0) upper ${availableSql}`)
      .safeIntegers(true).get(startAt || 0, platform, endAt);
    const models = this.db.prepare(`SELECT u.model,COUNT(*) files,SUM(u.bytes) bytes,SUM(u.amount_micros) amount ${availableSql}
      GROUP BY u.model ORDER BY u.model LIMIT 1001`).safeIntegers(true).all(platform, endAt);
    const summary = { files: Number(row.files), bytes: Number(row.bytes), records: Number(row.records), terabytes: decimal(row.bytes, 12),
      unpricedFiles: Number(row.unpriced || 0), lateFiles: Number(row.late_files || 0), modelsTruncated: models.length > 1000,
      firstDeliveryAt: row.first_delivery === null ? null : Number(row.first_delivery), lastDeliveryAt: row.last_delivery === null ? null : Number(row.last_delivery),
      models: models.slice(0, 1000).map(item => ({ model: item.model, files: Number(item.files), bytes: Number(item.bytes), amount: item.amount === null ? null : decimal(item.amount) })) };
    const previewToken = crypto.createHmac('sha256', this.push.archive.key).update(JSON.stringify([platform, startAt, endAt,
      String(row.upper), String(row.amount), summary, this.push.rates.version()])).digest('hex');
    return { platform, platformName: name || previous.platform_name, startAt, endAt, systemAmount: decimal(row.amount), ...summary, previewToken };
  }
  preview(input) { const scope = this.scope(input); return this.db.transaction(() => this.snapshot(scope))(); }
  write(action) {
    try { return this.push.write(action); }
    catch (error) {
      if (/^SQLITE_(?:BUSY|LOCKED)/.test(error.code || '')) throw invalid('归档正在写入，请稍后重试', 'STORAGE_SETTLEMENT_BUSY', 503);
      throw error;
    }
  }
  create(input) {
    const value = parse(createSchema, input), scope = this.scope({ platform: value.platform, cutoff: value.cutoff });
    const digest = crypto.createHash('sha256').update(JSON.stringify([scope, String(micros(value.actualAmount)), value.note])).digest('hex');
    return this.write(() => {
      const existing = this.db.prepare('SELECT * FROM cl_push_storage_settlements WHERE request_id=?').get(value.requestId);
      if (existing) {
        if (existing.digest !== digest) throw invalid('同一提交标识不能用于不同结算', 'STORAGE_SETTLEMENT_CONFLICT', 409);
        return { settlement: publicRow(this.db.prepare(`SELECT ${valuedColumns} FROM ${valuedTables} WHERE s.id=?`).safeIntegers(true).get(existing.id)), reused: true };
      }
      const snapshot = this.snapshot(scope);
      if (snapshot.previewToken !== value.previewToken) throw invalid('待结算数据已变化，请重新预览', 'STORAGE_SETTLEMENT_CHANGED', 409);
      if (snapshot.unpricedFiles) throw invalid('本批存在未定价凭证，请先配置单价并补记；免费数据须明确设置零单价', 'STORAGE_SETTLEMENT_UNPRICED', 409);
      const id = crypto.randomUUID(), at = this.now(), actual = micros(value.actualAmount), system = BigInt(snapshot.systemAmount.replace('.', ''));
      const { previewToken, systemAmount, platform, platformName, startAt, endAt, ...summary } = snapshot;
      this.db.prepare(`INSERT INTO cl_push_storage_settlements(id,request_id,digest,platform_id,platform_name,start_at,end_at,
        created_at,updated_at,version,actual_micros,system_micros,note,snapshot_json) VALUES(?,?,?,?,?,?,?,?,?,1,?,?,?,?)`)
        .run(id, value.requestId, digest, platform, platformName, startAt, endAt, at, at, actual, system, value.note, JSON.stringify(summary));
      // Claim and freeze each receipt in the same transaction as its batch. Late receipts remain available for the next batch.
      this.db.prepare(`INSERT INTO cl_push_storage_settlement_items(usage_id,settlement_id,amount_micros)
        SELECT u.id,?,u.amount_micros ${availableSql}`).run(id, platform, endAt);
      this.db.prepare('INSERT INTO cl_push_storage_settlement_revisions VALUES(?,1,?,?,?)').run(id, actual, value.note, at);
      return { settlement: publicRow(this.db.prepare('SELECT * FROM cl_push_storage_settlements WHERE id=?').safeIntegers(true).get(id)), reused: false };
    });
  }
  update(id, input) {
    if (!z.string().uuid().safeParse(id).success) throw invalid('结算批次无效');
    const value = parse(editSchema, input), actual = micros(value.actualAmount);
    return this.write(() => {
      const row = this.db.prepare('SELECT * FROM cl_push_storage_settlements WHERE id=?').get(id);
      if (!row) throw invalid('结算批次不存在', 'STORAGE_SETTLEMENT_NOT_FOUND', 404);
      const read = () => publicRow(this.db.prepare(`SELECT ${valuedColumns} FROM ${valuedTables} WHERE s.id=?`).safeIntegers(true).get(id));
      if (BigInt(row.actual_micros) === actual && row.note === value.note) return { settlement: read(), reused: true };
      if (row.version !== value.version) throw invalid('结算记录已更新，请刷新后重试', 'STORAGE_SETTLEMENT_CONFLICT', 409);
      const at = this.now();
      this.db.prepare('UPDATE cl_push_storage_settlements SET actual_micros=?,note=?,version=version+1,updated_at=? WHERE id=?').run(actual, value.note, at, id);
      this.db.prepare('INSERT INTO cl_push_storage_settlement_revisions VALUES(?,?,?,?,?)').run(id, row.version + 1, actual, value.note, at);
      return { settlement: read(), reused: false };
    });
  }
  report(input = {}) {
    const { platform, page } = parse(listSchema, input), sql = platform ? ' WHERE s.platform_id=?' : '', args = platform ? [platform] : [];
    return this.db.transaction(() => {
      const total = this.db.prepare(`SELECT COUNT(*) files,COALESCE(SUM(s.actual_micros),0) actual,COALESCE(SUM(s.system_micros),0) original,
        COALESCE(SUM(COALESCE(v.known_micros,s.system_micros)),0) system,COALESCE(SUM(v.unpriced),0) unpriced
        FROM ${valuedTables}${sql}`).safeIntegers(true).get(...args);
      const items = this.db.prepare(`SELECT ${valuedColumns} FROM ${valuedTables}${sql} ORDER BY s.end_at DESC,s.platform_id LIMIT 20 OFFSET ?`).safeIntegers(true).all(...args, (page - 1) * 20);
      const pending = this.db.prepare(`SELECT COUNT(*) files,COALESCE(SUM(u.amount_micros),0) amount,
        SUM(CASE WHEN u.amount_micros IS NULL THEN 1 ELSE 0 END) unpriced FROM cl_push_storage_usage u
        WHERE NOT EXISTS(SELECT 1 FROM cl_push_storage_settlement_items i WHERE i.usage_id=u.id)${platform ? ' AND u.platform_id=?' : ''}`).safeIntegers(true).get(...args);
      return { currency: 'CNY', timezone: 'Asia/Shanghai', basis: 'delivered_at', page, total: Number(total.files), pages: Math.ceil(Number(total.files) / 20),
        repricingActive: this.push.pricing.repricing(platform),
        summary: { actualAmount: decimal(total.actual), systemAmount: total.unpriced ? null : decimal(total.system), difference: total.unpriced ? null : signed(total.actual - total.system),
          originalSystemAmount: decimal(total.original), knownSystemAmount: decimal(total.system), settledUnpricedFiles: Number(total.unpriced),
          unsettledAmount: decimal(pending.amount), unsettledFiles: Number(pending.files), unpricedFiles: Number(pending.unpriced || 0) },
        items: items.map(publicRow), platforms: this.db.prepare(`SELECT platform_id id,platform_name name FROM cl_push_storage_usage
          UNION SELECT platform_id,platform_name FROM cl_push_storage_settlements`).all(),
        lastCutoff: platform ? this.latest(platform)?.end_at ?? null : null };
    })();
  }
}

module.exports = { ConversationStorageSettlementStore };

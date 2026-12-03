'use strict';

const crypto = require('node:crypto');
const { z } = require('zod');
const { DateTime } = require('luxon');
const { storageRatesSchema, platformIdSchema, targets, target, invalid } = require('./services/conversation-push-policy');

const MAX_BOOKS = 512, MAX_RATE_ROWS = 20000;
const listSchema = z.object({ platform: platformIdSchema.optional(), page: z.coerce.number().int().min(1).max(1000000).default(1) }).strict();
const createSchema = z.object({ platform: platformIdSchema, version: z.number().int().positive(), requestId: z.string().uuid(),
  effectiveAt: z.string().max(35), rates: storageRatesSchema.refine(rows => rows.length > 0), note: z.string().trim().max(300).default(''),
  replaces: z.string().uuid().optional() }).strict();
const cancelSchema = z.object({ version: z.number().int().positive() }).strict();
function parse(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) throw invalid('分时价表参数无效，模型不能重复，单价须为非负数且最多四位小数');
  return result.data;
}
function effectiveTime(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(value)) throw invalid('生效时间须包含秒和时区');
  const date = DateTime.fromISO(value, { setZone: true }), at = date.toMillis();
  if (!date.isValid || !Number.isSafeInteger(at) || at <= 0 || date.year > 2100) throw invalid('生效时间无效');
  return at;
}

class ConversationStorageRatesStore {
  constructor(push) { this.push = push; this.db = push.db; this.now = push.now; this.cache = new Map(); }
  initialize() {
    this.db.exec(`CREATE TABLE IF NOT EXISTS cl_push_storage_rates_state(singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL);
      INSERT OR IGNORE INTO cl_push_storage_rates_state VALUES(1,1);
      CREATE TABLE IF NOT EXISTS cl_push_storage_rate_books(
        id TEXT PRIMARY KEY,platform_id TEXT NOT NULL,platform_name TEXT NOT NULL,effective_at INTEGER NOT NULL,
        rates_json TEXT NOT NULL,rate_version INTEGER NOT NULL,created_at INTEGER NOT NULL,cancelled_at INTEGER NOT NULL DEFAULT 0,
        request_id TEXT NOT NULL UNIQUE,digest TEXT NOT NULL,note TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS cl_storage_rate_point ON cl_push_storage_rate_books(platform_id,effective_at) WHERE cancelled_at=0;
      CREATE INDEX IF NOT EXISTS cl_storage_rate_history ON cl_push_storage_rate_books(platform_id,effective_at DESC,id);`);
    if (!this.db.pragma('table_info(cl_push_storage_rate_books)').some(row => row.name === 'superseded_by')) {
      this.db.exec("ALTER TABLE cl_push_storage_rate_books ADD COLUMN superseded_by TEXT NOT NULL DEFAULT ''");
    }
    return this;
  }
  version() { return this.db.prepare('SELECT version FROM cl_push_storage_rates_state WHERE singleton=1').get().version; }
  latest(platform, at) {
    return this.db.prepare(`SELECT * FROM cl_push_storage_rate_books WHERE platform_id=? AND cancelled_at=0 AND effective_at<=?
      ORDER BY effective_at DESC LIMIT 1`).get(platform, at);
  }
  resolve(platform, model, at, billing) {
    const book = this.latest(platform, at);
    if (!book) {
      const rate = billing.rates.find(row => row.model === model);
      return rate ? { ...rate, version: billing.version, bookId: '', effectiveAt: 0 } : null;
    }
    if (!this.cache.has(book.id)) {
      if (this.cache.size >= 32) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(book.id, new Map(JSON.parse(book.rates_json).map(row => [row.model, row.price])));
    }
    const price = this.cache.get(book.id).get(model);
    return price === undefined ? null : { price, version: book.rate_version, bookId: book.id, effectiveAt: book.effective_at };
  }
  snapshot(policy, filter, at) {
    const prices = [];
    for (const platform of targets(policy).filter(row => row.billing?.enabled && (!filter.platform || row.id === filter.platform))) {
      const books = this.db.prepare(`SELECT * FROM cl_push_storage_rate_books WHERE platform_id=? AND cancelled_at=0 ORDER BY effective_at`).all(platform.id);
      if (!books.length) {
        prices.push(...platform.billing.rates.filter(rate => !filter.model || rate.model === filter.model)
          .map(rate => ({ platform: platform.id, model: rate.model, price: rate.price, version: platform.billing.version })));
        continue;
      }
      const models = new Map();
      for (let index = 0; index < books.length && books[index].effective_at <= at; index++) {
        const book = books[index];
        for (const rate of JSON.parse(book.rates_json)) {
          if (filter.model && rate.model !== filter.model) continue;
          if (!models.has(rate.model)) models.set(rate.model, { platform: platform.id, model: rate.model, periods: [] });
          models.get(rate.model).periods.push({ price: rate.price, version: book.rate_version, bookId: book.id,
            from: book.effective_at, to: books[index + 1]?.effective_at ?? null });
        }
      }
      prices.push(...models.values());
    }
    return prices;
  }
  publicBook(row) {
    if (!row) return null;
    const next = this.db.prepare(`SELECT MIN(effective_at) at FROM cl_push_storage_rate_books
      WHERE platform_id=? AND cancelled_at=0 AND effective_at>?`).get(row.platform_id, row.effective_at).at;
    return { id: row.id, platform: row.platform_id, platformName: row.platform_name, effectiveAt: row.effective_at, endAt: next,
      version: row.rate_version, createdAt: row.created_at, cancelledAt: row.cancelled_at, supersededBy: row.superseded_by,
      note: row.note, rates: JSON.parse(row.rates_json), revaluation: this.push.repricing.summary(row.id) };
  }
  report(input = {}) {
    const { platform: selected, page } = parse(listSchema, input);
    return this.db.transaction(() => {
      const policy = this.push.policy(), configured = targets(policy).filter(row => row.enabled || row.endpoint || row.url);
      const platforms = new Map(configured.map(row => [row.id, { id: row.id, name: row.name, billingEnabled: row.billing.enabled }]));
      for (const row of this.db.prepare('SELECT platform_id,platform_name FROM cl_push_storage_rate_books GROUP BY platform_id').all()) {
        if (!platforms.has(row.platform_id)) platforms.set(row.platform_id, { id: row.platform_id, name: row.platform_name, billingEnabled: false });
      }
      const platform = selected || configured.find(row => row.billing.enabled)?.id || platforms.keys().next().value || '';
      const destination = target(policy, platform), at = this.now(), current = platform ? this.latest(platform, at) : null;
      const total = this.db.prepare('SELECT COUNT(*) n FROM cl_push_storage_rate_books WHERE platform_id=?').get(platform).n;
      const items = this.db.prepare('SELECT * FROM cl_push_storage_rate_books WHERE platform_id=? ORDER BY effective_at DESC,id LIMIT 20 OFFSET ?')
        .all(platform, (page - 1) * 20).map(row => this.publicBook(row));
      return { version: this.version(), basis: 'delivered_at', timezone: 'Asia/Shanghai', now: at, platform, platforms: [...platforms.values()],
        billingEnabled: Boolean(destination?.billing.enabled), editable: configured.some(row => row.id === platform),
        pricingActive: this.push.pricing.pending(), total, page, pages: Math.ceil(total / 20), items,
        current: this.publicBook(current) || { id: '', platform, version: destination?.billing.version || 1, effectiveAt: 0, endAt: null,
          rates: destination?.billing.rates || [] } };
    })();
  }
  write(action) {
    try { return this.push.write(action); }
    catch (error) {
      if (/^SQLITE_(?:BUSY|LOCKED)/.test(error.code || '')) throw invalid('归档正在写入，请稍后重试', 'STORAGE_RATES_BUSY', 503);
      throw error;
    }
  }
  checkVersion(version) {
    if (version !== this.version()) throw invalid('价表已更新，请刷新后重试', 'STORAGE_RATES_CONFLICT', 409);
    if (this.push.pricing.pending()) throw invalid('请先完成当前调价重算或补记任务', 'STORAGE_RATES_PRICING_ACTIVE', 409);
  }
  create(input) {
    const value = parse(createSchema, input), at = effectiveTime(value.effectiveAt);
    const rates = value.rates.sort((a, b) => a.model < b.model ? -1 : a.model > b.model ? 1 : 0), json = JSON.stringify(rates);
    const digest = crypto.createHash('sha256').update(JSON.stringify([value.platform, at, rates, value.note, ...(value.replaces ? [value.replaces] : [])])).digest('hex');
    return this.write(() => {
      const existing = this.db.prepare('SELECT * FROM cl_push_storage_rate_books WHERE request_id=?').get(value.requestId);
      if (existing) {
        if (existing.digest !== digest) throw invalid('同一提交标识不能用于不同价表', 'STORAGE_RATES_CONFLICT', 409);
        return { book: this.publicBook(existing), version: this.version(), pricing: this.push.pricing.status(), reused: true };
      }
      this.checkVersion(value.version);
      const destination = target(this.push.policy(), value.platform);
      if (!destination || !(destination.enabled || destination.endpoint || destination.url)) throw invalid('推送平台不存在');
      const replaced = value.replaces ? this.db.prepare('SELECT * FROM cl_push_storage_rate_books WHERE id=?').get(value.replaces) : null;
      if (value.replaces && (!replaced || replaced.cancelled_at || replaced.platform_id !== value.platform || replaced.effective_at !== at || !at)) {
        throw invalid('待更正价表已变化，请刷新后重试', 'STORAGE_RATES_CONFLICT', 409);
      }
      const count = this.db.prepare('SELECT COUNT(*) n FROM cl_push_storage_rate_books WHERE platform_id=? AND cancelled_at=0').get(value.platform).n;
      if (!replaced && count >= MAX_BOOKS) throw invalid('该平台的有效价表已达上限');
      if (!replaced && this.db.prepare('SELECT 1 FROM cl_push_storage_rate_books WHERE platform_id=? AND effective_at=? AND cancelled_at=0').get(value.platform, at)) {
        throw invalid('该平台在同一时刻已有价表', 'STORAGE_RATES_DUPLICATE', 409);
      }
      const rows = this.db.prepare('SELECT COALESCE(SUM(json_array_length(rates_json)),0) n FROM cl_push_storage_rate_books WHERE cancelled_at=0').get().n;
      if (rows - (replaced ? JSON.parse(replaced.rates_json).length : 0) + rates.length + (count ? 0 : destination.billing.rates.length) > MAX_RATE_ROWS) throw invalid('分时模型定价总数已达上限');
      const insert = this.db.prepare(`INSERT INTO cl_push_storage_rate_books(id,platform_id,platform_name,effective_at,rates_json,rate_version,created_at,request_id,digest,note)
        VALUES(?,?,?,?,?,?,?,?,?,?)`), now = this.now(), version = value.version + 1;
      // Freeze the pre-schedule base so later platform edits cannot reprice earlier periods.
      if (!count) insert.run(crypto.randomUUID(), value.platform, destination.name, 0, JSON.stringify(destination.billing.rates),
        destination.billing.version, now, 'baseline:' + value.platform, '', '原基础价表');
      const id = crypto.randomUUID();
      if (replaced) this.db.prepare('UPDATE cl_push_storage_rate_books SET cancelled_at=?,superseded_by=? WHERE id=?').run(now, id, replaced.id);
      insert.run(id, value.platform, destination.name, at, json, version, now, value.requestId, digest, value.note);
      this.db.prepare('UPDATE cl_push_storage_rates_state SET version=? WHERE singleton=1').run(version);
      const book = this.publicBook(this.db.prepare('SELECT * FROM cl_push_storage_rate_books WHERE id=?').get(id));
      const pricing = this.push.repricing.request(book);
      return { book: this.publicBook(this.db.prepare('SELECT * FROM cl_push_storage_rate_books WHERE id=?').get(id)), version, pricing, reused: false };
    });
  }
  cancel(id, input) {
    if (!z.string().uuid().safeParse(id).success) throw invalid('价表无效');
    const value = parse(cancelSchema, input);
    return this.write(() => {
      const book = this.db.prepare('SELECT * FROM cl_push_storage_rate_books WHERE id=?').get(id);
      if (!book) throw invalid('价表不存在', 'STORAGE_RATES_NOT_FOUND', 404);
      if (book.cancelled_at) return { book: this.publicBook(book), version: this.version(), reused: true };
      this.checkVersion(value.version);
      if (book.effective_at <= this.now()) throw invalid('已生效价表不能撤销，请更正该时段或新增生效时间', 'STORAGE_RATES_EFFECTIVE', 409);
      this.db.prepare('UPDATE cl_push_storage_rate_books SET cancelled_at=? WHERE id=?').run(this.now(), id);
      this.db.prepare('UPDATE cl_push_storage_rates_state SET version=version+1 WHERE singleton=1').run();
      return { book: this.publicBook(this.db.prepare('SELECT * FROM cl_push_storage_rate_books WHERE id=?').get(id)), version: this.version(), reused: false };
    });
  }
}

module.exports = { ConversationStorageRatesStore, MAX_BOOKS, MAX_RATE_ROWS };

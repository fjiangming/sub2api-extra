'use strict';

const crypto = require('node:crypto');
const { z } = require('zod');
const { amountMicros, decimal } = require('./conversation-storage-billing-store');
const { invalid, target } = require('./services/conversation-push-policy');

const signed = value => value < 0n ? '-' + decimal(-value) : decimal(value);

class ConversationStorageRepricingStore {
  constructor(push) { this.push = push; this.db = push.db; this.now = push.now; }
  initialize() {
    this.db.exec(`CREATE INDEX IF NOT EXISTS cl_storage_repricing_seek ON cl_push_storage_usage(platform_id,delivered_at,id);
      CREATE TABLE IF NOT EXISTS cl_push_storage_repricing_runs(
        id TEXT PRIMARY KEY,book_id TEXT NOT NULL UNIQUE,platform_id TEXT NOT NULL,from_at INTEGER NOT NULL,to_at INTEGER,
        requested_at INTEGER NOT NULL,completed_at INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL,
        old_micros INTEGER NOT NULL DEFAULT 0,new_micros INTEGER NOT NULL DEFAULT 0,
        unpriced INTEGER NOT NULL DEFAULT 0,settled INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS cl_push_storage_repricing_changes(
        run_id TEXT NOT NULL,usage_id TEXT NOT NULL,delivered_at INTEGER NOT NULL,model TEXT NOT NULL,bytes INTEGER NOT NULL,
        old_rate TEXT,new_rate TEXT,old_micros INTEGER,new_micros INTEGER,old_book TEXT NOT NULL,new_book TEXT NOT NULL,
        old_version INTEGER NOT NULL,old_effective_at INTEGER NOT NULL,at INTEGER NOT NULL,settlement_id TEXT NOT NULL,
        PRIMARY KEY(run_id,usage_id));
      CREATE TABLE IF NOT EXISTS cl_push_storage_settlement_valuations(
        settlement_id TEXT PRIMARY KEY,known_micros INTEGER NOT NULL,unpriced INTEGER NOT NULL DEFAULT 0,
        adjustments INTEGER NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL);`);
    return this;
  }
  request(book) {
    if (book.effectiveAt > this.now()) return null;
    const id = crypto.randomUUID(), at = this.now(), policy = this.push.policy();
    const scope = { platform: book.platform, bookId: book.id, from: book.effectiveAt, to: book.endAt, version: book.version,
      includeUnpriced: Boolean(target(policy, book.platform)?.billing.enabled) };
    const history = this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='cl_push_jsonl_files'").get()
      ? this.db.prepare('SELECT COALESCE(MAX(rowid),0) n FROM cl_push_jsonl_files').get().n : 0;
    const upper = this.db.prepare('SELECT COALESCE(MAX(rowid),0) n FROM cl_push_storage_usage').get().n;
    const present = this.db.prepare(`SELECT 1 FROM cl_push_storage_usage WHERE platform_id=? AND delivered_at>=? AND delivered_at<? LIMIT 1`)
      .get(book.platform, book.effectiveAt, book.endAt ?? at + 1);
    const status = history || present ? 'pending' : 'done';
    this.db.prepare('DELETE FROM cl_push_storage_pricing WHERE singleton=1').run();
    this.db.prepare(`INSERT INTO cl_push_storage_pricing(singleton,id,status,phase,filters_json,rates_json,policy_version,
      requested_at,updated_at,history_upper,usage_upper,pair_count,kind,scope_json) VALUES(1,?,?,?,?,?,?,?,?,?,?,1,'reprice',?)`)
      .run(id, status, history ? 'history' : 'pricing', JSON.stringify({ platform: book.platform }), JSON.stringify(book.rates),
        policy.version, at, at, history, upper, JSON.stringify(scope));
    this.db.prepare(`INSERT INTO cl_push_storage_repricing_runs(id,book_id,platform_id,from_at,to_at,requested_at,completed_at,status)
      VALUES(?,?,?,?,?,?,?,?)`).run(id, book.id, book.platform, book.effectiveAt, book.endAt, at, status === 'done' ? at : 0, status);
    return this.push.pricing.status();
  }
  summary(id) {
    const row = this.db.prepare('SELECT * FROM cl_push_storage_repricing_runs WHERE id=? OR book_id=? LIMIT 1').safeIntegers(true).get(id, id);
    if (!row) return null;
    return { id: row.id, bookId: row.book_id, platform: row.platform_id, from: Number(row.from_at), to: row.to_at === null ? null : Number(row.to_at),
      status: row.status, requestedAt: Number(row.requested_at), completedAt: Number(row.completed_at), previousAmount: decimal(row.old_micros),
      amount: decimal(row.new_micros), difference: signed(row.new_micros - row.old_micros), unpriced: Number(row.unpriced), settled: Number(row.settled) };
  }
  report(id, input = {}) {
    const result = z.object({ page: z.coerce.number().int().min(1).max(1000000).default(1) }).strict().safeParse(input);
    if (!z.string().uuid().safeParse(id).success || !result.success) throw invalid('重算审计参数无效');
    return this.db.transaction(() => {
      const summary = this.summary(id); if (!summary) throw invalid('重算记录不存在', 'STORAGE_REPRICING_NOT_FOUND', 404);
      const page = result.data.page, total = this.db.prepare('SELECT COUNT(*) n FROM cl_push_storage_repricing_changes WHERE run_id=?').get(summary.id).n;
      const rows = this.db.prepare('SELECT * FROM cl_push_storage_repricing_changes WHERE run_id=? ORDER BY usage_id LIMIT 20 OFFSET ?')
        .safeIntegers(true).all(summary.id, (page - 1) * 20);
      return { ...summary, total, page, pages: Math.ceil(total / 20), items: rows.map(row => ({ usageId: row.usage_id, deliveredAt: Number(row.delivered_at),
        model: row.model, bytes: Number(row.bytes), previousRate: row.old_rate, rate: row.new_rate,
        previousAmount: row.old_micros === null ? null : decimal(row.old_micros), amount: row.new_micros === null ? null : decimal(row.new_micros),
        previousBookId: row.old_book, bookId: row.new_book, previousVersion: Number(row.old_version), previousEffectiveAt: Number(row.old_effective_at),
        changedAt: Number(row.at), settlementId: row.settlement_id })) };
    })();
  }
  adjustSettlement(row, cost, at) {
    const claim = this.db.prepare('SELECT settlement_id FROM cl_push_storage_settlement_items WHERE usage_id=?').get(row.id);
    if (!claim) return '';
    this.db.prepare(`INSERT OR IGNORE INTO cl_push_storage_settlement_valuations(settlement_id,known_micros,updated_at)
      SELECT id,system_micros,? FROM cl_push_storage_settlements WHERE id=?`).run(at, claim.settlement_id);
    this.db.prepare(`UPDATE cl_push_storage_settlement_valuations SET known_micros=known_micros+?,unpriced=unpriced+?,
      adjustments=adjustments+1,updated_at=? WHERE settlement_id=?`)
      .run((cost ?? 0n) - BigInt(row.amount_micros ?? 0), Number(cost === null) - Number(row.amount_micros === null), at, claim.settlement_id);
    return claim.settlement_id;
  }
  price(job, snapshot, allowed) {
    const scope = snapshot.scope, end = Math.min(scope.to ?? job.requested_at + 1, job.requested_at + 1), first = job.cursor < scope.from;
    // A separate delivered_at lower bound makes SQLite rescan the interval instead of seeking past timestamp/ID ties.
    const rows = this.db.prepare(`SELECT rowid sequence,* FROM cl_push_storage_usage INDEXED BY cl_storage_repricing_seek
      WHERE platform_id=? AND (delivered_at,id)${first ? '>=' : '>'}(?,?) AND delivered_at<?
      ORDER BY delivered_at,id LIMIT 100`).safeIntegers(true).all(scope.platform, first ? scope.from : job.cursor, first ? '' : job.cursor_id, end);
    snapshot.priceMap ||= new Map(snapshot.prices.map(row => [row.model, row.price]));
    const update = this.db.prepare(`UPDATE cl_push_storage_usage SET rate=?,amount_micros=?,rate_version=?,rate_book_id=?,rate_effective_at=?,billing_enabled=1 WHERE id=?`);
    const audit = this.db.prepare(`INSERT INTO cl_push_storage_repricing_changes VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    let scanned = 0, updated = 0, cursor = job.cursor, cursorId = job.cursor_id, bytes = 0n, previous = 0n, amount = 0n, unpriced = 0, settled = 0;
    for (const row of rows) {
      if (!allowed()) break;
      scanned++; cursor = Number(row.delivered_at); cursorId = row.id;
      if (row.sequence > job.usage_upper || row.rate === null && !row.billing_enabled && !scope.includeUnpriced) continue;
      const price = snapshot.priceMap.get(row.model) ?? null, cost = price === null ? null : amountMicros(row.bytes, price);
      if (row.rate === price && (row.amount_micros === null ? cost === null : cost !== null && BigInt(row.amount_micros) === cost)
        && row.rate_book_id === scope.bookId && row.rate_version === BigInt(scope.version) && row.rate_effective_at === BigInt(scope.from)) continue;
      const at = this.now(), settlement = this.adjustSettlement(row, cost, at);
      audit.run(job.id, row.id, row.delivered_at, row.model, row.bytes, row.rate, price, row.amount_micros, cost, row.rate_book_id, scope.bookId,
        row.rate_version, row.rate_effective_at, at, settlement);
      update.run(price, cost, scope.version, scope.bookId, scope.from, row.id);
      updated++; bytes += BigInt(row.bytes); previous += BigInt(row.amount_micros ?? 0); amount += cost ?? 0n;
      unpriced += Number(cost === null); settled += Number(Boolean(settlement));
    }
    const completed = !rows.length || scanned === rows.length && rows.length < 100, at = this.now();
    this.db.prepare(`UPDATE cl_push_storage_pricing SET status=?,cursor=?,cursor_id=?,scanned=scanned+?,updated=updated+?,batches=batches+1,
      bytes=bytes+?,amount_micros=amount_micros+?,next_at=?,updated_at=? WHERE singleton=1`)
      .run(completed ? 'done' : 'running', cursor, cursorId, scanned, updated, bytes, amount, at + 1000, at);
    this.db.prepare(`UPDATE cl_push_storage_repricing_runs SET status=?,completed_at=?,old_micros=old_micros+?,new_micros=new_micros+?,
      unpriced=unpriced+?,settled=settled+? WHERE id=?`)
      .run(completed ? 'done' : 'running', completed ? at : 0, previous, amount, unpriced, settled, job.id);
    return { worked: true, scanned, updated, completed };
  }
}

module.exports = { ConversationStorageRepricingStore };

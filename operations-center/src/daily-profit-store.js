'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { AppError } = require('./errors');

function losesKnownSupplier(previous, next) {
  const known = value => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
    Number.isFinite(Number(value)) && Number(value) >= 0;
  if (previous?.supplierComplete === true && known(previous.supplierConsumption) &&
      !(next?.supplierComplete === true && known(next.supplierConsumption))) return true;
  return (previous?.providers || []).some(provider => provider.complete === true && known(provider.cost) &&
    !(next?.providers || []).some(item => String(item.id) === String(provider.id) && item.complete === true && known(item.cost)));
}

class DailyProfitStore {
  constructor(directory, { now = () => Date.now() } = {}) {
    this.directory = directory;
    this.now = now;
  }

  initialize() {
    fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    this.db = new Database(path.join(this.directory, 'daily-profit.sqlite'));
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = FULL');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(`CREATE TABLE IF NOT EXISTS daily_profit_snapshots (
      scope TEXT NOT NULL, date TEXT NOT NULL, payload TEXT NOT NULL, computed_at TEXT NOT NULL,
      PRIMARY KEY(scope,date));
      CREATE TABLE IF NOT EXISTS daily_profit_jobs (
      scope TEXT NOT NULL, date TEXT NOT NULL, generation INTEGER NOT NULL DEFAULT 1,
      attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL,
      lease_until INTEGER NOT NULL DEFAULT 0, lease_token TEXT, last_error TEXT,
      PRIMARY KEY(scope,date));
      CREATE INDEX IF NOT EXISTS daily_profit_due ON daily_profit_jobs(scope,next_attempt_at,lease_until);
      CREATE TABLE IF NOT EXISTS daily_profit_metadata (
      scope TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(scope,key));
      CREATE TABLE IF NOT EXISTS daily_profit_attempts (
      scope TEXT NOT NULL, date TEXT NOT NULL, error_code TEXT, notices TEXT NOT NULL,
      attempted_at TEXT NOT NULL, PRIMARY KEY(scope,date));`);
    if (!this.db.pragma('table_info(daily_profit_jobs)').some(column => column.name === 'fetch_supplier')) {
      this.db.exec('ALTER TABLE daily_profit_jobs ADD COLUMN fetch_supplier INTEGER NOT NULL DEFAULT 0');
    }
  }

  list(scope, start, end) {
    return this.db.prepare(`SELECT s.*,a.error_code,a.notices,a.attempted_at FROM daily_profit_snapshots s
      LEFT JOIN daily_profit_attempts a ON a.scope=s.scope AND a.date=s.date
      WHERE s.scope=? AND s.date>=? AND s.date<=?`)
      .all(scope, start, end).map(row => ({ ...JSON.parse(row.payload), computedAt: row.computed_at,
        lastAttempt: row.attempted_at ? { at: row.attempted_at, errorCode: row.error_code,
          notices: JSON.parse(row.notices) } : null }));
  }

  jobs(scope, start, end) {
    return this.db.prepare('SELECT date,attempts,last_error,next_attempt_at FROM daily_profit_jobs WHERE scope=? AND date>=? AND date<=?')
      .all(scope, start, end);
  }

  enqueue(scope, date, { force = false, dueAt = this.now(), fetchSupplier = false } = {}) {
    this.db.prepare(`INSERT INTO daily_profit_jobs(scope,date,next_attempt_at,fetch_supplier) VALUES (?,?,?,?)
      ON CONFLICT(scope,date) DO ${force ? `UPDATE SET generation=generation+1,attempts=0,
      next_attempt_at=excluded.next_attempt_at,fetch_supplier=excluded.fetch_supplier,
      lease_until=0,lease_token=NULL,last_error=NULL` : 'NOTHING'}`)
      .run(scope, date, dueAt, !force && fetchSupplier ? 1 : 0);
  }

  enqueueDays(scope, days, { force = false } = {}) {
    this.db.transaction(() => {
      for (const { date, dueAt, fetchSupplier } of days) this.enqueue(scope, date, { force, dueAt, fetchSupplier });
    })();
  }

  claim(scope) {
    return this.db.transaction(() => {
      const job = this.db.prepare(`SELECT * FROM daily_profit_jobs WHERE scope=?
        AND next_attempt_at<=? AND lease_until<=? ORDER BY date DESC LIMIT 1`).get(scope, this.now(), this.now());
      if (!job) return null;
      const token = crypto.randomUUID();
      this.db.prepare('UPDATE daily_profit_jobs SET lease_until=?,lease_token=? WHERE scope=? AND date=?')
        .run(this.now() + 300000, token, scope, job.date);
      return { ...job, lease_token: token };
    })();
  }

  finish(job, payload, errorCode = null) {
    return this.db.transaction(() => {
      const current = this.db.prepare('SELECT * FROM daily_profit_jobs WHERE scope=? AND date=?').get(job.scope, job.date);
      if (!current || current.generation !== job.generation || current.lease_token !== job.lease_token) return false;
      const at = new Date(this.now()).toISOString();
      this.db.prepare(`INSERT INTO daily_profit_attempts(scope,date,error_code,notices,attempted_at) VALUES(?,?,?,?,?)
        ON CONFLICT(scope,date) DO UPDATE SET error_code=excluded.error_code,notices=excluded.notices,
        attempted_at=excluded.attempted_at`).run(job.scope, job.date, errorCode, JSON.stringify(payload?.notices || []), at);
      const existing = this.db.prepare('SELECT payload FROM daily_profit_snapshots WHERE scope=? AND date=?').get(job.scope, job.date);
      const previous = existing && JSON.parse(existing.payload).row;
      const preserve = previous && ((previous.complete === true && (errorCode || payload?.row?.complete !== true)) ||
        (errorCode && losesKnownSupplier(previous, payload?.row)));
      if (payload && !preserve) this.db.prepare(`INSERT INTO daily_profit_snapshots(scope,date,payload,computed_at) VALUES (?,?,?,?)
        ON CONFLICT(scope,date) DO UPDATE SET payload=excluded.payload,computed_at=excluded.computed_at`)
        .run(job.scope, job.date, JSON.stringify(payload), at);
      if (!errorCode) this.db.prepare('DELETE FROM daily_profit_jobs WHERE scope=? AND date=?').run(job.scope, job.date);
      else this.db.prepare(`UPDATE daily_profit_jobs SET attempts=attempts+1,next_attempt_at=?,lease_until=0,
        lease_token=NULL,last_error=? WHERE scope=? AND date=?`)
        .run(this.now() + Math.min(3600000, 60000 * 2 ** Math.min(job.attempts, 6)), errorCode, job.scope, job.date);
      return true;
    })();
  }

  saveManualSnapshot(scope, date, payload) {
    return this.db.transaction(() => {
      const existing = this.db.prepare('SELECT payload,computed_at FROM daily_profit_snapshots WHERE scope=? AND date=?').get(scope, date);
      if (!existing) throw new AppError('DAILY_PROFIT_NOT_ARCHIVED', '该日期尚未形成历史归档，请稍后重试', { status: 409 });
      const job = this.db.prepare('SELECT * FROM daily_profit_jobs WHERE scope=? AND date=?').get(scope, date);
      if (job?.lease_until > this.now()) {
        throw new AppError('DAILY_PROFIT_BUSY', '该日期正在后台统计，请稍后重试', { status: 409 });
      }
      const at = new Date(this.now()).toISOString();
      const errorCode = payload?.row?.complete === true ? null : 'DAILY_PROFIT_INCOMPLETE';
      const existingPayload = JSON.parse(existing.payload);
      const preserve = errorCode && (existingPayload.row?.complete === true || losesKnownSupplier(existingPayload.row, payload?.row));
      if (!preserve) {
        this.db.prepare(`INSERT INTO daily_profit_snapshots(scope,date,payload,computed_at) VALUES (?,?,?,?)
          ON CONFLICT(scope,date) DO UPDATE SET payload=excluded.payload,computed_at=excluded.computed_at`)
          .run(scope, date, JSON.stringify(payload), at);
      }
      this.db.prepare(`INSERT INTO daily_profit_attempts(scope,date,error_code,notices,attempted_at) VALUES(?,?,?,?,?)
        ON CONFLICT(scope,date) DO UPDATE SET error_code=excluded.error_code,notices=excluded.notices,
        attempted_at=excluded.attempted_at`)
        .run(scope, date, errorCode, JSON.stringify(payload?.notices || []), at);
      if (!errorCode) {
        this.db.prepare('DELETE FROM daily_profit_jobs WHERE scope=? AND date=?').run(scope, date);
      } else if (job) {
        this.db.prepare(`UPDATE daily_profit_jobs SET generation=generation+1,attempts=0,next_attempt_at=?,fetch_supplier=0,
          lease_until=0,lease_token=NULL,last_error=? WHERE scope=? AND date=?`)
          .run(this.now(), errorCode, scope, date);
      } else {
        this.db.prepare(`INSERT INTO daily_profit_jobs(scope,date,next_attempt_at,last_error) VALUES (?,?,?,?)`)
          .run(scope, date, this.now(), errorCode);
      }
      return {
        ...(preserve ? existingPayload : payload),
        computedAt: preserve ? existing.computed_at : at,
        lastAttempt: { at, errorCode, notices: payload?.notices || [] }
      };
    })();
  }

  metadata(scope, key, value) {
    if (value !== undefined) this.db.prepare(`INSERT INTO daily_profit_metadata(scope,key,value) VALUES (?,?,?)
      ON CONFLICT(scope,key) DO UPDATE SET value=excluded.value`).run(scope, key, String(value));
    return this.db.prepare('SELECT value FROM daily_profit_metadata WHERE scope=? AND key=?').get(scope, key)?.value;
  }

  supplyPolicy(scope, date) {
    const row = this.db.prepare(`SELECT value FROM daily_profit_metadata
      WHERE scope=? AND key BETWEEN 'supply:' AND ? ORDER BY key DESC LIMIT 1`).get(scope, `supply:${date}`);
    if (!row) return { from: null, selfOnly: false, selfProviderIds: [], version: null };
    const { from, selfOnly, selfProviderIds, version } = JSON.parse(row.value);
    return { from, selfOnly, selfProviderIds, version };
  }

  saveSupplyPolicy(scope, date, { selfOnly, selfProviderIds, version }, actor) {
    return this.db.transaction(() => {
      if (this.supplyPolicy(scope, date).version !== version) {
        throw new AppError('SUPPLY_POLICY_CHANGED', '成本来源已变化，请刷新后重试', { status: 409 });
      }
      const entry = JSON.stringify({ selfOnly, selfProviderIds, from: date, version: crypto.randomUUID(),
        actor: String(actor || 'administrator'), updatedAt: new Date(this.now()).toISOString() });
      this.metadata(scope, `supply:${date}`, entry);
      return this.supplyPolicy(scope, date);
    })();
  }

  close() { this.db?.close(); this.db = null; }
}

module.exports = { DailyProfitStore };

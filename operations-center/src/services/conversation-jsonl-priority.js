'use strict';

const { DateTime } = require('luxon');
const { target, targetHash } = require('./conversation-push-policy');
const { originalLineBytes } = require('./conversation-jsonl-format');

const PAGE = 256;
const LOOKAHEAD = 10000;
const REFRESH_MS = 5000;

function dayBounds(day, timezone) {
  const first = DateTime.fromISO(day, { zone: timezone }).startOf('day');
  return first.isValid ? { start: first.toMillis(), end: first.plus({ days: 1 }).toMillis() } : null;
}

// A disposable hint, never an alternative queue. No statement or SQLite
// snapshot is held across turns, and stale IDs fall back to ordinary FIFO.
class JsonlPriority {
  constructor(store) {
    this.store = store;
    this.nextSample = 0;
    this.refreshAt = 0;
    this.turn = 0;
    this.scanTurn = 0;
  }
  sample(policy) {
    const now = this.store.now();
    if (this.version === policy.version && now < this.nextSample) return;
    const archive = this.store.archive, usage = archive.storageUsage();
    // A large freelist can hide a nearly full physical file from the planner.
    const ratio = Math.max(usage.physicalBytes, usage.quotaBytes) / (archive.policy().capacity * 1024 ** 3);
    const period = ratio >= .95 ? 10 : ratio >= .85 ? 8 : ratio >= .75 ? 4 : ratio >= .60 ? 2 : 0;
    if (this.version !== policy.version || !period) {
      this.plan = null;
      this.preferred = null;
      this.refreshAt = 0;
    }
    this.period = period;
    this.version = policy.version;
    this.nextSample = now + 2000;
  }
  start(policy) {
    const files = this.store.db.prepare(`SELECT id,model,day,destination,target_hash,source,envelope_version,bytes,created_at
      FROM cl_push_jsonl_files WHERE status IN ('open','streaming') AND sealed_at=0 AND force_flush=0
      AND (upload_id='' OR upload_version=1) ORDER BY created_at,id LIMIT 128`).all();
    const groups = new Map();
    for (const file of files) {
      const dst = target(policy, file.destination);
      if (dst?.type !== 's3' || dst.format !== 'jsonl' || policy.source !== file.source ||
        targetHash(policy, file.destination) !== file.target_hash) continue;
      const range = dayBounds(file.day, dst.jsonl.timezone);
      if (!range) continue;
      const limit = this.store.maxFileBytes ?? dst.jsonl.maxFileBytes;
      if (!groups.has(file.model)) groups.set(file.model, []);
      groups.get(file.model).push({ ...file, ...range, remaining: limit - file.bytes, planned: 0, ids: [] });
    }
    this.plan = groups.size ? { groups, at: -1, id: '', seen: 0 } : null;
    this.refreshAt = this.store.now() + REFRESH_MS;
    if (!this.plan) this.preferred = null;
  }
  readPage() {
    const plan = this.plan;
    this.page ||= this.store.db.prepare(`SELECT j.id,j.created_at,j.destination,j.target_hash,j.source,j.envelope_version,
        (j.next_at<=? AND j.batch_id='' AND j.delivery_source='' AND j.delivery_metadata IS NULL) AS eligible,
        m.at,m.model,m.status,m.bytes,s.v4_bytes
      FROM cl_push_jobs j INDEXED BY cl_push_jsonl_pending
      LEFT JOIN cl_record_metadata m ON m.id=j.record_id
      LEFT JOIN cl_jsonl_original_sizes s ON s.record_id=m.id AND s.fingerprint=m.fingerprint
      WHERE j.status='pending' AND (j.created_at,j.id)>(?,?)
      ORDER BY j.created_at,j.id LIMIT ?`);
    const rows = this.page.all(this.store.now(), plan.at, plan.id, Math.min(PAGE, LOOKAHEAD - plan.seen));
    for (const row of rows) {
      if (!row.eligible) continue;
      const group = plan.groups.get(row.model)?.find(f => f.destination === row.destination &&
        f.target_hash === row.target_hash && f.source === row.source && f.envelope_version === row.envelope_version &&
        row.at >= f.start && row.at < f.end);
      if (!group) continue;
      // Legacy encrypted sizes are only a ranking estimate. assignOne still
      // measures the actual line and enforces the exact object boundary.
      const exactBytes = row.source === 'original' && originalLineBytes(row.v4_bytes, row.envelope_version, row.status);
      group.planned += exactBytes > 0 ? exactBytes : Math.max(1, (row.bytes - 2048) * .75);
      group.ids.push(row.id);
    }
    plan.seen += rows.length;
    if (rows.length === PAGE && plan.seen < LOOKAHEAD) {
      plan.at = rows.at(-1).created_at;
      plan.id = rows.at(-1).id;
      return;
    }
    const candidates = Array.from(plan.groups.values()).flat().filter(f => f.ids.length);
    candidates.sort((a, b) => Math.max(0, a.remaining - a.planned) - Math.max(0, b.remaining - b.planned) ||
      a.remaining - b.remaining || a.created_at - b.created_at);
    this.preferred = candidates[0];
    this.preferred?.ids.reverse();
    this.plan = null;
    this.refreshAt = this.store.now() + (this.preferred ? 30000 : REFRESH_MS);
  }
  next(policy) {
    this.sample(policy);
    if (!this.period) return;
    if (!this.plan && this.store.now() >= this.refreshAt) this.start(policy);
    if (this.plan) this.readPage();
    const file = this.preferred;
    if (!file?.ids.length || ++this.turn % this.period === 0) return;
    this.pick ||= this.store.db.prepare(`SELECT j.* FROM cl_push_jobs j JOIN cl_push_jsonl_files f ON f.id=?
      WHERE j.id=? AND j.status='pending' AND j.next_at<=? AND j.destination=f.destination AND j.target_hash=f.target_hash
        AND j.source=f.source AND j.envelope_version=f.envelope_version AND j.batch_id='' AND j.delivery_source=''
        AND j.delivery_metadata IS NULL AND f.status IN ('open','streaming') AND f.sealed_at=0 AND f.force_flush=0`);
    let job;
    for (let i = 0; i < 4 && file.ids.length && !job; i++) {
      job = this.pick.get(file.id, file.ids.pop(), this.store.now());
    }
    if (!file.ids.length) this.refreshAt = Math.min(this.refreshAt, this.store.now() + REFRESH_MS);
    return job;
  }
  sealed(id) {
    if (this.plan) {
      for (const [model, files] of this.plan.groups) this.plan.groups.set(model, files.filter(f => f.id !== id));
    }
    if (this.preferred?.id === id) {
      this.preferred = null;
      this.refreshAt = 0;
    }
  }
  arrival() {
    if (!this.period || !this.preferred || ++this.scanTurn % this.period === 0) return;
    return this.preferred;
  }
}

module.exports = { JsonlPriority, dayBounds };

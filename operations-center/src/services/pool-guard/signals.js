'use strict';

function terminalSample({ end, metadata, firstMs, dropped }) {
  const a = end.attributes;
  if (!a.groupId || a.userId === '1' || a.clientDisconnected || a.outcome === 'cancelled' || a.errorOwner === 'client') return null;
  const status = a.wireStatusCode;
  if (status >= 400 && status < 500 && a.errorOwner !== 'provider') return null;
  const failed = a.outcome === 'error' || a.errorWritten || a.deliveryKind !== 'complete' || status >= 400 || !a.downstreamComplete;
  const known = a.resultVersion === 1 && Boolean(a.deliveryKind) && Boolean(status) && !a.droppedEvents && !dropped;
  return { at: Date.parse(end.at), groupId: a.groupId, accountId: metadata.accountId,
    apiKeyId: a.apiKeyId, model: metadata.model, firstMs,
    failed: Boolean(failed), known,
    upstream: Boolean(failed && (a.errorOwner === 'provider' ||
      !a.errorOwner && a.upstreamAttemptCount > 0 && a.errorCode !== 'PANIC' &&
      (status >= 500 || a.deliveryKind !== 'http_error'))) };
}

// A five-minute, in-memory terminal index. The full trace database can be large;
// never rescan it or depend on the browser to refresh a health window.
class PoolGuardSignals {
  constructor({ now = Date.now, limit = 50000, exclude = [] } = {}) {
    this.now = now;
    this.limit = limit;
    this.exclude = new Set(exclude);
    this.reset();
  }

  reset() {
    this.rows = new Map();
    this.since = this.now();
    this.truncatedAt = 0;
    this.lastAt = null;
  }

  record(terminals) {
    const now = this.now();
    for (const trace of terminals) {
      const sample = terminalSample(trace);
      if (!sample || this.exclude.has(sample.apiKeyId) || sample.at < now - 300000 || sample.at < this.since) continue;
      if (sample.at > now + 3000) { this.truncatedAt = now; continue; }
      this.lastAt = Math.max(this.lastAt || 0, sample.at);
      this.rows.set(trace.requestId, sample);
      if (this.rows.size > this.limit) {
        const first = this.rows.keys().next().value;
        this.truncatedAt = Math.max(this.truncatedAt, this.rows.get(first).at);
        this.rows.delete(first);
      }
    }
  }

  snapshot(now, enabled) {
    const byGroup = new Map();
    for (const [key, row] of this.rows) {
      if (row.at < now - 300000) { this.rows.delete(key); continue; }
      if (row.at > now) continue;
      if (!byGroup.has(row.groupId)) byGroup.set(row.groupId, []);
      byGroup.get(row.groupId).push(row);
    }
    return { enabled, since: this.since, lastAt: this.lastAt, truncatedAt: this.truncatedAt,
      group: (id, policy) => {
        const start = now - policy.windowSeconds * 1000;
        const rows = (byGroup.get(id) || []).filter(r => r.at >= start && (!policy.model || policy.model === r.model));
        rows.sort((a, b) => a.at - b.at);
        const accounts = {};
        let failed = 0, upstream = 0, consecutive = 0, unknown = 0;
        for (const row of rows) {
          if (!row.known) { unknown++; consecutive = 0; continue; }
          if (row.failed) { failed++; consecutive++; } else consecutive = 0;
          if (row.upstream) upstream++;
          if (!row.accountId) continue;
          const account = accounts[row.accountId] ??= { total: 0, failed: 0, firstMs: [], lastSuccess: null };
          account.total++;
          if (row.failed) account.failed++;
          else {
            account.lastSuccess = row.at;
            if (Number.isFinite(row.firstMs)) account.firstMs.push(row.firstMs);
          }
        }
        for (const value of Object.values(accounts)) {
          const times = value.firstMs.sort((a, b) => a - b);
          value.p95 = times[Math.ceil(times.length * 0.95) - 1] ?? null;
          delete value.firstMs;
        }
        const total = rows.length - unknown;
        const lastAt = rows.at(-1)?.at || null;
        const complete = enabled && start >= this.since && this.truncatedAt < start && !unknown;
        return { total, failed, upstream, percent: total ? Math.round(failed / total * 10000) / 100 : null,
          consecutive, unknown, accounts, lastAt, complete, fresh: Boolean(complete && lastAt && now - lastAt <= 30000) };
      } };
  }
}

module.exports = { PoolGuardSignals, terminalSample };

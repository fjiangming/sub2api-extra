'use strict';

const { ConversationJsonlStore } = require('../conversation-jsonl-store');
const { performance } = require('node:perf_hooks');
const { failure, failureResult } = require('./conversation-push-transport');
const { targetHash,targetPolicy } = require('./conversation-push-policy');
const { delay, waitForTurn, withArchiveRetry } = require('./conversation-jsonl-flow');

const LEASE_RECOVERY_INTERVAL_MS = 30000;
const CHECKPOINT_TIMEOUT_MS = 120000;
const COLLECTION_BUDGET_MS = 50;
const COLLECTION_SHARE = 0.35;
const COLLECTION_IDLE_MS = 1000;
const COLLECTION_BUSY_MIN_MS = 25;
const COLLECTION_BUSY_MAX_MS = 250;
const DEFAULT_UPLOAD_CONCURRENCY = 2;
const MAX_UPLOAD_CONCURRENCY = 2;
const STREAMING_POLL_MS = 250;
const STREAMING_IDLE_MS = 5000;
const STREAMING_WARM_IDLE_MS = 30000;

function localFailure(error) {
  if (error.pushCode) return error;
  if (/^SQLITE_(?:BUSY|LOCKED)/.test(error.code || '')) return failure('ARCHIVE_BUSY', true);
  if (['EXPORT_MEMORY', 'EXPORT_REQUEST_ID', 'EXPORT_REQUEST_TIME', 'EXPORT_STATUS_CODE'].includes(error.code)) return failure(error.code, error.code === 'EXPORT_MEMORY');
  return failure(error.message === 'DELIVERY_INVALIDATED' ? 'DELIVERY_INVALIDATED' : 'COPY_UNAVAILABLE', true);
}

class ConversationJsonlService {
  constructor(push, transport, options) {
    this.store = new ConversationJsonlStore(push, options).initialize(); this.transport = transport;
    this.stopping = false; this.active = null; this.activeUploads = new Map(); this.lastError = ''; this.lastRun = null;
    const requestedConcurrency = Number(options?.uploadConcurrency ?? DEFAULT_UPLOAD_CONCURRENCY);
    this.uploadConcurrency = Number.isSafeInteger(requestedConcurrency) ? Math.max(1, Math.min(MAX_UPLOAD_CONCURRENCY, requestedConcurrency)) : DEFAULT_UPLOAD_CONCURRENCY;
    this.canWork = options?.canWork || (() => true);
    this.canUseBuffer = options?.canUseBuffer || (() => this.canWork());
    this.readDelay = options?.readDelay || (() => 0);
    this.abortGraceMs = options?.abortGraceMs ?? 5000;
    this.archiveRetryMs = options?.archiveRetryMs ?? 5000;
    this.settlementRetryMs = options?.settlementRetryMs ?? 15000;
    this.streamingIdleMs = options?.streamingIdleMs;
    this.collectionNow = options?.collectionNow || (() => performance.now());
    this.nextCollectionAt = 0;
    this.collectionBusyMs = COLLECTION_BUSY_MIN_MS;
    this.nextReconcileAt = 0; this.nextMemberCleanupAt = 0; this.nextSealAt = 0;
    this.busyUsers = 0; this.busyTimeout = null;
  }
  _syncActive() {
    const next = this.activeUploads.values().next().value;
    if (next) this.active = next;
    else if (this.active?.managed) this.active = null;
  }
  _activeCount() { return this.activeUploads.size || (this.active ? 1 : 0); }
  _activeValues() {
    const values = [...this.activeUploads.values()];
    if (!values.length && this.active) values.push(this.active);
    return values;
  }
  replayStatus() {
    for (const { file, verifiedParts } of this.activeUploads.values()) {
      if (verifiedParts < file.uploaded_parts) return { fileId: file.id, verifiedParts, totalParts: file.uploaded_parts };
    }
    return null;
  }
  _acquireBusyTimeout() {
    if (this.busyUsers++ === 0) { this.busyTimeout = this.store.db.pragma('busy_timeout', { simple: true }); this.store.db.pragma('busy_timeout = 1'); }
  }
  _releaseBusyTimeout() {
    if (this.busyUsers <= 0 || --this.busyUsers) return;
    this.store.db.pragma(`busy_timeout = ${this.busyTimeout}`); this.busyTimeout = null;
  }
  _invalidateActive(active, code) {
    active.abortAt ??= performance.now();
    active.controller.abort(failure(code, true));
  }
  recoverExpired() {
    if (this.stopping) return;
    try {
      const now = this.store.now();
      for (const active of this._activeValues()) {
        const current = this.store.get(active.file.id);
        const activeStatus = active.file.streaming ? 'streaming' : 'running';
        if (current?.status !== activeStatus || current.lease_token !== active.file.lease_token) this._invalidateActive(active, 'DELIVERY_INVALIDATED');
        else if ((current.lease_until > 0 && current.lease_until <= now) ||
          performance.now() - active.lastCheckpointAt >= CHECKPOINT_TIMEOUT_MS) this._invalidateActive(active, 'UPLOAD_STALLED');
      }
      const recovered = this.store.recoverExpired();
      if (recovered) this.wake();
    } catch { this.lastError = 'JSONL_RECOVERY_RETRY'; }
  }
  invalidate(code = 'ABORTED') {
    for (const active of this._activeValues()) this._invalidateActive(active, code);
  }
  needsRestart() {
    return this._activeValues().some(active => active.abortAt != null && performance.now() - active.abortAt >= this.abortGraceMs);
  }
  async cleanup() {
    if (this.cleanupRunning) return this.cleanupRunning;
    this.cleanupRunning = (async () => {
    const file = this.store.db.prepare("SELECT * FROM cl_push_jsonl_files WHERE upload_id!='' AND status NOT IN ('running','streaming') AND (status='cancelled' OR upload_version=0) AND next_at<=? ORDER BY updated_at LIMIT 1").get(this.store.now());
    if (!file) return false;
    const current = this.store.push.policy();
    const policy = targetPolicy(targetHash(current, file.destination) === file.target_hash ? current : this.store.push.policy(file.policy_version),file.destination);
    const result = await this.transport.abortJsonl(policy, file);
    if (result.status === 'sent') this.store.clearUpload(file.id, file.upload_id);
    else this.store.db.prepare("UPDATE cl_push_jsonl_files SET next_at=? WHERE id=? AND upload_id=? AND status NOT IN ('running','streaming')")
      .run(this.store.now() + 60000, file.id, file.upload_id);
    return result.status === 'sent';
    })().finally(() => { this.cleanupRunning = null; });
    return this.cleanupRunning;
  }
  _scheduleCollection(delayMs) {
    if (!this.timer || this.stopping) return;
    clearTimeout(this.collectionTimer);
    this.collectionTimer = setTimeout(() => {
      this.collectionTimer = null;
      const remaining = this.nextCollectionAt - this.collectionNow();
      if (remaining > 0) { this._scheduleCollection(Math.ceil(remaining)); return; }
      this.collect().then(worked => {
        if (worked && this._activeCount() < this.uploadConcurrency) this.wake();
      }).catch(error => { if (!/^SQLITE_(?:BUSY|LOCKED)/.test(error.code || '')) this.lastError = 'JSONL_QUEUE_FAILED'; });
    }, delayMs);
    this.collectionTimer.unref();
  }
  collect() {
    if (this.collecting) return this.collecting;
    if (this.stopping) return Promise.resolve(false);
    const started = this.collectionNow();
    if (this.timer && started < this.nextCollectionAt) return Promise.resolve(false);
    const metadataOnly = !this.canWork();
    if (metadataOnly && !this.canUseBuffer()) {
      this.nextCollectionAt = started + COLLECTION_IDLE_MS; this._scheduleCollection(COLLECTION_IDLE_MS);
      return Promise.resolve(false);
    }
    let steps = 0, drained = false, failed = false, busy = false, readDelayMs = 0;
    const canRead = () => {
      readDelayMs = this.readDelay();
      return readDelayMs === 0;
    };
    this.collecting = (async () => {
      this._acquireBusyTimeout();
      try {
        if (metadataOnly) {
          // At most one indexed assignment per idle turn. No payload, rollover
          // scan, new upload or cleanup while ordinary archive work is paused.
          return this.canUseBuffer() && this.store.assignOne({ metadataOnly: true });
        }
        const managed = Boolean(this.timer), duringUpload = this._activeCount() > 0;
        if (!duringUpload && (!managed || started >= this.nextReconcileAt)) {
          this.nextReconcileAt = started + COLLECTION_IDLE_MS; this.store.reconcile();
        }
        let worked = false;
        if (!managed || started >= this.nextMemberCleanupAt) {
          this.nextMemberCleanupAt = started + COLLECTION_IDLE_MS; worked = this.store.cleanupMembers() > 0;
        }
        // Refill manifests independently of upload slots. Small yielding turns
        // share a bounded duty cycle instead of waiting a full second per batch.
        for (; steps < 20 && !this.stopping && this.canWork() &&
          (!managed && !duringUpload || steps === 0 || this.collectionNow() - started < COLLECTION_BUDGET_MS); steps++) {
          if (!this.store.assignOne({ canRead })) { drained = readDelayMs === 0; break; }
          worked = true; await new Promise(resolve => setImmediate(resolve));
        }
        if (!this.stopping && this.canWork() && (!managed || drained || started >= this.nextSealAt)) {
          this.nextSealAt = started + COLLECTION_IDLE_MS; this.store.sealDue();
        }
        return worked;
      } catch (error) { failed = true; busy = /^SQLITE_(?:BUSY|LOCKED)/.test(error.code || ''); throw error; }
      finally { this._releaseBusyTimeout(); }
    })().finally(() => {
      this.collecting = null;
      const elapsed = Math.max(0, this.collectionNow() - started);
      const dutyDelay = Math.max(25, Math.ceil(elapsed * (1 / COLLECTION_SHARE - 1)));
      const delayMs = busy ? Math.max(this.collectionBusyMs, dutyDelay) : readDelayMs > 0 ? Math.max(readDelayMs, dutyDelay)
        : !failed && steps && !drained ? dutyDelay : COLLECTION_IDLE_MS;
      this.collectionBusyMs = busy ? Math.min(COLLECTION_BUSY_MAX_MS, this.collectionBusyMs * 2) : COLLECTION_BUSY_MIN_MS;
      this.nextCollectionAt = this.collectionNow() + delayMs;
      this._scheduleCollection(delayMs);
    });
    return this.collecting;
  }
  async tick({ wait = true } = {}) {
    if (this.stopping || this._activeCount() >= this.uploadConcurrency || !this.canWork()) return false;
    let worked = await this.collect();
    if (this.stopping || !this.canWork()) return worked;
    if (await this.cleanup()) worked = true;
    if (this.stopping || !this.canWork()) return worked;
    if (this._activeCount() >= this.uploadConcurrency) return worked;
    const file = this.store.claim({ allowReplay: !this.replayStatus() }); if (!file) return worked;
    const task = this._start(file);
    if (!wait) return true;
    await task;
    return true;
  }
  _start(file) {
    const controller = new AbortController(), active = { file, controller, verifiedParts: 0, lastCheckpointAt: performance.now(), abortAt: null, managed: true };
    this.activeUploads.set(file.id, active); this._syncActive(); this._acquireBusyTimeout();
    const task = this._run(active);
    active.promise = task;
    return task;
  }
  async _run(active) {
    const { file, controller } = active;
    let policy, archiveVersion, createdUploadId = '';
    const retry = async (action, options) => {
      try { return await withArchiveRetry(action, { timeoutMs: this.archiveRetryMs, ...options }); }
      catch (error) { throw localFailure(error); }
    };
    const check = () => {
      if (this.stopping || controller.signal.aborted) throw controller.signal.reason?.pushCode ? controller.signal.reason : failure('ABORTED', true);
      archiveVersion = this.store.guard(file, policy.version, archiveVersion);
      active.lastCheckpointAt = performance.now();
    };
    const local = (action, timeoutMs = this.archiveRetryMs) => retry(() => { check(); return action(); }, { signal: controller.signal, timeoutMs });
    const guard = () => local(() => {});
    const checkpoint = () => waitForTurn({ canWork: this.canWork, guard, signal: controller.signal,
      onPause: reason => local(() => this.store.pause(file, reason)) });
    const bufferCheckpoint = () => waitForTurn({ canWork: this.canUseBuffer, guard, signal: controller.signal,
      onPause: reason => local(() => this.store.pause(file, reason)) });
    // Acquire the read slot inside each SQLite retry, immediately before preparing the record.
    const readPayload = action => local(async () => {
      for (;;) {
        if (this.canWork()) {
          const waitMs = this.readDelay();
          if (waitMs === 0) return action();
          await delay(waitMs, controller.signal);
        }
        await checkpoint();
      }
    });
    try {
      ({ policy, archiveVersion } = await retry(() => ({ policy: targetPolicy(this.store.push.policy(),file.destination),
        archiveVersion: this.store.archive.policy().version }), { signal: controller.signal }));
      const reason = await local(() => this.store.invalidReason(file, { full: true }));
      if (reason) { await local(() => this.store.cancel(file, reason)); return true; }
      const store = this.store;
      const streaming = Boolean(file.streaming);
      const idleMs = this.streamingIdleMs ?? (this.timer ? STREAMING_WARM_IDLE_MS : STREAMING_IDLE_MS);
      let observedRecords = file.records;
      const waitForMembers = async () => {
        if (!streaming) return false;
        await checkpoint();
        let current = await local(() => store.get(file.id));
        if (!current || current.status !== 'streaming' || current.lease_token !== file.lease_token) throw failure('DELIVERY_INVALIDATED', true);
        const shouldYield = () => local(() => {
          // Keep the live cursor if a slot is free or another tail is already leaving.
          if (this._activeCount() < this.uploadConcurrency || this._activeValues().some(item => item.yielding)) return false;
          const ready = store.readyFile(undefined, { allowReplay: !this.replayStatus() });
          if (!ready || ready.status !== 'pending' && current.records > observedRecords) return false;
          active.yielding = true;
          return true;
        });
        if (!current.sealed_at && await shouldYield()) return false;
        if (current.records > observedRecords) { observedRecords = current.records; return true; }
        if (current.sealed_at > 0) return false;
        // Collection cannot append while paused. Count only available polls at the tail.
        // Retain the verified hash and partial buffer for a large, busy
        // priority lane. A ready sealed upload can still take this slot.
        const hot = this.timer && this.streamingIdleMs == null && current.uploaded_parts > 0 &&
          store.priority.preferred?.id === file.id;
        let idleRemaining = hot ? 3 * idleMs : idleMs;
        while (idleRemaining > 0) {
          const pollMs = Math.min(STREAMING_POLL_MS, idleRemaining);
          await delay(pollMs, controller.signal);
          const wasPaused = await checkpoint();
          if (!wasPaused) idleRemaining -= pollMs;
          current = await local(() => store.get(file.id));
          if (!current || current.status !== 'streaming' || current.lease_token !== file.lease_token) throw failure('DELIVERY_INVALIDATED', true);
          if (!current.sealed_at && await shouldYield()) return false;
          if (current.records > observedRecords) { observedRecords = current.records; return true; }
          if (current.sealed_at > 0) return false;
        }
        // Release the upload slot while the open file is idle. Its multipart
        // checkpoint remains durable and the next worker can resume it after
        // pending sealed files have been serviced.
        return false;
      };
      async function* envelopes() {
        try { yield* store.envelopes(file, guard, checkpoint, local, { readPayload, waitForMembers: streaming ? waitForMembers : undefined }); }
        catch (error) { throw localFailure(error); }
      }
      const result = await this.transport.sendJsonl(policy, file, envelopes(), controller.signal, {
        guard, checkpoint, bufferCheckpoint, restoredParts: await local(() => this.store.parts(file)),
        streaming, getFile: () => store.get(file.id),
        onReplayPart: number => { active.verifiedParts = number; },
        onCreated: id => { createdUploadId = id; return local(() => { if (!this.store.uploadId(file, id)) throw failure('DELIVERY_INVALIDATED', true); }); },
        onPart: (part, id) => local(() => { if (!this.store.savePart(file, id, part)) throw failure('DELIVERY_INVALIDATED', true); }),
        beforeComplete: () => local(() => { const current = this.store.get(file.id); if (!current || this.store.invalidReason(current, { full: true })) throw failure('DELIVERY_INVALIDATED', true); })
      });
      if (result.status === 'sent') await guard();
      const uploadId = createdUploadId || file.upload_id;
      if (uploadId && result.httpStatus === 404) {
        await local(() => this.store.clearUpload(file.id, uploadId, file.lease_token));
        Object.assign(result, { errorCode: 'MULTIPART_RESTART', retryable: true });
      } else if (uploadId && ['MULTIPART_CHECKPOINT_INVALID','JSONL_CONTENT_CHANGED','EXPORT_REQUEST_ID','EXPORT_REQUEST_TIME','EXPORT_STATUS_CODE'].includes(result.errorCode)) {
        await local(() => this.store.abandonUpload(file, uploadId));
        if (result.errorCode === 'MULTIPART_CHECKPOINT_INVALID') result.retryable = true;
      }
      await local(() => this.store.finish(file, result), this.settlementRetryMs);
      this.lastError = result.errorCode || ''; this.lastRun = this.store.now();
    } catch (error) {
      const result = failureResult(localFailure(error));
      this.lastError = result.errorCode;
      // Cancellation must not prevent persisting a resumable failure receipt.
      try { await retry(() => this.store.finish(file, result), { timeoutMs: this.settlementRetryMs }); }
      catch (settleError) { this.lastError = settleError.pushCode; }
    } finally {
      try {
        if (createdUploadId) {
          const current = await retry(() => this.store.get(file.id));
          if (current?.upload_id !== createdUploadId && current?.status !== 'sent') await this.transport.abortJsonl(policy, { ...file, upload_id: createdUploadId });
        }
      } catch { this.lastError = 'JSONL_RECOVERY_RETRY'; }
      this.activeUploads.delete(file.id);
      if (this.active === active) this.active = null;
      this._syncActive();
      try { this.store.cleanupMembers(); } catch { this.lastError ||= 'ARCHIVE_BUSY'; }
      this._releaseBusyTimeout();
      // A started worker is woken immediately to fill the freed slot. Direct
      // tick() callers remain deterministic and can await one upload at a time.
      if (this.timer && !this.stopping) setImmediate(() => this.wake());
    }
    return true;
  }
  wake() {
    if (this.stopping) return;
    if (this._activeCount() >= this.uploadConcurrency) {
      if (this.collecting || this.collectionNow() < this.nextCollectionAt) return;
      this.collect().catch(error => { if (!/^SQLITE_(?:BUSY|LOCKED)/.test(error.code || '')) this.lastError = 'JSONL_QUEUE_FAILED'; });
      return;
    }
    if (this.running) return;
    this.running = (async () => {
      for (let index = 0; index < this.uploadConcurrency && !this.stopping; index++) {
        if (!await this.tick({ wait: false })) break;
        await new Promise(resolve => setImmediate(resolve));
      }
    })().catch(() => { this.lastError = 'JSONL_QUEUE_FAILED'; }).finally(() => { this.running = null; });
  }
  start() {
    if (this.timer) return;
    this.stopping = false; this.nextCollectionAt = 0; this.store.recover();
    this.recoveryTimer = setInterval(() => this.recoverExpired(), LEASE_RECOVERY_INTERVAL_MS); this.recoveryTimer.unref();
    this.timer = setInterval(() => this.wake(), 1000); this.timer.unref(); this.wake();
  }
  async stop() {
    this.stopping = true; clearInterval(this.timer); clearInterval(this.recoveryTimer); clearTimeout(this.collectionTimer);
    this.timer = null; this.recoveryTimer = null; this.collectionTimer = null;
    this.invalidate(); await this.running; await this.collecting?.catch(() => {});
    await Promise.allSettled([...this.activeUploads.values()].map(active => active.promise));
  }
}

module.exports = { ConversationJsonlService };

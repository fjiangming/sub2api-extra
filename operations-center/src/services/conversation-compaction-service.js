'use strict';

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { fork } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { z } = require('zod');
const { AppError } = require('../errors');
const { compactionSnapshot } = require('./conversation-compaction');

const inputSchema = z.object({ policy_version: z.number().int().positive(), acknowledgeImpact: z.literal(true) }).strict();
class ConversationCompactionService {
  constructor(archive, { canStart = () => true, settleMs = 1200, timeoutMs = 3600000,
    workerFile = path.join(__dirname, 'conversation-compaction-worker.js') } = {}) {
    Object.assign(this, { archive, canStart, settleMs, timeoutMs, workerFile });
    this.busy = false; this.stopped = false; this.child = null;
    archive.db.exec(`CREATE TABLE IF NOT EXISTS cl_compaction_state(singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      id TEXT NOT NULL,status TEXT NOT NULL,phase TEXT NOT NULL,started_at INTEGER NOT NULL,finished_at INTEGER NOT NULL DEFAULT 0,
      before_bytes INTEGER NOT NULL,after_bytes INTEGER NOT NULL DEFAULT 0,error_code TEXT NOT NULL DEFAULT '');
      UPDATE cl_compaction_state SET status='interrupted',phase='',error_code='COMPACTION_INTERRUPTED' WHERE status='running';`);
  }
  status() {
    const snapshot = compactionSnapshot(this.archive);
    if (!snapshot.blocked && !this.canStart()) snapshot.blocked = 'foreground_busy';
    const job = this.archive.db.prepare('SELECT * FROM cl_compaction_state WHERE singleton=1').get() || null;
    if (job?.status === 'running' && !this.busy) Object.assign(job, { status: 'interrupted', error_code: 'COMPACTION_INTERRUPTED' });
    return { ...snapshot, active: this.busy, job,
      phase: this.phase || '', supported: true };
  }
  request(input) {
    const parsed = inputSchema.safeParse(input);
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', '请确认数据库压缩的资源影响', { status: 400 });
    if (this.stopped || this.busy) throw new AppError('COMPACTION_BUSY', '归档数据库维护正在进行', { status: 409 });
    const state = this.status();
    if (state.blocked || state.policyVersion !== parsed.data.policy_version) {
      throw new AppError('COMPACTION_BLOCKED', '压缩条件不满足，请刷新并核对保存、推送、在途任务与磁盘空间', { status: 409 });
    }
    const job = { id: crypto.randomUUID(), at: this.archive.now() };
    const db = this.archive.db, timeout = db.pragma('busy_timeout', { simple: true });
    try {
      db.pragma('busy_timeout = 1');
      db.prepare(`INSERT OR REPLACE INTO cl_compaction_state(singleton,id,status,phase,started_at,before_bytes)
        VALUES(1,?,'running','waiting',?,?)`).run(job.id, job.at, state.storage.physicalBytes);
    } catch (error) {
      if (/^SQLITE_(BUSY|LOCKED)/.test(error.code || '')) throw new AppError('COMPACTION_BUSY', '归档暂忙，请稍后重试压缩', { status: 503 });
      throw error;
    } finally { db.pragma('busy_timeout = ' + timeout); }
    this.busy = true; this.phase = 'waiting'; this.cancelled = false; this.failure = '';
    this.task = this.run(state, job);
    return this.status();
  }
  async run(state, job) {
    let result = 'failed', code = '';
    try {
      // Let existing priority grants expire before the worker takes a write lock.
      await delay(this.settleMs);
      if (this.cancelled || this.stopped) { result = 'cancelled'; return; }
      const latest = compactionSnapshot(this.archive);
      if (latest.blocked || latest.policyVersion !== state.policyVersion || latest.pushVersion !== state.pushVersion) {
        code = 'COMPACTION_CONDITIONS_CHANGED'; return;
      }
      result = await new Promise(resolve => {
        const child = fork(this.workerFile, [], { execArgv: ['--max-old-space-size=128', '--max-semi-space-size=4'],
          stdio: ['ignore','ignore','ignore','ipc'], windowsHide: true });
        this.child = child;
        try { os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW); } catch { /* Not supported on every host. */ }
        let done = false;
        const deadline = setTimeout(() => { this.failure = 'COMPACTION_TIMEOUT'; child.kill('SIGKILL'); }, this.timeoutMs);
        const diskGuard = setInterval(() => {
          try { if (this.archive.freeBytes() < state.requiredFreeBytes - state.temporaryBytes) {
            this.failure = 'COMPACTION_DISK_FULL'; child.kill('SIGKILL');
          } } catch { this.failure = 'COMPACTION_FAILED'; child.kill('SIGKILL'); }
        }, 1000);
        child.on('message', message => {
          if (message?.type === 'phase' && ['compacting','checking'].includes(message.phase)) this.phase = message.phase;
          if (message?.type === 'done') done = true;
          if (message?.type === 'failed') this.failure = message.code;
        });
        child.on('error', () => { this.failure = 'COMPACTION_WORKER_UNAVAILABLE'; });
        child.once('close', exitCode => {
          clearTimeout(deadline); clearInterval(diskGuard); clearTimeout(this.killTimer); this.child = null;
          resolve(done && exitCode === 0 ? 'done' : this.cancelled ? 'cancelled' : 'failed');
        });
        child.send({ type: 'compact', directory: path.dirname(this.archive.directory), timezone: this.archive.timezone,
          policyVersion: state.policyVersion, pushVersion: state.pushVersion }, () => {});
      });
      code = result === 'failed' ? this.failure || 'COMPACTION_FAILED' : '';
    } catch { code = 'COMPACTION_FAILED'; }
    finally {
      // The worker has exited, so a cancel cannot leave a second compactor or
      // resume background writers while SQLite still owns the maintenance lock.
      try { for (let attempt = 0; attempt < 100; attempt++) {
        const db = this.archive.db, timeout = db.pragma('busy_timeout', { simple: true });
        try {
          db.pragma('busy_timeout = 1');
          db.prepare('UPDATE cl_compaction_state SET status=?,phase=\'\',finished_at=?,after_bytes=?,error_code=? WHERE singleton=1 AND id=?')
            .run(result, this.archive.now(), this.archive.storageUsage().physicalBytes, code, job.id);
          break;
        } catch (error) { if (!/^SQLITE_(BUSY|LOCKED)/.test(error.code || '') || attempt === 99) break; }
        finally { db.pragma('busy_timeout = ' + timeout); }
        await delay(100);
      } } catch { /* A missing receipt is reported as interrupted, never successful. */ }
      finally { this.busy = false; this.phase = ''; this.task = null; }
    }
  }
  cancel(id) {
    const job = this.archive.db.prepare('SELECT id FROM cl_compaction_state WHERE singleton=1').get();
    if (!job || job.id !== id) throw new AppError('COMPACTION_NOT_FOUND', '压缩任务不存在', { status: 404 });
    if (this.busy) {
      this.cancelled = true;
      const child = this.child;
      if (child) { child.kill('SIGTERM'); this.killTimer = setTimeout(() => child.kill('SIGKILL'), 1000); }
    }
    return this.status();
  }
  async stop() {
    this.stopped = true;
    if (this.busy) this.cancel(this.archive.db.prepare('SELECT id FROM cl_compaction_state WHERE singleton=1').get().id);
    await this.task;
  }
}

module.exports = { ConversationCompactionService };

'use strict';

const { fork } = require('node:child_process');
const os = require('node:os');

// Finding a single movable page can traverse a large part of the freelist.
// The pragma's page count bounds the result, not the work done under the lock.
function slicePages(requested, free) {
  return Math.min(requested, free, 1024, Math.max(1, Math.floor(64 * 1024 ** 2 / free)));
}

class ArchiveReclaimer {
  constructor(file, { workerFile = __filename, timeoutMs = 1500 } = {}) {
    this.file = file;
    this.workerFile = workerFile;
    this.timeoutMs = timeoutMs;
  }
  run(pages, allowed) {
    if (this.pending || this.stopping || this.retiring) return Promise.resolve(false);
    clearTimeout(this.idleTimer);
    if (!this.child) {
      const child = fork(this.workerFile, [], {
        execArgv: ['--max-old-space-size=64'], stdio: ['ignore','ignore','ignore','ipc'], windowsHide: true
      });
      this.child = child;
      try { os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW); } catch { /* Optional host scheduling. */ }
      this.exited = new Promise(resolve => child.once('close', () => {
        this.child = null;
        this.ready = this.retiring = false;
        this.finish(false);
        resolve();
      }));
      child.on('error', () => this.retire());
      child.on('message', message => {
        if (this.retiring) return;
        if (message.type === 'ready') { this.ready = true; this.dispatch(); }
        if (message.type === 'result') this.finish(message.ok === true);
      });
    }
    return new Promise(resolve => {
      this.pending = { pages, allowed, resolve };
      if (this.ready) this.dispatch();
      else this.timer = setTimeout(() => this.retire(), 5000);
    });
  }
  dispatch() {
    clearTimeout(this.timer);
    try {
      if (!this.pending.allowed()) return this.finish(false);
      this.timer = setTimeout(() => this.retire(), this.timeoutMs);
      this.child.send({ file: this.file, pages: this.pending.pages }, error => { if (error) this.retire(); });
    } catch { this.retire(); }
  }
  finish(ok) {
    clearTimeout(this.timer);
    this.pending?.resolve(ok);
    this.pending = null;
    if (this.child && !this.retiring) {
      this.idleTimer = setTimeout(() => this.retire(), 30000);
      this.idleTimer.unref();
    }
  }
  retire() {
    clearTimeout(this.idleTimer);
    if (this.child && !this.retiring) {
      this.retiring = true;
      this.child.kill('SIGKILL');
    }
  }
  stop() {
    this.stopping = true;
    this.retire();
    return this.exited;
  }
}

if (require.main === module && process.send) {
  const Database = require('better-sqlite3');
  const { reclaimPages } = require('../conversation-push-cleanup-store');
  let db;
  process.on('disconnect', () => process.exit(0));
  process.on('message', ({ file, pages }) => {
    let ok = false;
    try {
      if (!db) {
        db = new Database(file, { fileMustExist: true, timeout: 0 });
        db.pragma('cache_size = -2048');
        db.pragma('wal_autocheckpoint = 0');
      }
      const count = slicePages(pages, db.pragma('freelist_count', { simple: true }));
      if (count > 0 && !db.prepare('SELECT 1 FROM cl_payload_leases WHERE expires_at>? LIMIT 1').get(Date.now())) {
        ok = reclaimPages(db, count);
      }
    } catch { /* A failed slice is retried after backoff, never on the upload thread. */ }
    if (process.connected) process.send({ type: 'result', ok });
  });
  process.send({ type: 'ready' });
}

module.exports = { ArchiveReclaimer, slicePages };

'use strict';

const { ConversationLogStore } = require('../conversation-log-store');
const { compactionSnapshot } = require('./conversation-compaction');
const path = require('node:path');

process.once('disconnect', () => process.exit(1));
process.once('message', settings => {
  if (settings?.type !== 'compact') return process.exit(1);
  let archive;
  const send = message => process.connected && process.send(message, () => {});
  try {
    process.env.SQLITE_TMPDIR = path.join(settings.directory, 'conversation-logs');
    archive = new ConversationLogStore(settings.directory, { timezone: settings.timezone }).openReader();
    const db = archive.db;
    db.pragma('cache_size = -4096'); db.pragma('mmap_size = 0'); db.pragma('temp_store = FILE');
    const snapshot = compactionSnapshot(archive);
    if (snapshot.blocked || snapshot.policyVersion !== settings.policyVersion || snapshot.pushVersion !== settings.pushVersion) {
      throw Object.assign(new Error(), { code: 'COMPACTION_CONDITIONS_CHANGED' });
    }
    if (db.pragma('quick_check(1)', { simple: true }) !== 'ok') throw Object.assign(new Error(), { code: 'COMPACTION_INTEGRITY' });
    if (db.pragma('wal_checkpoint(TRUNCATE)')[0].busy) throw Object.assign(new Error(), { code: 'COMPACTION_READERS' });
    send({ type: 'phase', phase: 'compacting' });
    // In-place VACUUM is transactional: never replace/unlink a live database,
    // its WAL, or archive.key, including when the worker is killed.
    db.exec('VACUUM');
    send({ type: 'phase', phase: 'checking' });
    if (db.pragma('quick_check(1)', { simple: true }) !== 'ok') throw Object.assign(new Error(), { code: 'COMPACTION_INTEGRITY' });
    db.pragma('wal_checkpoint(TRUNCATE)');
    archive.close(); archive = null;
    process.send({ type: 'done' }, () => process.exit(0));
  } catch (error) {
    archive?.close();
    const code = ['COMPACTION_CONDITIONS_CHANGED','COMPACTION_INTEGRITY','COMPACTION_READERS'].includes(error.code) ? error.code :
      /^SQLITE_(BUSY|LOCKED)/.test(error.code || '') ? 'COMPACTION_BUSY' : error.code === 'SQLITE_FULL' ? 'COMPACTION_DISK_FULL' : 'COMPACTION_FAILED';
    if (process.connected) process.send({ type: 'failed', code }, () => process.exit(1)); else process.exit(1);
  }
});

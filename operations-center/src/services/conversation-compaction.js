'use strict';

const { ConversationPushStore } = require('../conversation-push-store');

const MIB = 1024 ** 2;
function compactionSnapshot(archive) {
  const db = archive.db, storage = archive.storageUsage(), policy = archive.policy();
  const push = new ConversationPushStore(archive).policy();
  const exists = (table, where = '1') => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table) &&
    db.prepare(`SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`).get();
  // VACUUM copies live pages, not the freelist. Allow for the compact copy,
  // its WAL and temporary indexes; SQLite can still reject a full disk safely.
  const liveBytes = Math.max(0, storage.databaseBytes - storage.reusableBytes);
  const temporaryBytes = Math.ceil(liveBytes * 3 + storage.walBytes * 2 + 64 * MIB);
  const requiredFreeBytes = temporaryBytes + policy.reserve * 1024 ** 3;
  const freeBytes = archive.freeBytes();
  let blocked = policy.enabled ? 'saving_enabled' : push.enabled ? 'push_enabled' : '';
  if (!blocked && (exists('cl_processing') || exists('cl_record_metadata', 'processing_pending=1'))) blocked = 'processing_pending';
  if (!blocked && (exists('cl_push_jobs') || exists('cl_push_jsonl_files', "status NOT IN ('sent','cancelled') OR upload_id!=''"))) blocked = 'push_pending';
  if (!blocked && exists('cl_push_cleanup_queue')) blocked = 'cleanup_pending';
  if (!blocked && (exists('cl_model_cleanups', "status IN ('pending','running')") || exists('cl_repairs', "status IN ('pending','running')") ||
    exists('cl_push_storage_pricing', "status IN ('pending','running')"))) blocked = 'history_pending';
  if (!blocked && exists('cl_payload_leases', `expires_at>${Math.trunc(archive.now())}`)) blocked = 'readers_active';
  if (!blocked && storage.reusableBytes < MIB) blocked = 'no_reclaimable';
  if (!blocked && freeBytes < requiredFreeBytes) blocked = 'disk_reserve';
  return { blocked, storage, freeBytes, temporaryBytes, requiredFreeBytes, policyVersion: policy.version, pushVersion: push.version };
}

module.exports = { compactionSnapshot };

'use strict';

const crypto = require('node:crypto');
const { JsonlPriority, dayBounds } = require('./services/conversation-jsonl-priority');
const { targetHash,targets,target,targetPolicy,invalid } = require('./services/conversation-push-policy');
const { dayAt, objectKey, jsonlBytes } = require('./services/conversation-jsonl-format');
const { modelAllowed } = require('./services/conversation-models');
const { REDACTION_VERSION, redactionPolicyHash } = require('./services/conversation-sensitive');
const { deliveryBody } = require('./services/conversation-envelope');
const { processingBudgets } = require('./services/conversation-memory');
const { prepareWithMemoryWait, withArchiveRetry } = require('./services/conversation-jsonl-flow');
const { pushMetadataStatus } = require('./services/conversation-metadata');
const { PART_BYTES, validCheckpoint, replayIncrementBytes } = require('./services/conversation-jsonl-checkpoint');

// Older failed manifests receive at most one recovery after this upgrade.
const RETRY_VERSION = 2;

class ConversationJsonlStore {
  constructor(push, { maxFileBytes, memoryBudget = processingBudgets, memoryWaitMs = 30000 } = {}) {
    this.push = push; this.archive = push.archive; this.db = push.db; this.now = push.now;
    this.maxFileBytes = maxFileBytes; this.memoryBudget = memoryBudget; this.memoryWaitMs = memoryWaitMs;
    this.priority = new JsonlPriority(this);
  }
  initialize() {
    this.db.transaction(() => {
      if (!this.db.pragma('table_info(cl_push_jobs)').some(column => column.name === 'jsonl_file_id')) {
        this.db.exec("ALTER TABLE cl_push_jobs ADD COLUMN jsonl_file_id TEXT NOT NULL DEFAULT ''");
      }
      this.db.exec(`CREATE TABLE IF NOT EXISTS cl_push_jsonl_files(
        id TEXT PRIMARY KEY,target_hash TEXT NOT NULL,source TEXT NOT NULL,model TEXT NOT NULL,day TEXT NOT NULL,object_key TEXT NOT NULL,
        policy_version INTEGER NOT NULL,archive_version INTEGER NOT NULL,status TEXT NOT NULL,bytes INTEGER NOT NULL DEFAULT 0,
        records INTEGER NOT NULL DEFAULT 0,force_flush INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
        sealed_at INTEGER NOT NULL DEFAULT 0,attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL DEFAULT 0,
        lease_token TEXT NOT NULL DEFAULT '',lease_until INTEGER NOT NULL DEFAULT 0,upload_id TEXT NOT NULL DEFAULT '',
        sha256 TEXT NOT NULL DEFAULT '',error_code TEXT NOT NULL DEFAULT '',http_status INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX IF NOT EXISTS cl_push_jsonl_due ON cl_push_jsonl_files(status,next_at);
        CREATE INDEX IF NOT EXISTS cl_push_jsonl_jobs ON cl_push_jobs(jsonl_file_id,status);
        CREATE INDEX IF NOT EXISTS cl_push_jsonl_pending ON cl_push_jobs(created_at,id,destination,next_at) WHERE status='pending';
        CREATE TABLE IF NOT EXISTS cl_push_jsonl_members(
          job_id TEXT PRIMARY KEY,file_id TEXT NOT NULL REFERENCES cl_push_jsonl_files(id) ON DELETE CASCADE,
          ordinal INTEGER NOT NULL,metadata BLOB NOT NULL,fingerprint TEXT NOT NULL,processed_at INTEGER NOT NULL,
          processing_policy_version INTEGER NOT NULL,UNIQUE(file_id,ordinal));
        CREATE TABLE IF NOT EXISTS cl_push_jsonl_control(singleton INTEGER PRIMARY KEY CHECK(singleton=1),flush_before INTEGER NOT NULL);
        INSERT OR IGNORE INTO cl_push_jsonl_control VALUES(1,0);`);
      const columns = new Set(this.db.pragma('table_info(cl_push_jsonl_files)').map(row => row.name));
      for (const [name, definition] of [['upload_version','INTEGER NOT NULL DEFAULT 0'],['uploaded_bytes','INTEGER NOT NULL DEFAULT 0'],
        ['uploaded_parts','INTEGER NOT NULL DEFAULT 0'],['pause_reason',"TEXT NOT NULL DEFAULT ''"],['first_at','INTEGER NOT NULL DEFAULT 0'],['envelope_version','INTEGER NOT NULL DEFAULT 1'],['destination',"TEXT NOT NULL DEFAULT 's3'"],
        ['retry_version','INTEGER NOT NULL DEFAULT 0']]) {
        if (!columns.has(name)) this.db.exec(`ALTER TABLE cl_push_jsonl_files ADD COLUMN ${name} ${definition}`);
      }
      this.db.exec(`DROP INDEX IF EXISTS cl_push_jsonl_open;
        CREATE UNIQUE INDEX IF NOT EXISTS cl_push_jsonl_platform_open ON cl_push_jsonl_files(destination,target_hash,source,model,day) WHERE status='open';`);
      this.db.exec(`CREATE TABLE IF NOT EXISTS cl_push_jsonl_parts(
        file_id TEXT NOT NULL REFERENCES cl_push_jsonl_files(id) ON DELETE CASCADE,number INTEGER NOT NULL,
        bytes INTEGER NOT NULL,etag TEXT NOT NULL,sha256 TEXT NOT NULL,PRIMARY KEY(file_id,number));`);
      const memberColumns = new Set(this.db.pragma('table_info(cl_push_jsonl_members)').map(row => row.name));
      for (const name of ['payload_source','fallback_reason']) {
        if (!memberColumns.has(name)) this.db.exec(`ALTER TABLE cl_push_jsonl_members ADD COLUMN ${name} TEXT NOT NULL DEFAULT ''`);
      }
    }).immediate();
    return this;
  }
  enabled(policy = this.push.policy(),destination) {
    return policy.enabled && targets(policy).some(item=>item.type==='s3'&&item.format==='jsonl'&&(!destination||item.id===destination)&&
      (item.enabled||this.db.prepare("SELECT 1 FROM cl_push_jobs WHERE destination=? AND status IN ('pending','buffered','running','failed') LIMIT 1").get(item.id)));
  }
  get(id) {
    this.getStatement ||= this.db.prepare('SELECT * FROM cl_push_jsonl_files WHERE id=?');
    return this.getStatement.get(id);
  }
  list() {
    const files = this.db.prepare(`SELECT id,destination,model,day,object_key,source,status,bytes,records,attempts,created_at,updated_at,error_code,http_status,sha256,
      uploaded_bytes,uploaded_parts,pause_reason,first_at,envelope_version
      FROM cl_push_jsonl_files ORDER BY created_at DESC,id DESC LIMIT 30`).all();
    const backlog = this.db.prepare(`SELECT COUNT(*) files,COALESCE(SUM(bytes),0) bytes,COALESCE(SUM(records),0) records,
      MIN(NULLIF(first_at,0)) firstAt,MIN(created_at) queuedAt FROM cl_push_jsonl_files WHERE status IN ('open','streaming','pending','running','failed')`).get();
    const retention = this.archive.policy().retention;
    backlog.expiryAt = retention && backlog.firstAt ? backlog.firstAt + retention * 86400000 : 0;
    backlog.atRisk = Boolean(backlog.expiryAt && backlog.expiryAt <= this.now() + 6 * 3600000);
    return { files, backlog, counts: this.db.prepare('SELECT status,COUNT(*) count FROM cl_push_jsonl_files GROUP BY status').all() };
  }
  admit(job, pinnedCopy) {
    this.push.admit(job,pinnedCopy,this.memoryBudget());
  }
  defer(job, code, retryable = true) {
    const policy = this.push.policy(), memory=code==='EXPORT_MEMORY', attempts = job.attempts + Number(!memory);
    this.db.prepare(`UPDATE cl_push_jobs SET status=?,attempts=?,error_code=?,next_at=?,updated_at=? WHERE id=? AND status='pending'`)
      .run(memory || retryable && attempts < policy.maxAttempts ? 'pending' : 'failed', attempts, code, this.now() + policy.retrySeconds * 1000, this.now(), job.id);
  }
  assignOne({ canRead = () => true, metadataOnly = false } = {}) {
    const currentPolicy = this.push.policy(); if (!this.enabled(currentPolicy)) return false;
    const ids=targets(currentPolicy).filter(item=>item.type==='s3'&&item.format==='jsonl').map(item=>item.id);
    const job = (!metadataOnly && this.priority.next(currentPolicy)) || this.db.prepare(`SELECT * FROM cl_push_jobs INDEXED BY cl_push_jsonl_pending WHERE destination IN (${ids.map(()=>'?').join(',')}) AND status='pending' AND next_at<=? ORDER BY created_at,id LIMIT 1`).get(...ids,this.now());
    if (!job) return false;
    if (metadataOnly && !this.db.prepare('SELECT 1 FROM cl_jsonl_original_sizes WHERE record_id=?').get(job.record_id)) return false;
    const policy=targetPolicy(currentPolicy,job.destination);
    const valid = this.push.validJob(job, policy);
    if(valid.paused)return false;
    if (valid.cancel) {
      this.db.prepare("UPDATE cl_push_jobs SET status='cancelled',error_code=?,updated_at=? WHERE id=? AND status='pending'").run(valid.cancel, this.now(), job.id);
      return true;
    }
    if (!metadataOnly && !canRead()) return false;
    const limit = this.maxFileBytes ?? policy.s3.jsonl.maxFileBytes;
    let envelope, bytes, indexed, dataVersion;
    try {
      indexed = this.push.indexedOriginalPlan(job, valid.row.fingerprint, this.memoryBudget);
      if (indexed && indexed.bytes <= limit) {
        envelope = indexed.envelope;
        bytes = indexed.bytes;
      } else {
        if (metadataOnly) return false;
        indexed = null;
        dataVersion = this.db.pragma('data_version', {simple:true});
        envelope = this.push.delivery(job,undefined,this.memoryBudget,{compactMetadata:true,measureOriginal:true});
        bytes = envelope.measuredBytes || jsonlBytes(deliveryBody(envelope));
      }
    }
    catch (error) {
      if (/^SQLITE_(?:BUSY|LOCKED)/.test(error.code || '')) throw error;
      const code = ['EXPORT_MEMORY','EXPORT_REQUEST_ID','EXPORT_REQUEST_TIME','EXPORT_STATUS_CODE'].includes(error.code) ? error.code : 'COPY_UNAVAILABLE';
      this.defer(job, code, !['EXPORT_REQUEST_ID','EXPORT_REQUEST_TIME','EXPORT_STATUS_CODE'].includes(code)); return true;
    }
    if (bytes > limit) { this.defer(job, 'JSONL_RECORD_TOO_LARGE', false); return true; }
    const day = dayAt(envelope.metadata.at, policy.s3.jsonl.timezone);
    const metadata = this.archive.seal(envelope.metadata, 'jsonl-metadata:' + job.id);
    if (this.archive.freeBytes() - metadata.length - 1048576 < this.archive.policy().reserve * 1024 ** 3) {
      this.defer(job, 'EXPORT_CAPACITY');
      return true;
    }
    return this.db.transaction(() => {
      const current = this.db.prepare('SELECT status,delivery_source,delivery_metadata IS NOT NULL AS frozen FROM cl_push_jobs WHERE id=?').get(job.id);
      if (current?.status !== 'pending' || this.push.policy().version !== policy.version) return true;
      const latest = this.push.validJob(job);
      if (latest.paused || latest.cancel) return true;
      if (job.envelope_version >= 5 && latest.row.at !== valid.row.at) return true;
      if (indexed && (current.delivery_source || current.frozen || !this.db.prepare(
        'SELECT 1 FROM cl_jsonl_original_sizes WHERE record_id=? AND fingerprint=? AND v4_bytes=?'
      ).get(job.record_id, latest.row.fingerprint, indexed.v4Bytes))) return true;
      if (envelope.measuredBytes) {
        if (current.delivery_source || current.frozen || latest.row.fingerprint !== valid.row.fingerprint) return true;
        // Never resurrect a hint invalidated by another writer during measurement.
        if (this.db.pragma('data_version', {simple:true}) === dataVersion) {
          this.db.prepare('INSERT OR IGNORE INTO cl_jsonl_original_sizes(record_id,fingerprint,v4_bytes) VALUES(?,?,?)')
            .run(job.record_id, latest.row.fingerprint, envelope.v4Bytes);
        }
      }
      let file = this.db.prepare("SELECT * FROM cl_push_jsonl_files WHERE destination=? AND target_hash=? AND source=? AND model=? AND day=? AND status IN ('open','streaming') AND sealed_at=0 AND (upload_id='' OR upload_version=1) ORDER BY CASE status WHEN 'streaming' THEN 0 ELSE 1 END,created_at,id LIMIT 1")
        .get(job.destination,job.target_hash, job.source, envelope.metadata.model, day);
      if (file && (file.envelope_version !== job.envelope_version ||
        file.object_key !== objectKey(policy.s3.prefix, file.day, file.model, file.created_at, file.id))) {
        this.seal(file.id); file = null;
      }
      if (file && file.bytes + bytes > limit) { this.seal(file.id); file = null; }
      if (!file) {
        const id = crypto.randomBytes(16).toString('hex'), at = this.now();
        this.db.prepare(`INSERT INTO cl_push_jsonl_files(id,target_hash,source,model,day,object_key,policy_version,archive_version,status,created_at,updated_at,envelope_version,destination,retry_version)
          VALUES(?,?,?,?,?,?,?,?,'open',?,?,?,?,?)`).run(id, job.target_hash, job.source, envelope.metadata.model, day,
          objectKey(policy.s3.prefix, day, envelope.metadata.model, at, id), policy.version, this.archive.policy().version, at, at, job.envelope_version,job.destination,RETRY_VERSION);
        file = this.get(id);
      }
      const cutoff = this.db.prepare('SELECT flush_before FROM cl_push_jsonl_control WHERE singleton=1').get().flush_before;
      this.db.prepare(`INSERT INTO cl_push_jsonl_members(job_id,file_id,ordinal,metadata,fingerprint,processed_at,processing_policy_version,payload_source,fallback_reason)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(job.id, file.id, file.records, metadata,
        valid.row.fingerprint, valid.row.processed_at, valid.row.processing_policy_version, envelope.source, envelope.fallback_reason || '');
      this.db.prepare("UPDATE cl_push_jobs SET status='buffered',jsonl_file_id=?,error_code='',updated_at=? WHERE id=?").run(file.id, this.now(), job.id);
      this.db.prepare('UPDATE cl_push_jsonl_files SET bytes=bytes+?,records=records+1,force_flush=MAX(force_flush,?),first_at=CASE WHEN first_at=0 THEN ? ELSE MIN(first_at,?) END,updated_at=? WHERE id=?')
        .run(bytes, Number(Boolean(job.batch_id) || job.created_at <= cutoff), envelope.metadata.at, envelope.metadata.at, this.now(), file.id);
      if (file.bytes + bytes === limit) this.seal(file.id);
      return true;
    }).immediate();
  }
  seal(id, { forcePending = false } = {}) {
    const now = this.now();
    this.priority.sealed(id);
    return this.db.prepare("UPDATE cl_push_jsonl_files SET status=CASE WHEN status='open' OR (?=1 AND status='streaming' AND (lease_token='' OR lease_until<=?)) THEN 'pending' ELSE status END,sealed_at=CASE WHEN sealed_at=0 THEN ? ELSE sealed_at END,next_at=?,updated_at=? WHERE id=? AND status IN ('open','streaming') AND sealed_at=0")
      .run(Number(forcePending), now, now, now, now, id).changes;
  }
  hasBacklog() {
    return Boolean(this.db.prepare("SELECT 1 FROM cl_push_jobs WHERE status IN ('pending','buffered','running','failed') LIMIT 1").get() ||
      this.db.prepare("SELECT 1 FROM cl_push_jsonl_files WHERE status IN ('open','streaming','pending','running','failed') LIMIT 1").get() || this.push.automaticBacklog());
  }
  dayBacklog(file, destination, cache = new Map()) {
    const key = JSON.stringify([file.destination, file.target_hash, file.day]);
    let entry = cache.get(key);
    if (!entry) {
      const range = dayBounds(file.day, destination.jsonl.timezone);
      if (!range) return true;
      // Start with the bounded pending queue, including delayed retries. A
      // missing projection blocks every model until its date can be verified.
      const models = this.db.prepare(`SELECT DISTINCT m.model FROM cl_push_jobs j INDEXED BY cl_push_jsonl_pending
        LEFT JOIN cl_record_metadata m ON m.id=j.record_id
        WHERE j.status='pending' AND j.destination=? AND j.target_hash=?
        AND (m.id IS NULL OR (m.at>=? AND m.at<?))`).pluck().all(file.destination,file.target_hash,range.start,range.end);
      entry = { range, pending: new Set(models) };
      cache.set(key, entry);
    }
    if (entry.pending.has(null) || entry.pending.has(file.model)) return true;
    entry.arrivals ||= this.push.automaticBacklogModels(entry.range, file.destination);
    return entry.arrivals.has(null) || entry.arrivals.has(file.model);
  }
  sealDue() {
    const policy = this.push.policy(); if (!this.enabled(policy)) return 0;
    let count = 0;
    const retention = this.archive.policy().retention;
    const days = new Map();
    for (const file of this.db.prepare("SELECT * FROM cl_push_jsonl_files WHERE status IN ('open','streaming') AND sealed_at=0").all()) {
      const destination=target(policy,file.destination);if(!destination||destination.type!=='s3'||destination.format!=='jsonl')continue;
      const manual = file.force_flush && !this.db.prepare("SELECT 1 FROM cl_push_jobs WHERE destination=? AND status='pending' AND target_hash=? LIMIT 1").get(file.destination,file.target_hash);
      // A file that already created a streaming multipart upload must not be
      // left open when the strategy is switched back to normal uploads. Seal
      // it first; the next claim resumes the same confirmed parts as a full
      // file and never discards the local manifest.
      const incompatibleUpload = file.upload_id !== '' && file.upload_version === 1 && !destination.jsonl.streamingUpload;
      const elapsed = destination.jsonl.flushMinutes && this.now() - file.created_at >= destination.jsonl.flushMinutes * 60000;
      const expiring = retention && file.first_at && file.first_at + retention * 86400000 <= this.now() + 6 * 3600000;
      const rollover=file.day<dayAt(this.now(),destination.jsonl.timezone);
      if (incompatibleUpload || elapsed || expiring || manual || rollover&&!this.dayBacklog(file,destination,days)) {
        count += this.seal(file.id, { forcePending: incompatibleUpload && (file.status === 'open' || !file.lease_token || file.lease_until <= this.now()) });
      }
    }
    return count;
  }
  flush() {
    if (!this.enabled()) throw invalid('请先启用 S3 JSONL 推送', 'CONVERSATION_JSONL_DISABLED', 409);
    return this.db.transaction(() => {
      this.db.prepare('UPDATE cl_push_jsonl_control SET flush_before=? WHERE singleton=1').run(this.now());
      const files = this.db.prepare("UPDATE cl_push_jsonl_files SET force_flush=1 WHERE status IN ('open','streaming') AND sealed_at=0").run().changes;
      const ids=targets(this.push.policy()).filter(item=>item.type==='s3'&&item.format==='jsonl').map(item=>item.id);
      const queued = this.db.prepare(`SELECT COUNT(*) n FROM cl_push_jobs WHERE destination IN (${ids.map(()=>'?').join(',')}) AND status='pending'`).get(...ids).n;
      return { files, queued };
    }).immediate();
  }
  invalidReason(file, { full = false } = {}) {
    const policy = this.push.policy(),destination=target(policy,file.destination||'s3');
    if (policy.source !== file.source || destination?.type!=='s3' || destination.format !== 'jsonl' || targetHash(policy, file.destination||'s3') !== file.target_hash) return 'TARGET_CHANGED';
    const archivePolicy = this.archive.policy();
    if (!modelAllowed(archivePolicy, file.model)) return 'COLLECTION_EXCLUDED';
    const counts = this.db.prepare(`SELECT COUNT(*) total,SUM(CASE WHEN j.status IN ('buffered','failed') AND j.jsonl_file_id=m.file_id AND j.envelope_version=? THEN 1 ELSE 0 END) valid
      FROM cl_push_jsonl_members m LEFT JOIN cl_push_jobs j ON j.id=m.job_id WHERE m.file_id=?`).get(file.envelope_version,file.id);
    if (counts.total !== file.records || counts.valid !== file.records) return 'DELIVERY_INVALIDATED';
    if (full || file.archive_version !== archivePolicy.version) {
      const compact = pushMetadataStatus(this.db).ready;
      const present = name => compact ? `r.${name}` : `r.${name} IS NOT NULL`;
      const missing = name => compact ? `r.${name}=0` : `r.${name} IS NULL`;
      const row = this.db.prepare(`SELECT r.id,r.user_id,r.model,r.complete,r.reason,r.fingerprint,m.fingerprint expected_fingerprint,
        ${present('original')} has_original,${present('masked')} has_masked,r.processing_error,r.redaction_version,r.redaction_policy_hash,r.inspection_warnings,
        r.processed_at,r.processing_pending,m.processed_at expected_processed_at,r.processing_policy_version,m.processing_policy_version expected_processing_version,m.payload_source
        FROM cl_push_jsonl_members m JOIN cl_push_jobs j ON j.id=m.job_id LEFT JOIN ${compact ? 'cl_record_metadata' : 'cl_records'} r ON r.id=j.record_id
        WHERE m.file_id=? AND (r.id IS NULL OR r.model!=? OR (?='complete' AND (r.complete!=1 OR r.reason!='')) OR r.fingerprint!=m.fingerprint
          OR r.user_id IN (SELECT value FROM json_each(?)) OR CASE WHEN COALESCE(NULLIF(m.payload_source,''),?)='original' THEN ${missing('original')}
          ELSE r.processing_pending=1 OR ${missing('masked')} OR r.processing_error!='' OR r.inspection_warnings!='[]' OR r.redaction_version!=? OR r.redaction_policy_hash!=? END
          OR (?='masked' AND (r.processed_at!=m.processed_at OR r.processing_policy_version!=m.processing_policy_version))) LIMIT 1`)
        .get(file.id, file.model, policy.captureScope, JSON.stringify(archivePolicy.excludedUserIds), file.source, REDACTION_VERSION, redactionPolicyHash(archivePolicy), file.source);
      if (row) {
        const source = row.payload_source || file.source;
        if (!row.id) return 'RECORD_EXPIRED';
        if (source === 'masked' && row.processing_pending) return 'PROCESSING_PENDING';
        if (archivePolicy.excludedUserIds.includes(row.user_id) || row.model !== file.model) return 'COLLECTION_EXCLUDED';
        if (policy.captureScope === 'complete' && (!row.complete || row.reason)) return 'INCOMPLETE_CAPTURE';
        if (!(source === 'original' ? row.has_original : row.has_masked)) return 'COPY_UNAVAILABLE';
        if (source === 'masked' && row.inspection_warnings !== '[]') return 'INSPECTION_INCOMPLETE';
        if (row.fingerprint !== row.expected_fingerprint) return 'CONTENT_CHANGED';
        return source === 'masked' && (row.processing_error || row.redaction_version !== REDACTION_VERSION || row.redaction_policy_hash !== redactionPolicyHash(archivePolicy)) ? 'REDACTION_OUTDATED' : 'CONTENT_CHANGED';
      }
      this.db.prepare('UPDATE cl_push_jsonl_files SET archive_version=? WHERE id=?').run(archivePolicy.version, file.id);
    }
    return '';
  }
  cancel(file, reason) {
    this.db.prepare("UPDATE cl_push_jsonl_files SET status='cancelled',error_code=?,pause_reason='',lease_token='',lease_until=0,next_at=?,updated_at=? WHERE id=?")
      .run(reason, this.now(), this.now(), file.id);
    // Requeue in short transactions; assignment rechecks each remaining record.
    while (true) {
      const members = this.db.prepare('SELECT job_id FROM cl_push_jsonl_members WHERE file_id=? ORDER BY ordinal LIMIT 100').all(file.id);
      if (!members.length) break;
      this.db.transaction(() => {
        for (const member of members) {
          this.db.prepare("UPDATE cl_push_jobs SET status=?,jsonl_file_id='',error_code=?,next_at=?,updated_at=? WHERE id=? AND jsonl_file_id=? AND status IN ('buffered','failed')")
            .run(reason === 'TARGET_CHANGED' ? 'cancelled' : 'pending', reason === 'TARGET_CHANGED' ? reason : '', this.now(), this.now(), member.job_id, file.id);
          this.db.prepare('DELETE FROM cl_push_jsonl_members WHERE job_id=?').run(member.job_id);
        }
      }).immediate();
    }
  }
  reconcile() {
    const files = this.db.prepare(`SELECT * FROM cl_push_jsonl_files f WHERE (status IN ('open','streaming','pending','running','failed')
      OR status='cancelled' AND EXISTS(SELECT 1 FROM cl_push_jsonl_members m WHERE m.file_id=f.id)) AND id>? ORDER BY id LIMIT 30`).all(this.reconcileCursor || '');
    this.reconcileCursor = files.at(-1)?.id || '';
    for (const file of files) {
      if (file.status === 'cancelled') { this.cancel(file, file.error_code); continue; }
      const reason = this.invalidReason(file); if (reason) this.cancel(file, reason);
    }
  }
  recover() { return this.recoverRunning(false) + this.recoverLegacyFailures(); }
  recoverExpired() { return this.recoverRunning(true) + this.recoverLegacyFailures(); }
  recoverLegacyFailures() {
    const candidates = this.db.prepare(`SELECT * FROM cl_push_jsonl_files WHERE status='failed' AND (
      (retry_version=0 AND (error_code IN ('TIMEOUT','NETWORK_FAILED','DELIVERY_UNKNOWN','UPLOAD_STALLED') OR
        error_code='HTTP_REJECTED' AND (http_status IN (408,429) OR http_status>=500 AND http_status<600)))
      OR (retry_version<2 AND error_code='HTTP_REJECTED' AND http_status=400 AND
        upload_version=1 AND upload_id!='' AND uploaded_parts>0 AND uploaded_bytes<bytes))
      AND id>? ORDER BY id LIMIT 20`).all(this.legacyRecoveryCursor || '');
    this.legacyRecoveryCursor = candidates.at(-1)?.id || '';
    if (!candidates.length) return 0;
    return this.db.transaction(() => {
      const policy = this.push.policy(); let recovered = 0;
      for (const candidate of candidates) {
        const file = this.get(candidate.id);
        if (!file || file.retry_version !== candidate.retry_version || file.status !== 'failed' || file.updated_at !== candidate.updated_at ||
          file.upload_id !== candidate.upload_id || file.uploaded_bytes !== candidate.uploaded_bytes || file.bytes !== candidate.bytes ||
          file.error_code !== candidate.error_code || file.http_status !== candidate.http_status || !target(policy, file.destination)?.enabled ||
          !this.enabled(policy, file.destination) ||
          (file.upload_id && file.upload_version !== 1) || !validCheckpoint(file, this.parts(file)) ||
          this.invalidReason(file, { full: true })) continue;
        // Only pre-upgrade manifests receive this recovery, not later failures.
        this.resumeFailed(file, policy); recovered++;
      }
      return recovered;
    }).immediate();
  }
  recoverRunning(expired) {
    const at = this.now();
    return this.db.transaction(() => {
      const files = this.db.prepare(`UPDATE cl_push_jsonl_files SET status='pending',attempts=MAX(0,attempts-1),pause_reason='',lease_token='',lease_until=0,
        error_code='DELIVERY_UNKNOWN',next_at=?,updated_at=? WHERE status='running' ${expired ? 'AND lease_until>0 AND lease_until<=?' : ''} RETURNING id,attempts`)
        .all(at, at, ...(expired ? [at] : []));
      for (const file of files) this.db.prepare("UPDATE cl_push_jobs SET attempts=?,error_code='DELIVERY_UNKNOWN',updated_at=? WHERE jsonl_file_id=? AND status='buffered'")
        .run(file.attempts, at, file.id);
      const streaming = this.db.prepare(`UPDATE cl_push_jsonl_files SET status=CASE WHEN sealed_at>0 THEN 'pending' ELSE 'open' END,
        attempts=MAX(0,attempts-1),pause_reason='',lease_token='',lease_until=0,error_code='DELIVERY_UNKNOWN',next_at=?,updated_at=?
        WHERE status='streaming' ${expired ? 'AND lease_until>0 AND lease_until<=?' : ''} RETURNING id,attempts`).all(at, at, ...(expired ? [at] : []));
      for (const file of streaming) this.db.prepare("UPDATE cl_push_jobs SET attempts=?,error_code='DELIVERY_UNKNOWN',updated_at=? WHERE jsonl_file_id=? AND status='buffered'")
        .run(file.attempts, at, file.id);
      return files.length + streaming.length;
    }).immediate();
  }
  readyFile(policy = this.push.policy(), { allowReplay = true } = {}) {
    if (!this.enabled(policy)) return null;
    const ids=targets(policy).filter(item=>item.type==='s3'&&item.format==='jsonl').map(item=>item.id);
    const replayFilter = allowReplay ? '' : 'AND uploaded_parts=0 AND uploaded_bytes=0';
    const file = this.db.prepare(`SELECT * FROM cl_push_jsonl_files WHERE destination IN (${ids.map(()=>'?').join(',')}) AND status='pending'
      AND (upload_id='' OR upload_version=1) AND next_at<=? ${replayFilter}
      ORDER BY (uploaded_bytes=bytes AND uploaded_parts>0) DESC,sealed_at,id LIMIT 1`).get(...ids,this.now());
    if (file) return file;
    const openFiles = this.db.prepare(`SELECT * FROM cl_push_jsonl_files WHERE destination IN (${ids.map(()=>'?').join(',')}) AND status='open' AND sealed_at=0
      AND (upload_id='' OR upload_version=1) AND next_at<=? AND bytes-uploaded_bytes>=? ${replayFilter}
      ORDER BY CASE WHEN upload_id!='' THEN 0 ELSE 1 END,created_at,id`)
      .all(...ids, this.now(), PART_BYTES);
    return openFiles.find(row => target(policy, row.destination)?.type === 's3' && target(policy, row.destination)?.format === 'jsonl' &&
      target(policy, row.destination)?.jsonl?.streamingUpload && row.bytes - row.uploaded_bytes >= replayIncrementBytes(row.uploaded_bytes)) || null;
  }
  claim(options) {
    const policy = this.push.policy(); if (!this.enabled(policy)) return null;
    return this.db.transaction(() => {
      const ids=targets(policy).filter(item=>item.type==='s3'&&item.format==='jsonl').map(item=>item.id);
      // Recover an open streaming manifest created before a strategy toggle.
      // The active worker, if any, will invalidate itself on the policy
      // version check; an idle/restarted file can move directly to pending.
      for (const file of this.db.prepare("SELECT * FROM cl_push_jsonl_files WHERE destination IN (" + ids.map(()=>'?').join(',') + ") AND status IN ('open','streaming') AND sealed_at=0 AND upload_id!='' AND upload_version=1").all(...ids)) {
        const destination = target(policy, file.destination);
        if (destination?.type === 's3' && destination.format === 'jsonl' && !destination.jsonl.streamingUpload &&
          (file.status === 'open' || !file.lease_token || file.lease_until <= this.now())) this.seal(file.id, { forcePending: true });
      }
      const file = this.readyFile(policy, options);
      if (!file) return null;
      if (file.status === 'pending') {
        const token = crypto.randomUUID();
        this.db.prepare("UPDATE cl_push_jsonl_files SET status='running',attempts=attempts+1,error_code='',http_status=0,lease_token=?,lease_until=?,updated_at=?,retry_version=? WHERE id=? AND status='pending'")
          .run(token, this.now() + (policy.timeoutSeconds + 30) * 3000, this.now(), RETRY_VERSION, file.id);
        this.db.prepare("UPDATE cl_push_jobs SET status='buffered',attempts=?,error_code='',http_status=0,updated_at=? WHERE jsonl_file_id=? AND status IN ('buffered','failed')").run(file.attempts + 1, this.now(), file.id);
        return { ...file, attempts: file.attempts + 1, error_code: '', http_status: 0, lease_token: token, streaming: false };
      }
      const open = file;
      const token = crypto.randomUUID();
      this.db.prepare("UPDATE cl_push_jsonl_files SET status='streaming',attempts=attempts+1,error_code='',http_status=0,lease_token=?,lease_until=?,updated_at=?,retry_version=? WHERE id=? AND status='open' AND sealed_at=0")
        .run(token, this.now() + (policy.timeoutSeconds + 30) * 3000, this.now(), RETRY_VERSION, open.id);
      this.db.prepare("UPDATE cl_push_jobs SET status='buffered',attempts=?,error_code='',http_status=0,updated_at=? WHERE jsonl_file_id=? AND status IN ('buffered','failed')").run(open.attempts + 1, this.now(), open.id);
      return { ...open, attempts: open.attempts + 1, error_code: '', http_status: 0, lease_token: token, streaming: true };
    }).immediate();
  }
  guard(file, policyVersion, archiveVersion) {
    this.guardStatement ||= this.db.prepare(`SELECT status,lease_token,lease_until,
      (SELECT version FROM cl_push_policies ORDER BY version DESC LIMIT 1) push_version,
      (SELECT version FROM cl_policies ORDER BY version DESC LIMIT 1) archive_version FROM cl_push_jsonl_files WHERE id=?`);
    const current = this.guardStatement.get(file.id);
    const activeStatus = file.streaming ? 'streaming' : 'running';
    if (current?.status !== activeStatus || current.lease_token !== file.lease_token || current.push_version !== policyVersion ||
      (current.archive_version !== archiveVersion && !this.archive.onlySavingChanged(archiveVersion, current.archive_version))) throw new Error('DELIVERY_INVALIDATED');
    if (current.lease_until - this.now() < 60000 && !this.db.prepare(`UPDATE cl_push_jsonl_files SET lease_until=? WHERE id=? AND status=? AND lease_token=?`)
      .run(this.now() + 270000, file.id, activeStatus, file.lease_token).changes) throw new Error('DELIVERY_INVALIDATED');
    return current.archive_version;
  }
  uploadId(file, id) {
    return this.db.transaction(() => {
      const activeStatus = file.streaming ? 'streaming' : 'running';
      const current = this.get(file.id);
      if (current?.status === activeStatus && current.lease_token === file.lease_token && current.upload_id === id && current.upload_version === 1) return 1;
      const changed = this.db.prepare("UPDATE cl_push_jsonl_files SET upload_id=?,upload_version=1,uploaded_bytes=0,uploaded_parts=0,updated_at=? WHERE id=? AND status=? AND lease_token=? AND upload_id=''")
        .run(id, this.now(), file.id, activeStatus, file.lease_token).changes;
      if (changed) this.db.prepare('DELETE FROM cl_push_jsonl_parts WHERE file_id=?').run(file.id);
      return changed;
    }).immediate();
  }
  clearUpload(id, uploadId, leaseToken = '', activeStatus = 'running') {
    return this.db.transaction(() => {
      const changed = this.db.prepare(`UPDATE cl_push_jsonl_files SET upload_id='',upload_version=0,uploaded_bytes=0,uploaded_parts=0 WHERE id=? AND upload_id=? AND
        ${leaseToken ? 'status=? AND lease_token=?' : "status NOT IN ('running','streaming')"}`).run(id, uploadId, ...(leaseToken ? [activeStatus, leaseToken] : [])).changes;
      if (changed) this.db.prepare('DELETE FROM cl_push_jsonl_parts WHERE file_id=?').run(id);
      return changed;
    })();
  }
  abandonUpload(file, uploadId) {
    const activeStatus = file.streaming ? 'streaming' : 'running';
    return this.db.prepare("UPDATE cl_push_jsonl_files SET upload_version=0 WHERE id=? AND upload_id=? AND status=? AND lease_token=?")
      .run(file.id, uploadId, activeStatus, file.lease_token).changes;
  }
  parts(file) { return this.db.prepare('SELECT number,bytes,etag,sha256 FROM cl_push_jsonl_parts WHERE file_id=? ORDER BY number').all(file.id); }
  savePart(file, uploadId, part) {
    return this.db.transaction(() => {
      const activeStatus = file.streaming ? 'streaming' : 'running';
      const current = this.get(file.id);
      if (current?.status !== activeStatus || current.lease_token !== file.lease_token || current.upload_id !== uploadId) return false;
      if (part.number <= current.uploaded_parts) {
        const saved = this.db.prepare('SELECT bytes,etag,sha256 FROM cl_push_jsonl_parts WHERE file_id=? AND number=?').get(file.id, part.number);
        return Boolean(saved && saved.bytes === part.bytes && saved.etag === part.etag && saved.sha256 === part.sha256);
      }
      if (part.number !== current.uploaded_parts + 1 || current.uploaded_bytes + part.bytes > current.bytes) return false;
      this.db.prepare('INSERT INTO cl_push_jsonl_parts VALUES(?,?,?,?,?)').run(file.id, part.number, part.bytes, part.etag, part.sha256);
      this.db.prepare('UPDATE cl_push_jsonl_files SET uploaded_bytes=uploaded_bytes+?,uploaded_parts=uploaded_parts+1,updated_at=? WHERE id=?')
        .run(part.bytes, this.now(), file.id);
      return true;
    }).immediate();
  }
  pause(file, reason) {
    const activeStatus = file.streaming ? 'streaming' : 'running';
    this.db.prepare("UPDATE cl_push_jsonl_files SET pause_reason=?,updated_at=? WHERE id=? AND status=? AND lease_token=? AND pause_reason!=?")
      .run(reason, this.now(), file.id, activeStatus, file.lease_token, reason);
  }
  async *envelopes(file, guard, checkpoint = async () => {}, local = action => withArchiveRetry(action, { guard }),
    { waitForMembers, readPayload = local } = {}) {
    let ordinal = -1;
    while (true) {
      const members = await local(() => this.db.prepare(`SELECT m.job_id,m.ordinal,m.metadata,m.payload_source,m.fallback_reason,j.* FROM cl_push_jsonl_members m
        LEFT JOIN cl_push_jobs j ON j.id=m.job_id WHERE m.file_id=? AND m.ordinal>? ORDER BY m.ordinal LIMIT 20`).all(file.id, ordinal));
      if (!members.length) {
        if (waitForMembers && await waitForMembers()) continue;
        break;
      }
      for (const member of members) {
        const copy = {source:member.payload_source || member.source,fallbackReason:member.fallback_reason};
        let envelope = await prepareWithMemoryWait(() => readPayload(() => {
          if (!member.id || member.envelope_version !== file.envelope_version) throw new Error('DELIVERY_INVALIDATED');
          const valid = this.push.validJob(member);
          if (valid.paused || valid.cancel) throw new Error('DELIVERY_INVALIDATED');
          return this.push.delivery(member, copy, this.memoryBudget, {compactMetadata:true});
        }), { guard, checkpoint, timeoutMs: this.memoryWaitMs, onPause: reason => local(() => this.pause(file, reason)) });
        envelope.metadata = this.archive.open(member.metadata, 'jsonl-metadata:' + member.id);
        yield envelope; envelope = null; ordinal = member.ordinal;
        await new Promise(resolve => setImmediate(resolve));
      }
    }
  }
  finish(file, result) {
    const policy = this.push.policy(), deferred = ['EXPORT_MEMORY','ARCHIVE_BUSY','UPLOAD_STALLED','ABORTED'].includes(result.errorCode),
      attempts = Math.max(0,file.attempts-Number(deferred));
    const retry = deferred || result.retryable && attempts < policy.maxAttempts;
    const current = this.get(file.id), destination = target(policy, file.destination), streamingEnabled = destination?.type === 's3' && destination.format === 'jsonl' && destination.jsonl?.streamingUpload;
    if (retry && file.streaming && current?.sealed_at===0 && !streamingEnabled) this.seal(file.id);
    const latest = this.get(file.id), keepOpen = retry && file.streaming && streamingEnabled && latest?.sealed_at===0;
    const status = retry ? (keepOpen ? 'open' : 'pending') : result.status;
    const retryMs = deferred ? 5000 : Math.min(3600000, policy.retrySeconds * 1000 * 2 ** Math.max(0, attempts - 1));
    return this.db.transaction(() => {
      const activeStatus = file.streaming ? 'streaming' : 'running';
      const changed = this.db.prepare(`UPDATE cl_push_jsonl_files SET status=?,attempts=?,error_code=?,http_status=?,sha256=?,next_at=?,lease_token='',lease_until=0,pause_reason='',updated_at=?,
        upload_id=CASE WHEN ?='sent' THEN '' ELSE upload_id END WHERE id=? AND status=? AND lease_token=?`)
        .run(status, attempts, result.errorCode || '', result.httpStatus || 0, result.sha256 || '', this.now() + retryMs,
          this.now(), status, file.id, activeStatus, file.lease_token).changes;
      if (!changed) return 0;
      this.db.prepare("UPDATE cl_push_jobs SET status=?,attempts=?,error_code=?,http_status=?,updated_at=? WHERE jsonl_file_id=? AND status='buffered'")
        .run(status === 'sent' ? 'sent' : status === 'failed' ? 'failed' : 'buffered', attempts, result.errorCode || '', result.httpStatus || 0, this.now(), file.id);
      if(status==='sent')this.push.billing.recordFile(this.get(file.id),policy);
      return changed;
    }).immediate();
  }
  retry(id) {
    return this.db.transaction(() => {
      const file = this.get(id), policy = this.push.policy();
      if (!file || file.status !== 'failed' || !this.enabled(policy,file.destination) || policy.source !== file.source || targetHash(policy, file.destination) !== file.target_hash) {
        throw invalid('请先核对 JSONL 文件、当前目标和日志副本', 'CONVERSATION_PUSH_RETRY_BLOCKED', 409);
      }
      return this.resumeFailed(file, policy);
    }).immediate();
  }
  resumeFailed(file, policy) {
    const destination = target(policy, file.destination), at = this.now();
    const successor = this.db.prepare(`SELECT 1 FROM cl_push_jsonl_files WHERE destination=? AND target_hash=? AND source=? AND model=? AND day=?
      AND id!=? AND status IN ('open','streaming') AND sealed_at=0 LIMIT 1`)
      .get(file.destination, file.target_hash, file.source, file.model, file.day, file.id);
    const resumeStreaming = destination?.jsonl?.streamingUpload && !file.sealed_at && !successor;
    const status = resumeStreaming ? 'open' : 'pending';
    // A later open volume already owns new members. Finish the older immutable
    // manifest rather than merging it or colliding with the unique open index.
    this.db.prepare(`UPDATE cl_push_jsonl_files SET status=?,attempts=0,error_code='',http_status=0,next_at=?,updated_at=?,
      sealed_at=CASE WHEN ?='pending' AND sealed_at=0 THEN ? ELSE sealed_at END,pause_reason='',lease_token='',lease_until=0,retry_version=? WHERE id=? AND status='failed'`)
      .run(status, at, at, status, at, RETRY_VERSION, file.id);
    this.db.prepare("UPDATE cl_push_jobs SET status='buffered',attempts=0,error_code='',http_status=0,updated_at=? WHERE jsonl_file_id=? AND status IN ('buffered','failed')").run(at, file.id);
    return { id: file.id, status };
  }
  cleanupMembers() {
    this.db.prepare(`DELETE FROM cl_push_jsonl_parts WHERE rowid IN (SELECT p.rowid FROM cl_push_jsonl_parts p
      JOIN cl_push_jsonl_files f ON f.id=p.file_id WHERE f.status='sent' LIMIT 200)`).run();
    return this.db.prepare(`DELETE FROM cl_push_jsonl_members WHERE rowid IN (SELECT m.rowid FROM cl_push_jsonl_members m
      JOIN cl_push_jsonl_files f ON f.id=m.file_id WHERE f.status='sent' LIMIT 200)`).run().changes;
  }
}

module.exports = { ConversationJsonlStore };

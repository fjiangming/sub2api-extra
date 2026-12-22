'use strict';

const crypto = require('node:crypto');
const { z } = require('zod');
const { DateTime } = require('luxon');
const { modelAllowed } = require('./services/conversation-models');
const { REDACTION_VERSION, redactionPolicyHash } = require('./services/conversation-sensitive');
const { ENVELOPE_VERSION, formatBodies, formatDeliveryBodies, requestTime } = require('./services/conversation-envelope');
const { originalV4JsonlBytes, originalLineBytes } = require('./services/conversation-jsonl-format');
const { processingBudgets } = require('./services/conversation-memory');
const { defaults,normalizePolicy,parsePolicy,publicPolicy,targetHash,targets:policyTargets,target,platformIdSchema,invalid,
  ioPressureDefaults,parseIoPressure } = require('./services/conversation-push-policy');
const { ConversationStorageBillingStore } = require('./conversation-storage-billing-store');
const { ConversationStoragePricingStore } = require('./conversation-storage-pricing-store');
const { ConversationStorageSettlementStore } = require('./conversation-storage-settlement-store');
const { ConversationStorageRatesStore } = require('./conversation-storage-rates-store');
const { ConversationStorageRepricingStore } = require('./conversation-storage-repricing-store');
const { ConversationPushCleanupStore, historyColumns, historySource } = require('./conversation-push-cleanup-store');
const { metadataStatus, pushMetadataStatus } = require('./services/conversation-metadata');

const destinations = z.array(platformIdSchema).min(1).max(20);
const filterSchema = z.object({search:z.string().max(200).optional(),start:z.string().max(32).optional(),end:z.string().max(32).optional(),
  user_id:z.string().max(20).optional(),key_id:z.string().max(20).optional(),request_id:z.string().max(32).optional(),session_id:z.string().max(64).optional(),
  protocol:z.enum(['','JSON','SSE','WebSocket']).optional(),capture:z.enum(['','complete','partial','missing','redaction_failed']).optional()}).strict();
const previewSchema = z.object({filter:filterSchema,destinations}).strict();
const enqueueSchema = previewSchema.extend({batchId:z.string().uuid(),previewToken:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const columns = 'id,user_id,model,at,fingerprint,processed_at,processing_pending,processing_policy_version,processing_error,complete,reason,redaction_version,redaction_policy_hash,inspection_warnings,original,masked';
const compactEnvelopeFields = 'id,request_id,user_id,key_id,account_id,session_id,at,duration_ms,host,path,method,protocol,model,status,complete,reason,policy_version,mode,encoding,processing_error,processing_policy_version,processed_at,capture_version,body_sha256,redaction_version,inspection_warnings,upstream_status,upstream_evidence,completion_source';
const envelopeFields = compactEnvelopeFields + ',transport_diagnostics';
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
function parse(schema,value) { const result=schema.safeParse(value);if(!result.success)throw invalid();return result.data; }

function envelopeMetadata(row, source) {
  const {processing_pending,redaction_policy_hash,original,masked,...metadata}=row;
  return {...metadata,transport_diagnostics:metadata.transport_diagnostics?JSON.parse(metadata.transport_diagnostics):null,
    inspection_warnings:JSON.parse(metadata.inspection_warnings),complete:Boolean(metadata.complete),encoding:source==='original'?metadata.encoding:''};
}

function prepareWithMemoryRetry(prepare) {
  try { return prepare(); }
  catch (error) {
    if (error.code !== 'EXPORT_MEMORY' || typeof global.gc !== 'function') throw error;
  }
  // Only isolated push workers expose GC. Release the first preparation before retrying.
  global.gc();
  return prepare();
}

class ConversationPushStore {
  constructor(archive,{now=Date.now}={}) { this.archive=archive;this.db=archive.db;this.now=now; }
  initialize() {
    this.db.pragma('foreign_keys = ON');
    this.db.transaction(()=>{
      this.db.exec(`CREATE TABLE IF NOT EXISTS cl_push_policies(version INTEGER PRIMARY KEY,body BLOB NOT NULL,at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS cl_push_cursor(singleton INTEGER PRIMARY KEY CHECK(singleton=1),row_id INTEGER NOT NULL,record_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cl_push_arrivals(seq INTEGER PRIMARY KEY AUTOINCREMENT,record_id TEXT NOT NULL UNIQUE REFERENCES cl_records(id) ON DELETE CASCADE);
      CREATE TRIGGER IF NOT EXISTS cl_push_arrival AFTER INSERT ON cl_records BEGIN INSERT INTO cl_push_arrivals(record_id) VALUES(NEW.id); END;
      CREATE TABLE IF NOT EXISTS cl_push_auto_waiting(record_id TEXT PRIMARY KEY REFERENCES cl_records(id) ON DELETE CASCADE,at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS cl_push_auto_waiting_due ON cl_push_auto_waiting(at,record_id);
      CREATE TRIGGER IF NOT EXISTS cl_push_auto_waiting_delete AFTER DELETE ON cl_records
        BEGIN DELETE FROM cl_push_auto_waiting WHERE record_id=OLD.id; END;
      CREATE TABLE IF NOT EXISTS cl_push_batches(id TEXT PRIMARY KEY,digest TEXT NOT NULL,created_at INTEGER NOT NULL,matched INTEGER NOT NULL,eligible INTEGER NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS cl_push_jobs(id TEXT PRIMARY KEY,record_id TEXT NOT NULL REFERENCES cl_records(id) ON DELETE CASCADE,
        destination TEXT NOT NULL,target_hash TEXT NOT NULL,source TEXT NOT NULL,content_version TEXT NOT NULL,batch_id TEXT NOT NULL,
        status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL,lease_token TEXT NOT NULL DEFAULT '',lease_until INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,error_code TEXT NOT NULL DEFAULT '',http_status INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS cl_push_due ON cl_push_jobs(status,next_at);
      CREATE INDEX IF NOT EXISTS cl_push_record ON cl_push_jobs(record_id);
      CREATE INDEX IF NOT EXISTS cl_push_batch ON cl_push_jobs(batch_id,created_at);`);
      this.db.exec(`CREATE TABLE IF NOT EXISTS cl_push_scan_stats(policy_version INTEGER NOT NULL,code TEXT NOT NULL,count INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,PRIMARY KEY(policy_version,code));`);
      this.db.exec(`CREATE TABLE IF NOT EXISTS cl_push_io_pressure(singleton INTEGER PRIMARY KEY CHECK(singleton=1),
        version INTEGER NOT NULL,slow_percent INTEGER NOT NULL,pause_samples INTEGER NOT NULL,critical_percent INTEGER NOT NULL,resume_percent INTEGER NOT NULL)`);
      this.db.prepare('INSERT OR IGNORE INTO cl_push_io_pressure VALUES(1,@version,@slowPercent,@pauseSamples,@criticalPercent,@resumePercent)').run(ioPressureDefaults);
      const jobColumns=new Set(this.db.pragma('table_info(cl_push_jobs)').map(column=>column.name));
      for(const [name,definition] of [['delivery_source',"TEXT NOT NULL DEFAULT ''"],['delivery_fallback_reason',"TEXT NOT NULL DEFAULT ''"],
        ['delivery_version',"TEXT NOT NULL DEFAULT ''"],['delivery_metadata','BLOB'],['envelope_version','INTEGER NOT NULL DEFAULT 1'],['jsonl_file_id',"TEXT NOT NULL DEFAULT ''"]]) {
        if(!jobColumns.has(name))this.db.exec(`ALTER TABLE cl_push_jobs ADD COLUMN ${name} ${definition}`);
      }
      if(!this.db.prepare('SELECT 1 FROM cl_push_policies LIMIT 1').get()) this.db.prepare('INSERT INTO cl_push_policies VALUES(?,?,?)').run(1,this.archive.seal(defaults,'push-policy:1'),this.now());
      if(!this.db.prepare('SELECT 1 FROM cl_push_cursor LIMIT 1').get()) this.setCursor(this.latest());
      this.policy();
    })();
    this.cleanup = new ConversationPushCleanupStore(this).initialize();
    this.rates = new ConversationStorageRatesStore(this).initialize();
    this.billing = new ConversationStorageBillingStore(this).initialize();
    this.pricing = new ConversationStoragePricingStore(this).initialize();
    this.settlements = new ConversationStorageSettlementStore(this).initialize();
    this.repricing = new ConversationStorageRepricingStore(this).initialize();
    return this;
  }
  latest() { return {cursor_id:this.db.prepare("SELECT seq FROM sqlite_sequence WHERE name='cl_push_arrivals'").get()?.seq || 0,id:''}; }
  setCursor(row) {
    this.db.prepare(`INSERT INTO cl_push_cursor VALUES(1,?,'') ON CONFLICT(singleton) DO UPDATE SET row_id=excluded.row_id,record_id=''
      WHERE cl_push_cursor.row_id!=excluded.row_id OR cl_push_cursor.record_id!=''`).run(row.cursor_id);
  }
  policy(version) { const row=version?this.db.prepare('SELECT * FROM cl_push_policies WHERE version=?').get(version):this.db.prepare('SELECT * FROM cl_push_policies ORDER BY version DESC LIMIT 1').get();return normalizePolicy(this.archive.open(row.body,'push-policy:'+row.version)); }
  ioPressureRules() {
    this.ioRulesStatement ||= this.db.prepare(`SELECT version,slow_percent slowPercent,pause_samples pauseSamples,
      critical_percent criticalPercent,resume_percent resumePercent FROM cl_push_io_pressure WHERE singleton=1`);
    return this.ioRulesStatement.get();
  }
  configureIoPressure(input) {
    const rules = parseIoPressure(input);
    return this.write(() => {
      const current = this.ioPressureRules();
      if (current.version !== rules.version) throw invalid('I/O 保护设置已更新，请重新载入', 'CONVERSATION_IO_CONFLICT', 409);
      if (Object.keys(rules).every(key => current[key] === rules[key])) return current;
      this.db.prepare(`UPDATE cl_push_io_pressure SET version=version+1,slow_percent=@slowPercent,pause_samples=@pauseSamples,
        critical_percent=@criticalPercent,resume_percent=@resumePercent WHERE singleton=1 AND version=@version`).run(rules);
      return this.ioPressureRules();
    });
  }
  write(action) {
    const timeout=this.db.pragma('busy_timeout',{simple:true});
    this.db.pragma('busy_timeout = 1');
    // Acquire the writer before reading a WAL snapshot that a concurrent commit could invalidate.
    try { return this.db.transaction(action).immediate(); }
    finally { this.db.pragma('busy_timeout = '+timeout); }
  }
  configure(input) {
    return this.write(()=>{
      const before=this.policy(),after=parsePolicy(input,before);
      for(const previous of policyTargets(before))if(!target(after,previous.id)&&this.db.prepare("SELECT 1 FROM cl_push_jobs WHERE destination=? AND status!='sent' LIMIT 1").get(previous.id))throw invalid('平台仍有未完成任务，请先完成推送','CONVERSATION_PUSH_PLATFORM_BUSY',409);
      for(const id of ['webhook','s3'])if((before[id].url||before[id].endpoint)&&!(after[id].url||after[id].endpoint)&&this.db.prepare("SELECT 1 FROM cl_push_jobs WHERE destination=? AND status!='sent' LIMIT 1").get(id))throw invalid('平台仍有未完成任务，请先完成推送','CONVERSATION_PUSH_PLATFORM_BUSY',409);
      this.db.prepare('INSERT INTO cl_push_policies VALUES(?,?,?)').run(after.version,this.archive.seal(after,'push-policy:'+after.version),this.now());
      if(!before.enabled || !before.automatic || !after.enabled || !after.automatic) this.setCursor(this.latest());
      return publicPolicy(after);
    });
  }
  // The archive increments processed_at strictly on every reprocess; metadata scans never load body BLOBs.
  version(row,source) { return hash([row.fingerprint,source,source==='masked'?[row.processed_at,row.processing_policy_version]:0]); }
  allowed(row,policy) { return !policy.excludedUserIds.includes(row.user_id) && modelAllowed(policy,row.model); }
  copySelection(row,source,policy) {
    let reason='';
    if (source === 'masked') {
      if (row.processing_pending) reason='PROCESSING_PENDING';
      else if (row.processing_error) reason='PROCESSING_FAILED';
      else if (!row.masked) reason='COPY_UNAVAILABLE';
      else if (row.inspection_warnings && row.inspection_warnings !== '[]') reason='INSPECTION_INCOMPLETE';
      else if (row.redaction_version !== REDACTION_VERSION || row.redaction_policy_hash !== redactionPolicyHash(policy)) reason='REDACTION_OUTDATED';
      if (!reason) return {source:'masked',fallbackReason:'',blocked:''};
      if (row.original) return {source:'original',fallbackReason:reason,blocked:''};
    } else if (source === 'original' && row.original) return {source:'original',fallbackReason:'',blocked:''};
    return {source:'',fallbackReason:'',blocked:reason || (row.processing_error ? 'PROCESSING_FAILED' : 'COPY_UNAVAILABLE')};
  }
  blockedReason(row,source,archivePolicy,pushPolicy=this.policy()) {
    if (pushPolicy.captureScope !== 'all' && (!row.complete || row.reason)) return 'INCOMPLETE_CAPTURE';
    return this.copySelection(row,source,archivePolicy).blocked;
  }
  copyReady(row,source,policy,pushPolicy=this.policy()) {
    return !this.blockedReason(row,source,policy,pushPolicy);
  }
  jobId(row,policy,destination,version=ENVELOPE_VERSION) { return hash([row.id,destination,targetHash(policy,destination),this.version(row,policy.source),version]); }
  pendingCount() { return this.db.prepare("SELECT COUNT(*) n FROM cl_push_jobs WHERE status IN ('pending','running')").get().n; }
  insert(row,policy,destination,batchId) {
    if (this.db.prepare('SELECT 1 FROM cl_push_receipts WHERE id=?').get(this.jobId(row,policy,destination))) return 0;
    return this.db.prepare(`INSERT OR IGNORE INTO cl_push_jobs(id,record_id,destination,target_hash,source,content_version,batch_id,status,next_at,created_at,updated_at,envelope_version)
      VALUES(?,?,?,?,?,?,?,'pending',?,?,?,?)`).run(this.jobId(row,policy,destination),row.id,destination,targetHash(policy,destination),policy.source,this.version(row,policy.source),batchId,this.now(),this.now(),this.now(),ENVELOPE_VERSION).changes;
  }
  selection(input) {
    const value=parse(previewSchema,input),policy=this.policy(),archivePolicy=this.archive.policy();
    if(!policy.enabled) throw invalid('请先启用推送','CONVERSATION_PUSH_DISABLED',409);
    const targets=[...new Set(value.destinations)].sort();
    if(targets.some(id=>!target(policy,id)?.enabled)) throw invalid('所选目标未启用');
    if (!metadataStatus(this.db).ready) throw invalid('历史日志索引仍在后台准备，请稍后重新预览','CONVERSATION_PUSH_HISTORY_PREPARING',409);
    const where=this.archive.where(value.filter,true);
    const rows=this.db.prepare(`SELECT ${columns} FROM cl_record_metadata${where.sql} ORDER BY at,id LIMIT 10001`).all(...where.args);
    if(rows.length>10000)throw invalid('单批最多 10,000 条，请缩小筛选范围');
    const eligible=rows.filter(row=>this.allowed(row,archivePolicy)&&this.copyReady(row,policy.source,archivePolicy,policy));
    if (eligible.some(row=>!row.fingerprint)) throw invalid('所选历史日志的推送索引仍在后台准备，请稍后重新预览','CONVERSATION_PUSH_HISTORY_PREPARING',409);
    const unavailableReasons={},fallbackReasons={};
    for(const row of rows)if(this.allowed(row,archivePolicy)) {
      const reason=this.blockedReason(row,policy.source,archivePolicy,policy);
      if(reason)unavailableReasons[reason]=(unavailableReasons[reason]||0)+1;
      else {
        const fallback=this.copySelection(row,policy.source,archivePolicy).fallbackReason;
        if(fallback)fallbackReasons[fallback]=(fallbackReasons[fallback]||0)+1;
      }
    }
    const token=crypto.createHmac('sha256',this.archive.key).update(JSON.stringify([policy.version,archivePolicy.version,value.filter,targets,eligible.map(row=>[row.id,this.version(row,policy.source)]),ENVELOPE_VERSION])).digest('hex');
    const existing=this.db.prepare(`SELECT status FROM ${historySource} WHERE id=?`);
    let duplicates=0;
    for(const row of eligible)for(const target of targets)if(existing.get(this.jobId(row,policy,target)))duplicates++;
    return {policy,targets,eligible,previewToken:token,matched:rows.length,excluded:rows.filter(row=>!this.allowed(row,archivePolicy)).length,
      unavailable:Object.values(unavailableReasons).reduce((sum,n)=>sum+n,0),unavailableReasons,
      fallbacks:Object.values(fallbackReasons).reduce((sum,n)=>sum+n,0),fallbackReasons,duplicates,jobs:eligible.length*targets.length-duplicates};
  }
  preview(input) {
    const value=this.selection(input);
    return {previewToken:value.previewToken,matched:value.matched,eligible:value.eligible.length,excluded:value.excluded,unavailable:value.unavailable,unavailableReasons:value.unavailableReasons,
      fallbacks:value.fallbacks,fallbackReasons:value.fallbackReasons,duplicates:value.duplicates,jobs:value.jobs,policyVersion:value.policy.version};
  }
  enqueue(input) {
    const value=parse(enqueueSchema,input),digest=hash(value);
    return this.write(()=>{
      const existing=this.db.prepare('SELECT * FROM cl_push_batches WHERE id=?').get(value.batchId);
      if(existing){if(existing.digest!==digest)throw invalid('同一批次不能更改参数','CONVERSATION_PUSH_CONFLICT',409);return this.batch(value.batchId);}
      const selected=this.selection({filter:value.filter,destinations:value.destinations});
      if(selected.previewToken!==value.previewToken)throw invalid('策略或日志已变化，请重新预览','CONVERSATION_PUSH_PREVIEW_CHANGED',409);
      if(this.pendingCount()+selected.jobs>selected.policy.queueLimit)throw invalid('推送队列已满，请等待或缩小批次','CONVERSATION_PUSH_QUEUE_FULL',409);
      let created=0;
      for(const row of selected.eligible)for(const target of selected.targets)created+=this.insert(row,selected.policy,target,value.batchId);
      this.db.prepare('INSERT INTO cl_push_batches VALUES(?,?,?,?,?,?)').run(value.batchId,digest,this.now(),selected.matched,selected.eligible.length,created);
      return this.batch(value.batchId);
    });
  }
  automaticCutoff(policy=this.policy()) {
    return policy.automaticMode === 'previous_day' ? DateTime.fromMillis(this.now(),{zone:policy.s3.jsonl.timezone}).startOf('day').toMillis() : null;
  }
  automaticStatus() {
    const policy=this.policy(),cutoff=this.automaticCutoff(policy);
    const waiting=this.db.prepare('SELECT COUNT(*) count FROM cl_push_auto_waiting').get().count;
    const ready=cutoff === null ? waiting : this.db.prepare('SELECT COUNT(*) count FROM cl_push_auto_waiting WHERE at<?').get(cutoff).count;
    return {waiting,ready,mode:policy.automaticMode,timezone:policy.s3.jsonl.timezone};
  }
  historicalBacklog() {
    const metadata=pushMetadataStatus(this.db),policy=this.policy();
    if (!metadata.ready) return {ready:false,indexed:metadata.indexed,total:metadata.total,records:null,bytes:null,timezone:policy.s3.jsonl.timezone};
    const active=policyTargets(policy).filter(item=>item.enabled && (item.type==='s3'||item.type==='webhook'));
    const base={ready:true,timezone:policy.s3.jsonl.timezone,records:0,bytes:0,queuedRecords:0,queuedBytes:0,
      unassignedRecords:0,unassignedBytes:0,failedRecords:0,failedBytes:0,unavailableRecords:0,unavailableBytes:0,excludedRecords:0,excludedBytes:0,firstAt:null,lastAt:null};
    if (!policy.enabled || !active.length) return base;
    const ids=active.map(item=>item.id),placeholders=ids.map(()=>'?').join(',');
    const unresolved=ids.map(() => `(NOT EXISTS(SELECT 1 FROM cl_push_receipts p WHERE p.record_id=m.id AND p.destination=?)
      AND NOT EXISTS(SELECT 1 FROM cl_push_jobs d WHERE d.record_id=m.id AND d.destination=? AND d.status='sent'))`).join(' OR ');
    const rows=this.db.prepare(`SELECT m.*,EXISTS(SELECT 1 FROM cl_push_jobs j WHERE j.record_id=m.id AND j.destination IN (${placeholders})) has_job,
      EXISTS(SELECT 1 FROM cl_push_jobs j WHERE j.record_id=m.id AND j.destination IN (${placeholders}) AND j.status IN ('pending','buffered','running')) queued
      FROM cl_record_metadata m WHERE m.at<? AND m.fingerprint!='' AND (${unresolved})`).all(
        ...ids,...ids,DateTime.fromMillis(this.now(),{zone:policy.s3.jsonl.timezone}).startOf('day').toMillis(),...ids.flatMap(id=>[id,id]));
    const archivePolicy=this.archive.policy();
    for(const row of rows){
      const size=Math.max(0,Number(row.bytes)||0),allowed=this.allowed(row,archivePolicy);
      if(!allowed){base.excludedRecords++;base.excludedBytes+=size;continue;}
      if(!this.copyReady(row,policy.source,archivePolicy,policy)){base.unavailableRecords++;base.unavailableBytes+=size;continue;}
      base.records++;base.bytes+=size;base.firstAt=base.firstAt===null?row.at:Math.min(base.firstAt,row.at);base.lastAt=base.lastAt===null?row.at:Math.max(base.lastAt,row.at);
      if(row.queued){base.queuedRecords++;base.queuedBytes+=size;}
      else if(row.has_job){base.failedRecords++;base.failedBytes+=size;}
      else {base.unassignedRecords++;base.unassignedBytes+=size;}
    }
    return base;
  }
  automaticBacklog({ start, end, model, destination } = {}) {
    const policy=this.policy();
    if (!policy.enabled || !policy.automatic || !policyTargets(policy).some(item=>item.enabled&&(!destination||item.id===destination))) return false;
    const cutoff=this.automaticCutoff(policy);
    const upper=end===undefined?cutoff:cutoff===null?end:Math.min(end,cutoff);
    if(start!==undefined&&upper!==null&&start>=upper)return false;
    const range=(column,args)=>{
      const conditions=[];
      if(start!==undefined){conditions.push(column+'>=?');args.push(start);}
      if(upper!==null){conditions.push(column+'<?');args.push(upper);}
      return conditions;
    };
    const waitingArgs=[],waiting=range('w.at',waitingArgs);
    if(model!==undefined){waiting.push('(m.id IS NULL OR m.model=?)');waitingArgs.push(model);}
    if(this.db.prepare(`SELECT 1 FROM cl_push_auto_waiting w LEFT JOIN cl_record_metadata m ON m.id=w.record_id
      ${waiting.length?'WHERE '+waiting.join(' AND '):''} LIMIT 1`).get(...waitingArgs))return true;
    const arrivalArgs=[],arrivals=range('m.at',arrivalArgs);
    if(model!==undefined){arrivals.push('m.model=?');arrivalArgs.push(model);}
    return Boolean(this.db.prepare(`SELECT 1 FROM cl_push_arrivals a LEFT JOIN cl_record_metadata m ON m.id=a.record_id
      WHERE a.seq>(SELECT row_id FROM cl_push_cursor WHERE singleton=1)
      ${arrivals.length?'AND (m.id IS NULL OR ('+arrivals.join(' AND ')+'))':''} LIMIT 1`).get(...arrivalArgs));
  }
  automaticBacklogModels({start,end}, destination) {
    const policy=this.policy();
    if(!policy.enabled || !policy.automatic || !target(policy,destination)?.enabled)return new Set();
    const upper=Math.min(end,this.automaticCutoff(policy) ?? end);
    if(start>=upper)return new Set();
    return new Set(this.db.prepare(`SELECT m.model FROM cl_push_auto_waiting w LEFT JOIN cl_record_metadata m ON m.id=w.record_id
      WHERE w.at>=? AND w.at<?
      UNION SELECT m.model FROM cl_push_arrivals a LEFT JOIN cl_record_metadata m ON m.id=a.record_id
      WHERE a.seq>(SELECT row_id FROM cl_push_cursor WHERE singleton=1) AND (m.id IS NULL OR (m.at>=? AND m.at<?))`)
      .pluck().all(start,upper,start,upper));
  }
  scanAutomatic(preferred) {
    return this.db.transaction(()=>{
      const policy=this.policy();
      if(!policy.enabled||!policy.automatic){this.setCursor(this.latest());return {created:0};}
      const cutoff=this.automaticCutoff(policy);
      const archivePolicy=this.archive.policy(),targets=policyTargets(policy).filter(item=>item.enabled).map(item=>item.id);
      // A legacy v4/v5 lookahead job can be ahead of the durable cursor after
      // an upgrade. Treat all known automatic envelope generations as the
      // same arrival so switching to v6 cannot duplicate an in-flight record.
      const alreadyQueued=this.db.prepare(`SELECT 1 FROM cl_push_jobs WHERE id IN (@current,@v5,@v4)
        UNION ALL SELECT 1 FROM cl_push_receipts WHERE id IN (@current,@v5,@v4) LIMIT 1`);
      let created=0,pending=this.pendingCount();
      const publish=(row,lookahead=false)=>{
        if (!row.id || !row.fingerprint) return 'preparing';
        // Raw delivery does not depend on redaction. Let a complete original
        // copy enter the queue while masking catches up; masked delivery still
        // keeps the cursor behind unfinished processing.
        const originalReady = policy.source === 'original' && row.original &&
          (policy.captureScope === 'all' || row.complete && !row.reason);
        if (row.processing_pending && !originalReady) return 'processing';
        const reason=!this.allowed(row,archivePolicy)?'COLLECTION_EXCLUDED':this.blockedReason(row,policy.source,archivePolicy,policy);
        if(!reason){
          const needed=targets.filter(target=>!alreadyQueued.get({current:this.jobId(row,policy,target),v5:this.jobId(row,policy,target,5),v4:this.jobId(row,policy,target,4)}));
          if(pending+needed.length>policy.queueLimit)return 'full';
          for(const target of needed){created+=this.insert(row,policy,target,'');pending++;}
          const fallback=this.copySelection(row,policy.source,archivePolicy).fallbackReason;
          if(needed.length && fallback)this.db.prepare(`INSERT INTO cl_push_scan_stats VALUES(?,?,1,?) ON CONFLICT(policy_version,code)
            DO UPDATE SET count=count+1,updated_at=excluded.updated_at`).run(policy.version,'ORIGINAL_FALLBACK:'+fallback,this.now());
        } else if (!lookahead) {
          this.db.prepare(`INSERT INTO cl_push_scan_stats VALUES(?,?,1,?) ON CONFLICT(policy_version,code)
            DO UPDATE SET count=count+1,updated_at=excluded.updated_at`).run(policy.version,reason,this.now());
        }
        return '';
      };
      // Keep only references while waiting for the next calendar day, so late arrivals can pass today's records.
      const waiting=this.db.prepare(`SELECT w.record_id waiting_id,${columns.split(',').map(column=>'m.'+column).join(',')}
        FROM cl_push_auto_waiting w LEFT JOIN cl_record_metadata m ON m.id=w.record_id
        ${cutoff === null ? '' : 'WHERE w.at<?'} ORDER BY w.at,w.record_id LIMIT 50`).all(...(cutoff === null ? [] : [cutoff]));
      for (const row of waiting) {
        if (cutoff !== null && row.at >= cutoff) {
          this.db.prepare('UPDATE cl_push_auto_waiting SET at=? WHERE record_id=?').run(row.at,row.waiting_id); continue;
        }
        const blocked=publish(row); if (blocked) return {created,[blocked]:true};
        this.db.prepare('DELETE FROM cl_push_auto_waiting WHERE record_id=?').run(row.waiting_id);
      }
      const cursor=this.db.prepare('SELECT * FROM cl_push_cursor WHERE singleton=1').get();
      const rows=this.db.prepare(`SELECT a.seq AS cursor_id,${columns.split(',').map(column=>'m.'+column).join(',')}
        FROM cl_push_arrivals a LEFT JOIN cl_record_metadata m ON m.id=a.record_id WHERE a.seq>? ORDER BY a.seq LIMIT ?`).all(cursor.row_id,50-waiting.length);
      // Fill scarce slots from this same bounded page. Only the ordinary
      // ordered pass advances the durable cursor; it deduplicates these IDs.
      if (preferred && preferred.envelope_version === ENVELOPE_VERSION && preferred.source === policy.source &&
        pending < policy.queueLimit && pending + rows.length * targets.length > policy.queueLimit &&
        targets.includes(preferred.destination) && targetHash(policy,preferred.destination) === preferred.target_hash &&
        this.db.prepare("SELECT 1 FROM cl_push_jsonl_files WHERE id=? AND status IN ('open','streaming') AND sealed_at=0 AND force_flush=0").get(preferred.id)) {
        for (const row of rows) {
          if (row.model !== preferred.model || row.at < preferred.start || row.at >= preferred.end ||
            (cutoff !== null && row.at >= cutoff)) continue;
          if (publish(row,true) === 'full' || pending >= policy.queueLimit) break;
        }
      }
      for (const row of rows) {
        if (!row.id || !row.fingerprint) return {created,preparing:true};
        if (cutoff !== null && row.at >= cutoff) {
          this.db.prepare('INSERT OR IGNORE INTO cl_push_auto_waiting(record_id,at) VALUES(?,?)').run(row.id,row.at);
        } else {
          const blocked=publish(row); if (blocked) return {created,[blocked]:true};
        }
        this.setCursor(row);
      }
      return {created};
    }).immediate();
  }
  metadata(id) { return this.db.prepare(`SELECT ${columns} FROM cl_record_metadata WHERE id=?`).get(id); }
  validJob(job,policy=this.policy()) {
    if(!policy.enabled)return {paused:true};
    if(!target(policy,job.destination))return {cancel:'TARGET_CHANGED'};
    if(policy.source!==job.source||targetHash(policy,job.destination)!==job.target_hash)return {cancel:'TARGET_CHANGED'};
    const row=this.metadata(job.record_id);
    if(!row && !this.db.prepare('SELECT 1 FROM cl_records WHERE id=?').get(job.record_id))return {cancel:'RECORD_EXPIRED'};
    if(!row || !row.fingerprint)return {paused:true,preparing:true};
    const archivePolicy=this.archive.policy(),source=job.delivery_source||job.source;
    if(!this.allowed(row,archivePolicy))return {cancel:'COLLECTION_EXCLUDED'};
    const reason=this.blockedReason(row,source,archivePolicy,policy);
    if(reason)return {cancel:reason};
    if(job.delivery_source==='masked') {
      const copy=this.copySelection(row,'masked',archivePolicy);
      if(copy.source!=='masked')return {cancel:copy.fallbackReason||copy.blocked};
    }
    if(this.version(row,source)!==(job.delivery_source?job.delivery_version:job.content_version))return {cancel:'CONTENT_CHANGED'};
    return {row};
  }
  freezeCopy(job,envelope) {
    return this.db.transaction(()=>{
      const current=this.db.prepare('SELECT status,lease_token,delivery_source,delivery_fallback_reason,delivery_version,delivery_metadata FROM cl_push_jobs WHERE id=?').get(job.id);
      const valid=this.validJob(job),invalidated=()=>invalid('推送任务已变化','CONVERSATION_PUSH_CONFLICT',409);
      if(current?.status!=='running'||current.lease_token!==job.lease_token||valid.paused||valid.cancel)throw invalidated();
      if(current.delivery_source) {
        if(current.delivery_source!==envelope.source||current.delivery_fallback_reason!==(envelope.fallback_reason||''))throw invalidated();
        Object.assign(job,current);return;
      }
      if(!['original','masked'].includes(envelope.source)||!valid.row[envelope.source])throw invalidated();
      const frozen={delivery_source:envelope.source,delivery_fallback_reason:envelope.fallback_reason||'',
        delivery_version:this.version(valid.row,envelope.source),delivery_metadata:this.archive.seal(envelope.metadata,'push-metadata:'+job.id)};
      const result=this.db.prepare(`UPDATE cl_push_jobs SET delivery_source=?,delivery_fallback_reason=?,delivery_version=?,delivery_metadata=?
        WHERE id=? AND status='running' AND lease_token=? AND delivery_source=''`).run(frozen.delivery_source,frozen.delivery_fallback_reason,
        frozen.delivery_version,frozen.delivery_metadata,job.id,job.lease_token);
      if(!result.changes)throw invalidated();
      Object.assign(job,frozen);
    }).immediate();
  }
  claim({ single = false, canRead = () => true } = {}) {
    return this.db.transaction(()=>{
      const policy=this.policy();if(!policy.enabled)return null;
      this.db.prepare("UPDATE cl_push_jobs SET status=CASE WHEN attempts<? THEN 'pending' ELSE 'failed' END,error_code='DELIVERY_UNKNOWN',lease_token='',lease_until=0 WHERE status='running' AND lease_until<=?").run(policy.maxAttempts,this.now());
      const targets=policyTargets(policy).filter(item=>!(single&&item.type==='s3'&&item.format==='jsonl')).map(item=>item.id);
      if(!targets.length)return null;
      const active=policyTargets(policy).filter(item=>item.enabled).map(item=>item.id);
      const candidates=this.db.prepare(`SELECT * FROM cl_push_jobs WHERE status='pending' AND next_at<=? AND destination IN (${targets.map(()=>'?').join(',')})
        ORDER BY CASE WHEN destination IN (${active.map(()=>'?').join(',')||"''"}) THEN 0 ELSE 1 END,next_at,created_at,id LIMIT 100`).all(this.now(),...targets,...active);
      for(const job of candidates){
        const valid=this.validJob(job,policy);
        if(valid.paused)continue;
        if(valid.cancel){this.db.prepare("UPDATE cl_push_jobs SET status='cancelled',error_code=?,updated_at=? WHERE id=?").run(valid.cancel,this.now(),job.id);continue;}
        if(job.attempts>=policy.maxAttempts){this.db.prepare("UPDATE cl_push_jobs SET status='failed',error_code='ATTEMPTS_EXHAUSTED',updated_at=? WHERE id=?").run(this.now(),job.id);continue;}
        if (!canRead()) return null;
        const lease=crypto.randomUUID();
        this.db.prepare("UPDATE cl_push_jobs SET status='running',attempts=attempts+1,lease_token=?,lease_until=?,updated_at=? WHERE id=? AND status='pending'")
          .run(lease,this.now()+(policy.timeoutSeconds+10)*1000,this.now(),job.id);
        return {...job,attempts:job.attempts+1,lease_token:lease};
      }
      return null;
    }).immediate();
  }
  finish(job,{status,errorCode='',httpStatus=0,retryable=false,bytes,sha256,objectKey=''}) {
    const policy=this.policy(),memory=errorCode==='EXPORT_MEMORY',attempts=Math.max(0,job.attempts-Number(memory));
    const retry=memory||retryable&&attempts<policy.maxAttempts;
    return this.db.transaction(()=>{
      const changed=this.db.prepare("UPDATE cl_push_jobs SET status=?,attempts=?,error_code=?,http_status=?,next_at=?,lease_token='',lease_until=0,updated_at=? WHERE id=? AND status='running' AND lease_token=?")
        .run(retry?'pending':status,attempts,errorCode,httpStatus,this.now()+Math.min(3600000,policy.retrySeconds*1000*2**Math.max(0,attempts-1)),this.now(),job.id,job.lease_token).changes;
      if(changed&&!retry&&status==='sent'&&httpStatus>=200&&httpStatus<300){
        const row=this.metadata(job.record_id);
        if(row)this.billing.record({id:'job:'+job.id,platformId:job.destination,model:row.model,bytes,deliveryId:job.id,objectKey,sha256,
          logDate:DateTime.fromMillis(row.at,{zone:target(policy,job.destination)?.jsonl?.timezone||policy.s3.jsonl.timezone}).toISODate(),policy});
      }
      return changed;
    })();
  }
  retry(id) {
    const job=this.db.prepare('SELECT * FROM cl_push_jobs WHERE id=?').get(id);
    if(!job)throw invalid('任务不存在','CONVERSATION_PUSH_NOT_FOUND',404);
    if(!['failed','cancelled'].includes(job.status))throw invalid('该任务无需重试','CONVERSATION_PUSH_CONFLICT',409);
    const valid=this.validJob(job);if(valid.paused||valid.cancel)throw invalid('请先核对当前目标、模型名单和日志副本','CONVERSATION_PUSH_RETRY_BLOCKED',409);
    if(this.pendingCount()>=this.policy().queueLimit)throw invalid('推送队列已满','CONVERSATION_PUSH_QUEUE_FULL',409);
    this.db.prepare("UPDATE cl_push_jobs SET status='pending',attempts=0,error_code='',http_status=0,next_at=?,updated_at=? WHERE id=? AND status IN ('failed','cancelled')").run(this.now(),this.now(),id);
    return {id,status:'pending'};
  }
  cancelBatch(id) {
    const result=this.db.prepare("UPDATE cl_push_jobs SET status='cancelled',error_code='ADMIN_CANCELLED',lease_token='',lease_until=0,updated_at=? WHERE batch_id=? AND status IN ('pending','buffered','running')").run(this.now(),id);
    return {cancelled:result.changes};
  }
  batch(id) {
    const row=this.db.prepare('SELECT id,created_at,matched,eligible,created FROM cl_push_batches WHERE id=?').get(id);if(!row)throw invalid('批次不存在','CONVERSATION_PUSH_NOT_FOUND',404);
    return {...row,counts:this.historyCounts(id)};
  }
  historyCounts(batchId) {
    const where=batchId?' WHERE batch_id=?':'',args=batchId?[batchId,batchId]:[];
    return this.db.prepare(`SELECT status,SUM(count) count FROM (SELECT status,COUNT(*) count FROM cl_push_jobs${where} GROUP BY status
      UNION ALL SELECT 'sent',COUNT(*) count FROM cl_push_receipts${where}) GROUP BY status HAVING SUM(count)>0`).all(...args);
  }
  list(query={}) {
    const page=Math.max(1,Math.min(1000000,Number(query.page)||1))|0;
    if(query.status&&!['pending','buffered','running','sent','failed','cancelled'].includes(query.status))throw invalid();
    const where=query.status?' WHERE j.status=?':'',args=query.status?[query.status]:[];
    const total=this.db.prepare('SELECT COUNT(*) n FROM cl_push_jobs j'+where).get(...args).n + (!query.status || query.status==='sent'?this.db.prepare('SELECT COUNT(*) n FROM cl_push_receipts').get().n:0);
    const items=this.db.prepare(`SELECT ${historyColumns} FROM ${historySource} j${where} ORDER BY j.created_at DESC,j.id LIMIT 20 OFFSET ?`).all(...args,(page-1)*20);
    const stats=this.db.prepare('SELECT code,count,updated_at FROM cl_push_scan_stats WHERE policy_version=? ORDER BY code').all(this.policy().version);
    return {items,page,pages:Math.ceil(total/20),total,counts:this.historyCounts(),metadataIndex:pushMetadataStatus(this.db),historicalBacklog:this.historicalBacklog(),
      skipped:stats.filter(row=>!row.code.startsWith('ORIGINAL_FALLBACK:')),
      fallbacks:stats.filter(row=>row.code.startsWith('ORIGINAL_FALLBACK:')).map(row=>({...row,code:row.code.slice('ORIGINAL_FALLBACK:'.length)})),
      batches:this.db.prepare('SELECT id,created_at,matched,eligible,created FROM cl_push_batches ORDER BY created_at DESC LIMIT 10').all()};
  }
  admit(job, pinnedCopy, budget = processingBudgets()) {
    let row=this.db.prepare(`SELECT m.original,m.masked,length(r.original) original_bytes,length(r.masked) masked_bytes,
      m.processing_pending,m.processing_error,m.inspection_warnings,m.redaction_version,m.redaction_policy_hash
      FROM cl_records r LEFT JOIN cl_record_metadata m ON m.id=r.id WHERE r.id=?`).get(job.record_id);
    // BLOB lengths come from the record header; late processing fields must not
    // traverse large overflow pages just to decide whether memory is available.
    if (row && row.original === null) row=this.db.prepare(`SELECT original IS NOT NULL AS original,masked IS NOT NULL AS masked,length(original) original_bytes,length(masked) masked_bytes,
      processing_pending,processing_error,inspection_warnings,redaction_version,redaction_policy_hash FROM cl_records WHERE id=?`).get(job.record_id);
    const fixed=pinnedCopy || (job.delivery_source ? {source:job.delivery_source} : null);
    const copy=row && (fixed || this.copySelection(row,job.source,this.archive.policy()));
    const bytes=copy && !copy.blocked && row[copy.source+'_bytes'];
    if (!bytes) throw Object.assign(new Error('COPY_UNAVAILABLE'),{code:'COPY_UNAVAILABLE'});
    const size=!fixed && copy.source==='masked' ? Math.max(bytes,row.original_bytes || 0) : bytes;
    const budgets=typeof budget==='number' ? {memory:budget,heap:budget} : budget;
    const heapFactor=[1,2].includes(job.envelope_version) ? 8 : 4;
    if (size*8+16777216>budgets.memory || size*heapFactor+16777216>budgets.heap) {
      throw Object.assign(new Error('EXPORT_MEMORY'),{code:'EXPORT_MEMORY'});
    }
  }
  delivery(job, pinnedCopy, memoryBudget = processingBudgets, { compactMetadata = false, measureOriginal = false } = {}) {
    return prepareWithMemoryRetry(()=>{
      const budget=memoryBudget();this.admit(job,pinnedCopy,budget);
      const limit=Math.floor((typeof budget==='number'?budget:Math.min(budget.memory,budget.heap))/4);
      return this.envelope(job,pinnedCopy,{compactMetadata,format:(raw,options,metadata)=>{
        // A pre-index archive still needs one authenticated read. Measure the
        // already decoded bytes instead of building and serializing a second copy.
        if (measureOriginal && !pinnedCopy && job.source === 'original' && !job.delivery_source &&
          !job.delivery_metadata && [4,5,6].includes(options.version) && !raw.frames.length &&
          (!metadata.encoding || metadata.encoding === 'identity') &&
          raw.request.length + raw.response.length <= 24 * 1024 ** 2) {
          if (options.version >= 5) requestTime(metadata.at);
          if (options.version === 6 && (!Number.isInteger(metadata.status) || metadata.status < 0 || metadata.status > 599)) {
            throw Object.assign(new Error('EXPORT_STATUS_CODE'), { code: 'EXPORT_STATUS_CODE' });
          }
          const v4Bytes = originalV4JsonlBytes(metadata, {
            request: Buffer.from(raw.request, 'base64'), response: Buffer.from(raw.response, 'base64'), frames: []
          });
          if (v4Bytes) return { v4Bytes, measuredBytes:originalLineBytes(v4Bytes,options.version,metadata.status) };
        }
        return formatDeliveryBodies(raw,{...options,maxOutputBytes:Number.isFinite(limit)?limit:undefined});
      }});
    });
  }
  indexedOriginalPlan(job, fingerprint, memoryBudget) {
    if (![4, 5, 6].includes(job.envelope_version) || job.source !== 'original' || job.delivery_source || job.delivery_metadata) return null;
    this.originalPlanStatement ||= this.db.prepare(`SELECT ${compactEnvelopeFields},s.v4_bytes FROM cl_jsonl_original_sizes s
      JOIN cl_record_metadata m ON m.id=s.record_id AND m.fingerprint=s.fingerprint
      WHERE s.record_id=? AND s.fingerprint=? AND m.original=1`);
    const row = this.originalPlanStatement.get(job.record_id, fingerprint);
    const bytes = originalLineBytes(row?.v4_bytes, job.envelope_version, row?.status);
    if (!bytes || !/^[a-f0-9]{32}$/.test(row.request_id)) return null;
    if (job.envelope_version >= 5) requestTime(row.at);
    if (job.envelope_version === 6 && (!Number.isInteger(row.status) || row.status < 0 || row.status > 599)) {
      throw Object.assign(new Error('EXPORT_STATUS_CODE'), { code: 'EXPORT_STATUS_CODE' });
    }
    prepareWithMemoryRetry(() => this.admit(job, undefined, memoryBudget()));
    const {v4_bytes, ...metadata} = row;
    return {bytes, v4Bytes:v4_bytes, envelope:{source:'original', metadata:envelopeMetadata(metadata, 'original')}};
  }
  envelope(job, pinnedCopy, { format = formatBodies, compactMetadata = false } = {}) {
    const version=job.envelope_version ?? ENVELOPE_VERSION;
    let row;
    if (compactMetadata && [3,4,5,6].includes(version)) {
      row=this.db.prepare(`SELECT ${compactEnvelopeFields},processing_pending,redaction_policy_hash,original,masked FROM cl_record_metadata WHERE id=?`).get(job.record_id);
    }
    row ||= this.db.prepare(`SELECT ${envelopeFields},processing_pending,redaction_policy_hash,original IS NOT NULL AS original,masked IS NOT NULL AS masked FROM cl_records WHERE id=?`).get(job.record_id);
    const unavailable=()=>invalid('日志副本不可用','CONVERSATION_PUSH_COPY_UNAVAILABLE',409);
    if(!row || !this.allowed(row,this.archive.policy()))throw unavailable();
    const fixed=pinnedCopy || (job.delivery_source?{source:job.delivery_source,fallbackReason:job.delivery_fallback_reason}:null);
    let copy=fixed || this.copySelection(row,job.source,this.archive.policy());
    if(copy.blocked || !['masked','original'].includes(copy.source) || !row[copy.source])throw unavailable();
    const open=source=>{
      const payload=this.db.prepare(`SELECT ${source} AS payload FROM cl_records WHERE id=?`).get(row.id)?.payload;
      if(!payload)throw unavailable();
      const raw=this.archive.open(payload,row.id+':'+source);
      if(!raw || typeof raw.request!=='string' || typeof raw.response!=='string' || !Array.isArray(raw.frames)
        || raw.frames.some(frame=>!frame || typeof frame.body!=='string'))throw unavailable();
      return raw;
    };
    let raw;
    try {raw=open(copy.source);}
    catch(error) {
      if(fixed || copy.source!=='masked' || !row.original)throw error;
      copy={source:'original',fallbackReason:'MASKED_READ_FAILED'};raw=open('original');
    }
    const outputMetadata=!pinnedCopy && job.delivery_metadata?this.archive.open(job.delivery_metadata,'push-metadata:'+job.id):envelopeMetadata(row,copy.source);
    return {schema:'sub2api.conversation.v'+version,delivery_id:job.id,source:copy.source,
      ...(copy.fallbackReason?{requested_source:job.source,fallback_reason:copy.fallbackReason}:{}),
      metadata:outputMetadata,...format(raw,{version,encoding:outputMetadata.encoding,requestId:outputMetadata.request_id,at:outputMetadata.at,status:outputMetadata.status},outputMetadata)};
  }
}
module.exports={ConversationPushStore,filterSchema};

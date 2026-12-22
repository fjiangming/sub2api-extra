'use strict';

const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { setTimeout: delay } = require('node:timers/promises');
const { publicPolicy,target,targetPolicy,invalid,CLEANUP_BATCH_MIN_MIB,CLEANUP_BATCH_MAX_MIB,ioPressureDefaults } = require('./conversation-push-policy');
const { ConversationPushTransport } = require('./conversation-push-transport');
const { ConversationJsonlService } = require('./conversation-jsonl-service');
const { dayAt, objectKey, jsonlBytes } = require('./conversation-jsonl-format');
const { processingBudgets } = require('./conversation-memory');
const { CLEANUP_BATCH_BYTES } = require('../conversation-push-cleanup-store');

const RECLAIM_IDLE_MS = 30000;
const RECLAIM_MIN_MS = 2000;
const RECLAIM_FAST_MS = 500;
const RECLAIM_FAST_MIN_BYTES = 64 * 1024 ** 2;
const RECLAIM_ACTIVE_PAGES = 128;
const RECLAIM_PRESSURE_PAGES = 1024;
const RECLAIM_PRESSURE_RATIO = 0.8;
const CLEANUP_TURN_MS = 8;

function cleanupBatchBytes(policy) {
  const mib = Number(policy?.s3?.jsonl?.cleanupBatchMiB);
  return Number.isInteger(mib) && mib >= CLEANUP_BATCH_MIN_MIB && mib <= CLEANUP_BATCH_MAX_MIB ? mib * 1024 ** 2 : CLEANUP_BATCH_BYTES;
}

class ConversationPushService {
  constructor(store,{transport=new ConversationPushTransport(),jsonlOptions,canWork=() => true,canJsonlWork=canWork,canCleanup=() => true,
    canUseBuffer, canReclaimFaster=() => false, reclaimer, readDelay=() => 0,memoryBudget=processingBudgets}={}) {
    this.store=store;this.transport=transport;this.stopping=false;this.active=null;this.lastError='';this.lastRun=null;this.testing=false;
    this.canWork=canWork;this.canJsonlWork=canJsonlWork;this.canCleanup=canCleanup;this.memoryBudget=memoryBudget;this.cleanupError='';this.nextCleanup=0;this.nextMaintenance=0;this.nextPrune=0;this.nextReclaim=0;
    this.pricingPause='';this.pricingError='';this.reclaimIdleSince=null;this.reclaimCredit=0;
    this.nextAutomaticScanAt=0;
    this.readDelay=readDelay;
    this.canReclaimFaster=canReclaimFaster;this.slowReclaimUntil=0;
    this.reclaimer=reclaimer;this.reclaimPending=false;
    this.jsonl=new ConversationJsonlService(store,transport,{memoryBudget,readDelay,...jsonlOptions,
      canUseBuffer:canUseBuffer && (()=>canUseBuffer()&&!this.active&&!this.testing),canWork:()=>canJsonlWork()&&!this.active&&!this.testing});
  }
  policy() { return publicPolicy(this.store.policy()); }
  ioPressureSettings() { return {rules:this.store.ioPressureRules(), defaults:ioPressureDefaults}; }
  configureIoPressure(input) {
    return this.write(() => this.store.configureIoPressure(input), 'CONVERSATION_IO_BUSY', '归档正在写入，请稍后重试');
  }
  async write(action,code,message) {
    const deadline=performance.now()+1500;
    for (;;) {
      try { return action(); }
      catch(error) {
        if(!/^SQLITE_(?:BUSY|LOCKED)/.test(error.code||''))throw error;
        if(performance.now()>=deadline)throw invalid(message,code,503);
        await delay(50);
      }
    }
  }
  async configure(input) {
    const result=await this.write(()=>this.store.configure(input),'CONVERSATION_PUSH_POLICY_BUSY','归档正在写入，暂时无法保存推送策略，请稍后重试');
    this.invalidate();this.wake();return result;
  }
  invalidate() { this.active?.controller.abort();this.testController?.abort();this.jsonl.invalidate(); }
  status(query) { return {...this.store.list(query),automatic:this.store.automaticStatus(),jsonl:this.jsonl.store.list(),jsonlReplay:this.jsonl.replayStatus(),
    cleanup:{...this.store.cleanup.status(),error:this.cleanupError},lastError:this.jsonl.lastError||this.lastError,lastRun:this.jsonl.lastRun||this.lastRun,enabled:this.store.policy().enabled}; }
  wakeMaintenance() {
    if (this.stopping || this.maintenanceWake) return;
    this.maintenanceWake=setTimeout(()=>{
      this.maintenanceWake=null; this.maintain();
    }, Math.max(0,Math.min(200,this.nextCleanup-this.store.now())));
    this.maintenanceWake.unref();
  }
  maintain() {
    this.pricingPause=this.stopping?'stopped':!this.canWork()||!this.canCleanup()?'foreground':this.testing?'test':'';
    if(this.pricingPause==='foreground'||this.pricingPause==='stopped')this.pauseReclaim();
    if (this.stopping || !this.canWork() || !this.canCleanup()) return;
    try {
      this.reclaimWhenIdle();
      if (!this.pricingPause && this.store.now()>=this.nextMaintenance) {
        this.nextMaintenance=this.store.now()+1000;
        const pricing=this.store.pricing.pending(),policy=this.store.policy();
        if(pricing)this.pauseReclaim();
        if (pricing && (this.pricingTurn!==false || !policy.enabled || !policy.deleteAfterPush)) {
          this.pricingTurn=false;
          try {
            const result=this.store.pricing.step({canWork:()=>!this.stopping&&this.canWork()&&this.canCleanup()});
            this.pricingError=result.busy?'CONVERSATION_STORAGE_PRICING_BUSY':'';
          } catch { this.pricingError='CONVERSATION_STORAGE_PRICING_RETRY'; }
          return;
        }
        this.pricingTurn=true;
        // Uploads can await the network or an open tail indefinitely. Only the
        // bounded pricing batches share those gaps; legacy maintenance still waits.
        if (!this.active && !this.jsonl.active) {
          if (this.store.now()>=this.nextPrune) {this.store.cleanup.prune();this.nextPrune=this.store.now()+5000;}
          if(!pricing)this.store.billing.backfill();
        }
      }
      if (this.store.now()<this.nextCleanup) return;
      this.nextCleanup=this.store.now()+200;
      const policy=this.store.policy();
      if (!policy.enabled || !policy.deleteAfterPush) return;
      // Completed files can be cleaned while another file awaits the network.
      const maxBytes=cleanupBatchBytes(policy);
      const cleaned=this.store.cleanup.batch({maxBytes,maxMs:CLEANUP_TURN_MS,canWork:()=>!this.stopping&&this.canWork()&&this.canCleanup()});
      this.nextCleanup=this.store.now()+200*Math.max(1,Math.ceil(cleaned.bytes/maxBytes));
      this.reclaimWhenIdle();
      this.cleanupError='';
    } catch { this.cleanupError='LOCAL_CLEANUP_RETRY';this.nextCleanup=Math.max(this.nextCleanup,this.store.now()+1000); }
  }
  pauseReclaim() {
    if (this.reclaimIdleSince !== null && this.lastReclaimPoll > this.reclaimIdleSince) {
      this.reclaimCredit = Math.min(RECLAIM_IDLE_MS, this.reclaimCredit + this.lastReclaimPoll - this.reclaimIdleSince);
    }
    this.reclaimIdleSince = null;
  }
  reclaimWhenIdle() {
    if (this.reclaimPending) return;
    const now=this.store.now();
    const foregroundBlocked=this.stopping||this.testing||this.jsonl.replayStatus()||this.pricingPause==='foreground'||this.pricingPause==='stopped'||!this.canWork()||!this.canCleanup()||
      this.store.pricing.pending()||this.store.db.prepare('SELECT 1 FROM cl_payload_leases WHERE expires_at>? LIMIT 1').get(now);
    if(foregroundBlocked) {
      this.pauseReclaim();return;
    }
    if(this.reclaimIdleSince===null)this.reclaimIdleSince=now;
    this.lastReclaimPoll=now;
    const available = this.reclaimCredit + now - this.reclaimIdleSince;
    if(available<RECLAIM_FAST_MS||now<this.nextReclaim)return;
    const fast = now >= this.slowReclaimUntil && this.canReclaimFaster();
    if (!fast && available < RECLAIM_MIN_MS) return;
    this.nextReclaim=now+RECLAIM_MIN_MS;
    let freePages, usage;
    try { freePages=this.store.db.pragma('freelist_count',{simple:true}); usage=this.store.archive.storageUsage(); }
    catch(error) { if (/^SQLITE_(?:BUSY|LOCKED)/.test(error.code||'')) return; throw error; }
    if(freePages<=0)return;
    const capacity=this.store.archive.policy().capacity*1024**3;
    const ratio = usage.physicalBytes / capacity;
    const accelerate = fast && ratio >= .95 && usage.freePageBytes >= RECLAIM_FAST_MIN_BYTES;
    const interval = accelerate ? RECLAIM_FAST_MS : ratio >= .95 ? RECLAIM_MIN_MS :
      ratio >= .85 ? 5000 : ratio >= RECLAIM_PRESSURE_RATIO ? 10000 : RECLAIM_IDLE_MS;
    if (available < interval) {
      this.nextReclaim = now + Math.min(interval - available, RECLAIM_MIN_MS);
      return;
    }
    // Never accumulate a burst of vacuum calls after a busy period.
    this.reclaimCredit=0;this.reclaimIdleSince=now;this.nextReclaim=now+interval;
    const desired=ratio>=RECLAIM_PRESSURE_RATIO?RECLAIM_PRESSURE_PAGES:RECLAIM_ACTIVE_PAGES;
    const started = performance.now();
    const pages = Math.min(desired,freePages);
    const done = reclaimed => {
      this.reclaimPending = false;
      if (!reclaimed || performance.now() - started > 50) {
        this.slowReclaimUntil = this.store.now() + 30000;
        this.nextReclaim = Math.max(this.nextReclaim, this.store.now() + (reclaimed ? RECLAIM_MIN_MS : 30000));
      }
    };
    if (!this.reclaimer) return done(this.store.cleanup.reclaim({pages}));
    this.reclaimPending = true;
    const allowed = () => !this.stopping && !this.testing && !this.jsonl.replayStatus() && this.canWork() && this.canCleanup() && !this.store.pricing.pending();
    Promise.resolve().then(() => this.reclaimer.run(pages, allowed)).then(done, () => done(false));
  }
  preview(input) { return this.store.preview(input); }
  async enqueue(input) {
    const result=await this.write(()=>this.store.enqueue(input),'CONVERSATION_PUSH_QUEUE_BUSY','归档正在写入，暂时无法创建推送批次，请稍后重试');
    this.wake();return result;
  }
  retry(id) {
    const job=this.store.db.prepare('SELECT jsonl_file_id FROM cl_push_jobs WHERE id=?').get(id),file=job?.jsonl_file_id&&this.jsonl.store.get(job.jsonl_file_id);
    const result=file?.status==='failed'?this.jsonl.store.retry(file.id):this.store.retry(id);this.wake();return result;
  }
  retryFile(id) { const result=this.jsonl.store.retry(id);this.wake();return result; }
  flush() { const result=this.jsonl.store.flush();this.wake();return result; }
  cancelBatch(id) { const result=this.store.cancelBatch(id);this.invalidate();this.wake();return result; }
  pricingStatus() {
    const job=this.store.pricing.status(),active=job&&['pending','running'].includes(job.status);
    return {job,workerReady:this.ready!==false,pauseReason:active?(this.ready===false?'worker':!this.canWork()||!this.canCleanup()?'foreground':this.pricingError?'retry':this.pricingPause):'',error:active?this.pricingError:''};
  }
  billing(query) { return {...this.store.billing.report(query),pricing:this.pricingStatus()}; }
  settlements(query) { return this.store.settlements.report(query); }
  storageRates(query) { return this.store.rates.report(query); }
  createStorageRates(input) {
    const result=this.store.rates.create(input);
    if(result.pricing&&['pending','running'].includes(result.pricing.status))setImmediate(()=>{if(!this.stopping)this.wake();});
    return result;
  }
  cancelStorageRates(id,input) { return this.store.rates.cancel(id,input); }
  storageRepricing(id,query) { return this.store.repricing.report(id,query); }
  previewSettlement(input) { return this.store.settlements.preview(input); }
  createSettlement(input) { return this.store.settlements.create(input); }
  updateSettlement(id,input) { return this.store.settlements.update(id,input); }
  fillBilling(input) {
    const job=this.store.pricing.request(input);
    setImmediate(()=>{if(!this.stopping)this.wake();});
    return {job};
  }
  cancelBilling(id) { return {job:this.store.pricing.cancel(id)}; }
  async test(destination) {
    const selected=target(this.store.policy(),destination);
    if(!selected?.enabled)throw invalid('请先保存并启用目标');
    const policy=targetPolicy(this.store.policy(),destination);
    if(this.testing)throw invalid('连接测试正在执行','CONVERSATION_PUSH_BUSY',409);
    this.testing=true;
    const controller=new AbortController();this.testController=controller;
    try {
      const envelope={schema:'sub2api.conversation.test.v1',delivery_id:'test-'+crypto.randomUUID(),at:Date.now()};
      const hooks={guard:()=>{if(this.store.policy().version!==policy.version||this.stopping)throw new Error('POLICY_CHANGED');}};
      if(selected.type==='s3'&&policy.s3.format==='jsonl') {
        const id=crypto.randomBytes(16).toString('hex');
        const file={id,source:'test',records:1,bytes:jsonlBytes(envelope),object_key:objectKey(policy.s3.prefix,dayAt(envelope.at,policy.s3.jsonl.timezone),'test',envelope.at,id)};
        this.testRun=(async()=>{
          let uploadId='';
          const result=await this.transport.sendJsonl(policy,file,[envelope],controller.signal,{...hooks,onCreated:id=>{uploadId=id;}});
          if(result.status!=='sent'&&uploadId)await this.transport.abortJsonl(policy,{...file,upload_id:uploadId});
          return result;
        })();
      } else this.testRun=this.transport.send(policy,destination,envelope,controller.signal,hooks);
      return await this.testRun;
    } finally { this.testing=false;this.testController=null;this.testRun=null; }
  }
  async tick() {
    if(this.stopping||this.active||this.testing||!this.canWork())return false;
    if(this.jsonl.active) {
      if(performance.now()>=this.nextAutomaticScanAt) {
        this.nextAutomaticScanAt=performance.now()+1000;this.store.scanAutomatic(this.jsonl.store.priority.arrival());
      }
      return false;
    }
    this.store.scanAutomatic(this.jsonl.store.priority.arrival());
    const job=this.store.claim({single:true,canRead:()=>this.readDelay()===0});if(!job)return false;
    this.pauseReclaim();
    const controller=new AbortController();this.active={job,controller};
    const guard=()=>{
      const valid=this.store.validJob(job),current=this.store.db.prepare('SELECT status,lease_token FROM cl_push_jobs WHERE id=?').get(job.id);
      if(this.stopping||valid.paused||valid.cancel||current?.status!=='running'||current.lease_token!==job.lease_token)throw new Error('DELIVERY_INVALIDATED');
    };
    try {
      guard();
      const envelope=this.store.delivery(job,undefined,this.memoryBudget);
      this.store.freezeCopy(job,envelope);
      guard();
      const result=await this.transport.send(this.store.policy(),job.destination,envelope,controller.signal,{guard});
      this.store.finish(job,result);this.lastError=result.errorCode||'';this.lastRun=Date.now();
    } catch (error) {
      const code=['EXPORT_MEMORY','EXPORT_REQUEST_ID','EXPORT_REQUEST_TIME','EXPORT_STATUS_CODE'].includes(error.code)?error.code:'DELIVERY_INVALIDATED';
      this.store.finish(job,{status:'failed',errorCode:code,retryable:!['EXPORT_REQUEST_ID','EXPORT_REQUEST_TIME','EXPORT_STATUS_CODE'].includes(code)});
      this.lastError=code;
    } finally { this.active=null; }
    return true;
  }
  wake() {
    this.maintain();
    this.jsonl.wake();
    if(this.stopping||this.running)return;
    this.running=(async()=>{for(let count=0;count<20&&!this.stopping;count++){if(!await this.tick())break;await new Promise(resolve=>setImmediate(resolve));}})()
      .catch(()=>{this.lastError='QUEUE_FAILED';}).finally(()=>{this.running=null;});
  }
  start() {
    if(this.timer)return;
    this.stopping=false;this.reclaimIdleSince=null;this.reclaimCredit=0;
    this.jsonl.start();
    this.cleanupTimer=setInterval(()=>this.maintain(),200);this.cleanupTimer.unref();
    this.timer=setInterval(()=>this.wake(),1000);this.timer.unref();this.wake();
  }
  async stop() {
    this.stopping=true;clearInterval(this.timer);clearInterval(this.cleanupTimer);clearTimeout(this.maintenanceWake);this.maintenanceWake=null;this.timer=null;this.cleanupTimer=null;this.invalidate();this.testController?.abort();
    await this.reclaimer?.stop();await this.running;await this.testRun;await this.jsonl.stop();
  }
}
module.exports={ConversationPushService};

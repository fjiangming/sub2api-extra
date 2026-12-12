'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { performance } = require('node:perf_hooks');
const { fixture, event } = require('./conversation-logs-fixture');
const { ConversationPushStore } = require('../src/conversation-push-store');
const { ConversationPushService } = require('../src/services/conversation-push-service');
const { ConversationPushPressure } = require('../src/services/conversation-push-pressure');
const { ConversationJsonlService } = require('../src/services/conversation-jsonl-service');

function setup(t, { cost = 40 } = {}) {
  const f = fixture(); let now = 0, allowed = true;
  f.store.configure({ ...f.store.policy(), mode: 'original', backgroundCheckEnabled: false, retention: 0 });
  const push = new ConversationPushStore(f.store).initialize(), p = push.policy();
  push.configure({ ...p, enabled: true, source: 'original', automatic: true, s3: { ...p.s3, enabled: true,
    endpoint: 'https://storage.example', bucket: 'fictional-scheduling', accessKeyId: 'fictional', secretAccessKey: 'fictional',
    jsonl: { ...p.s3.jsonl, streamingUpload: true, flushMinutes: 0, maxFileBytes: 10000000000 } } });
  const service = new ConversationPushService(push, { canWork: () => allowed, jsonlOptions: { collectionNow: () => now } });
  const jsonl = service.jsonl, delays = [];
  jsonl.timer = setInterval(() => {}, 60000); jsonl.timer.unref();
  jsonl._scheduleCollection = delay => { if (!jsonl.stopping) delays.push(delay); };
  const assign = jsonl.store.assignOne.bind(jsonl.store);
  jsonl.store.assignOne = options => { const result = assign(options); if (result) now += cost; return result; };
  // Occupied network slots must not throttle manifest collection to one turn per second.
  for (const id of ['held-a', 'held-b']) jsonl.activeUploads.set(id,
    { file: { id }, controller: new AbortController(), promise: Promise.resolve(), managed: true });
  t.after(async () => { await service.stop(); f.close(); });
  const add = (count = 40) => {
    for (let n = 0; n < count; n++) assert(f.store.ingest(event('schedule-' + n, { policy_version: f.store.policy().version })).accepted);
    push.scanAutomatic();
  };
  return { ...f, push, service, jsonl, delays, add, allow: value => { allowed = value; },
    time: () => now, advance: value => { now += value; }, next: () => { now = Math.max(now, jsonl.nextCollectionAt); },
    buffered: () => push.db.prepare("SELECT COUNT(*) n FROM cl_push_jobs WHERE status='buffered'").get().n };
}

test('bounded collection sustains more than twice the old cadence while both upload slots are occupied', async t => {
  const f = setup(t); f.add();
  const cleanup = f.jsonl.store.cleanupMembers.bind(f.jsonl.store); let maintenance = 0;
  f.jsonl.store.cleanupMembers = () => { maintenance++; return cleanup(); };
  for (let n = 0; n < 4; n++) { f.next(); await f.jsonl.collect(); }
  assert.equal(f.buffered(), 8); assert(f.time() < 1000);
  assert.equal(maintenance, 1, 'faster collection must not multiply metadata scans');
  assert(f.delays.every(delay => delay >= 149));
  assert(80 / (80 + f.delays[0]) <= 0.35, 'cooldown bounds aggregate collection duty cycle');
  const file = f.jsonl.store.list().files[0]; assert.equal(file.status, 'open'); assert.equal(file.records, 8);
  assert.equal(f.push.policy().s3.jsonl.maxFileBytes, 10000000000); assert.equal(f.push.policy().s3.jsonl.flushMinutes, 0);
  assert.equal(f.jsonl.activeUploads.size, 2);
  const policy = f.push.policy(); assert.equal(f.push.scanAutomatic().created, 0); assert.deepEqual(f.push.policy(), policy);
});

test('wake storms share the same cooldown and cannot turn background collection into a busy loop', async t => {
  const f = setup(t); f.add(); await f.jsonl.collect(); const count = f.buffered(), delays = f.delays.length;
  for (let n = 0; n < 100; n++) { f.jsonl.wake(); assert.equal(await f.jsonl.collect(), false); }
  assert.equal(f.buffered(), count); assert.equal(f.delays.length, delays);
  f.next(); await f.jsonl.collect(); assert.equal(f.buffered(), count + 2);
});

test('collection yields between records, pauses on lost foreground permission, and resumes the same jobs', async t => {
  const f = setup(t); f.add();
  const assign = f.jsonl.store.assignOne.bind(f.jsonl.store);
  f.jsonl.store.assignOne = () => { const result = assign(); f.allow(false); return result; };
  await f.jsonl.collect(); assert.equal(f.buffered(), 1);
  f.next(); assert.equal(await f.jsonl.collect(), false); assert.equal(f.delays.at(-1), 1000);
  f.jsonl.store.assignOne = assign; f.allow(true); f.next(); await f.jsonl.collect();
  assert.equal(f.buffered(), 3);
  assert.equal(f.push.db.prepare('SELECT COUNT(DISTINCT job_id) n FROM cl_push_jsonl_members').get().n, 3);
});

test('real SQLite writer contention backs off without holding a long busy timeout or consuming jobs', async t => {
  const f = setup(t); f.add(); f.store.db.pragma('busy_timeout = 250');
  const other = new Database(f.store.file); other.exec('BEGIN IMMEDIATE');
  try {
    await assert.rejects(f.jsonl.collect(), error => error.code === 'SQLITE_BUSY');
    assert.equal(f.delays.at(-1), 25); assert.equal(f.buffered(), 0);
    assert.equal(f.store.db.pragma('busy_timeout', { simple: true }), 250);
    assert.equal(f.jsonl.collecting, null); assert.equal(f.jsonl.busyUsers, 0);
  } finally { other.exec('ROLLBACK'); other.close(); }
  f.next(); await f.jsonl.collect(); assert.equal(f.buffered(), 2);
});

test('repeated writer contention has bounded exponential retries, preserves the duty budget and resets after progress', async t => {
  const f = setup(t); f.add();
  const other = new Database(f.store.file); other.exec('BEGIN IMMEDIATE');
  try {
    for (const expected of [25, 50, 100, 200, 250, 250]) {
      f.next(); await assert.rejects(f.jsonl.collect(), { code: 'SQLITE_BUSY' });
      assert.equal(f.delays.at(-1), expected); assert.equal(f.buffered(), 0);
      for (let n = 0; n < 20; n++) assert.equal(await f.jsonl.collect(), false);
    }
  } finally { other.exec('ROLLBACK'); other.close(); }
  f.next(); await f.jsonl.collect(); assert.equal(f.buffered(), 2);
  assert.equal(f.jsonl.collectionBusyMs, 25);
  const assign = f.jsonl.store.assignOne;
  f.jsonl.store.assignOne = () => { f.advance(300); throw Object.assign(new Error('busy'), { code: 'SQLITE_BUSY' }); };
  f.next(); await assert.rejects(f.jsonl.collect(), { code: 'SQLITE_BUSY' });
  assert(f.delays.at(-1) >= 557, 'slow failed reads still receive their proportional cooldown');
  f.jsonl.store.assignOne = assign; f.allow(false); f.next();
  assert.equal(await f.jsonl.collect(), false); assert.equal(f.delays.at(-1), 1000);
});

test('an empty or memory-deferred queue returns to the idle cadence instead of repeatedly rereading bodies', async t => {
  const f = setup(t); await f.jsonl.collect(); assert.equal(f.delays.at(-1), 1000);
  f.add(1); f.jsonl.store.memoryBudget = () => ({ memory: 0, heap: 0 }); f.next(); await f.jsonl.collect();
  assert.equal(f.buffered(), 0); assert.equal(f.delays.at(-1), 1000);
  const job = f.push.db.prepare('SELECT status,error_code,attempts FROM cl_push_jobs').get();
  assert.deepEqual(job, { status: 'pending', error_code: 'EXPORT_MEMORY', attempts: 0 });
});

test('a buffered-only turn admits one indexed job, then waits for disk permission for legacy bodies', async t => {
  const f = setup(t); f.add(3); f.allow(false);
  f.jsonl.canUseBuffer = () => true;
  const delivery = f.push.delivery.bind(f.push); let reads = 0;
  f.push.delivery = (...args) => { reads++; return delivery(...args); };
  assert(await f.jsonl.collect());
  assert.equal(f.buffered(), 1); assert.equal(reads, 0);
  assert.equal(f.delays.at(-1), 1000);
  f.push.db.prepare('DELETE FROM cl_jsonl_original_sizes').run();
  f.next(); assert.equal(await f.jsonl.collect(), false);
  assert.equal(f.buffered(), 1); assert.equal(reads, 0);
  f.allow(true); f.next(); assert(await f.jsonl.collect());
  assert.equal(f.buffered(), 3); assert.equal(reads, 2);
});

test('host pressure pauses real aggregation and recovers without altering the capture or push policies', async t => {
  const f = setup(t); f.add(); const policies = [f.store.policy(), f.push.policy()]; let ticks = 0, probeNow = 0;
  const pressure = new ConversationPushPressure({ platform: 'linux', now: () => probeNow, readFile: path => {
    if (path === '/proc/stat') return `cpu ${ticks} 0 0 ${probeNow} 0 0 0 0\n`;
    if (path === '/proc/meminfo') return 'MemTotal: 16777216 kB\nMemAvailable: 12582912 kB\n';
    throw new Error('ENOENT');
  } });
  pressure.status(); ticks += 10000; probeNow += 1000; assert.equal(pressure.status(), 'cpu_pressure');
  f.jsonl.canWork = () => pressure.canWork(); assert.equal(await f.jsonl.collect(), false); assert.equal(f.buffered(), 0);
  for (let n = 0; n < 2; n++) { probeNow += 1000; pressure.status(); }
  f.next(); await f.jsonl.collect(); assert.equal(f.buffered(), 2);
  assert.deepEqual([f.store.policy(), f.push.policy()], policies);
});

test('soft I/O pressure paces manifest reads with both upload slots occupied, then restores the normal turn', async t => {
  const f = setup(t, { cost: 0 }); f.add();
  let idle = 0, wait = 0;
  const pressure = new ConversationPushPressure({ platform: 'linux', now: f.time, readFile: path => {
    if (path === '/proc/stat') return `cpu 0 0 0 ${idle} ${wait} 0 0 0\n`;
    if (path === '/proc/meminfo') return 'MemTotal: 16777216 kB\nMemAvailable: 12582912 kB\n';
    throw new Error('ENOENT');
  } });
  f.jsonl.canWork = () => pressure.canWork(); f.jsonl.readDelay = () => pressure.readDelay();
  assert(pressure.canWork()); f.advance(1000); idle += 85; wait += 15;
  await f.jsonl.collect(); assert.equal(f.buffered(), 1); assert.equal(f.delays.at(-1), 100);
  for (let n = 0; n < 20; n++) f.jsonl.wake();
  assert.equal(f.delays.length, 1); assert.equal(f.jsonl.activeUploads.size, 2);
  f.next(); assert.equal(pressure.readDelay(), 0, 'an uploader takes the shared slot');
  await f.jsonl.collect(); assert.equal(f.buffered(), 1); assert.equal(f.delays.at(-1), 100);
  f.next(); await f.jsonl.collect(); assert.equal(f.buffered(), 2);
  f.advance(1000); idle += 100;
  await f.jsonl.collect(); assert.equal(f.buffered(), 22); assert.equal(f.delays.at(-1), 25);
});

test('stopping during a yielded collection turn leaves no timer and never schedules more body work', async t => {
  const f = setup(t); f.add(); const collecting = f.jsonl.collect(); await f.service.stop(); await collecting;
  assert.equal(f.buffered(), 1); assert.equal(f.jsonl.collectionTimer, null); assert.equal(f.jsonl.collecting, null);
  assert.equal(f.jsonl.busyUsers, 0); assert.equal(f.delays.length, 0);
  assert.equal(await f.jsonl.collect(), false);
});

test('cheap and oversized records both retain bounded turns and a proportional cooldown', async t => {
  const cheap = setup(t, { cost: 0 }); cheap.add(); await cheap.jsonl.collect();
  assert.equal(cheap.buffered(), 20); assert.equal(cheap.delays.at(-1), 25);
  const large = setup(t, { cost: 300 }); large.add(); await large.jsonl.collect();
  assert.equal(large.buffered(), 1); assert(large.delays.at(-1) >= 557);
});

test('the real collection timer drains queued manifests while both network slots remain occupied', async t => {
  const f = setup(t); f.add(80); f.push.scanAutomatic();
  clearInterval(f.jsonl.timer); f.jsonl.timer = null;
  f.jsonl.collectionNow = () => performance.now();
  f.jsonl._scheduleCollection = ConversationJsonlService.prototype._scheduleCollection;
  let turns = 0; const collect = f.jsonl.collect.bind(f.jsonl);
  f.jsonl.collect = async () => { turns++; return collect(); };
  const start = performance.now(); f.jsonl.start();
  while (f.buffered() < 80 && performance.now() - start < 10000) await new Promise(resolve => setTimeout(resolve, 10));
  await f.jsonl.collecting;
  assert.equal(f.buffered(), 80); assert(turns >= 4); assert.equal(f.jsonl.activeUploads.size, 2);
  assert(f.jsonl.collectionTimer); t.diagnostic(`80 fictional logs aggregated in ${Math.round(performance.now() - start)} ms with both slots occupied`);
  await f.service.stop(); assert.equal(f.jsonl.collectionTimer, null);
});

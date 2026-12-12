'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ConversationPushPressure } = require('../src/services/conversation-push-pressure');
const { ioPressureDefaults } = require('../src/services/conversation-push-policy');

const MiB = 1024 ** 2;
function fixture(readSettings) {
  let now = 0, reads = 0;
  const cpu = [0, 0, 0, 0, 0, 0, 0, 0];
  const files = new Map([
    ['/proc/meminfo', 'MemTotal: 16777216 kB\nMemAvailable: 12582912 kB\n'],
    ['/sys/fs/cgroup/memory.max', String(6 * 1024 ** 3)],
    ['/sys/fs/cgroup/memory.current', String(6 * 1024 ** 3)],
    ['/sys/fs/cgroup/memory.stat', 'file 5905580032\ninactive_file 4294967296\nactive_file 1610612736\n']
  ]);
  const pressure = new ConversationPushPressure({ platform: 'linux', now: () => now, readSettings, readFile: file => {
    reads++;
    if (file === '/proc/stat') return 'cpu ' + cpu.join(' ') + '\ncpu0 0 0 0 0 0 0 0 0\n';
    if (!files.has(file)) throw new Error('ENOENT');
    return files.get(file);
  } });
  const step = ({ user = 20, idle = 80, io = 0, steal = 0 } = {}) => {
    cpu[0] += user; cpu[3] += idle; cpu[4] += io; cpu[7] += steal; now += 1000;
    return pressure.status();
  };
  return { pressure, files, step, advance: ms => { now += ms; }, reads: () => reads };
}

test('push pressure permits clean reclaimable cache without treating cgroup usage as anonymous memory', () => {
  const f = fixture(); assert(f.pressure.canWork()); assert.equal(f.step(), '');
  const reads = f.reads();
  for (let n = 0; n < 100; n++) assert(f.pressure.canWork());
  assert.equal(f.reads(), reads, 'record checkpoints share one cached resource sample per second');
});

for (const [reason, load] of [
  ['cpu_pressure', { user: 90, idle: 10 }],
  ['io_pressure', { user: 20, idle: 55, io: 25 }],
  ['cpu_pressure', { user: 20, idle: 65, steal: 15 }]
]) test(`push pressure pauses for ${reason} and requires two healthy samples before recovery`, () => {
  const f = fixture(); f.pressure.status(); assert.equal(f.step(load), reason); assert.equal(f.pressure.canWork(), false);
  assert.equal(f.step(), reason); assert.equal(f.step(), ''); assert(f.pressure.canWork());
  assert.equal(f.step(load), reason);
  assert.equal(f.step({ user: 80, idle: 20 }), reason, 'hysteresis avoids restarting at the pause threshold');
  assert.equal(f.step(), reason); assert.equal(f.step(), '');
});

test('only moderate disk pauses permit buffered work; reclaim requires three quiet samples', () => {
  const f = fixture(), p = f.pressure;
  p.status(); f.step(); f.step(); assert(!p.canReclaimFaster());
  f.step(); assert(p.canReclaimFaster());
  const io = { idle:60, io:20 };
  f.step(io); assert(!p.canReclaimFaster());
  assert.equal(f.step(io), 'io_pressure');
  assert(p.canUseBuffer()); assert(!p.canWork()); assert(p.readDelay() > 0);
  f.step({ idle:55, io:25 }); assert(!p.canUseBuffer());
  f.step({ idle:10, user:90 }); assert(!p.canUseBuffer());
  f.files.delete('/proc/stat'); f.step(); assert(!p.canUseBuffer()); assert(!p.canReclaimFaster());
});

test('an isolated moderate I/O spike paces shared reads and only consecutive spikes pause work', () => {
  const f = fixture(); f.pressure.status();
  const sample = io => f.step({ user: 20, idle: 80 - io, io });
  assert.equal(sample(15), '');
  assert.deepEqual(f.pressure.snapshot(), { mode: 'throttled', waitPercent: 15, version: 1 });
  assert.deepEqual([f.pressure.readDelay(), f.pressure.readDelay(), f.pressure.readDelay()], [0, 100, 100]);
  f.advance(99); assert.equal(f.pressure.readDelay(), 1);
  f.advance(1); assert.equal(f.pressure.readDelay(), 0);
  assert.equal(sample(14), ''); assert.equal(f.pressure.snapshot().mode, 'normal');
  assert.deepEqual([f.pressure.readDelay(), f.pressure.readDelay()], [0, 0]);
  assert.equal(sample(24), ''); assert.equal(sample(15), 'io_pressure');
  assert.equal(f.pressure.snapshot().mode, 'paused'); assert(f.pressure.readDelay() > 0);
  assert.equal(sample(7), 'io_pressure'); assert.equal(sample(8), 'io_pressure');
  assert.equal(sample(7), 'io_pressure'); assert.equal(sample(7), '');
});

test('live settings reload once per sample, reset streaks and retain a pause until recovery under the new rules', () => {
  let rules = ioPressureDefaults, lookups = 0;
  const f = fixture(() => { lookups++; return rules; });
  const sample = io => f.step({ user: 20, idle: 80 - io, io });
  f.pressure.status(); sample(16);
  rules = { ...rules, version: 2, criticalPercent: 30 };
  for (let n = 0; n < 100; n++) { f.pressure.snapshot(); f.pressure.readDelay(); }
  assert.equal(lookups, 2); assert.equal(f.pressure.snapshot().version, 1);
  assert.equal(sample(25), ''); assert.equal(f.pressure.snapshot().version, 2);
  assert.equal(sample(16), 'io_pressure'); assert.equal(lookups, 4);
  assert.equal(sample(6), 'io_pressure');
  rules = { ...rules, version: 3, slowPercent: 22, pauseSamples: 1, resumePercent: 12 };
  assert.equal(sample(10), 'io_pressure'); assert.equal(sample(10), '');
  assert.equal(sample(21), ''); assert.equal(sample(22), 'io_pressure');
  rules = { ...rules, version: 4, pauseSamples: 5, resumePercent: 0 };
  assert.equal(sample(0), 'resource_unavailable'); assert(f.pressure.readDelay() > 0);
  assert.equal(f.pressure.snapshot().version, 3);
  rules = { ...rules, resumePercent: 9 };
  assert.equal(sample(0), 'resource_unavailable'); assert.equal(sample(0), '');
  assert.equal(sample(30), 'io_pressure', 'emergency line takes precedence over the 5-sample window');
});

test('push pressure protects host memory and unreclaimable cgroup headroom, not dirty cache', () => {
  const f = fixture(); f.pressure.status();
  f.files.set('/proc/meminfo', 'MemTotal: 16777216 kB\nMemAvailable: 131072 kB\n');
  assert.equal(f.step(), 'memory_pressure');
  f.files.set('/proc/meminfo', 'MemTotal: 16777216 kB\nMemAvailable: 12582912 kB\n');
  assert.equal(f.step(), 'memory_pressure'); assert.equal(f.step(), '');
  f.files.set('/sys/fs/cgroup/memory.stat', 'file 5905580032\nfile_dirty 5905580032\ninactive_file 4294967296\n');
  assert.equal(f.step(), 'memory_pressure');
  f.files.set('/sys/fs/cgroup/memory.current', String(6 * 1024 ** 3 - 256 * MiB));
  assert.equal(f.step(), 'memory_pressure'); assert.equal(f.step(), '');
});

test('missing Linux resource probes fail closed and retry, while non-Linux workers keep bounded scheduling', () => {
  const f = fixture(); f.files.delete('/proc/meminfo');
  assert.equal(f.pressure.status(), 'resource_unavailable'); assert.equal(f.pressure.canWork(), false);
  f.files.set('/proc/meminfo', 'MemTotal: 16777216 kB\nMemAvailable: 12582912 kB\n');
  assert.equal(f.step(), 'resource_unavailable'); assert.equal(f.step(), 'resource_unavailable'); assert.equal(f.step(), '');
  const portable = new ConversationPushPressure({ platform: 'win32', readFile: () => { throw new Error('must not probe'); } });
  assert(portable.canWork()); assert.equal(portable.status(), '');
  assert.deepEqual(portable.snapshot(), { mode: 'unsupported', waitPercent: null, version: null });
});

test('counter resets and malformed resource data cannot clear an existing resource pause', () => {
  const f = fixture(); f.pressure.status(); f.step({ user: 90, idle: 10 });
  f.files.set('/proc/meminfo', 'MemTotal: unknown\nMemAvailable: unknown\n');
  assert.equal(f.step(), 'resource_unavailable');
  f.files.set('/proc/meminfo', 'MemTotal: 16777216 kB\nMemAvailable: 12582912 kB\n');
  f.pressure.previous = Array(8).fill(Number.MAX_SAFE_INTEGER);
  assert.equal(f.step(), 'resource_unavailable'); assert.equal(f.step(), 'resource_unavailable'); assert.equal(f.step(), '');
});

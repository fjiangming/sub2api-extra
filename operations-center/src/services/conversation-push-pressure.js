'use strict';

const fs = require('node:fs');
const { performance } = require('node:perf_hooks');
const { availableMemory } = require('./conversation-memory');
const { ioPressureDefaults, parseIoPressure } = require('./conversation-push-policy');

const MiB = 1024 ** 2;
const SLOW_READ_INTERVAL_MS = 100;

class ConversationPushPressure {
  constructor({ platform = process.platform, readFile = file => fs.readFileSync(file, 'utf8'), now = () => performance.now(),
    readSettings = () => ioPressureDefaults } = {}) {
    this.platform = platform; this.readFile = readFile; this.now = now;
    this.readSettings = readSettings; this.rules = null; this.highSamples = 0;
    this.throttled = false; this.waitPercent = null; this.nextReadAt = 0;
    this.lightOnly = false; this.quietSamples = 0;
    this.nextAt = 0; this.reason = ''; this.previous = null; this.recovered = 0;
  }
  status() {
    if (this.platform !== 'linux' || this.now() < this.nextAt) return this.reason;
    this.nextAt = this.now() + 1000;
    try {
      const settings = this.readSettings();
      if (!this.rules || settings.version !== this.rules.version) {
        this.rules = parseIoPressure(settings);
        this.highSamples = 0; this.recovered = 0; this.quietSamples = 0;
      }
      const values = this.readFile('/proc/stat').split('\n', 1)[0].trim().split(/\s+/);
      const ticks = values.slice(1, 9).map(Number), mem = this.readFile('/proc/meminfo');
      const totalMemory = Number(/^MemTotal:\s+(\d+) kB$/m.exec(mem)?.[1]) * 1024;
      const hostAvailable = Number(/^MemAvailable:\s+(\d+) kB$/m.exec(mem)?.[1]) * 1024;
      if (values[0] !== 'cpu' || ticks.length !== 8 || ticks.some(value => !Number.isSafeInteger(value) || value < 0) ||
        !Number.isFinite(totalMemory) || totalMemory <= 0 || !Number.isFinite(hostAvailable)) throw new Error('RESOURCE_UNAVAILABLE');
      const previous = this.previous; this.previous = ticks;
      const delta = previous ? ticks.map((value, index) => value - previous[index]) : null;
      const total = delta?.reduce((sum, value) => sum + value, 0) || 0;
      const valid = delta && total > 0 && delta.every(value => value >= 0);
      if (previous && !valid) throw new Error('RESOURCE_UNAVAILABLE');
      const cpu = valid ? (total - delta[3] - delta[4]) / total : 0;
      const ioPercent = valid ? 100 * delta[4] / total : null, steal = valid ? delta[7] / total : 0;
      this.waitPercent = valid ? Math.round(ioPercent * 10) / 10 : null;
      const high = valid && ioPercent >= this.rules.slowPercent;
      this.highSamples = high ? this.highSamples + 1 : 0;
      const ioPause = valid && (ioPercent >= this.rules.criticalPercent || this.highSamples >= this.rules.pauseSamples);
      const memory = availableMemory(undefined, { readFile: this.readFile, activeFileCacheCredit: true });
      const memoryLow = hostAvailable < Math.max(256 * MiB, totalMemory * 0.03) || memory < 96 * MiB;
      const reason = memoryLow ? 'memory_pressure' : ioPause ? 'io_pressure' : cpu >= 0.85 || steal >= 0.1 ? 'cpu_pressure' : '';
      const healthy = valid && cpu < 0.75 && ioPercent < this.rules.resumePercent && steal < 0.05 &&
        hostAvailable >= Math.max(384 * MiB, totalMemory * 0.05) && memory >= 192 * MiB;
      if (reason) { this.reason = reason; this.recovered = 0; }
      else if (!this.reason || healthy && ++this.recovered >= 2) { this.reason = ''; this.recovered = 0; }
      else if (!healthy) this.recovered = 0;
      this.throttled = Boolean(high && !this.reason);
      this.lightOnly = this.reason === 'io_pressure' && valid && ioPercent < this.rules.criticalPercent &&
        cpu < 0.75 && steal < 0.05 && hostAvailable >= Math.max(384 * MiB, totalMemory * 0.05) && memory >= 192 * MiB;
      this.quietSamples = healthy && cpu < 0.65 && !this.reason ? Math.min(3, this.quietSamples + 1) : 0;
    } catch {
      this.lightOnly = false; this.quietSamples = 0;
      this.reason = 'resource_unavailable'; this.recovered = 0; this.highSamples = 0;
      this.throttled = false; this.waitPercent = null;
    }
    return this.reason;
  }
  canWork() { return !this.status(); }
  canUseBuffer() { return this.canWork() || this.lightOnly; }
  canReclaimFaster() { return this.canWork() && this.quietSamples >= 3; }
  // The collector and both upload slots share one budget for starting local payload reads.
  readDelay() {
    if (this.status()) return SLOW_READ_INTERVAL_MS;
    if (!this.throttled) return 0;
    const now = this.now();
    if (this.nextReadAt > now) return Math.ceil(this.nextReadAt - now);
    this.nextReadAt = now + SLOW_READ_INTERVAL_MS;
    return 0;
  }
  snapshot() {
    const reason = this.status();
    const mode = this.platform !== 'linux' ? 'unsupported' : reason ? 'paused' : this.throttled ? 'throttled' : 'normal';
    return {mode, waitPercent:this.waitPercent, version:this.rules?.version ?? null};
  }
}

module.exports = { ConversationPushPressure };

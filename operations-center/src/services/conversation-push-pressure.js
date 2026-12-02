'use strict';

const fs = require('node:fs');
const { performance } = require('node:perf_hooks');
const { availableMemory } = require('./conversation-memory');

const MiB = 1024 ** 2;

class ConversationPushPressure {
  constructor({ platform = process.platform, readFile = file => fs.readFileSync(file, 'utf8'), now = () => performance.now() } = {}) {
    this.platform = platform; this.readFile = readFile; this.now = now;
    this.nextAt = 0; this.reason = ''; this.previous = null; this.recovered = 0;
  }
  status() {
    if (this.platform !== 'linux' || this.now() < this.nextAt) return this.reason;
    this.nextAt = this.now() + 1000;
    try {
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
      const cpu = valid ? (total - delta[3] - delta[4]) / total : 0;
      const iowait = valid ? delta[4] / total : 0, steal = valid ? delta[7] / total : 0;
      const memory = availableMemory(undefined, { readFile: this.readFile, activeFileCacheCredit: true });
      const memoryLow = hostAvailable < Math.max(256 * MiB, totalMemory * 0.03) || memory < 96 * MiB;
      const reason = memoryLow ? 'memory_pressure' : iowait >= 0.15 ? 'io_pressure' : cpu >= 0.85 || steal >= 0.1 ? 'cpu_pressure' : '';
      const healthy = valid && cpu < 0.75 && iowait < 0.08 && steal < 0.05 &&
        hostAvailable >= Math.max(384 * MiB, totalMemory * 0.05) && memory >= 192 * MiB;
      if (reason) { this.reason = reason; this.recovered = 0; }
      else if (!this.reason || healthy && ++this.recovered >= 2) { this.reason = ''; this.recovered = 0; }
      else if (!healthy) this.recovered = 0;
    } catch { this.reason = 'resource_unavailable'; this.recovered = 0; }
    return this.reason;
  }
  canWork() { return !this.status(); }
}

module.exports = { ConversationPushPressure };

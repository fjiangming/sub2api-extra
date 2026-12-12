'use strict';

const { ConversationLogStore } = require('../conversation-log-store');
const { ConversationPushStore } = require('../conversation-push-store');
const { ConversationPushService } = require('./conversation-push-service');
const { processingBudgets } = require('./conversation-memory');
const { ConversationPushPressure } = require('./conversation-push-pressure');
const { ArchiveReclaimer } = require('./conversation-reclaim-worker');

process.once('message', settings => {
  if (settings?.type !== 'initialize') return process.exit(1);
  let archive, service, timer, stopping = false;
  const stop = async () => { if (stopping) return; stopping = true; clearInterval(timer); await service?.stop(); archive?.close(); process.exit(0); };
  try {
    archive = new ConversationLogStore(settings.directory, { timezone: settings.timezone }).initialize();
    archive.db.pragma('busy_timeout = 250');
    const budget = () => processingBudgets(settings.memoryBudgetBytes, { activeFileCacheCredit: true });
    let priorityUntil = 0, cleanupUntil = 0;
    const store = new ConversationPushStore(archive).initialize();
    const pressure = new ConversationPushPressure({readSettings: () => store.ioPressureRules()});
    const priorityAvailable = () => Date.now() < priorityUntil && pressure.canWork();
    service = new ConversationPushService(store, { memoryBudget: budget, readDelay: () => pressure.readDelay(),
      reclaimer: new ArchiveReclaimer(archive.file),
      // Raw delivery does not need a redaction result. Keep it moving while the
      // optional inspection queue is paused or draining; masked delivery and
      // pricing still yield to records waiting for processing. A JSONL file has
      // an immutable member list and is independently allowed to continue.
      canWork: () => {
        if (!priorityAvailable()) return false;
        try { return service.store.policy().source === 'original' || !archive.hasPending(); }
        catch { return false; }
      },
      canJsonlWork: priorityAvailable,
      canUseBuffer: () => Date.now() < priorityUntil && pressure.canUseBuffer(),
      canReclaimFaster: () => pressure.canReclaimFaster(),
      canCleanup: () => Date.now() < cleanupUntil && pressure.canWork() && !pressure.throttled });
    const report = () => {
      if (!process.connected) return;
      const ioPressure = pressure.snapshot();
      process.send({ type: 'status', lastError: service.lastError, lastRun: service.lastRun,
        jsonlError: service.jsonl.lastError, jsonlRun: service.jsonl.lastRun, jsonlReplay: service.jsonl.replayStatus(), cleanupError:service.cleanupError,
        pricingError:service.pricingError, pricingPause:service.pricingPause, backgroundPause:pressure.reason, ioPressure,
        jsonlRestartRequired:service.jsonl.needsRestart() }, () => {});
    };
    process.on('message', async message => {
      if (message?.type === 'priority') {
        const wasCleanupAllowed = Date.now() < cleanupUntil;
        priorityUntil = message.allowed === true ? Date.now() + 1000 : 0; cleanupUntil = message.cleanupAllowed === true ? Date.now() + 1000 : 0;
        if (!wasCleanupAllowed && message.allowed === true && message.cleanupAllowed === true) service.wakeMaintenance();
      }
      if (message?.type === 'wake') service.wake();
      if (message?.type === 'invalidate') { service.invalidate(); service.wake(); }
      if (message?.type === 'stop') await stop();
      if (message?.type === 'test') {
        let result;
        try { result = await service.test(message.destination); } catch { result = { status: 'failed', errorCode: 'CONVERSATION_PUSH_BUSY' }; }
        if (process.connected) process.send({ type: 'test-result', id: message.id, result }, () => {});
      }
    });
    process.once('disconnect', stop); process.once('SIGTERM', stop);
    service.start(); timer = setInterval(report, 1000); timer.unref(); process.send?.({ type: 'ready' });
  } catch { archive?.close(); process.exit(1); }
});

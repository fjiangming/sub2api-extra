'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');
const { ConversationLogStore } = require('../conversation-log-store');
const { AppError } = require('../errors');
const { processingBudget } = require('./conversation-memory');

process.once('message', async settings => {
  if (settings?.type !== 'initialize' || !settings.secret) return process.exit(1);
  let store, server;
  try {
    const budget = () => processingBudget(settings.memoryBudgetBytes);
    store = new ConversationLogStore(settings.directory, { timezone: settings.timezone,
      processingLimits: () => ({ maxOutputBytes: Math.min(256 * 1024 ** 2, Math.floor(budget() / 8)) }) }).initialize();
    store.db.pragma('busy_timeout = 250');
    const app = express(); app.disable('x-powered-by');
    let busy = false;
    app.use((req, res, next) => {
      const supplied = crypto.createHash('sha256').update(req.get('authorization') || '').digest();
      const expected = crypto.createHash('sha256').update('Bearer ' + settings.secret).digest();
      if (!crypto.timingSafeEqual(supplied, expected)) return res.sendStatus(401);
      if (busy) return res.status(503).json({ accepted: false, reason: 'processor_busy' });
      busy = true;
      let finished = false;
      const done = () => {
        if (finished) return; finished = true; busy = false;
        if (process.connected) process.send({ type: 'finished', job: req.get('x-archive-job'), error: res.locals.archiveError || '' }, () => {});
      };
      res.once('finish', done); res.once('close', done);
      const limit = Math.min(272 * 1024 ** 2, Math.floor(budget() / 8));
      if (limit < 65536 || Number(req.get('content-length')) > limit) {
        res.locals.archiveError = 'processor_memory'; req.resume();
        return res.status(503).json({ accepted: false, reason: 'processor_memory' });
      }
      express.json({ limit, strict: true, inflate: false })(req, res, next);
    });
    app.post('/ingest', (req, res, next) => {
      try {
        if (settings.role !== 'receive') return res.sendStatus(404);
        const result = store.receive(req.body); res.locals.archiveError = result.reason || '';
        res.json(result);
      } catch (error) { next(error); }
    });
    app.post('/reprocess/:id', (req, res, next) => {
      try {
        if (settings.role !== 'process') return res.sendStatus(404);
        const row = store.db.prepare('SELECT bytes FROM cl_records WHERE id=?').get(req.params.id);
        if (row && row.bytes * 8 > budget()) {
          res.locals.archiveError = 'processor_memory';
          throw new AppError('CONVERSATION_PROCESSOR_MEMORY', '处理内存不足，已保留原文，请稍后重试', { status: 409 });
        }
        res.json(store.retry(req.params.id, req.body));
      } catch (error) { next(error); }
    });
    app.use((_req, res) => res.sendStatus(404));
    app.use((error, _req, res, _next) => {
      if (error.type === 'entity.too.large') {
        res.locals.archiveError = 'processor_memory';
        return res.status(503).json({ accepted: false, reason: 'processor_memory' });
      }
      const safe = error instanceof AppError;
      res.status(safe ? error.status : 503).json({ error: { code: safe ? error.code : 'CONVERSATION_PROCESSING_FAILED',
        message: safe ? error.message : '归档处理暂不可用' } });
    });
    server = http.createServer(app); server.requestTimeout = 20000; server.headersTimeout = 10000;
    server.maxConnections = 2;
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    process.on('message', message => {
      if (settings.role !== 'process' || message?.type !== 'step' || busy) return;
      busy = true;
      let error = '', id;
      try {
        const policy = store.policy();
        if (!policy.backgroundCheckEnabled) {
          // Inspection is paused, but retention still gets one bounded low-
          // priority step so disabling checks cannot silently grow the archive.
          if (message.maintenance && policy.retention) store.prune({limit:1});
          return;
        }
        if (message.maintenance && !store.hasPending() && !store.hasDisabled()) { store.prune({limit:1}); return; }
        id = store.claimPending();
        if (id) {
          const row = store.db.prepare('SELECT r.bytes,p.token FROM cl_records r JOIN cl_processing p ON p.record_id=r.id WHERE r.id=? AND r.processing_pending=1').get(id);
          if (row && row.bytes * 8 > Math.floor(budget() / 2)) store.failPending(id, 'REDACTION_MEMORY_PRESSURE', row.token);
          else store.processPending(id);
        }
      } catch { error = 'storage_failed'; /* The durable lease permits bounded recovery after an interruption. */ }
      finally {
        busy = false;
        if (process.connected) process.send({ type: 'finished', job: message.job, error }, () => {});
      }
    });
    process.send?.({ type: 'ready', port: server.address().port });
    process.once('disconnect', () => { server.close(); store.close(); process.exit(0); });
    process.once('SIGTERM', () => { server.close(); store.close(); process.exit(0); });
  } catch { process.exit(1); }
});

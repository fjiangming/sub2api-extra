'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const { startPreview } = require('./conversation-logs-live-preview.cjs');

const localTime = at => new Date(at + 8 * 3600000).toISOString().slice(0, 19);
const zonedTime = at => localTime(at) + '+08:00';
async function finishPricing(store) {
  const end = Date.now() + 60000;
  while (store.pricing.pending()) { assert(Date.now() < end, 'automatic repricing must finish'); await new Promise(resolve => setTimeout(resolve, 100)); }
}

async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sub2api-rates-browser-'));
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) });
  try {
    for (const [name, width, height, colorScheme] of [['desktop', 1440, 1000, 'light'], ['mobile', 390, 844, 'light'], ['narrow', 320, 740, 'light'], ['dark', 1440, 1000, 'dark']]) {
      const preview = await startPreview({ port: 0, pushTransport: {} });
      const context = await browser.newContext({ viewport: { width, height }, colorScheme, timezoneId: 'America/Los_Angeles' });
      try {
        const store = preview.push.store, policy = store.policy(), boundary = Date.parse('2026-11-29T20:00:17+08:00');
        store.configure({ ...policy, s3: { ...policy.s3, name: 'Fictional buyer', endpoint: 'https://bucket.example',
          billing: { enabled: true, rates: [{ model: 'fictional-gpt', price: '40000' }] } } });
        const usage = (id, at, model = 'fictional-gpt') => store.billing.record({ id, platformId: 's3', model,
          bytes: 10 ** 9, deliveryId: id, sha256: 'a'.repeat(64), at, logDate: '2026-11-20' });
        usage('already-priced', boundary + 1);
        const original = store.db.prepare('SELECT * FROM cl_push_storage_usage WHERE id=?').get('already-priced');
        const page = await context.newPage(), errors = [], attempts = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto('http://127.0.0.1:' + preview.port + '/preview');
        await page.locator('#cl-tab-push').click(); await page.locator('[data-clp-view="billing"]').click();
        await page.locator('[data-clr="platform"] option[value="s3"]').waitFor({ state: 'attached' });
        await page.locator('[data-clr="platform"]').selectOption('s3');
        await page.locator('[data-clr-action="add"]:enabled').click();
        await page.locator('[data-clr="effective"]').fill('2026-11-29T20:00:17');
        await page.locator('[data-clr="rates"] [data-price]').fill('60000');
        await page.locator('[data-clr-action="add-rate"]').click();
        await page.locator('[data-clr="rates"] [data-model]').last().fill('fictional-gpt');
        await page.locator('[data-clr="rates"] [data-price]').last().fill('0');
        await page.locator('[data-clr="ack"]').check(); await page.locator('[data-clr="save"]').click();
        await page.locator('[data-clr="notice"].amber').filter({ hasText: '不能重复' }).waitFor();
        assert.equal(store.rates.report().total, 0);
        await page.locator('[data-clr="rates"] [data-model]').last().fill('fictional-free');
        await page.locator('[data-clr="note"]').fill('<img src=x onerror=alert(1)> Fictional price book');
        let dropReply = true;
        await page.route('**/billing/rates', async route => {
          if (route.request().method() !== 'POST') return route.continue();
          attempts.push(route.request().postDataJSON());
          if (!dropReply) return route.continue();
          dropReply = false; await route.fetch(); await route.abort('failed');
        });
        await page.locator('[data-clr="save"]').click();
        await page.locator('[data-clr="notice"].amber').filter({ hasText: 'Failed' }).waitFor();
        assert.equal(store.rates.report().total, 2, 'the lost-reply POST committed with its baseline');
        const firstJob = store.pricing.status().id;
        await finishPricing(store);
        await page.locator('[data-clr-action="refresh"]').click();
        await page.locator('[data-clr="pages"]').filter({ hasText: '2 份价表' }).waitFor();
        await page.locator('[data-clr="save"]:enabled').click();
        await page.locator('[data-clr="notice"]').filter({ hasText: '分时价表已保存' }).waitFor();
        assert.equal(attempts.length, 2); assert.equal(attempts[0].requestId, attempts[1].requestId);
        await page.unroute('**/billing/rates');
        assert.equal(store.rates.report().total, 2);
        assert.equal(store.pricing.status().id, firstJob, 'lost-reply retry must not enqueue another historical rewrite');
        const firstBook = store.rates.report({ platform: 's3' }).current;
        assert.deepEqual(store.db.prepare('SELECT * FROM cl_push_storage_usage WHERE id=?').get('already-priced'),
          { ...original, rate: '60000', amount_micros: 60000000, rate_book_id: firstBook.id, rate_effective_at: boundary, rate_version: firstBook.version });
        usage('before', boundary - 1); usage('exact', boundary); usage('after', boundary + 1); usage('free', boundary, 'fictional-free');
        assert.equal(store.billing.report().summary.amount, '220.000000');
        assert.equal(store.db.prepare('SELECT rate FROM cl_push_storage_usage WHERE id=?').get('exact').rate, '60000');
        assert.equal(store.db.prepare('SELECT rate FROM cl_push_storage_usage WHERE id=?').get('free').rate, '0');
        await page.locator('[data-clp-action="bill-refresh"]').click();
        await page.locator('#clp-billing').filter({ hasText: '2026/11/29 20:00:17' }).waitFor();
        await page.locator('[data-clp-bill-view="detail"]').click();
        await page.locator('#clp-billing thead').filter({ hasText: '送达时间（北京时间）' }).waitFor();
        await page.locator('#clp-billing tbody tr').filter({ hasText: '2026/11/29 20:00:17' }).first().waitFor();
        await page.locator('[data-clp-bill-view="summary"]').click();
        assert.equal(await page.locator('.clr-section img').count(), 0);
        await page.locator('[data-clr-detail]').first().click();
        await page.locator('[data-clr="detail"]').filter({ hasText: '60000' }).waitFor();
        const scope = { platform: 's3', cutoff: zonedTime(boundary + 1000) }, settled = store.settlements.preview(scope);
        store.settlements.create({ ...scope, actualAmount: '100', previewToken: settled.previewToken, requestId: crypto.randomUUID() });
        await preview.push.stop();
        await page.locator('[data-clr-edit="' + firstBook.id + '"]').click();
        assert(await page.locator('[data-clr="effective"]').isDisabled());
        assert.equal(await page.locator('[data-clr="effective"]').inputValue(), '2026-11-29T20:00:17');
        await page.locator('[data-clr="rates"] tr').filter({ has: page.locator('[data-model][value="fictional-gpt"]') }).locator('[data-price]').fill('80000');
        await page.locator('[data-clr="ack"]').check(); await page.locator('[data-clr="save"]').click();
        await page.locator('[data-clr="pages"]').filter({ hasText: '3 份价表' }).waitFor();
        assert.equal(await page.locator('[data-clp-action="bill-stop"]').count(), 0, 'required repricing cannot be cancelled');
        await page.locator('#clp-bill-pricing').filter({ hasText: '2026/11/29 20:00:17 至' }).waitFor();
        await page.locator('[data-cls="reprice"]:visible').waitFor();
        await page.locator('[data-cls="platform"]').selectOption('s3');
        await page.locator('[data-cls="preview-button"]:disabled').waitFor();
        await page.locator('[data-cls="reprice"]').filter({ hasText: '历史价格尚未核对完成' }).waitFor();
        const pending = preview.push.pricingStatus();
        let displayed = { ...pending, pauseReason: '', error: '' };
        const pricingReads = url => ['/api/conversation-logs/push/billing', '/api/conversation-logs/push/billing/price'].includes(url.pathname);
        await page.route(pricingReads, async route => {
          const response = await route.fetch(), value = await response.json();
          await route.fulfill({ response, json: value.pricing ? { ...value, pricing: displayed } : displayed });
        });
        const progress = page.locator('#clp-bill-pricing');
        await page.locator('[data-clp-action="bill-refresh"]').click();
        await progress.locator('strong').filter({ hasText: '等待后台执行' }).waitFor();
        assert((await progress.textContent()).includes('尚未开始执行'));
        displayed = { ...displayed, pauseReason: 'foreground' };
        await page.locator('[data-clp-action="bill-refresh"]').click();
        await progress.locator('strong').filter({ hasText: '等待前台任务或资源恢复' }).waitFor();
        displayed = { ...displayed, pauseReason: '', job: { ...pending.job, status: 'running', phase: 'history', historyScanned: 17 } };
        await page.locator('[data-clp-action="bill-refresh"]').click();
        await progress.locator('strong').filter({ hasText: '正在核对历史成功文件' }).waitFor();
        assert((await progress.textContent()).includes('已核对历史文件 17 份'));
        assert((await progress.textContent()).includes('最近更新 ' + new Date(pending.job.updatedAt).toLocaleString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' }) + '（北京时间）'));
        displayed = { ...displayed, pauseReason: 'retry', error: 'CONVERSATION_STORAGE_PRICING_BUSY' };
        await page.locator('[data-clp-action="bill-refresh"]').click();
        await progress.locator('strong').filter({ hasText: '归档写入忙，稍后自动重试' }).waitFor();
        displayed = { ...displayed, pauseReason: '', error: '', job: { ...displayed.job, phase: 'pricing', historyScanned: 17 } };
        await page.locator('[data-clp-action="bill-refresh"]').click();
        await progress.locator('strong').filter({ hasText: '正在追溯重算历史计费' }).waitFor();
        assert.equal(store.pricing.status().status, 'pending', 'display-state checks do not mutate the durable task');
        await page.unroute(pricingReads);
        await page.locator('[data-clp-action="bill-refresh"]').click();
        await progress.filter({ hasText: '尚未开始执行' }).waitFor();
        await page.screenshot({ path: path.join(directory, name + '-repricing.png'), fullPage: true });
        preview.push.start(); await finishPricing(store);
        await page.locator('[data-clp-action="bill-refresh"]').click();
        await page.locator('[data-clr-action="add"]:enabled').waitFor();
        const correction = store.rates.report({ platform: 's3' }).current, valuation = store.settlements.report({ platform: 's3' }).items[0];
        assert.equal(store.billing.report().summary.amount, '280.000000');
        assert.equal(valuation.systemAmount, '280.000000'); assert.equal(valuation.originalSystemAmount, '220.000000'); assert.equal(valuation.actualAmount, '100.000000');
        await page.locator('[data-cls="rows"]').filter({ hasText: '结算时 ¥220.00' }).waitFor();
        await page.locator('[data-clr-audit="' + correction.revaluation.id + '"]').click();
        await page.locator('[data-clr="audit"]').filter({ hasText: '已结算批次 · 实收不变' }).waitFor();
        assert.equal(await page.locator('[data-clr="audit"] tbody tr').count(), 4);
        assert.equal(await page.locator('[data-clr="audit"] img').count(), 0);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ' repricing audit must not overflow');
        await page.screenshot({ path: path.join(directory, name + '-audit.png'), fullPage: true });
        await page.locator('[data-clr="audit"]').screenshot({ path: path.join(directory, name + '-audit-detail.png') });
        await page.locator('[data-clr-action="close-audit"]').click();
        const futureAt = Math.ceil((Date.now() + 86400000) / 1000) * 1000;
        await page.locator('[data-clr-copy="' + correction.id + '"]').click();
        assert.equal(await page.locator('[data-clr="rates"] tr').count(), 2);
        await page.locator('[data-clr="effective"]').fill(localTime(futureAt));
        await page.locator('[data-clr="rates"] tr').filter({ has: page.locator('[data-model][value="fictional-gpt"]') }).locator('[data-price]').fill('70000');
        await page.locator('[data-clr="note"]').fill('Fictional future book');
        await page.locator('[data-clr="ack"]').check();
        await page.screenshot({ path: path.join(directory, name + '-form.png'), fullPage: true });
        await page.locator('[data-clr="form"]').screenshot({ path: path.join(directory, name + '-form-detail.png') });
        await page.locator('[data-clr="save"]').click();
        await page.locator('[data-clr="pages"]').filter({ hasText: '4 份价表' }).waitFor();
        await page.locator('[data-clr-cancel]').click(); await page.locator('[data-clr-action="confirm-cancel"]').click();
        await page.locator('[data-clr="notice"]').filter({ hasText: '未生效价表已撤销' }).waitFor();
        assert.equal(store.rates.report().total, 4); assert(store.rates.report().items.some(row => row.cancelledAt));
        assert.equal(store.rates.resolve('s3', 'fictional-gpt', futureAt, store.policy().s3.billing).price, '80000');
        await preview.push.stop();
        store.pricing.request({ platform: 's3' });
        await page.locator('[data-clp-action="bill-refresh"]').click();
        await page.locator('[data-clr-action="add"]:disabled').waitFor();
        await page.locator('[data-clp-action="bill-stop"]:enabled').click();
        await page.locator('[data-clr-action="add"]:enabled').waitFor();
        const activatesAt = Math.ceil((Date.now() + 3000) / 1000) * 1000;
        store.rates.create({ platform: 's3', version: store.rates.version(), requestId: crypto.randomUUID(), effectiveAt: zonedTime(activatesAt),
          rates: [{ model: 'fictional-gpt', price: '80000' }, { model: 'fictional-free', price: '0' }, { model: 'fictional-new', price: '1' }] });
        await page.locator('[data-clr-action="refresh"]').click();
        await page.locator('[data-clr="pages"]').filter({ hasText: '5 份价表' }).waitFor();
        await page.locator('[data-clr-action="add"]:enabled').click();
        await page.locator('[data-clr="note"]').fill('Unsaved form stays intact');
        await page.locator('[data-clr="current"]').filter({ hasText: '3 个模型' }).waitFor({ timeout: 25000 });
        assert.equal(await page.locator('[data-clr="note"]').inputValue(), 'Unsaved form stays intact');
        await page.locator('[data-clr-action="close"]').click();
        for (let index = 0; store.rates.report().total < 21; index++) store.rates.create({ platform: 's3', version: store.rates.version(),
          requestId: crypto.randomUUID(), effectiveAt: zonedTime(futureAt + 10000 + index * 1000), rates: [{ model: 'fictional-gpt', price: '1' }] });
        await page.locator('[data-clr-action="refresh"]').click();
        await page.locator('[data-clr="pages"]').filter({ hasText: '21 份价表' }).waitFor();
        await page.locator('[data-clr="next"]:enabled').click();
        await page.locator('[data-clr="pages"]').filter({ hasText: '2 / 2' }).waitFor();
        await page.locator('[data-clr-copy]').first().click();
        await page.locator('[data-clr="effective"]').fill(localTime(futureAt + 300000));
        await page.locator('[data-clr="ack"]').check(); await page.locator('[data-clr="save"]').click();
        await page.locator('[data-clr="pages"]').filter({ hasText: '22 份价表' }).waitFor();
        await page.locator('[data-clr="next"]:enabled').click();
        await page.locator('[data-clr="pages"]').filter({ hasText: '2 / 2' }).waitFor();
        await page.locator('[data-clr="prev"]:enabled').click();
        await page.locator('[data-clr="pages"]').filter({ hasText: '1 / 2' }).waitFor();
        await page.reload(); await page.locator('#cl-tab-push').click(); await page.locator('[data-clp-view="billing"]').click();
        await page.locator('[data-clr="pages"]').filter({ hasText: '22 份价表' }).waitFor();
        assert.equal(await page.locator('[data-clr="rows"] tr').count(), 20);
        await page.locator('[data-clr="rows"]').scrollIntoViewIfNeeded();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ' page must not overflow');
        assert.equal(await page.locator('form form').count(), 0); assert.deepEqual(errors, []);
        await page.screenshot({ path: path.join(directory, name + '-books.png'), fullPage: true });
        console.log(name + ': delivery boundary, automatic historic repricing, same-point correction, settled valuation/cash audit, zero, copy/view/cancel, lost reply/retry, pricing unlock, activation, pagination, reload and layout passed');
      } finally { await context.close(); await preview.stop(); }
    }
  } finally { await browser.close(); }
  console.log('Screenshots: ' + directory);
}

main().catch(error => { console.error(error); process.exitCode = 1; });

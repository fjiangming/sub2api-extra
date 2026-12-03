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
        await page.locator('[data-clr-action="refresh"]').click();
        await page.locator('[data-clr="pages"]').filter({ hasText: '2 份价表' }).waitFor();
        await page.locator('[data-clr="save"]:enabled').click();
        await page.locator('[data-clr="notice"]').filter({ hasText: '分时价表已保存' }).waitFor();
        assert.equal(attempts.length, 2); assert.equal(attempts[0].requestId, attempts[1].requestId);
        await page.unroute('**/billing/rates');
        assert.equal(store.rates.report().total, 2);
        assert.deepEqual(store.db.prepare('SELECT * FROM cl_push_storage_usage WHERE id=?').get('already-priced'), original);
        usage('before', boundary - 1); usage('exact', boundary); usage('after', boundary + 1); usage('free', boundary, 'fictional-free');
        assert.equal(store.billing.report().summary.amount, '200.000000');
        assert.equal(store.db.prepare('SELECT rate FROM cl_push_storage_usage WHERE id=?').get('exact').rate, '60000');
        assert.equal(store.db.prepare('SELECT rate FROM cl_push_storage_usage WHERE id=?').get('free').rate, '0');
        await page.locator('[data-clp-action="bill-refresh"]').click();
        await page.locator('#clp-billing').filter({ hasText: '2026/11/29 20:00:17' }).waitFor();
        assert.equal(await page.locator('.clr-section img').count(), 0);
        await page.locator('[data-clr-detail]').first().click();
        await page.locator('[data-clr="detail"]').filter({ hasText: '60000' }).waitFor();
        const futureAt = Math.ceil((Date.now() + 86400000) / 1000) * 1000;
        await page.locator('[data-clr-copy]').first().click();
        assert.equal(await page.locator('[data-clr="rates"] tr').count(), 2);
        await page.locator('[data-clr="effective"]').fill(localTime(futureAt));
        await page.locator('[data-clr="rates"] tr').filter({ has: page.locator('[data-model][value="fictional-gpt"]') }).locator('[data-price]').fill('70000');
        await page.locator('[data-clr="note"]').fill('Fictional future book');
        await page.locator('[data-clr="ack"]').check();
        await page.screenshot({ path: path.join(directory, name + '-form.png'), fullPage: true });
        await page.locator('[data-clr="form"]').screenshot({ path: path.join(directory, name + '-form-detail.png') });
        await page.locator('[data-clr="save"]').click();
        await page.locator('[data-clr="pages"]').filter({ hasText: '3 份价表' }).waitFor();
        await page.locator('[data-clr-cancel]').click(); await page.locator('[data-clr-action="confirm-cancel"]').click();
        await page.locator('[data-clr="notice"]').filter({ hasText: '未生效价表已撤销' }).waitFor();
        assert.equal(store.rates.report().total, 3); assert(store.rates.report().items.some(row => row.cancelledAt));
        assert.equal(store.rates.resolve('s3', 'fictional-gpt', futureAt, store.policy().s3.billing).price, '60000');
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
        await page.locator('[data-clr="pages"]').filter({ hasText: '4 份价表' }).waitFor();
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
        await page.locator('[data-clr-copy]').click();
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
        console.log(name + ': second boundary, immutable amounts, zero, copy/view/cancel, lost reply/retry, pricing unlock, activation, pagination, reload and layout passed');
      } finally { await context.close(); await preview.stop(); }
    }
  } finally { await browser.close(); }
  console.log('Screenshots: ' + directory);
}

main().catch(error => { console.error(error); process.exitCode = 1; });

'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const { startPreview } = require('./conversation-logs-live-preview.cjs');

async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sub2api-settlements-browser-'));
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) });
  try {
    for (const [name, width, height, colorScheme] of [['desktop', 1440, 1000, 'light'], ['mobile', 390, 844, 'light'], ['narrow', 320, 740, 'light'], ['dark', 1440, 1000, 'dark']]) {
      const preview = await startPreview({ port: 0, pushTransport: {} });
      const context = await browser.newContext({ viewport: { width, height }, colorScheme });
      try {
        const store = preview.push.store, policy = store.policy(), cutoff = Date.parse('2026-11-29T20:00:00+08:00');
        store.configure({ ...policy, s3: { ...policy.s3, name: 'Fictional S3', billing: { enabled: true, rates: [{ model: 'fictional-gpt', price: '40000' }] } } });
        for (const [index, at] of [cutoff - 1, cutoff, cutoff + 1].entries()) store.billing.record({ id: 'preview-receipt-' + index, platformId: 's3',
          model: 'fictional-gpt', bytes: 10 ** 9, records: 10, deliveryId: 'preview-' + index, sha256: 'a'.repeat(64), at, logDate: '2026-11-25' });
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto('http://127.0.0.1:' + preview.port + '/preview');
        await page.locator('#cl-tab-push').click(); await page.locator('[data-clp-view="billing"]').click();
        await page.locator('[data-cls="platform"] option[value="s3"]').waitFor({ state: 'attached' });
        await page.locator('[data-cls="platform"]').selectOption('s3');
        await page.locator('[data-cls="cutoff"]').fill('2026-11-29T20:00');
        await page.locator('[data-cls="amount"]').fill('16.80');
        await page.locator('[data-cls="note"]').fill('<img src=x onerror=alert(1)> Fictional settlement');
        await page.locator('[data-cls="preview-button"]').click();
        await page.locator('[data-cls="preview"]').filter({ hasText: '40.00' }).waitFor();
        await page.screenshot({ path: path.join(directory, name + '-preview.png'), fullPage: true });
        await page.locator('[data-cls-action="confirm"]').click();
        await page.locator('[data-cls="notice"]').filter({ hasText: '结算已记录' }).waitFor();
        assert.equal(store.settlements.report().total, 1); assert.equal(store.settlements.report().summary.systemAmount, '40.000000');
        assert.equal(await page.locator('.cls-section img').count(), 0);
        await page.locator('[data-cls-edit]').first().click();
        assert(await page.locator('[data-cls="cutoff"]').isDisabled());
        await page.locator('[data-cls="amount"]').fill('20.00'); await page.locator('[data-cls="preview-button"]').click();
        await page.locator('[data-cls="notice"]').filter({ hasText: '实际结算金额已更正' }).waitFor();
        assert.equal(store.settlements.report().summary.actualAmount, '20.000000');
        assert.equal(store.settlements.report().items[0].version, 2);
        await page.locator('[data-cls="cutoff"]').fill('2026-11-30T20:00:17'); await page.locator('[data-cls="amount"]').fill('0');
        await page.locator('[data-cls="preview-button"]').click();
        await page.locator('[data-cls="preview"]').filter({ hasText: '80.00' }).waitFor();
        let dropReply = true;
        await page.route('**/billing/settlements', async route => {
          if (route.request().method() !== 'POST' || !dropReply) return route.continue();
          dropReply = false; await route.fetch(); await route.abort('failed');
        });
        await page.locator('[data-cls-action="confirm"]').click();
        await page.locator('[data-cls="notice"].amber').waitFor();
        assert.equal(store.settlements.report().total, 2, 'the first POST committed despite its lost reply');
        await page.locator('[data-cls-action="confirm"]').click();
        await page.locator('[data-cls="notice"]').filter({ hasText: '结算已记录' }).waitFor();
        assert.equal(store.settlements.report().total, 2); assert.equal(store.settlements.report().summary.systemAmount, '120.000000');
        assert.equal(store.settlements.report().items[0].endAt, Date.parse('2026-11-30T20:00:17+08:00'));
        assert.equal(store.settlements.report().summary.actualAmount, '20.000000'); assert.equal(store.settlements.report().summary.unsettledFiles, 0);
        await page.unroute('**/billing/settlements');
        await page.locator('[data-cls="stats"]').filter({ hasText: '120.00' }).waitFor();
        await page.reload(); await page.locator('#cl-tab-push').click(); await page.locator('[data-clp-view="billing"]').click();
        await page.locator('[data-cls="stats"]').filter({ hasText: '120.00' }).waitFor();
        assert.equal(await page.locator('[data-cls="rows"] tr').count(), 2);
        await page.locator('[data-cls="rows"]').scrollIntoViewIfNeeded();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ' page must not overflow');
        assert.equal(await page.locator('form form').count(), 0);
        await page.screenshot({ path: path.join(directory, name + '-settled.png'), fullPage: true });
        await page.locator('[data-cls-edit]').first().click();
        assert(await page.locator('[data-cls="amount"]').isEnabled(), 'editing from all platforms enables the amount');
        assert(await page.locator('[data-cls="note"]').isEnabled());
        assert(await page.locator('[data-cls="preview-button"]').isEnabled());
        assert(await page.locator('[data-cls="cutoff"]').isDisabled());
        await page.locator('[data-cls-action="cancel-edit"]').click();
        const scope = { platform: 's3', cutoff: '' };
        for (let index = 0; index < 18; index++) {
          scope.cutoff = `2026-11-30T20:00:${String(18 + index).padStart(2, '0')}+08:00`;
          const draft = store.settlements.preview(scope);
          store.settlements.create({ ...scope, requestId: crypto.randomUUID(), previewToken: draft.previewToken, actualAmount: '0' });
        }
        await page.locator('[data-cls-action="refresh"]').click();
        await page.locator('[data-cls="pages"]').filter({ hasText: '20 批' }).waitFor();
        await page.locator('[data-cls="cutoff"]').fill('2026-11-30T20:00:40');
        await page.locator('[data-cls="amount"]').fill('1.00');
        await page.locator('[data-cls="preview-button"]').click();
        await page.locator('[data-cls-action="confirm"]').click();
        await page.locator('[data-cls="pages"]').filter({ hasText: '21 批' }).waitFor();
        await page.locator('[data-cls="next"]:enabled').click();
        await page.locator('[data-cls="pages"]').filter({ hasText: '2 / 2' }).waitFor();
        await page.locator('[data-cls-edit]').click();
        await page.locator('[data-cls="amount"]').fill('21.00');
        await page.locator('[data-cls="preview-button"]').click();
        await page.locator('[data-cls="notice"]').filter({ hasText: '实际结算金额已更正' }).waitFor();
        await page.locator('[data-cls="prev"]:enabled').click();
        await page.locator('[data-cls="pages"]').filter({ hasText: '1 / 2' }).waitFor();
        assert.equal(store.settlements.report().summary.actualAmount, '22.000000');
        assert.deepEqual(errors, []); console.log(name + ': cutoff, preview, create, correction, zero amount, lost reply/retry, reload, pagination after writes and layout passed');
      } finally { await context.close(); await preview.stop(); }
    }
  } finally { await browser.close(); }
  console.log('Screenshots: ' + directory);
}

main().catch(error => { console.error(error); process.exitCode = 1; });

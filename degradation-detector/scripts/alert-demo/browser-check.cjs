'use strict';

const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const { createPreview } = require('./preview.cjs');

async function checkLayout(page) {
  const result = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth > innerWidth + 1,
    visibleOffscreen: [...document.querySelectorAll('button, input, select, table')]
      .filter(node => node.getBoundingClientRect().width && !node.closest('[hidden]'))
      .filter(node => node.getBoundingClientRect().right > innerWidth + 1 || node.getBoundingClientRect().left < -1)
      .map(node => node.tagName)
  }));
  assert.equal(result.overflow, false);
  assert.deepEqual(result.visibleOffscreen, []);
}

async function main() {
  const preview = await createPreview(0);
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) });
  try {
    for (const [name, viewport] of [['desktop', { width: 1440, height: 1000 }], ['mobile', { width: 390, height: 844 }], ['narrow', { width: 320, height: 740 }]]) {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      const errors = [];
      const external = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', route => {
        if (new URL(route.request().url()).hostname !== '127.0.0.1') { external.push(route.request().url()); return route.abort(); }
        return route.continue();
      });
      await page.goto(`${preview.url}/index.html`);
      await page.waitForSelector('.stat-card');
      assert.equal(await page.locator('.preview-label').innerText().then(text => text.includes('交互 Demo')), true);
      await checkLayout(page);

      await page.locator('[data-tab=groups]').click();
      await page.locator('[data-action=edit-group][data-group-id=openai-main]').click();
      await page.waitForSelector('#group-dialog[open]');
      const groupForm = page.locator('#group-form');
      await groupForm.locator('[name=enabled]').uncheck();
      await groupForm.locator('button[type=submit]').click();
      assert.equal(await page.locator('[data-group-toggle=openai-main]').isChecked(), false);

      await page.locator('[data-tab=channels]').click();
      await page.waitForSelector('[data-period-row]');
      await page.locator('[data-period-row="0"] [data-period-field=end]').fill('09:00');
      await page.waitForSelector('.validation-error');
      await page.locator('[data-period-row="0"] [data-period-field=end]').fill('08:00');
      await page.locator('[data-action=add-period]').click();
      await page.locator('[data-period-row="3"] [data-period-field=start]').fill('18:00');
      await page.locator('[data-period-row="3"] [data-period-field=end]').fill('20:00');
      await page.locator('[data-period-row="3"] [data-period-field=level]').selectOption('critical');
      await page.locator('[data-action=clock]').fill('19:00');
      assert.equal(await page.locator('.effective-level .level-badge').innerText(), '重要警告');

      await page.locator('[data-tab=simulate]').click();
      await page.locator('#sim-group').selectOption('fingerpoint-lab');
      await page.locator('#sim-type').selectOption('fingerprint');
      await page.locator('#sim-outcome').selectOption('fail');
      await page.locator('[data-action=run-simulation]').click();
      await page.waitForSelector('.json-box');
      assert.match(await page.locator('.json-box').innerText(), /"status": "delivered"/);
      await page.locator('[data-action=run-simulation]').click();
      assert.match(await page.locator('.json-box').innerText(), /"status": "deduped"/);
      await checkLayout(page);
      assert.deepEqual(errors, []);
      assert.deepEqual(external, []);
      console.log(`${name}: overview, group editing, schedule validation, simulation and layout passed`);
      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => preview.server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

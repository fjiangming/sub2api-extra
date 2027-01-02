'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const { startPreview } = require('./documents-preview.cjs');

async function checkLayout(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'No page overflow');
}

async function checkMasthead(page) {
  const controls = await page.evaluate(() => {
    const header = document.querySelector('.site-header').getBoundingClientRect();
    return [...document.querySelectorAll('#open-menu, .site-header .brand, #open-search, #theme-toggle, .site-header .console-btn')]
      .map(node => ({ name: node.id || node.className, box: node.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && box.height > 0)
      .map(({ name, box }) => ({ name, left: box.left, right: box.right,
        contained: box.top >= header.top - 1 && box.bottom <= header.bottom + 1 && box.left >= 0 && box.right <= innerWidth }));
  });
  for (let index = 0; index < controls.length; index++) {
    assert.ok(controls[index].contained, JSON.stringify(controls[index]));
    if (index) assert.ok(controls[index].left >= controls[index - 1].right - 0.5, 'Header controls do not overlap');
  }
}

async function isDarkBackground(page) {
  return page.evaluate(() => {
    const rgb = getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number);
    return (rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114) < 60;
  });
}

async function main() {
  const directory = process.env.DOCUMENTS_QA_DIR || path.join(os.tmpdir(), 'sub2api-documents-qa');
  fs.mkdirSync(directory, { recursive: true });
  const preview = await startPreview();
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ?
      { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}) });
    for (const [name, viewport, colorScheme] of [
      ['desktop', { width: 1440, height: 1000 }, 'light'],
      ['mobile', { width: 390, height: 844 }, 'light'],
      ['narrow', { width: 320, height: 740 }, 'light'],
      ['dark', { width: 1440, height: 1000 }, 'dark']
    ]) {
      const context = await browser.newContext({ viewport, colorScheme });
      try {
        await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: preview.base });
        const page = await context.newPage();
        const errors = [], external = [], failed = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
        page.on('response', response => { if (response.status() >= 400) failed.push(response.url()); });
        await page.route('**/*', route => {
          if (new URL(route.request().url()).origin !== preview.base) {
            external.push(route.request().url());
            return route.abort();
          }
          return route.continue();
        });
        await page.goto(`${preview.base}/documents/`);
        await page.waitForSelector('.document-link svg');
        assert.equal(await page.title(), 'YunHop 文档中心');
        assert.equal(await isDarkBackground(page), colorScheme === 'dark');
        await checkLayout(page);
        await page.screenshot({ path: path.join(directory, `${name}-catalog.png`) });
        await page.locator('.document-link').click();
        await page.waitForSelector('html.enhanced');
        assert.equal(new URL(page.url()).pathname, '/documents/yunhop-guide/');
        assert.equal(await isDarkBackground(page), colorScheme === 'dark');
        await checkLayout(page);
        await checkMasthead(page);
        await page.screenshot({ path: path.join(directory, `${name}-handbook.png`) });

        // Theme toggle round-trip
        await page.locator('#theme-toggle').click();
        assert.equal(await isDarkBackground(page), colorScheme !== 'dark');
        await page.locator('#theme-toggle').click();
        assert.equal(await isDarkBackground(page), colorScheme === 'dark');

        // Copy button instant checkmark feedback & clipboard
        const copyBase = page.locator('[data-copy="base-address"]');
        await copyBase.click();
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'https://yunhop.cc');
        assert.equal(await copyBase.evaluate(node => node.classList.contains('is-copied')), true);
        assert.match(await page.locator('#notice').innerText(), /已复制/);

        // 3-step wizard navigation (bidirectional with left sidebar on desktop) + client tabs
        if (viewport.width > 1040) {
          await page.locator('#sidebar-toc a[href="#client"]').click();
        } else {
          await page.locator('#step-tab-client').click();
        }
        assert.equal(await page.locator('#client').isVisible(), true);
        await checkLayout(page);
        const tabs = page.locator('#client-tabs [role=tab]');
        await tabs.nth(1).click();
        assert.equal(await tabs.nth(1).getAttribute('aria-selected'), 'true');
        await tabs.nth(1).press('Home');
        assert.equal(await tabs.first().getAttribute('aria-selected'), 'true');

        // Wizard expand-all mode round-trip
        await page.locator('#mode-all').click();
        assert.equal(await page.locator('#key').isVisible(), true);
        assert.equal(await page.locator('#verify').isVisible(), true);
        await page.locator('#mode-wizard').click();

        // CC Switch wide banner lightbox & sub-tabs
        await page.locator('#cc-switch a[data-lightbox]').click();
        assert.equal(await page.locator('#lightbox-dialog').evaluate(node => node.open), true);
        assert.equal(await page.locator('#lightbox-stage img').evaluate(async node => {
          await node.decode();
          return node.naturalWidth > 0;
        }), true);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#lightbox-dialog').evaluate(node => node.open), false);
        await page.locator('#lightbox-stage img').waitFor({ state: 'detached' });
        await page.locator('#tab-cc-help').click();
        assert.equal(await page.locator('#cc-help').isVisible(), true);

        // Master-detail software workbench + Command Palette search reveal
        await page.locator('#tab-app-codex-desktop').click();
        assert.equal(await page.locator('#app-codex-desktop').isVisible(), true);
        await page.locator('#tab-app-claude-desktop').click();
        assert.equal(await page.locator('#app-claude-desktop').isVisible(), true);
        await page.locator('#tab-app-cherry').click();
        assert.equal(await page.locator('#cherry').isVisible(), true);
        await page.locator('#tab-app-chatbox').click();
        assert.equal(await page.locator('#chatbox').isVisible(), true);
        await page.locator('#tab-app-cursor').click();
        assert.equal(await page.locator('#app-cursor').isVisible(), true);
        await page.locator('#open-search').click();
        await page.locator('#query').fill('Codex');
        await page.waitForSelector('#search-results a[href="#app-codex"]');
        await page.locator('#query').press('ArrowDown');
        await page.locator('#query').press('ArrowUp');
        await page.screenshot({ path: path.join(directory, `${name}-search.png`) });
        await page.locator('#search-results a[href="#app-codex"]').click();
        assert.equal(await page.locator('#search-dialog').evaluate(node => node.open), false);
        assert.equal(await page.locator('#app-codex').isVisible(), true);
        await checkLayout(page);
        await page.screenshot({ path: path.join(directory, `${name}-software.png`) });

        // API dual-tab terminal, Infinite Canvas card & FAQ filter
        await page.locator('#tab-ps').click();
        assert.equal(await page.locator('#panel-ps').isVisible(), true);
        assert.equal(await page.locator('#term-copy').getAttribute('data-copy'), 'ps-sample');

        await page.locator('#open-search').click();
        await page.locator('#query').fill('无限画布');
        await page.waitForSelector('#search-results a[href="#infinite-canvas"]');
        await page.locator('#search-results a[href="#infinite-canvas"]').click();
        assert.equal(await page.locator('#infinite-canvas').isVisible(), true);
        const copyCanvasBase = page.locator('[data-copy="canvas-base-address"]');
        await copyCanvasBase.click();
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'https://yunhop.cc');
        assert.equal(await copyCanvasBase.evaluate(node => node.classList.contains('is-copied')), true);
        await checkLayout(page);
        await page.screenshot({ path: path.join(directory, `${name}-canvas.png`) });

        await page.locator('[data-faq-filter="err-404"]').click();
        assert.equal(await page.locator('#err-404').isVisible(), true);
        assert.equal(await page.locator('#err-401').isVisible(), false);
        await page.locator('[data-faq-filter="all"]').click();
        assert.equal(await page.locator('#err-401').isVisible(), true);

        if (viewport.width <= 1040) {
          await page.locator('#open-menu').click();
          assert.equal(await page.locator('#menu-dialog').evaluate(node => node.open), true);
          await page.screenshot({ path: path.join(directory, `${name}-menu.png`) });
          await page.locator('#menu-dialog a[href="#ai-guide"]').click();
          assert.equal(await page.locator('#menu-dialog').evaluate(node => node.open), false);
          assert.equal(new URL(page.url()).hash, '#ai-guide');
        }

        const links = await page.evaluate(() => [...new Set([...document.querySelectorAll('[src], [href]')]
          .map(node => node.getAttribute('src') || node.getAttribute('href'))
          .filter(value => value && !value.startsWith('#'))
          .map(value => new URL(value, location.href))
          .filter(url => url.origin === location.origin)
          .map(url => { url.hash = ''; return url.href; }))]);
        for (const url of links) assert.equal((await fetch(url)).status, 200, url);

        // Verify all visible images + DeepSeek Harness panel screenshot decode cleanly
        await page.locator('#tab-app-deepseek-harness').click();
        for (const image of await page.locator('img').all()) {
          await image.scrollIntoViewIfNeeded();
          await image.evaluate(node => node.decode());
          assert.equal(await image.evaluate(node => node.naturalWidth > 0), true);
        }
        await checkLayout(page);
        await page.locator('.crumb a').click();
        await page.waitForSelector('.document-link');
        assert.equal(new URL(page.url()).pathname, '/documents/');
        assert.deepEqual(errors, [], name);
        assert.deepEqual(external, [], 'Documentation makes no external or model requests');
        assert.deepEqual(failed, [], name);
        console.log(`${name}: catalog, handbook, theme, wizard, tabs, cc-switch, lightbox, software, terminal, faq, search, clipboard, images, links and CSP passed`);
      } finally { await context.close(); }
    }
    console.log(`Screenshots: ${directory}`);
  } finally {
    if (browser) await browser.close();
    await preview.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

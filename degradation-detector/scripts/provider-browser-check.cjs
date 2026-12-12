'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createPreview } = require('./provider-preview.cjs');
const { PELICAN_PROMPT } = require('../src/provider-config');
let playwright;
try { playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright'); }
catch { playwright = require(path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')); }

async function main() {
  let preview = await createPreview(0);
  const menuServer = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html><body style="margin:0"><iframe id="detector" src="${preview.baseUrl}/results?demo=readonly&amp;test=pelican&amp;platform=anthropic" style="width:100%;height:900px;border:0" title="检测结果"></iframe></body></html>`);
  });
  await new Promise(resolve => menuServer.listen(0, '127.0.0.1', resolve));
  const menuUrl = `http://127.0.0.1:${menuServer.address().port}`;
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sub2api-provider-browser-'));
  const errors = [], external = [];
  const watch = page => {
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (/^https?:/.test(request.url()) && ![preview.baseUrl, menuUrl].some(base => request.url().startsWith(base + '/'))) external.push(request.url()); });
  };
  const fit = async page => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page must fit viewport');
  const platformZones = async (page, expected) => {
    const selected = new URL(page.url()).searchParams.get('platform');
    if (!expected.length) {
      assert.equal(await page.locator('.p-card,.p-work-row,.p-table tbody tr').count(), 0);
      return;
    }
    const zone = expected.find(([id]) => id === selected);
    assert(zone, `the selected model platform ${selected} must be represented`);
    const [, title, ids] = zone;
    const current = await page.locator('.p-card,.p-work-row,.p-table tbody tr').evaluateAll(items => items.map(item => {
      const heading = item.querySelector('h3,strong')?.textContent.trim() || item.querySelector('td strong')?.textContent.trim();
      return heading;
    }));
    const labels = { openai: 'ChatGPT', anthropic: 'Claude', gemini: 'Gemini' };
    assert.equal(title, labels[selected] || selected);
    assert.equal(current.length, ids.length, `${selected} should show only its own groups`);
  };
  const testColumns = async (page, platform, expected) => {
    const tab = page.locator(`[data-ai-platform="${platform}"]`);
    if (await tab.count() && await tab.getAttribute('aria-selected') !== 'true') await tab.click();
    await page.waitForFunction(({ platform, expected }) => {
      const table = document.querySelector('.p-table');
      const active = new URL(location.href).searchParams.get('platform');
      if (active !== platform) return false;
      return table && JSON.stringify([...table.querySelectorAll('thead [data-test-option]')].map(cell => cell.dataset.testOption)) === JSON.stringify(expected);
    }, { platform, expected });
    const table = page.locator('.p-table');
    assert.equal(await table.locator('thead th').count(), expected.length + 3);
    assert(await table.locator('tbody tr').evaluateAll((rows, count) => rows.every(row => row.cells.length === count), expected.length + 3), 'each row must align with the visible headers');
    return table;
  };
  const shot = (page, name) => page.screenshot({ path: path.join(directory, `${name}.png`), fullPage: true });
  const stableArtworkPolling = async (page, channel, layout) => {
    const track = page.locator('.p-work-track').first();
    const first = track.locator('.p-work-card').first();
    const id = Number(await first.locator('[data-run]').getAttribute('data-run'));
    const groupId = await first.locator('[data-run]').getAttribute('data-group');
    const row = page.locator(`.p-work-row[data-group-id="${groupId}"]`);
    const node = await first.elementHandle();
    const frameNode = await first.locator('iframe').elementHandle();
    const frame = await frameNode.contentFrame();
    await track.scrollIntoViewIfNeeded();
    await frame.locator('svg').waitFor();
    await frame.evaluate(() => { window.pollingPreviewMarker = 'preserved-document'; });
    let reloads = 0;
    const countReload = request => { if (new URL(request.url()).pathname === `/api/provider-results/${id}/preview`) reloads++; };
    page.on('request', countReload);
    const poster = await first.locator('.p-work-poster').elementHandle();
    assert(await poster.evaluate(canvas => {
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - 49) < 10 && Math.abs(data[i + 1] - 149) < 10 && Math.abs(data[i + 2] - 120) < 10 && data[i + 3] > 200) return true;
      }
      return false;
    }), 'scroll poster must contain the green illustration from the loaded work');
    for (let pass = 0; pass < 2; pass++) {
      await track.evaluate(element => { element.scrollLeft = element.scrollWidth; });
      await track.locator('iframe').last().contentFrame().locator('svg').waitFor();
      await page.waitForFunction(canvas => canvas.classList.contains('p-work-offscreen'), poster);
      assert(await track.evaluate(element => new Promise(resolve => {
        element.addEventListener('scroll', () => resolve(getComputedStyle(element.querySelector('.p-work-poster')).opacity === '1'), { once: true });
        element.scrollLeft = 0;
      })), 'the cached painting must cover the first frame when scrolling back');
      await page.waitForFunction(canvas => getComputedStyle(canvas).opacity === '0', poster);
      assert.equal(await frame.evaluate(() => window.pollingPreviewMarker), 'preserved-document');
      assert.equal(reloads, 0, 'scrolling away and back must not request the visited work again');
    }
    await track.evaluate(element => { element.scrollLeft = 280; });
    const left = await track.evaluate(element => element.scrollLeft);
    const refreshWall = async (automatic = false) => {
      const completed = page.evaluate(() => new Promise(resolve => {
        const observer = new MutationObserver(() => { observer.disconnect(); resolve(); });
        observer.observe(document.getElementById('page-meta'), { childList: true });
      }));
      if (!automatic) await page.locator('#refresh-button').click();
      await completed;
      assert(await node.evaluate(element => element.isConnected), `${channel} must retain existing artwork nodes`);
      assert(await frameNode.evaluate(element => element.isConnected), `${channel} must retain existing preview frames`);
      assert(await poster.evaluate(element => element.isConnected), `${channel} must retain its painted scroll poster`);
      assert.equal(await frame.evaluate(() => window.pollingPreviewMarker), 'preserved-document', `${channel} preview document must keep its state`);
      assert.equal(await track.evaluate(element => element.scrollLeft), left, `${channel} must keep the horizontal scroll position`);
      assert.equal(reloads, 0, `${channel} must not request an unchanged preview again`);
    };
    let multiplier = 1.5, groupName;
    const resultsUrl = `**/api/provider-results?channel=${channel}`;
    const groupMetadata = async route => {
      const response = await route.fetch(), data = await response.json();
      for (const group of data.groups) if (group.id === groupId) {
        group.rate_multiplier = multiplier;
        if (groupName) group.name = groupName;
      }
      await route.fulfill({ response, json: data });
    };
    await page.route(resultsUrl, groupMetadata);
    try {
      await refreshWall();
      assert.equal(await row.locator('.p-work-multiplier').innerText(), '× 1.5');
      await refreshWall(true);
      groupName = 'GPT｜不降智｜官Key｜超长分组名称用于检查窄屏换行';
      for (multiplier of [0, null, undefined, 2.75]) {
        await refreshWall();
        assert.equal(await row.locator('.p-work-multiplier').innerText(), multiplier == null ? '倍率未取得' : `× ${multiplier}`);
        assert.equal(await row.locator('h3').innerText(), groupName);
        assert(await row.locator('header').evaluate(header => {
          const title = header.querySelector('.p-work-title'), tools = header.querySelector('.p-work-row-tools');
          return title.scrollWidth <= title.clientWidth && title.getBoundingClientRect().right <= tools.getBoundingClientRect().left;
        }), `${channel} group name and multiplier must fit without overlapping the history control`);
        await fit(page);
      }
      await shot(page, `${layout}-${channel}-multiplier-long-name`);
      await page.unroute(resultsUrl, groupMetadata);
      await refreshWall();
      const store = preview.runtime.providerStore;
      const original = store.run(id);
      const response = JSON.parse(original.response_json);
      store.response(id, { ...response, assessment: { quality: 'normal', label: '更新后的判定' } });
      await refreshWall();
      assert.match(await node.innerText(), /更新后的判定/);
      const added = store.create(store.group(original.group_id, channel), 'demo');
      await store.saveArtwork(added.id, await store.readArtwork(original));
      store.response(added.id, response); store.finish(added.id, 'completed');
      await store.trimArtworkRetention(original.group_id, channel, original.platform);
      await refreshWall();
      assert.equal(Number(await track.locator('[data-run]').first().getAttribute('data-run')), added.id, 'new artwork must appear first');
      assert.equal(await track.locator('.p-work-card').count(), 20);
      const removed = store.artworkHistory(original.group_id, channel).at(-1).id;
      store.deleteHistory(original.group_id, channel, [removed]);
      await refreshWall();
      assert.equal(await track.locator(`[data-run="${removed}"]`).count(), 0, 'retired artwork must disappear');
      assert.equal(await track.locator('.p-work-card').count(), 19);
      await track.evaluate(element => { element.scrollLeft = 0; });
    } finally { await page.unroute(resultsUrl, groupMetadata); page.off('request', countReload); }
  };
  const mixedArtworkPoster = async page => {
    const store = preview.runtime.providerStore;
    const run = store.create(store.group('8', 'creative'), 'demo');
    const source = `<!doctype html><style>
      html,body { margin:0 } main { display:grid; width:258px; height:480px; grid-template-rows:repeat(3, 1fr) }
      canvas,img { width:100%; height:100%; min-height:0 } aside { background:#3463ab }
      </style><main><canvas></canvas><aside></aside><img></main><script>
      const canvas = document.querySelector('canvas'), ctx = canvas.getContext('2d');
      ctx.fillStyle = '#dd3066'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2" fill="#178256"/></svg>';
      document.querySelector('img').src = URL.createObjectURL(new Blob([svg], { type:'image/svg+xml' }));
      </script>`;
    await store.saveArtwork(run.id, source);
    store.finish(run.id, 'completed');
    try {
      await page.goto(`${preview.baseUrl}/results?demo=readonly&test=creative`);
      const poster = await page.locator(`[data-work-id="${run.id}"] .p-work-poster`).elementHandle();
      const colors = await poster.evaluate(canvas => [0.15, 0.5, 0.85].map(y =>
        [...canvas.getContext('2d').getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height * y), 1, 1).data]));
      assert.deepEqual(colors, [[221, 48, 102, 255], [52, 99, 171, 255], [23, 130, 86, 255]],
        'a fitted tall poster must include the canvas, CSS background and bottom image');
      store.deleteHistory('8', 'creative', [run.id]);
      await page.locator('#refresh-button').click();
      await page.waitForFunction(canvas => !canvas.isConnected, poster);
    } finally { if (store.run(run.id)) store.deleteHistory('8', 'creative', [run.id]); }
  };
  const creativeVerdictAndFailure = async (page, layout) => {
    const store = preview.runtime.providerStore;
    const original = store.run(store.history('8', 'creative')[0].id);
    const response = JSON.parse(original.response_json);
    const track = page.locator('.p-work-track').first();
    const frameNode = await track.locator('iframe').first().elementHandle();
    const refresh = async () => {
      const loaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/provider-results' && new URL(response.url()).searchParams.get('channel') === 'creative');
      await page.locator('#refresh-button').click(); await loaded;
    };
    let failed;
    const emptyHistory = async route => {
      const upstream = await route.fetch(), data = await upstream.json();
      data.groups.find(group => group.id === '8').history = [];
      await route.fulfill({ response: upstream, json: data });
    };
    try {
      store.response(original.id, { ...response, assessment: { quality: 'normal', label: '参考', reason: '分类器基于 gpt-6-astra 训练，其他模型结果仅供参考' } });
      store.db.prepare('UPDATE degradation_provider_runs SET status=?,conclusion=? WHERE id=?').run('completed', 'unknown', original.id);
      await refresh();
      await page.locator('.p-work-card .p-pill.reference').first().waitFor();
      assert.equal(await track.locator('.p-work-heading strong').first().innerText(), '正常');
      assert.equal(await track.locator('.p-pill').first().innerText(), '仅供参考');
      assert(await frameNode.evaluate(element => element.isConnected), 'historical reference display must preserve the existing preview');
      await page.locator('#p-status').selectOption('reference');
      assert.equal(await page.locator('.p-work-row').count(), 1);
      await page.locator('.p-work-preview').first().click();
      await page.locator('.p-detail-metrics').waitFor();
      assert.match(await page.locator('.p-detail-metrics').innerText(), /正常（参考）/);
      await fittedPreview(page); await shot(page, `${layout}-creative-reference-detail`);
      await page.locator('[data-history-close]').click();
      await page.locator('[data-channel="candy"]').click(); await page.locator('.p-card').first().waitFor();
      assert.equal(await page.locator('#p-status').inputValue(), '', 'changing modes clears a reference-only filter');
      assert.equal(await page.locator('#p-status [value="reference"]').isDisabled(), true);
      await page.locator('[data-channel="creative"]').click(); await page.locator('.p-work-card .p-pill.reference').first().waitFor();
      await page.locator('#p-status').selectOption('unknown');
      assert.equal(await page.locator('.p-work-row').count(), 0, 'reference must be distinct from an unknown verdict');
      await page.locator('#p-status').selectOption('');
      store.response(original.id, response);
      store.db.prepare('UPDATE degradation_provider_runs SET status=?,conclusion=? WHERE id=?').run(original.status, original.conclusion, original.id);
      failed = store.create(store.group('8', 'creative'), 'demo');
      store.response(failed.id, { status: 'failed', method: 'remote_creative',
        generation_attempts: [{ number: 1, kind: 'initial', state: 'failed' }, { number: 2, kind: 'recovery', state: 'failed' }],
        diagnostic: { stage: 'poll', provider_message: '检测请求超时，请重新检测' } });
      store.finish(failed.id, 'error', '满血 AI 生成超时，未取得作品；已自动补测 1 次；可稍后重新检测', 'PROVIDER_REMOTE_TIMEOUT');
      await refresh();
      await page.locator('.p-work-status:not([hidden])').waitFor();
      assert.match(await page.locator('.p-work-status').innerText(), /生成超时/);
      assert.equal(await track.locator('.p-work-card').count(), 19, 'a failed attempt must not hide retained artworks');
      await page.route('**/api/provider-results?channel=creative', emptyHistory);
      await refresh(); await page.waitForFunction(() => !document.querySelector('.p-work-card'));
      assert.match(await page.locator('.p-work-row').innerText(), /生成超时/);
      assert.equal(await page.locator('.p-empty-row').count(), 1);
      assert.equal(await page.locator('.p-work-row header .icon-button svg').count(), 1);
      await fit(page); await shot(page, `${layout}-creative-empty-timeout`);
      await page.locator('.p-work-status button').click();
      await page.locator('.p-generation-recovery').waitFor();
      assert.match(await page.locator('.p-history-detail').innerText(), /生成超时/);
      assert.match(await page.locator('.p-generation-recovery').innerText(), /自动补测 1 次/);
      assert.equal(await page.locator('.p-history-detail summary').filter({ hasText: '检测诊断' }).count(), 0);
      await page.locator('[data-history-close]').click();
    } finally {
      await page.unroute('**/api/provider-results?channel=creative', emptyHistory);
      store.response(original.id, response);
      store.db.prepare('UPDATE degradation_provider_runs SET status=?,conclusion=? WHERE id=?').run(original.status, original.conclusion, original.id);
      if (failed) store.deleteHistory('8', 'creative', [failed.id]);
      await page.locator('#p-status').selectOption('');
      await refresh(); await page.locator('.p-work-card').first().waitFor();
    }
  };
  const fittedPreview = async (page, selector = 'svg') => {
    const frame = await (await page.locator('.p-artwork').elementHandle()).contentFrame();
    await frame.waitForFunction(selector => {
      const root = document.documentElement, scene = document.querySelector(selector);
      if (!scene || getComputedStyle(root).transform === 'none') return false;
      const rect = scene.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.left >= -1 && rect.top >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1;
    }, selector);
    assert.equal(await frame.locator('html').evaluate(element => getComputedStyle(element).overflow), 'hidden');
    assert.equal(await page.locator('.p-history-detail').evaluate(element => getComputedStyle(element).scrollbarWidth), 'none');
    assert.equal(await page.locator('.p-artwork').getAttribute('scrolling'), 'no');
    const box = await page.locator('.p-history').boundingBox(), viewport = page.viewportSize();
    const mobile = viewport.width <= 650, sideGap = mobile ? 8 : 16, verticalGap = mobile ? 8 : 20;
    assert(box.width <= 1080 && box.height <= viewport.height - verticalGap * 2 + 1, 'history must use the original width and viewport height limits');
    assert(box.x >= sideGap - 1 && viewport.width - box.x - box.width >= sideGap - 1, 'history must leave space on both sides');
    assert(box.y >= verticalGap - 1 && viewport.height - box.y - box.height >= verticalGap - 1,
      `history must retain the original viewport margins: ${JSON.stringify({ box, viewport })}`);
    const body = await page.locator('.p-history-body').boundingBox();
    assert(body.height <= Math.min(mobile ? Infinity : 680, viewport.height - (mobile ? 120 : 136)) + 1, 'history body must retain its original height');
    const stage = await page.locator('.p-artwork').boundingBox();
    assert.equal(stage.height, 320, 'artwork must retain the original 320px preview height');
    const order = await page.locator('.p-history-detail').evaluate(element =>
      Boolean(element.querySelector('.p-card-head').compareDocumentPosition(element.querySelector('#p-artwork-target')) & Node.DOCUMENT_POSITION_FOLLOWING));
    assert(order, 'result details must precede the artwork as in the original layout');
    await page.locator('.p-artwork').scrollIntoViewIfNeeded();
    return frame;
  };
  const save = async page => {
    const response = page.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/provider-config' && response.request().method() === 'PUT');
    await page.locator('#pc-save').click(); const result = await response;
    assert.equal(result.status(), 200, await result.text());
    await page.waitForFunction(() => document.getElementById('pc-save-label').textContent === '保存三方配置');
    return result.json();
  };
  const scope = (data, provider, id) => data.provider_platforms.find(value => value.provider === provider && value.id === id);
  const run = async (page, provider, platform, group = '8', channel = provider === 'manxue' ? 'candy' : 'testllm') => {
    const url = group ? `/api/admin/provider/groups/${group}/${channel}/runs` : `/api/admin/provider-platforms/${provider}/${platform}/runs`;
    const response = page.waitForResponse(response => new URL(response.url()).pathname === url && response.request().method() === 'POST');
    await page.locator(group ? `[data-pc-run="${group}"][data-pc-channel="${channel}"]` : '[data-pc-batch]').click();
    const result = await response; assert.equal(result.status(), 202, await result.text());
    const data = await result.json();
    await page.waitForFunction(() => document.getElementById('pc-save') && !document.getElementById('pc-save').disabled);
    return group ? [data.run] : data.runs;
  };
  let browser;
  try {
    browser = await playwright.chromium.launch({ headless: true, ignoreDefaultArgs: ['--hide-scrollbars'], executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
    for (const layout of [{ name: 'desktop', width: 1440, dark: false }, { name: 'mobile', width: 390, dark: false }, { name: 'narrow', width: 320, dark: false }, { name: 'dark', width: 1440, dark: true }]) {
      if (layout.name !== 'desktop') { await preview.close(); preview = await createPreview(0); }
      const options = { viewport: { width: layout.width, height: 900 }, colorScheme: layout.dark ? 'dark' : 'light', locale: 'zh-CN', hasTouch: layout.width < 650 };
      const reader = await browser.newContext(options); const page = await reader.newPage(); watch(page);
      if (layout.name === 'desktop') await mixedArtworkPoster(page);
      await page.goto(`${preview.baseUrl}/results?demo=readonly&test=candy`); await page.locator('.p-card').first().waitFor();
      assert.equal(await page.locator('.p-card').count(), 1); assert.equal(await page.locator('.p-card').first().locator('.p-bar').count(), 24);
      assert.equal(await page.locator('#p-ai-platforms[hidden]').count(), 0);
      const cardZones = [['openai', 'ChatGPT', ['8']], ['anthropic', 'Claude', ['2']], ['gemini', 'Gemini', ['40']]];
      await platformZones(page, cardZones);
      assert.equal(await page.locator('.p-bar.passed').first().evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(53, 184, 135)');
      await fit(page); await shot(page, `${layout.name}-candy`);
      await page.locator('[data-channel="creative"]').click();
      await page.locator('.p-work-row button[data-group="8"]').last().waitFor();
      assert.equal(await page.locator('.p-work-row').count(), 1);
      assert.equal(await page.locator('.p-work-card').count(), 20);
      assert.match(await page.locator('.p-work-row h3').innerText(), /GPT/);
      assert.match(await page.locator('.p-work-meta').first().innerText(), /思考强度/);
      const works = page.locator('.p-work-track').first();
      assert(await works.evaluate(element => element.scrollWidth > element.clientWidth), 'artworks must use a horizontal scrolling track');
      await stableArtworkPolling(page, 'creative', layout.name);
      await creativeVerdictAndFailure(page, layout.name);
      const box = await works.boundingBox();
      if (options.hasTouch) {
        const client = await reader.newCDPSession(page);
        const x = Math.round(box.x + box.width - 30), y = Math.round(box.y + 50);
        await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let distance = 30; distance <= 180; distance += 30) {
          await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - distance, y }] });
        }
        await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await client.detach();
      } else {
        await page.mouse.move(box.x + 35, box.y + box.height - 5);
        await page.mouse.down();
        await page.mouse.move(box.x + 110, box.y + box.height - 5, { steps: 4 });
        await page.mouse.up();
      }
      await page.waitForFunction(() => document.querySelector('.p-work-track').scrollLeft > 0);
      await works.evaluate(element => element.scrollTo({ left: 0, behavior: 'instant' }));
      await page.locator('.p-work-row button[data-group="8"]').last().click();
      await page.frameLocator('.p-artwork').locator('svg').waitFor();
      assert.match(await page.locator('.p-artwork').getAttribute('title'), /自由创作/);
      await page.locator('[data-history-close]').click();
      await page.locator('[data-channel="candy"]').click(); await page.locator('.p-card').first().waitFor();
      const multipleGroups = async route => {
        const response = await route.fetch(), data = await response.json();
        data.groups.splice(2, 0, { ...data.groups[0], id: 'preview-second-gpt', name: 'GPT｜备用分组' });
        await route.fulfill({ response, json: data });
      };
      await page.route('**/api/provider-results?channel=candy', multipleGroups);
      await page.locator('#refresh-button').click(); await page.waitForFunction(() => document.querySelectorAll('.p-card').length === 2);
      await platformZones(page, [['openai', 'ChatGPT', ['8', 'preview-second-gpt']], ...cardZones.slice(1)]);
      await fit(page); await shot(page, `${layout.name}-candy-multiple`);
      await page.unroute('**/api/provider-results?channel=candy', multipleGroups);
      await page.locator('#refresh-button').click(); await page.waitForFunction(() => document.querySelectorAll('.p-card').length === 1);
      await page.locator('#p-search').fill('官Key'); assert.equal(await page.locator('.p-card').count(), 1); await platformZones(page, cardZones.slice(0, 1)); await page.locator('#p-search').fill('');
      await page.locator('[data-ai-platform="anthropic"]').click(); await platformZones(page, cardZones.slice(1, 2));
      await page.locator('[data-ai-platform="openai"]').click();
      await page.locator('#p-status').selectOption('failed'); assert.equal(await page.locator('.p-card').count(), 0); await platformZones(page, []); await page.locator('#p-status').selectOption('');
      await page.locator('[data-channel="pelican"]').click(); await page.locator('.p-work-row button[data-group="8"]').last().waitFor();
      await stableArtworkPolling(page, 'pelican', layout.name);
      await platformZones(page, cardZones); await shot(page, `${layout.name}-pelican`);
      await page.locator('.p-work-row button[data-group="8"]').last().click();
      await page.frameLocator('.p-artwork').locator('svg').waitFor();
      assert.equal(await page.locator('.p-artwork').getAttribute('sandbox'), 'allow-scripts');
      await fittedPreview(page); await shot(page, `${layout.name}-pelican-preview-full`);
      await page.locator('.p-history-detail').focus(); await page.keyboard.press('End');
      await page.waitForFunction(() => document.querySelector('.p-history-detail').scrollTop > 0);
      await page.keyboard.press('Home'); await page.waitForFunction(() => document.querySelector('.p-history-detail').scrollTop === 0);
      const fitStore = preview.runtime.providerStore, fitRun = fitStore.run(fitStore.history('8', 'pelican')[0].id);
      const fitOriginal = JSON.parse(fitRun.response_json);
      const fitArtwork = await fitStore.readArtwork(fitRun);
      const fitPath = fitRun.artifact_path;
      await page.locator(`.p-history-list [data-run-id="${fitRun.id}"]`).click();
      const tallArtwork = '<!doctype html><html><head><style>body{margin:0;display:flex;align-items:center;justify-content:center;height:100vh;background:#edf5f1}main{position:relative;flex:none;width:1200px;height:1600px;background:#fff;border:2px solid #319578;box-sizing:border-box}span{position:absolute;padding:20px;font:24px system-ui}#top{top:0;left:0}#bottom{right:0;bottom:0}</style></head><body><main id="fit-scene"><span id="top">TOP LEFT</span><span id="bottom">BOTTOM RIGHT</span></main><script>window.previewTicks=0;setInterval(()=>window.previewTicks++,50);</script></body></html>';
      try {
        fitStore.db.prepare('UPDATE degradation_provider_runs SET artifact_path=NULL,response_json=? WHERE id=?')
          .run(JSON.stringify({ ...fitOriginal, result: { ...fitOriginal.result, html: tallArtwork } }), fitRun.id);
        await page.locator('[data-history-refresh]').click();
        await page.frameLocator('.p-artwork').locator('#fit-scene').waitFor();
        const frame = await fittedPreview(page, '#fit-scene');
        await frame.waitForFunction(() => window.previewTicks > 1);
        await frame.locator('#fit-scene').evaluate(element => { element.style.height = '1900px'; });
        await fittedPreview(page, '#fit-scene');
        if (layout.width > 1000) {
          await page.setViewportSize({ width: 1920, height: 1080 });
          await fittedPreview(page, '#fit-scene');
        }
        await page.setViewportSize({ width: layout.width > 1000 ? 1100 : layout.width === 320 ? 390 : 320, height: 720 });
        await fittedPreview(page, '#fit-scene');
        await page.setViewportSize(options.viewport); await fittedPreview(page, '#fit-scene');
        await shot(page, `${layout.name}-pelican-preview-tall`);
      } finally {
        fitStore.db.prepare('UPDATE degradation_provider_runs SET artifact_path=?,response_json=? WHERE id=?')
          .run(fitPath, JSON.stringify(fitOriginal), fitRun.id);
      }
      await page.locator('[data-history-refresh]').click(); await page.frameLocator('.p-artwork').locator('svg').waitFor(); await fittedPreview(page);
      await page.locator('.p-history-detail summary').filter({ hasText: '作品源码' }).click(); assert.match(await page.locator('.p-history-detail').innerText(), /<!doctype html>/);
      await page.locator('.p-history-detail summary').filter({ hasText: '检测提示词' }).click();
      assert.equal(await page.locator('.p-history-detail summary').filter({ hasText: '检测提示词' }).locator('..').locator('pre').innerText(), PELICAN_PROMPT);
      assert.match(await page.locator('.p-history-detail').innerText(), /本地生成 · HTML 源码分类/);
      await fit(page); await shot(page, `${layout.name}-pelican-detail`); await page.locator('[data-history-close]').click();
      const artifactStore = preview.runtime.providerStore;
      const savedRun = artifactStore.run(artifactStore.history('8', 'pelican')[0].id);
      const savedArtifact = JSON.parse(savedRun.response_json);
      const savedArtwork = await artifactStore.readArtwork(savedRun);
      const legacyArtifact = artifactStore.create(artifactStore.group('8', 'pelican'), 'demo');
      const legacySnapshot = JSON.parse(legacyArtifact.snapshot_json); delete legacySnapshot.execution_method; delete legacySnapshot.prompt;
      artifactStore.db.prepare('UPDATE degradation_provider_runs SET snapshot_json=? WHERE id=?').run(JSON.stringify(legacySnapshot), legacyArtifact.id);
      const legacyResult = { ...savedArtifact, prompt: '旧任务原始提示词', result: { ...savedArtifact.result, html: savedArtwork } }; delete legacyResult.method;
      artifactStore.response(legacyArtifact.id, legacyResult); artifactStore.finish(legacyArtifact.id, 'completed');
      const failedArtifact = artifactStore.create(artifactStore.group('8', 'pelican'), 'demo');
      artifactStore.response(failedArtifact.id, { ...savedArtifact, status: 'failed', assessment: null, result: { ...savedArtifact.result, html: savedArtwork },
        generation_attempts: [
          { number: 1, kind: 'initial', state: 'failed', started_at: Date.now() - 40000, finished_at: Date.now() - 35000,
            code: 'PROVIDER_GENERATION_FAILED', upstream_code: 'upstream_stream_read_error', outcome_unknown: true, next_action: 'recovery', delay_ms: 30000 },
          { number: 2, kind: 'recovery', state: 'completed', started_at: Date.now() - 5000, finished_at: Date.now() }
        ],
        diagnostic: { stage: 'poll', provider_code: 'FIXTURE_READ', provider_message: '虚构分类失败 [REDACTED] [URL]' } });
      artifactStore.finish(failedArtifact.id, 'error', 'HTML 分类失败，保留已生成作品');
      await page.locator('.p-work-row button[data-group="8"]').first().click();
      await page.locator(`.p-history-list [data-run-id="${failedArtifact.id}"]`).click(); await page.frameLocator('.p-artwork').locator('svg').waitFor();
      assert.match(await page.locator('.p-history-detail').innerText(), /检测异常/);
      assert.equal(await page.locator('.p-history-detail summary').filter({ hasText: '检测诊断' }).count(), 0);
      assert.match(await page.locator('.p-generation-recovery').innerText(), /生成尝试 2 次 · 重连 0 次 · 自动补测 1 次/);
      assert.equal(await page.locator('.p-history-detail summary').filter({ hasText: '生成请求记录' }).count(), 0);
      assert.doesNotMatch(await page.locator('.p-history-detail').innerText(), /upstream_stream_read_error/);
      for (const title of ['作品源码', '检测提示词']) await page.locator('.p-history-detail summary').filter({ hasText: title }).click();
      assert.equal(await page.locator('.p-history-detail summary').filter({ hasText: '作品源码' }).locator('..').locator('pre').innerText(), savedArtwork.replace(/\r\n/g, '\n'));
      assert.equal(await page.locator('.p-history-detail summary').filter({ hasText: '检测提示词' }).locator('..').locator('pre').innerText(), PELICAN_PROMPT);
      await fit(page); await shot(page, `${layout.name}-pelican-classification-failed`);
      await page.locator(`.p-history-list [data-run-id="${legacyArtifact.id}"]`).click(); await page.frameLocator('.p-artwork').locator('svg').waitFor();
      assert.doesNotMatch(await page.locator('.p-history-detail').innerText(), /本地生成 · HTML 源码分类/);
      assert.match(await page.locator('.p-history-detail').innerText(), /满血 AI 出题 · 鹈鹕检测/);
      await page.locator('.p-history-detail summary').filter({ hasText: '检测提示词' }).click();
      assert.equal(await page.locator('.p-history-detail summary').filter({ hasText: '检测提示词' }).locator('..').locator('pre').innerText(), '旧任务原始提示词');
      await page.locator('[data-history-close]').click();
      await page.locator('[data-provider="testllm"]').click(); await page.locator('[data-ai-platform="openai"]').waitFor(); await page.locator('[data-ai-platform="openai"]').click(); await page.locator('.p-table tbody tr').first().waitFor();
      assert.equal(await page.locator('.p-table tbody tr').count(), 1); assert.match(await page.locator('.p-table').first().innerText(), /极高智商/);
      await platformZones(page, cardZones.slice(0, 2));
      await testColumns(page, 'openai', ['iq_test', 'cache_test', 'thinking_test']);
      await testColumns(page, 'anthropic', ['iq_test', 'cache_test', 'thinking_test']);
      await page.locator('[data-ai-platform="anthropic"]').click(); await platformZones(page, cardZones.slice(1, 2));
      await page.locator('[data-ai-platform="openai"]').click();
      await fit(page); await shot(page, `${layout.name}-testllm`);
      await page.locator('.p-table').first().getByRole('button', { name: '24小时检测记录' }).click(); await page.locator('.p-history-detail summary').first().waitFor();
      assert.equal(await page.locator('.p-history-tools').isVisible(), false); assert.equal(await page.locator('[data-history-select]').count(), 0);
      assert.equal(await page.locator('.p-history-list [data-run-id]').count(), 24); assert.match(await page.locator('.p-history-detail').innerText(), /首字耗时：未取得/);
      await shot(page, `${layout.name}-testllm-detail`);
      if (layout.name === 'desktop') {
        preview.runtime.store.db.prepare("UPDATE degradation_provider_groups SET enabled=0 WHERE group_id='8' AND channel='testllm'").run();
        await page.evaluate(() => document.getElementById('refresh-button').click()); await page.waitForFunction(() => !document.querySelector('.p-history').open);
        assert.equal(await page.locator('.p-history-detail').innerText(), '');
        preview.runtime.store.db.prepare("UPDATE degradation_provider_groups SET enabled=1 WHERE group_id='8' AND channel='testllm'").run();
        await page.locator('#refresh-button').click(); await page.locator('[data-ai-platform="openai"]').waitFor();
        await page.locator('[data-ai-platform="openai"]').click();
      } else await page.locator('[data-history-close]').click();
      const mixedTestOptions = async route => {
        const response = await route.fetch(), data = await response.json();
        const gpt = data.groups.find(group => group.platform === 'openai');
        gpt.test_options = { iq_test: true, cache_test: false, thinking_test: true };
        data.groups.find(group => group.platform === 'anthropic').test_options = { iq_test: true, cache_test: true, thinking_test: false };
        data.groups.push({ ...gpt, id: 'preview-testllm-override', name: '独立缓存分组',
          test_options: { iq_test: true, cache_test: true, thinking_test: false }, latest: { ...gpt.latest, conclusion: 'failed' } });
        await route.fulfill({ response, json: data });
      };
      await page.route('**/api/provider-results?channel=testllm', mixedTestOptions);
      await page.locator('#refresh-button').click(); await page.waitForFunction(() => document.querySelectorAll('.p-table tbody tr').length === 2);
      const mixed = await testColumns(page, 'openai', ['iq_test', 'cache_test', 'thinking_test']);
      assert.equal(await mixed.locator('tbody tr').first().locator('[data-test-option="cache_test"]').innerText(), '未启用');
      assert.equal(await mixed.locator('tbody tr').last().locator('[data-test-option="thinking_test"]').innerText(), '未启用');
      assert.match(await mixed.locator('tbody tr').first().locator('[data-test-option="thinking_test"]').innerText(), /有签名/);
      assert.match(await mixed.locator('tbody tr').last().locator('[data-test-option="cache_test"]').innerText(), /87\.5%/);
      await testColumns(page, 'anthropic', ['iq_test', 'cache_test']);
      await fit(page); await shot(page, `${layout.name}-testllm-mixed-options`);
      await page.locator('#p-search').fill('官Key');
      await testColumns(page, 'openai', ['iq_test', 'thinking_test']);
      await page.locator('#p-search').fill('独立缓存');
      await testColumns(page, 'openai', ['iq_test', 'cache_test']);
      await page.locator('#p-search').fill(''); await page.locator('#p-status').selectOption('passed');
      await testColumns(page, 'openai', ['iq_test', 'thinking_test']);
      await page.locator('#p-status').selectOption('failed');
      await testColumns(page, 'openai', ['iq_test', 'cache_test']);
      await platformZones(page, [['openai', 'ChatGPT', ['preview-testllm-override']]]);
      await page.locator('#p-status').selectOption(''); await page.locator('[data-ai-platform="anthropic"]').click();
      await testColumns(page, 'anthropic', ['iq_test', 'cache_test']);
      await page.locator('[data-ai-platform="openai"]').click(); await page.unroute('**/api/provider-results?channel=testllm', mixedTestOptions);
      await page.locator('#refresh-button').click(); await page.waitForFunction(() => document.querySelectorAll('.p-table tbody tr').length === 1);
      await testColumns(page, 'openai', ['iq_test', 'cache_test', 'thinking_test']);
      const denied = await page.evaluate(async () => Promise.all(['/admin/config', '/admin/provider-config.js', '/api/admin/provider-config', '/api/admin/provider-queue'].map(url => fetch(url).then(response => response.status))));
      assert.deepEqual(denied, [403, 403, 403, 403]); await reader.close();

      const adminContext = await browser.newContext(options); const admin = await adminContext.newPage(); watch(admin);
      await admin.goto(`${preview.baseUrl}/admin/config?demo=1`); await admin.locator('#pc-platform-form').waitFor();
      await admin.locator('#pc-history-channel').selectOption('pelican'); await admin.locator('[data-pc-history="8"]').click();
      await admin.frameLocator('.p-artwork').locator('svg').waitFor();
      await fittedPreview(admin); await shot(admin, `${layout.name}-admin-pelican-preview-full`);
      await admin.locator('.p-history-detail summary').filter({ hasText: '检测诊断' }).click();
      assert.match(await admin.locator('.p-history-detail').innerText(), /FIXTURE_READ/);
      assert.match(await admin.locator('.p-generation-recovery').innerText(), /自动补测 1 次/);
      await admin.locator('.p-history-detail summary').filter({ hasText: '生成请求记录' }).click();
      assert.match(await admin.locator('.p-history-detail').innerText(), /upstream_stream_read_error/);
      for (const title of ['作品源码', '检测提示词']) await admin.locator('.p-history-detail summary').filter({ hasText: title }).click();
      assert.equal(await admin.locator('.p-history-detail summary').filter({ hasText: '作品源码' }).locator('..').locator('pre').innerText(), savedArtwork.replace(/\r\n/g, '\n'));
      assert.equal(await admin.locator('.p-history-detail summary').filter({ hasText: '检测提示词' }).locator('..').locator('pre').innerText(), PELICAN_PROMPT);
      await fit(admin); await shot(admin, `${layout.name}-admin-pelican-diagnostic`);
      await admin.locator('[data-history-close]').click(); await admin.locator('#pc-history-channel').selectOption('candy');
      assert.equal(await admin.locator('#legacy-config').evaluate(element => element.open), false);
      assert.equal(await admin.locator('[data-pc-provider]').count(), 2); assert.equal(await admin.locator('#pc-provider-form [name="api_url"]').count(), 1);
      assert.equal(await admin.locator('#pc-provider-form [name="artwork_retention"]').inputValue(), '20');
      assert.equal(await admin.locator('[data-pc-platform]').count(), 4);
      const form = admin.locator('#pc-platform-form'); const modal = admin.locator('#pc-group-dialog'); const store = preview.runtime.providerStore;
      const total = admin.locator('#pc-queue-form [name="total_concurrency"]');
      const priority = admin.locator('#pc-queue-form [name="manual_priority"]');
      const refresh = admin.locator('#pc-queue-form [name="queue_refresh_seconds"]');
      const queueDefaults = require('../src/provider-queue.json').defaults;
      assert.equal(await total.inputValue(), String(queueDefaults.total_concurrency));
      assert.equal(await priority.isChecked(), queueDefaults.manual_priority);
      await total.fill('0'); assert(!await total.evaluate(input => input.checkValidity()));
      await total.fill('6'); await refresh.fill('3'); await priority.uncheck();
      await form.locator('.pc-advanced summary').click();
      await form.locator('[name="concurrency"]').fill('7');
      assert.equal(await form.locator('#pc-effective-concurrency').innerText(), '6');
      await form.locator('.pc-advanced summary').click();
      const sharedCreative = form.locator('[data-pc-test-params="creative"]'), sharedCandy = form.locator('[data-pc-test-params="candy"]'), sharedPelican = form.locator('[data-pc-test-params="pelican"]');
      assert.equal(await form.locator('[name="protocol"]').count(), 0); assert.equal(await form.locator('[name="cache_test"]').count(), 0);
      const originalKeys = store.db.prepare('SELECT * FROM degradation_provider_group_keys ORDER BY group_id,platform').all();
      const questionPanel = admin.locator('.pc-pelican-question');
      const prompt = questionPanel.getByRole('textbox', { name: '自定义提示词' });
      const customPrompt = `检测题 ${layout.name}\n生成包含 <svg> 的 HTML。\n`;
      assert.equal(await prompt.inputValue(), PELICAN_PROMPT);
      await prompt.fill('   ');
      assert.equal(await prompt.evaluate(control => control.checkValidity()), false);
      await prompt.fill(customPrompt);
      await questionPanel.getByText('满血 AI 出题', { exact: true }).click();
      assert.equal(await prompt.count(), 0); assert.match(await questionPanel.innerText(), /分组专用 Key/);
      await fit(admin); await shot(admin, `${layout.name}-admin-pelican-platform-question`);
      let result = await save(admin);
      assert.equal(result.total_concurrency, 6); assert.equal(result.manual_priority, false);
      assert.equal(result.queue_refresh_seconds, 3);
      assert.equal(result.provider_platforms.find(scope => scope.provider === 'manxue' && scope.id === 'openai').concurrency, 7);
      assert.equal(result.providers.manxue.pelican_mode, 'remote_pelican');
      assert.equal(result.providers.manxue.pelican_prompt, customPrompt);
      await admin.reload(); await questionPanel.getByRole('radio', { name: '满血 AI 出题' }).waitFor();
      assert.equal(await total.inputValue(), '6'); assert.equal(await priority.isChecked(), false);
      assert(await questionPanel.getByRole('radio', { name: '满血 AI 出题' }).isChecked());
      assert.equal(result.provider_platforms.length, 6);
      assert.deepEqual(store.db.prepare('SELECT * FROM degradation_provider_group_keys WHERE key_cipher IS NOT NULL ORDER BY group_id,platform').all(), originalKeys);
      const candyButton = admin.locator('[data-pc-run="8"][data-pc-channel="candy"]');
      const pelicanButton = admin.locator('[data-pc-run="8"][data-pc-channel="pelican"]');
      assert.equal(await candyButton.innerText(), '糖果检测'); assert.equal(await pelicanButton.innerText(), '鹈鹕检测');
      assert.equal(await candyButton.isEnabled(), true); assert.equal(await pelicanButton.isEnabled(), true);
      const groupKey = store.group('8', 'pelican').key_cipher;
      try {
        store.db.prepare("UPDATE degradation_provider_group_keys SET key_cipher=NULL WHERE group_id='8' AND platform='openai'").run();
        await admin.locator('#pc-reload').click(); await admin.waitForFunction(() => document.querySelector('[data-pc-channel="pelican"]').disabled);
        assert.equal(await candyButton.isDisabled(), true); assert.equal(await pelicanButton.isDisabled(), true);
        assert.equal(await admin.locator('[data-pc-run="8"][data-pc-channel="creative"]').isDisabled(), true);
      } finally { store.db.prepare("UPDATE degradation_provider_group_keys SET key_cipher=? WHERE group_id='8' AND platform='openai'").run(groupKey); }
      await admin.locator('#pc-reload').click(); await admin.waitForFunction(() => !document.querySelector('[data-pc-channel="pelican"]').disabled);
      await fit(admin); await shot(admin, `${layout.name}-admin-manxue`);
      const claudeKey = store.group('2', 'candy').key_cipher;
      const historical = store.history('8', 'candy')[0]; const oldSnapshot = store.run(historical.id).snapshot_json;
      await questionPanel.getByText('自定义题目', { exact: true }).click();
      await priority.check();
      assert.equal(await prompt.inputValue(), customPrompt);
      await sharedCreative.locator('[name="model"]').fill(`shared-creative-${layout.name}`);
      await sharedCandy.locator('[name="model"]').fill(`shared-gpt-${layout.name}`);
      await sharedPelican.locator('[name="model"]').fill(`shared-pelican-${layout.name}`);
      assert.equal(await candyButton.isDisabled(), true); assert.equal(await pelicanButton.isDisabled(), true);
      await form.locator('[name="target_url"]').fill('https://gpt-relay.example.com/v1');
      for (const section of [sharedCreative, sharedCandy, sharedPelican]) assert.deepEqual(await section.locator('[name="reasoning_effort_preset"] option').evaluateAll(options => options.map(option => option.value)), ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'custom']);
      await sharedCreative.locator('[name="reasoning_effort_preset"]').selectOption('max');
      await sharedCandy.locator('[name="reasoning_effort_preset"]').selectOption('ultra');
      await sharedPelican.locator('[name="reasoning_effort_preset"]').selectOption('high');
      await admin.locator('[data-pc-edit="8"]').click();
      assert.equal(await modal.locator('input[type="password"]').count(), 1);
      assert.equal(await modal.locator('input[name^="key_"]').count(), 0);
      assert.equal(await modal.getByText('分项 Key', { exact: true }).count(), 0);
      await modal.locator('[data-pc-group-channel="creative"]').click();
      await modal.locator('[name="parameter_mode"][value="override"]').check();
      await modal.locator('[name="model"]').fill(`group-creative-${layout.name}`);
      await modal.locator('[name="reasoning_effort_preset"]').selectOption('custom');
      await modal.locator('[name="reasoning_effort"]').fill('group-creative-effort');
      await modal.locator('[data-pc-group-channel="candy"]').click();
      await modal.locator('[name="parameter_mode"][value="override"]').check();
      await modal.locator('[name="model"]').fill(`group-gpt-${layout.name}`);
      await modal.locator('[name="target_url"]').fill('https://group-relay.example.com/v1');
      await modal.locator('[name="reasoning_effort_preset"]').selectOption('custom');
      await modal.locator('[name="reasoning_effort"]').fill('group-custom-effort');
      await modal.locator('[name="timeout_seconds"]').fill('123');
      await modal.getByText('分组独立检测计划', { exact: true }).click();
      const groupPlan = modal.locator('[data-pc-group-plan="candy"]');
      await groupPlan.locator('[name="independent_schedule"]').check();
      await groupPlan.locator('[value="interval"]').check(); await groupPlan.locator('[data-plan-interval]').fill('45');
      await modal.locator('[name="key"]').fill(`sk-browser-manxue-${layout.name}`);
      await modal.locator('[name="clear_key"]').check(); await modal.getByRole('button', { name: '应用配置' }).click();
      assert.match(await modal.locator('#pc-group-error').innerText(), /不能同时/); await modal.locator('[name="clear_key"]').uncheck();
      await modal.locator('[name="key"]').focus();
      assert(await modal.evaluate(dialog => { const bounds = dialog.getBoundingClientRect(); return bounds.top >= 0 && bounds.bottom <= innerHeight; }), 'drawer must remain inside the viewport');
      assert(await modal.locator('[name="key"]').evaluate(input => { const bounds = input.getBoundingClientRect(); const body = input.closest('.pc-modal-body').getBoundingClientRect(); const footer = input.closest('form').querySelector('footer').getBoundingClientRect(); return bounds.top >= body.top && bounds.bottom <= Math.min(body.bottom, footer.top); }));
      await fit(admin); await shot(admin, `${layout.name}-admin-group`); await modal.getByRole('button', { name: '应用配置' }).click();
      result = await save(admin);
      assert.equal(result.providers.manxue.pelican_mode, 'local_html');
      assert.equal(result.providers.manxue.pelican_prompt, customPrompt);
      assert.deepEqual(scope(result, 'manxue', 'openai').test_params, {
        creative: { model: `shared-creative-${layout.name}`, reasoning_effort: 'max' },
        candy: { model: `shared-gpt-${layout.name}`, reasoning_effort: 'ultra' },
        pelican: { model: `shared-pelican-${layout.name}`, reasoning_effort: 'high' }
      });
      assert.equal(JSON.parse(store.group('8', 'candy').override_json).model, `group-gpt-${layout.name}`);
      assert.equal(store.effective(store.group('8', 'candy')).timeout_seconds, 123);
      assert.equal(store.group('8', 'pelican').override_json, null);
      assert.equal(store.effective(store.group('8', 'pelican')).model, `shared-pelican-${layout.name}`);
      assert.equal(store.effective(store.group('8', 'pelican')).reasoning_effort, 'high');
      assert.equal(store.schedule(store.group('8', 'candy')).interval_minutes, 45);
      assert.equal(store.group('8', 'candy').key_fingerprint, store.group('8', 'pelican').key_fingerprint);
      assert.equal(store.group('8', 'testllm').key_cipher, store.group('8', 'candy').key_cipher);
      assert.equal(store.group('2', 'candy').key_cipher, claudeKey);
      assert.equal(store.effective(store.group('8', 'creative')).model, `group-creative-${layout.name}`);
      assert.equal(store.effective(store.group('8', 'creative')).reasoning_effort, 'group-creative-effort');
      assert.doesNotMatch(JSON.stringify(result), /sk-browser|key_cipher|key_fingerprint|key_context/);
      assert.equal(await admin.evaluate(() => /sk-browser/.test(JSON.stringify(localStorage) + JSON.stringify(sessionStorage))), false);
      await admin.reload(); await admin.locator('#pc-platform-form').waitFor();
      await admin.locator('[data-pc-edit="8"]').click(); assert.equal(await modal.locator('[name="key"]').inputValue(), '');
      await modal.locator('[data-pc-group-channel="candy"]').click();
      assert.equal(await modal.locator('[name="model"]').inputValue(), `group-gpt-${layout.name}`);
      await modal.locator('[name="model"]').fill(`candy-gpt-${layout.name}`);
      await modal.locator('[data-pc-group-channel="pelican"]').click();
      assert.equal(await modal.locator('[name="parameter_mode"][value="inherit"]').isChecked(), true);
      assert.equal(await modal.locator('[name="model"]').inputValue(), `shared-pelican-${layout.name}`);
      assert.equal(await modal.locator('[name="reasoning_effort_preset"]').inputValue(), 'high');
      await modal.locator('[name="parameter_mode"][value="override"]').check();
      await modal.locator('[name="model"]').fill(`pelican-gpt-${layout.name}`);
      await modal.locator('[name="reasoning_effort_preset"]').selectOption('low');
      await modal.locator('[name="target_url"]').fill('https://pelican-relay.example.com/v1');
      await modal.locator('[name="timeout_seconds"]').fill('234');
      await modal.locator('[data-pc-group-channel="candy"]').click(); assert.equal(await modal.locator('[name="model"]').inputValue(), `candy-gpt-${layout.name}`);
      await modal.getByRole('button', { name: '应用配置' }).click();
      const retained = ['candy', 'pelican'].map(channel => store.group('8', channel).key_cipher);
      await sharedCandy.locator('[name="reasoning_effort_preset"]').selectOption('custom'); await sharedCandy.locator('[name="reasoning_effort"]').fill('');
      assert.equal(await form.evaluate(element => element.checkValidity()), false);
      await sharedCandy.locator('[name="reasoning_effort"]').fill(`shared-custom-${layout.name}`);
      await form.locator('[name="target_url"]').fill('https://changed-relay.example.com/v1');
      await admin.locator('#pc-provider-form [name="api_url"]').fill('https://changed-manxue.example.com/tests');
      result = await save(admin);
      assert.deepEqual(['candy', 'pelican'].map(channel => store.group('8', channel).key_cipher), retained);
      assert.equal(store.effective(store.group('8', 'candy')).model, `candy-gpt-${layout.name}`);
      const detector = preview.runtime.providerDetection, pump = detector.pump;
      const untouched = [['8', 'testllm'], ['2', 'candy'], ['2', 'pelican']].map(([id, channel]) => [id, channel, store.counts(id, channel).total]);
      const pelicanBefore = store.counts('8', 'pelican').total;
      let runs;
      detector.pump = () => {};
      try {
        const scheduled = store.create(store.group('8', 'candy'), 'scheduled');
        store.db.prepare('UPDATE degradation_provider_runs SET created_at=created_at-90000 WHERE id=?').run(scheduled.id);
        await admin.locator('#pc-reload').click();
        await admin.locator('[data-pc-channel="candy"][title^="优先检测"]').waitFor();
        runs = await run(admin, 'manxue', 'openai'); assert.deepEqual(runs.map(value => value.channel), ['candy']);
        assert.equal(runs[0].id, scheduled.id); assert(store.run(scheduled.id).prioritized_at);
        assert.equal(store.counts('8', 'pelican').total, pelicanBefore, 'candy must not enqueue pelican');
        assert.equal(await candyButton.isDisabled(), true); assert.equal(await pelicanButton.isEnabled(), true);
        const candyBefore = store.counts('8', 'candy').total;
        const pelicanRuns = await run(admin, 'manxue', 'openai', '8', 'pelican');
        assert.deepEqual(pelicanRuns.map(value => value.channel), ['pelican']);
        assert.equal(JSON.parse(store.run(pelicanRuns[0].id).snapshot_json).prompt, customPrompt);
        assert.equal(store.counts('8', 'candy').total, candyBefore, 'pelican must not enqueue candy');
        assert.equal(await candyButton.isDisabled(), true); assert.equal(await pelicanButton.isDisabled(), true);
        store.markRunning(pelicanRuns[0].id);
        await admin.locator('#pc-reload').click(); await admin.waitForFunction(() => document.querySelector('.pc-latest').textContent.includes('检测中'));
        assert.match(await admin.locator('#pc-queue-stats').innerText(), /运行中\s*1 \/ 6\s*排队中\s*1\s*最长等待\s*1 分/);
        await admin.locator('#pc-queue-details summary').click();
        const jobs = admin.locator('#pc-queue-jobs');
        await jobs.locator('.pc-queue-job').first().waitFor();
        assert.match(await jobs.innerText(), /已运行/); assert.match(await jobs.innerText(), /定时 · 已提优先级/);
        await fit(admin); await shot(admin, `${layout.name}-admin-queue`);
        if (layout.name === 'desktop') {
          await total.fill('8');
          store.db.prepare('UPDATE degradation_provider_runs SET created_at=created_at-60000 WHERE id=?').run(scheduled.id);
          await admin.waitForFunction(() => document.getElementById('pc-queue-stats').innerText.includes('2 分'));
          assert.equal(await total.inputValue(), '8');
          assert.equal(await admin.locator('#pc-save-label').innerText(), '保存更改');
          admin.once('dialog', dialog => dialog.accept());
          await admin.locator('#pc-reload').click();
          await admin.waitForFunction(() => document.querySelector('[name="total_concurrency"]').value === '6');
        }
        assert.equal(await pelicanButton.isDisabled(), true);
        for (const [id, channel, total] of untouched) assert.equal(store.counts(id, channel).total, total);
        runs.push(...pelicanRuns);
      } finally { detector.pump = pump; detector.pump(); }
      await admin.locator('#pc-reload').click(); await admin.waitForFunction(() => !document.querySelector('[data-pc-channel="candy"]').disabled);
      for (const value of runs) { const snapshot = JSON.parse(store.run(value.id).snapshot_json); assert.equal(snapshot.model, value.channel === 'creative' ? `group-creative-${layout.name}` : `${value.channel}-gpt-${layout.name}`); assert.equal(snapshot.reasoning_effort, value.channel === 'creative' ? 'group-creative-effort' : value.channel === 'candy' ? 'group-custom-effort' : 'low'); assert.equal(snapshot.target_url, value.channel === 'candy' ? 'https://group-relay.example.com/v1' : value.channel === 'creative' ? 'https://gpt-relay.example.com/v1' : 'https://pelican-relay.example.com/v1'); assert.equal(snapshot.api_url, 'https://changed-manxue.example.com/tests'); }
      assert.equal(store.run(historical.id).snapshot_json, oldSnapshot);
      await admin.locator('[data-pc-edit="8"]').click();
      await modal.locator('[data-pc-group-channel="candy"]').click();
      await modal.locator('[name="parameter_mode"][value="inherit"]').check(); await modal.locator('[name="pelican"]').uncheck();
      await modal.getByText('分组独立检测计划', { exact: true }).click(); await groupPlan.locator('[name="independent_schedule"]').uncheck();
      await modal.getByRole('button', { name: '应用配置' }).click(); result = await save(admin);
      assert.equal(store.group('8', 'candy').override_json, null); assert.equal(store.effective(store.group('8', 'candy')).reasoning_effort, `shared-custom-${layout.name}`);
      assert.equal(JSON.parse(store.group('8', 'pelican').override_json).model, `pelican-gpt-${layout.name}`, 'restoring candy inheritance must preserve the pelican override');
      assert.equal(store.group('8', 'pelican').enabled, 0);
      assert.equal(await pelicanButton.count(), 0); assert.equal(await candyButton.count(), 1);
      assert.equal(store.schedule(store.group('8', 'candy')).mode, 'daily');
      runs = await run(admin, 'manxue', 'openai'); assert.deepEqual(runs.map(value => value.channel), ['candy']);
      const otherBefore = store.counts('2', 'candy').total; runs = await run(admin, 'manxue', 'openai', null);
      assert.deepEqual(runs.map(value => [value.group_id, value.channel]), [['8', 'creative'], ['8', 'candy']]); assert.equal(store.counts('2', 'candy').total, otherBefore);
      const beforeDelete = store.groups(), configBeforeDelete = store.configuration();
      const otherHistory = [['2', 'candy'], ['8', 'pelican'], ['8', 'testllm']].map(([id, channel]) => [id, channel, store.counts(id, channel).total]);
      for (let i = store.counts('8', 'candy').total; i < 105; i++) { const sample = store.create(store.group('8', 'candy')); store.finish(sample.id, 'error', '浏览器删除测试样本'); }
      store.db.prepare('INSERT INTO degradation_provider_archives VALUES (?,?,?,?)').run('8', 'candy', 'openai', 7);
      const deletionPump = preview.runtime.providerDetection.pump; preview.runtime.providerDetection.pump = () => {};
      const activeHistory = store.create(store.group('8', 'candy'));
      try {
        await admin.locator('#pc-history-channel').selectOption('candy'); await admin.locator('[data-pc-history="8"]').click();
        await admin.locator('.p-history-detail summary').first().waitFor();
        const history = admin.locator('.p-history'), remove = history.locator('[data-history-delete]'), clear = history.locator('[data-history-clear]');
        const selectAll = history.locator('[data-history-select-all]'), confirmBox = admin.locator('#confirm-dialog');
        const acceptDelete = async all => {
          const response = admin.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/provider/groups/8/candy/runs' && response.request().method() === 'DELETE');
          await (all ? clear : remove).click();
          assert.match(await confirmBox.locator('#confirm-message').innerText(), /糖果检测/);
          await confirmBox.locator('#confirm-accept').click();
          const result = await response; assert.equal(result.status(), 200, await result.text());
          assert.deepEqual(result.request().postDataJSON(), all ? { all: true } : { ids: checked });
          await admin.waitForFunction(() => document.querySelector('.p-history-feedback').textContent.includes('已删除') || document.querySelector('.p-history-feedback').textContent.includes('已清空'));
        };
        assert.equal(await history.locator('[data-history-select]').count(), 50);
        assert.equal(await history.locator(`[data-history-select="${activeHistory.id}"]`).isDisabled(), true);
        assert.equal(await remove.isDisabled(), true);
        const checked = await history.locator('[data-history-select]:not(:disabled)').evaluateAll(inputs => inputs.slice(0, 2).map(input => Number(input.dataset.historySelect)));
        for (const id of checked) await history.locator(`[data-history-select="${id}"]`).check();
        assert.equal(await selectAll.evaluate(input => input.indeterminate), true);
        await history.locator('[data-run-id]').nth(3).click(); await history.locator('.p-history-detail summary').first().waitFor();
        assert.equal(await history.locator('[data-history-select]:checked').count(), 2);
        await remove.click(); await confirmBox.locator('#confirm-cancel').click();
        await admin.waitForFunction(() => !document.querySelector('[data-history-delete]').disabled);
        assert.equal(store.counts('8', 'candy').total, 106);
        await fit(admin); await shot(admin, `${layout.name}-admin-history-selected`);
        const rejectDelete = route => route.request().method() === 'DELETE'
          ? route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { message: '记录已变化，请刷新历史。' } }) }) : route.continue();
        await admin.route('**/api/admin/provider/groups/8/candy/runs', rejectDelete);
        await remove.click(); await confirmBox.locator('#confirm-accept').click();
        await history.locator('.p-history-feedback.p-history-error').waitFor();
        await history.locator('.p-history-detail summary').first().waitFor();
        await admin.waitForFunction(() => !document.querySelector('[data-history-delete]').disabled);
        await admin.unroute('**/api/admin/provider/groups/8/candy/runs', rejectDelete);
        assert.equal(store.counts('8', 'candy').total, 106); assert.equal(await history.locator('[data-history-select]:checked').count(), 2);
        await acceptDelete(false);
        for (const id of checked) assert.equal(store.run(id), undefined);
        assert.equal(await history.locator('[data-history-select]:checked').count(), 0);
        while (await history.locator('[data-history-more]').count()) {
          await history.locator('[data-history-more]').click();
          await admin.waitForFunction(() => !document.querySelector('[data-history-refresh]').disabled);
        }
        assert.equal(await history.locator('[data-history-select]').count(), 104);
        await selectAll.check(); assert.equal(await history.locator('[data-history-select]:checked').count(), 100);
        await history.locator('[data-history-select]:not(:checked):not(:disabled)').last().click();
        assert.equal(await history.locator('[data-history-select]:checked').count(), 100);
        assert.match(await history.locator('.p-history-feedback').innerText(), /最多勾选/);
        await selectAll.uncheck(); assert.equal(await remove.isDisabled(), true);
        store.markRunning(activeHistory.id); await history.locator('[data-history-refresh]').click();
        await admin.waitForFunction(() => !document.querySelector('[data-history-refresh]').disabled);
        assert.equal(await history.locator(`[data-history-select="${activeHistory.id}"]`).isDisabled(), true);
        await clear.click(); assert.equal(await remove.isDisabled(), true); await confirmBox.locator('#confirm-cancel').click();
        await admin.waitForFunction(() => !document.querySelector('[data-history-clear]').disabled);
        await acceptDelete(true);
        assert.equal(store.counts('8', 'candy').total, 1); assert.equal(store.counts('8', 'candy').archived, 0);
        assert.equal(store.run(activeHistory.id).status, 'running');
        assert.equal(await clear.isDisabled(), true); assert.equal(await history.locator('[data-history-select]').count(), 1);
        await fit(admin); await shot(admin, `${layout.name}-admin-history-cleared`);
        await history.locator('[data-history-close]').click();
      } finally { store.finish(activeHistory.id, 'error', '测试完成'); preview.runtime.providerDetection.pump = deletionPump; preview.runtime.providerDetection.pump(); }
      for (const [id, channel, total] of otherHistory) assert.equal(store.counts(id, channel).total, total);
      assert.deepEqual(store.groups(), beforeDelete); assert.deepEqual(store.configuration(), configBeforeDelete);
      await admin.locator('[data-pc-enabled="8"]').uncheck(); await admin.locator('[data-pc-enabled="8"]').check();
      await admin.locator('[data-pc-platform="anthropic"]').click();
      await sharedCandy.locator('[name="model"]').fill(`claude-manxue-${layout.name}`); await form.locator('[name="target_url"]').fill('https://claude-relay.example.com/v1');
      await sharedCandy.locator('[name="reasoning_effort_preset"]').selectOption('high');
      await sharedPelican.locator('[name="model"]').fill(`claude-pelican-${layout.name}`);
      await sharedPelican.locator('[name="reasoning_effort_preset"]').selectOption('medium'); result = await save(admin);
      assert.equal(await admin.locator('[data-pc-run="2"][data-pc-channel="candy"]').count(), 1);
      assert.equal(await admin.locator('[data-pc-run="2"][data-pc-channel="pelican"]').count(), 1);
      assert.equal(scope(result, 'manxue', 'openai').test_params.candy.model, `shared-gpt-${layout.name}`);
      assert.equal(scope(result, 'manxue', 'openai').test_params.pelican.model, `shared-pelican-${layout.name}`);
      assert.equal(store.group('2', 'candy').key_cipher, claudeKey); await fit(admin); await shot(admin, `${layout.name}-admin-claude`);
      await admin.locator('[data-pc-provider="testllm"]').click(); await admin.locator('[data-pc-platform="openai"]').click();
      assert.equal(await admin.locator('[data-pc-platform="gemini"]').count(), 0); assert.equal(await form.locator('[name="reasoning_effort_preset"]').count(), 0);
      assert.equal(await form.locator('[name="service_tier"]').count(), 0); assert.equal(await form.locator('[name="protocol"]').inputValue(), 'gpt');
      assert.equal(await admin.locator('[data-pc-run="8"]').count(), 1);
      assert.equal(await admin.locator('[data-pc-run="8"]').getAttribute('data-pc-channel'), 'testllm');
      await form.locator('[name="model"]').fill(`testllm-gpt-${layout.name}`); await form.locator('[name="target_url"]').fill('https://iq-relay.example.com/v1');
      await form.locator('[name="cache_test"]').uncheck(); await form.locator('[name="thinking_test"]').uncheck();
      await admin.locator('#pc-provider-form [name="api_url"]').fill('https://changed-testllm.example.com');
      await admin.locator('[data-pc-edit="8"]').click(); assert.equal(await modal.locator('[name="reasoning_effort_preset"]').count(), 0);
      await modal.locator('[name="key"]').fill(`sk-browser-testllm-${layout.name}`); await modal.getByRole('button', { name: '应用配置' }).click(); result = await save(admin);
      assert.equal(scope(result, 'testllm', 'openai').params.model, `testllm-gpt-${layout.name}`);
      assert.equal(store.effective(store.group('8', 'candy')).model, `shared-gpt-${layout.name}`);
      assert.notEqual(store.group('8', 'candy').key_cipher, retained[0]);
      for (const channel of ['creative', 'pelican', 'candy']) assert.equal(store.group('8', channel).key_cipher, store.group('8', 'testllm').key_cipher);
      assert.equal(store.group('2', 'candy').key_cipher, claudeKey);
      assert.equal(await form.locator('[name="iq_test"]').isChecked(), true);
      assert.equal(await form.locator('[name="iq_test"]').isDisabled(), true);
      const resultsContext = await browser.newContext(options);
      const resultPage = await resultsContext.newPage(); watch(resultPage);
      await resultPage.goto(`${preview.baseUrl}/results?demo=readonly&provider=testllm`);
      const reasoningOnly = await testColumns(resultPage, 'openai', ['iq_test']);
      const reasoningOnlyText = await reasoningOnly.innerText();
      await testColumns(resultPage, 'anthropic', ['iq_test', 'cache_test', 'thinking_test']);
      assert.match(reasoningOnlyText, /极高智商/);
      assert.match(reasoningOnlyText, /耗时/);
      assert.doesNotMatch(reasoningOnlyText, /Token 缓存率|有签名|无签名/);
      const oldReport = store.history('8', 'testllm')[0];
      assert(oldReport.cache && oldReport.think, 'disabled columns must hide existing historical data');
      await platformZones(resultPage, cardZones.slice(0, 2));
      await fit(resultPage); await shot(resultPage, `${layout.name}-testllm-reasoning-only`); await resultsContext.close();
      runs = await run(admin, 'testllm', 'openai'); assert.deepEqual(runs.map(value => value.channel), ['testllm']);
      const iq = JSON.parse(store.run(runs[0].id).snapshot_json); assert.equal(iq.reasoning_effort, undefined); assert.equal(iq.cache_test, false); assert.equal(iq.thinking_test, false); assert.equal(iq.model, `testllm-gpt-${layout.name}`);
      await fit(admin); await shot(admin, `${layout.name}-admin-testllm`);
      await admin.locator('[data-pc-history="8"]').click();
      await admin.waitForFunction(() => !document.querySelector('[data-history-refresh]').disabled);
      assert.equal(await admin.locator('[data-history-select]:not(:disabled)').count() > 0, true);
      const clearIQ = admin.waitForResponse(response => new URL(response.url()).pathname === '/api/admin/provider/groups/8/testllm/runs' && response.request().method() === 'DELETE');
      await admin.locator('[data-history-clear]').click();
      assert.match(await admin.locator('#confirm-message').innerText(), /TestLLM/);
      await admin.locator('#confirm-accept').click(); assert.equal((await clearIQ).status(), 200);
      await admin.waitForFunction(() => document.querySelector('.p-history-detail').textContent.includes('尚无检测记录'));
      assert.equal(await admin.locator('[data-history-delete]').isDisabled(), true); assert.equal(await admin.locator('[data-history-clear]').isDisabled(), true);
      assert.equal(store.counts('8', 'testllm').total, 0);
      await admin.locator('[data-history-close]').click();
      await admin.locator('[data-pc-platform="anthropic"]').click(); assert.equal(await form.locator('[name="protocol"]').inputValue(), 'claude');
      await form.locator('.pc-advanced > summary').click(); await form.locator('[value="interval"]').check();
      await form.locator('[data-plan-interval]').fill('120'); result = await save(admin);
      assert.equal(scope(result, 'testllm', 'anthropic').schedule.interval_minutes, 120);
      assert.equal(scope(result, 'testllm', 'openai').schedule.mode, 'daily'); assert.equal(scope(result, 'manxue', 'anthropic').schedule.mode, 'daily');
      await admin.locator('[data-pc-provider="manxue"]').click(); await admin.locator('[data-pc-platform="gemini"]').click();
      await form.locator('.pc-advanced > summary').click(); await form.locator('[data-pc-add-time]').click(); await form.locator('[data-pc-add-time]').click();
      assert.equal(await form.locator('[data-plan-time]').count(), 4); result = await save(admin);
      assert.equal(scope(result, 'manxue', 'gemini').schedule.times.length, 4); await fit(admin); await shot(admin, `${layout.name}-admin-plan`);
      await admin.reload(); await admin.locator('#pc-platform-form').waitFor(); await admin.locator('[data-pc-provider="testllm"]').click();
      await admin.locator('[data-pc-platform="openai"]').click(); assert.equal(await form.locator('[name="model"]').inputValue(), `testllm-gpt-${layout.name}`);
      assert.equal(await admin.evaluate(() => /sk-browser/.test(JSON.stringify(localStorage) + JSON.stringify(sessionStorage))), false);
      await admin.locator('#legacy-config > summary').click(); await admin.locator('.platform-panel:not([hidden])').waitFor(); assert.equal(await admin.locator('#save-button').isVisible(), true);
      await admin.locator('[data-pc-provider="manxue"]').click(); await admin.locator('[data-pc-platform="openai"]').click();
      await admin.locator('#pc-provider-form [name="artwork_retention"]').fill('1');
      const retentionRevision = store.configuration().revision;
      let confirmations = 0;
      const declineRetention = async dialog => { confirmations++; assert.match(dialog.message(), /作品保留上限.*\d+ 件超额作品/); await dialog.dismiss(); };
      const declinedRetention = admin.waitForEvent('dialog').then(declineRetention);
      await admin.locator('#pc-save').click();
      await declinedRetention;
      await admin.waitForFunction(() => !document.getElementById('pc-save').disabled);
      assert.equal(confirmations, 1, 'reducing retention must ask for confirmation');
      assert.equal(store.configuration().revision, retentionRevision, 'cancelling must not save the retention change');
      assert.equal(store.configuration().providers.manxue.artwork_retention, 20);
      await admin.locator('[data-pc-provider="testllm"]').click();
      admin.once('dialog', async dialog => { confirmations++; assert.match(dialog.message(), /作品保留上限.*\d+ 件超额作品/); await dialog.accept(); });
      result = await save(admin);
      assert.equal(confirmations, 2, 'pending reductions must still be confirmed after switching providers');
      assert.equal(result.providers.manxue.artwork_retention, 1);
      for (const channel of ['creative', 'pelican']) for (const id of ['8', '2', '40']) {
        assert(store.artworkHistory(id, channel, 2).length <= 1, `${channel} retention must apply to each group`);
      }
      await adminContext.close(); assert.equal(preview.outboundCalls, 0); assert.equal(preview.providerCalls, 0);
      console.log(`Passed provider UI: ${layout.name}`);
    }
    const embeddedContext = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: 'zh-CN' });
    const embedded = await embeddedContext.newPage(); watch(embedded); await embedded.goto(menuUrl);
    const detector = embedded.frameLocator('#detector');
    await detector.locator('[data-channel="pelican"][aria-selected="true"]').waitFor();
    await detector.locator('.p-work-row button[data-group="2"]').last().click(); await detector.frameLocator('.p-artwork').locator('svg').waitFor();
    assert.match(await detector.locator('.p-artwork').getAttribute('src'), /signature=/); await shot(embedded, 'desktop-embedded-pelican'); await embeddedContext.close();
    assert.deepEqual(errors, []); assert.deepEqual(external, []); assert.equal(preview.outboundCalls, 0); assert.equal(preview.providerCalls, 0);
    console.log(JSON.stringify({ ok: true, layouts: ['1440', '390', '320', 'dark'], errors, external, directory }, null, 2));
  } catch (error) { console.error(`Provider browser screenshots: ${directory}`); throw error; }
  finally { await browser?.close(); menuServer.closeAllConnections?.(); await new Promise(resolve => menuServer.close(resolve)); await preview.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

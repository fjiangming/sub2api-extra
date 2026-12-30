'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');

const target = pathToFileURL(path.resolve(process.env.POOL_GUARD_HTML || path.join(__dirname,'index.html'))).href;
const directory = fs.mkdtempSync(path.join(process.env.POOL_GUARD_SHOTS || os.tmpdir(),'pool-guard-'));
const screens = [
  ['desktop',1440,1040,'light'], ['embedded',1060,900,'light'],
  ['mobile',390,844,'light'], ['narrow',320,740,'light'], ['dark',1060,900,'dark']
];

async function check(browser,[name,width,height,colorScheme]) {
  const context = await browser.newContext({
    viewport:{ width,height }, hasTouch:width < 700, isMobile:width < 700, locale:'zh-CN',colorScheme,
    offline:true, serviceWorkers:'block', reducedMotion:'reduce'
  });
  const page = await context.newPage();
  const errors = [], external = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror',e => errors.push(e.message));
  page.on('console',message => {
    if (['error','warning'].includes(message.type())) errors.push(message.text().slice(0,250));
  });
  page.on('request',request => {
    if (!/^(file|data):/.test(request.url())) external.push(request.url());
  });
  await context.route(/^https?:/,route=>route.abort());
  let module = page;
  const find = selector => module.locator(selector);
  const button = (action,base = '') => find(`${base} [data-act="${action}"]`.trim()).first();
  const act = (action,base) => button(action,base).click();
  const nav = view => find(`[data-to="${view}"]`).click();
  const field = key => find(`[name="${key}"]`);
  const submit = form => find('#' + form + ' [type=submit]').click();
  const drawer = () => find('#drawer[open]').innerText();
  const close = () => act('close','#drawer');
  const shot = label => page.screenshot({path:path.join(directory,name + '-' + label + '.png')});
  const reset = async () => { await act('reset'); await act('reset-all'); await act('pause'); };
  const clickPage = selector => page.locator(selector).click();
  const setChannel = (id,enabled) => find(`[name=receivers][value="${id}"]`).setChecked(enabled);
  const receipt = () => find('#quota-text').innerText();
  async function originalViews() {
    const views = ['overview','usage','latency','errors','group-monitor','pool-guard','conversations','users','profiles',
      'messages','domains','billing','finance','costs','storage','retention','maintenance','settings'];
    assert.deepEqual(await page.locator('#main-nav .module-tab').evaluateAll(nodes=>nodes.map(n=>n.dataset.view)),views);
    assert.equal(await page.locator('#module-list button').count(),18);
    for (const view of views.filter(v=>v!=='pool-guard')) {
      await clickPage('#module-switcher');
      if (view==='overview') await shot('all-modules');
      await clickPage('[data-module="'+view+'"]');
      const panel = page.locator('#view-'+view+'.active');
      await panel.waitFor({state:'visible'});
      assert.ok((await panel.innerText()).length > 40,view + ' empty');
      assert.doesNotMatch(await panel.innerText(),/NaN|undefined|Cannot read properties|is not a function/);
      assert.equal(await page.locator('.toast.error').count(),0,view + ' load failed');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth+1),true,name+' '+view+' overflows');
      if (view==='group-monitor') {
        assert.equal(await panel.locator('[data-gm-group-row]').count(),7);
        await shot('group-monitor');
      }
    }
    await clickPage('#return-quota');
    await find('#quota').waitFor();
  }
  async function channelDirectory() {
    const channelName = page.locator('#notification-channel-form [name=name]');
    const edit = 'button[data-channel-id=demo-bark-night][data-notification-action=edit]';
    const save = '#notification-channel-form [type=submit]';
    const enabled = page.locator('#notification-channel-form [name=enabled]');
    await act('manage-channels','#quota');
    await page.locator('#notification-channel-list .notification-channel-row').first().waitFor();
    assert.equal(await page.locator('#notification-channel-list .notification-channel-row').count(),5);
    await shot('channels');
    await clickPage(edit);
    assert.equal(await page.locator('#notification-channel-form textarea:visible').count(),0);
    await channelName.fill('夜班 <轮值> & 手机');
    await clickPage(save);
    await clickPage('#notification-channel-add');
    await channelName.fill('测试飞书群');
    await page.locator('#notification-channel-form [name=type]').selectOption('feishu');
    await clickPage(save);
    await clickPage('#return-quota');
    assert.match(await receipt(),/夜班 <轮值> & 手机/);
    assert.match(await find('#quota-channels').innerText(),/测试飞书群 · 飞书/);
    assert.ok(await find('[name=receivers][value=demo-bark-night]').isChecked());
    assert.equal(await find('[name=receivers]:checked').count(),1);
    await act('manage-channels','#quota');
    await clickPage(edit); await enabled.uncheck(); await clickPage(save);
    await clickPage('#return-quota');
    assert.match(await find('#channel-status').innerText(),/不可用/);
    assert.doesNotMatch(await receipt(),/运维值班群|站长手机/);
    await setChannel('demo-custom-1',true);
    await submit('quota');
    await act('simulate-quota');
    assert.match(await drawer(),/测试飞书群 · 飞书/);
    assert.doesNotMatch(await drawer(),/夜班|运维值班群|站长手机/);
    await close();
    await act('manage-channels','#quota');
    page.once('dialog',dialog=>dialog.accept());
    await clickPage('button[data-channel-id=demo-custom-1][data-notification-action=delete]');
    await clickPage('#return-quota');
    assert.match(await find('#channel-status').innerText(),/已移除的渠道/);
    assert.doesNotMatch(await receipt(),/运维值班群|站长手机/);
    await find('[name=channel-mode][value=all]').check();
    await submit('quota');
    assert.match(await receipt(),/站长手机/);
  }
  const layout = async view => {
    const issues = await page.evaluate(() => {
      const errors = [];
      if (document.documentElement.scrollWidth > innerWidth + 1) errors.push('page overflows');
      const scope = document.getElementById('pool-guard-root')?.shadowRoot || document;
      const root = scope.querySelector('dialog[open]') || scope;
      const body = root.querySelector('.dialog-body');
      if (body && body.scrollWidth > body.clientWidth + 1) errors.push('drawer overflows');
      for (const el of root.querySelectorAll('button,input,textarea,select,.chart,.choices,.flag,.decision,.stat,.kv')) {
        const box = el.getBoundingClientRect();
        if (!box.width || el.closest('dialog:not([open]),[hidden]')) continue;
        const label = el.dataset.act || el.name || el.className;
        if (!el.closest('.table-wrap') && (box.x < -1 || box.right > innerWidth + 1)) errors.push('outside ' + label);
        if (el.matches('button,.choices,.stat,.flag') && el.scrollWidth > el.clientWidth + 2) errors.push('clipped ' + label);
        if (el.matches('.chart') && !el.querySelector('svg path')) errors.push('chart is empty');
      }
      if (!scope.querySelector('.logo svg')) errors.push('icons not loaded');
      return errors;
    });
    assert.deepEqual(issues,[],name + ' ' + view + ': ' + issues.join(', '));
  };
  try {
    await page.goto(target);
    const integrated = await page.locator('#pool-guard-root').count() === 1;
    if (integrated) module = page.locator('#pool-guard-root');
    await act('pause');
    assert.equal(await find('.groups tbody tr').count(),7);
    assert.match(await find('[data-row="12"]').innerText(),/订阅满载/);
    await field('range').selectOption('15');
    await layout('home');
    await shot('home');
    await act('gaps');
    await layout('coverage gaps');
    assert.match(await drawer(),/无合规冷备/);
    assert.match(await drawer(),/余额不足/);
    await close();

    await act('auth-list');
    await layout('pending');
    await act('message','#drawer');
    assert.match(await drawer(),/Token revoked \(401\): Encountered invalidated oauth token for user, failing request/);
    assert.match(await drawer(),/满足保底/);
    await layout('401');
    await shot('401');
    await act('ack');
    assert.match(await button('auth-list').innerText(),/待重授权/);
    await act('auth-list');
    await act('message','#drawer');
    assert.equal(await find('#drawer [data-act="ack"]').count(),0);
    await act('reauth');
    await act('confirm-reauth');
    assert.equal(await find('[data-act="auth-list"]').count(),0);

    await act('incident');
    await layout('incident');
    assert.equal(await field('condition').inputValue(),'revoked');
    await submit('exercise');
    assert.match(await drawer(),/低于保底/);
    assert.match(await drawer(),/#1101/);
    await layout('injected 401');
    await act('detail','#drawer');
    assert.match(await drawer(),/星港/);
    assert.match(await drawer(),/跨组共享/);
    await layout('suggestion');
    await shot('suggestion');
    await act('approve');
    await act('commit');
    assert.match(await drawer(),/#1104/);
    assert.match(await drawer(),/关 → 开/);
    assert.match(await drawer(),/已选中/);
    assert.ok(await button('undo','#drawer').isDisabled());
    await layout('receipt');
    await close();

    await nav('pool');
    await field('alert').check();
    await find('input[type=search]').fill('1101');
    assert.equal(await find('.accounts tbody tr').count(),1);
    await layout('pool');
    await act('account','#accounts');
    assert.match(await drawer(),/禁止自动重开/);
    await layout('account');
    await page.keyboard.press('Escape');
    await find('input[type=search]').fill('');
    await find('input[name=type][value=key]').check();
    await layout('suppliers');

    await nav('replay');
    await find('[name=replay-mode][value=history]').check();
    assert.equal(await field('time').getAttribute('max'),'12');
    await act('next-step');
    assert.equal(await field('time').inputValue(),'1');
    await field('trace').selectOption('1');
    assert.equal(await field('time').getAttribute('max'),'120');
    await act('play');
    await page.waitForFunction(()=>Number((document.getElementById('pool-guard-root')?.shadowRoot || document).querySelector('[name=time]').value)>0);
    await act('play');
    await field('minScore').fill('100');
    await submit('scenario');
    assert.equal(await find('#comparison [data-act=seek]').count(),0);
    await find('[name=replay-mode][value=sim]').check();
    await field('case').selectOption('empty');
    assert.ok(await find('#comparison [data-act=seek]').count()>0);
    await act('seek');
    await layout('simulation');
    await shot('replay');

    await reset();
    await nav('policy');
    assert.equal(await find('input[name=cold][value="1108"]').isDisabled(),true);
    await find('input[name=cold][value="1104"]').uncheck();
    assert.match(await find('#preview').innerText(),/云岸/);
    await act('trial');
    await layout('draft comparison');
    assert.match(await drawer(),/#1104/);
    assert.match(await drawer(),/#1105/);
    await field('trial-case').selectOption('client');
    assert.match(await drawer(),/没有触发变更/);
    await close();
    assert.equal(await find('input[name=cold][value="1104"]').isChecked(),false);
    await field('recover').fill('10');
    await submit('policy');
    assert.match(await find('#policy .form-feedback').innerText(),/恢复错误率/);
    await field('recover').fill('2');
    await submit('policy');
    await layout('policy');
    await shot('policy');
    await act('route');
    assert.match(await drawer(),/abnormal/);
    await close();
    await act('detail','#preview');
    await act('approve');
    await act('commit');
    assert.match(await find('#drawer pre').innerText(),/#1105/);
    await close();
    await act('incident');
    await field('condition').selectOption('ok');
    await submit('exercise');
    assert.equal(await button('undo','#drawer').isEnabled(),true);
    await act('undo','#drawer');
    await act('rollback');
    assert.match(await drawer(),/已回收冷备/);
    await close();
    await field('group').selectOption('32');
    await field('tune').check();
    await submit('policy');
    await act('confirm-auto');
    assert.match(await find('#lease-list').innerText(),/10 → 5/);
    await act('freeze');
    assert.ok(await button('undo').isDisabled());
    await act('freeze','#top');

    await nav('quality');
    await field('group').selectOption('11');
    await layout('quality');
    await shot('quality');
    await field('strict').check();
    await field('samples').fill('2');
    await submit('quality');
    assert.match(await find('#quality .form-feedback').innerText(),/严格模式/);
    await field('samples').fill('3');
    await field('enabled').check();
    await field('every').fill('1');
    assert.match(await find('#probe-budget').innerText(),/全天轮询受预算限制/);
    await find('input[name=scope][value="1101"]').uncheck();
    await submit('quality');
    await act('tick');
    assert.match(await find('.runs').innerText(),/#1103/);
    await field('tester').selectOption('mismatch');
    await act('next');
    assert.match(await find('[data-qid="1104"]').innerText(),/候选不符/);
    await act('result');
    assert.match(await drawer(),/指纹候选不符/);
    await layout('evidence');
    await close();
    await field('tester').selectOption('normal');
    await act('queue');
    await act('stop-queue');
    assert.ok(await button('queue').isEnabled());
    await act('prompt');
    await field('prompt').fill('新的题目 <img src=x onerror=alert(1)>');
    await field('update').check();
    await submit('global-prompt');
    assert.match(await find('#quality').innerText(),/题目 v2/);
    assert.match(await find('[data-qid="1105"]').innerText(),/未验证/);
    await act('prompt');
    assert.equal(await find('#drawer img').count(),0);
    assert.match(await field('prompt').inputValue(),/<img/);
    await act('default-prompt');
    assert.match(await field('prompt').inputValue(),/鹈鹕/);
    await close();

    await nav('log');
    await act('send');
    await field('fail').selectOption('demo-bark');
    await submit('send-example');
    assert.match(await drawer(),/发送失败/);
    await close();
    await find('input[name=delivery][value=failed]').check();
    assert.equal(await find('.events tbody tr').count(),1);
    await act('message','.events');
    await act('retry');
    assert.match(await drawer(),/2 次 · 模拟送达/);
    await close();
    assert.equal(await find('.events tbody tr').count(),0);
    await find('input[name=delivery][value=all]').check();
    await layout('audit');
    await shot('log');
    await act('settings','#tools');
    await layout('settings');
    await find('input[name=topics][value=change]').uncheck();
    await submit('settings');
    assert.match(await find('#settings .form-feedback').innerText(),/通知/);
    await find('input[name=topics][value=change]').check();
    await field('tick').selectOption('15');
    await submit('settings');
    assert.match(await find('.clock').innerText(),/15s/);
    await reset();
    assert.match(await button('auth-list').innerText(),/401 待确认 1/);
    await act('quota-list');
    assert.match(await drawer(),/2 个分组 · 3 个低额订阅/);
    await layout('low subscriptions');
    await act('quota-group','#drawer');
    assert.equal(await field('group').inputValue(),'11');
    assert.equal(await field('low5').inputValue(),'15');
    assert.ok(await field('low7').isDisabled());
    assert.match(await receipt(),/P2.*5h 剩余 8%/);
    assert.match(await receipt(),/12-29 21:00/);
    assert.match(await receipt(),/站长手机 · Bark、运维值班群 · Telegram/);
    await layout('quota'); await shot('quota');
    await find('[name=limit-mode][value=local]').check();
    await field('low7').fill('5');
    await submit('quota');
    assert.match(await find('#quota .form-feedback').innerText(),/紧急阈值/);
    await field('low7').fill('24');
    await field('low5').fill('20');
    await find('[name=channel-mode][value=custom]').check();
    await setChannel('demo-bark',false); await setChannel('demo-telegram',false);
    assert.ok(await find('[name=receivers][value=demo-email]').isDisabled());
    await submit('quota');
    assert.match(await find('#quota .form-feedback').innerText(),/请选择至少一个/);
    await setChannel('demo-bark-night',true);
    await find('[name=watch-mode][value=custom]').check();
    await find('[name=watch][value="1110"]').uncheck();
    await field('quota-case').selectOption('week');
    assert.equal(await find('[name=quota-test] option').count(),2);
    assert.ok(await button('simulate-quota').isDisabled());
    assert.match(await receipt(),/7d 剩余 24%/);
    await submit('quota');
    await layout('custom quota');
    await act('simulate-quota');
    assert.match(await drawer(),/夜班手机 · Bark/);
    assert.doesNotMatch(await drawer(),/站长手机|运维值班群/);
    assert.match(await drawer(),/模拟送达/);
    await shot('quota-notification');
    await close();
    await field('quota-case').selectOption('critical');
    assert.match(await receipt(),/P1.*紧急/);
    await field('quota-case').selectOption('empty');
    assert.match(await receipt(),/已耗尽/);
    await field('quota-case').selectOption('soon');
    assert.match(await receipt(),/距重置 ≤ 30 分钟/);
    await field('quota-case').selectOption('reset');
    assert.match(await receipt(),/已确认重置/);
    await field('quota-case').selectOption('current');
    assert.match(await receipt(),/5h 剩余 8%/);
    await act('quota-log','#quota');
    assert.equal(await field('log-group').inputValue(),'11');
    assert.equal(await field('topic').inputValue(),'quota');
    assert.match(await find('table.events').innerText(),/演练 · 7d 剩余 24%/);
    await nav('quota');
    await field('group').selectOption('12');
    assert.equal(await field('low7').inputValue(),'15');
    assert.match(await receipt(),/P1.*7d 剩余 11%/);
    await field('enabled').uncheck();
    await submit('quota');
    await act('simulate-quota');
    assert.match(await drawer(),/本组仅记录/);
    assert.doesNotMatch(await drawer(),/模拟送达/);
    await close();
    await field('group').selectOption('32');
    assert.match(await find('#quota').innerText(),/没有 OAuth 订阅账号/);
    assert.ok(await button('simulate-quota').isDisabled());
    await field('group').selectOption('41');
    assert.match(await receipt(),/暂无有效快照/);
    await field('group').selectOption('11');
    assert.equal(await field('low5').inputValue(),'20');
    assert.match(await receipt(),/夜班手机/);
    if (integrated) {
      if (['desktop','mobile'].includes(name)) await originalViews();
      await channelDirectory();
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
    console.log(name + ' ' + width + ' x ' + height + ' passed, zero external requests or console errors');
  } catch (error) {
    await shot('failed').catch(()=>{});
    console.error({name,errors,external});
    throw error;
  } finally {
    await context.close();
  }
}

async function main() {
  console.log('Screenshots: ' + directory);
  const browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined});
  try {
    for (const spec of screens) await check(browser,spec);
  } finally {
    await browser.close();
  }
}
main().catch(error=>{ console.error(error); process.exitCode = 1; });

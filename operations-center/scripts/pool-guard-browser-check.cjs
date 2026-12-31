'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const { startPreview } = require('./pool-guard-preview.cjs');

async function run() {
  const preview = await startPreview({port:0});
  const origin = 'http://127.0.0.1:' + preview.port;
  const shots = process.env.POOL_GUARD_SHOTS && await fs.mkdtemp(path.join(process.env.POOL_GUARD_SHOTS,'guard-ui-'));
  if (shots) console.log('Screenshots: ' + shots);
  const errors=[];
  let browser;
  try {
    browser = await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined});
    for (const [width,height] of [[1440,1000],[1060,900],[390,844],[320,740]]) {
      const page=await browser.newPage({ viewport:{width,height} });
      page.setDefaultTimeout(6000);
      page.on('pageerror',error=>errors.push(error.message));
      page.on('console',msg=>{if(['warning','error'].includes(msg.type()))errors.push(msg.text());});
      page.on('dialog',dialog=>dialog.accept());
      await page.route('**/*',route=>{
        if (route.request().url().startsWith(origin+'/')) return route.continue();
        errors.push('Offsite request');return route.abort();
      });
      const shot=async name=>{
        if(shots)await page.screenshot({path:path.join(shots,`${width}-${name}.png`)});
        const extra=await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth);
        assert.ok(extra<=1,`${name} overflow ${extra}px on ${width}`);
      };
      const root=page.locator('#pg-root');
      const button=key=>root.locator(`[data-pg="${key}"]`).first();
      const tab=key=>root.locator(`[data-pg=tab][data-tab="${key}"]`).click();
      const field=key=>root.locator(`[data-field="${key}"]`);
      const select=(key,value)=>root.locator(`[data-filter="${key}"]`).selectOption(value);
      const group=(id)=>root.locator(`[data-group-choice="group"][value="${id}"]`);
      const save=async ()=>{
        const pending=page.waitForResponse(r=>r.url().endsWith('/api/pool-guard/settings'));
        await button('save').click();
        const result=await pending;
        assert.equal(result.status(),200,await result.text());
        await page.locator('#pg-root:not([inert]) [data-pg="save"]:disabled').waitFor();
      };
      await page.goto(origin+'/preview');
      await root.locator('.pg-kpis').waitFor();
      assert.equal(await page.locator('.module-tab').count(),18);
      await shot('overview');
      await tab('accounts');
      await root.locator('[data-search]').fill('1101');
      assert.match(await root.innerText(),/8%/);
      await shot('accounts');
      await tab('quota');
      await group('12').check();
      await root.getByText('华北 05').first().waitFor();
      await group('12').uncheck();
      await root.getByText('华东 01').first().waitFor();
      await root.locator('[data-nullable=quota]').selectOption('own');
      await field('quota.low5h').fill('17');
      await root.locator('[data-nullable=channelIds]').selectOption('own');
      await root.locator('[data-list=channelIds][value=b]').check();
      await save();
      assert.equal(await field('quota.low5h').inputValue(),'17');
      await shot('quota');
      await button('channels').click();
      await page.locator('[data-notification-action=edit][data-channel-id=b]').click();
      const form=page.locator('#notification-channel-form');
      const schedule=form.locator('[data-bark-period]');
      assert.equal(await form.locator('[name=barkDeviceKey]').inputValue(),'');
      assert.equal(await form.locator('[name=barkDeviceKey]').getAttribute('required'),null);
      assert.equal(await form.locator('textarea:visible').count(),0);
      assert.equal(await form.locator('[name=barkScheduleEnabled]').isChecked(),true);
      await form.locator('[data-bark-add-period]').click();
      await schedule.last().locator('[data-bark-period-start]').fill('07:00');
      await schedule.last().locator('[data-bark-period-end]').fill('15:00');
      assert.match(await form.locator('output').innerText(),/重叠/);
      await schedule.last().locator('[data-bark-period-start]').fill('08:00');
      await schedule.last().locator('select').selectOption('timeSensitive');
      assert.match(await form.locator('output').innerText(),/2 个时段/);
      await shot('schedule');
      const submit=page.waitForRequest(r=>r.method()==='PUT'&&r.url().endsWith('/notification-channels/b'));
      await form.locator('[type=submit]').click();
      const payload=(await submit).postDataJSON();
      assert.equal(payload.credentials,undefined);
      assert.equal(payload.config.levelSchedule.periods.length,2);
      assert.equal(payload.config.levelSchedule.periods[1].level,'timeSensitive');
      await page.locator('#notification-channel-dialog').waitFor({state:'hidden'});
      await page.locator('#notification-back-pool').click();
      await root.locator('.pg-preview').waitFor();
      assert.ok(await root.locator('[data-list=channelIds][value=b]').isChecked());
      await tab('policy');
      await field('model').fill('gpt-test');
      await root.locator('[data-list=reserveIds][value="1104"]').check();
      assert.equal(await root.locator('[data-list=reserveIds][value="1106"]').isDisabled(),true);
      await shot('policy');
      await button('trial').click();
      await root.getByText('试算结果').waitFor();
      await select('scenario','failure');
      await button('run').click();
      await root.getByText('30 / 100').first().waitFor();
      await shot('simulate');
      await button('strategy').click();
      await save();
      await tab('quality');
      await root.locator('[data-list="probe.ids"][value="1104"]').check();
      await save();
      await shot('quality');
      await tab('audit');
      await shot('audit');
      await button('global').click();
      await shot('global');
      assert.equal(preview.fixture.state.edits.length,0);
      assert.equal(preview.fixture.state.sent.length,0);
      assert.equal(preview.fixture.state.probes.length,0);
      assert.deepEqual(errors,[]);
      console.log(width+'px passed');
      await page.close();
      const f=preview.fixture;
      await f.save({channelIds:null,quota:null,reserveIds:[],probe:f.cfg().groups['11']?{...f.cfg().groups['11'].probe,ids:[]}:{}},'11');
      stateReset(f.state.channels.find(c=>c.id==='b'));
    }
  } catch(error) { console.error(errors); throw error; }
  finally { await browser?.close();await preview.stop(); }
}
function stateReset(channel) { channel.config.levelSchedule.periods.length=1; }
run().catch(error=>{ console.error(error); process.exitCode=1; });

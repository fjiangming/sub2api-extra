'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const { startPreview } = require('./conversation-logs-live-preview.cjs');

async function main() {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'sub2api-compaction-browser-'));
  const browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});
  try {
    for(const [name,width,height,colorScheme] of [['desktop',1440,1000,'light'],['mobile',390,844,'light'],['narrow',320,740,'light'],['dark',1440,1000,'dark']]) {
      const preview=await startPreview({port:0}),context=await browser.newContext({viewport:{width,height},colorScheme});
      try {
        preview.archive.processor.canWork=()=>false;
        const f=preview.fixture, db=f.store.db, original=db.prepare('SELECT id,original,masked FROM cl_records ORDER BY id').all();
        db.exec('CREATE TABLE fixture_padding(body BLOB); INSERT INTO fixture_padding VALUES(zeroblob(16777216)); DROP TABLE fixture_padding');
        db.pragma('wal_checkpoint(TRUNCATE)');
        const page=await context.newPage(),errors=[],external=[];
        page.on('pageerror',error=>errors.push(error.message));
        page.on('request',request=>{if(!request.url().startsWith(`http://127.0.0.1:${preview.port}/`)&&!/^(blob:|data:)/.test(request.url()))external.push(request.url());});
        await page.goto(`http://127.0.0.1:${preview.port}/preview`);await page.locator('#cl-tab-collection').click();
        await page.locator('#cl-compaction').filter({hasText:'保存已开启'}).waitFor();
        assert(await page.locator('[data-compact-start]').isDisabled());
        f.store.configure({...f.store.policy(),enabled:false});
        await page.locator('[data-compact-refresh]').click();
        await page.waitForFunction(()=>document.querySelector('[data-compact-start]')?.disabled===false);
        const shot=async suffix=>{
          await page.locator('#cl-compaction').scrollIntoViewIfNeeded();
          assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,name+' horizontal overflow');
          const clipped=await page.locator('#cl-compaction button').evaluateAll(nodes=>nodes.filter(n=>n.getBoundingClientRect().right>innerWidth+1||n.scrollWidth>n.clientWidth+1).map(n=>n.textContent));
          assert.deepEqual(clipped,[],name+' clipped controls');
          await page.screenshot({path:path.join(directory,name+'-'+suffix+'.png'),fullPage:true});
        };
        await shot('ready');
        page.once('dialog',dialog=>{assert(dialog.message().includes('CPU'));return dialog.dismiss();});
        await page.locator('[data-compact-start]').click();assert.equal(preview.compaction.status().job,null);
        preview.compaction.settleMs=6000;
        page.once('dialog',dialog=>dialog.accept());await page.locator('[data-compact-start]').click();
        await page.locator('[data-compact-stop]').waitFor();await shot('running');
        await page.reload();await page.locator('[data-compact-stop]').waitFor();
        assert.equal(await page.locator('#cl-tab-collection').getAttribute('aria-selected'),'true');
        await page.locator('[data-compact-stop]').click();await page.locator('#cl-compaction').filter({hasText:'数据库压缩已停止'}).waitFor();
        assert.deepEqual(db.prepare('SELECT id,original,masked FROM cl_records ORDER BY id').all(),original);
        preview.compaction.settleMs=50;
        page.once('dialog',dialog=>dialog.accept());await page.locator('[data-compact-start]').click();
        await page.locator('#cl-compaction').filter({hasText:'数据库压缩完成'}).waitFor({timeout:20000});
        await shot('done');
        assert(preview.compaction.status().job.before_bytes-preview.compaction.status().job.after_bytes>15*1024**2);
        assert.deepEqual(db.prepare('SELECT id,original,masked FROM cl_records ORDER BY id').all(),original);
        assert.equal(f.store.policy().enabled,false);assert.equal(preview.push.store.policy().enabled,false);
        await page.reload();await page.locator('#cl-tab-collection').click();
        await page.locator('#cl-compaction').filter({hasText:'数据库压缩完成'}).waitFor();
        assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
        console.log(name+': disabled guard, confirmation, reload during maintenance, stop, real vacuum, persisted result, data preservation and responsive layout passed');
      } finally {await context.close();await preview.stop();}
    }
    console.log('Screenshots: '+directory);
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});

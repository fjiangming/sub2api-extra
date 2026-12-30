'use strict';

const express = require('express');
const { randomUUID } = require('node:crypto');
const { fixture } = require('../tests/pool-guard-fixture');
const { createApp } = require('../src/app');
const { AuthService } = require('../src/auth');

async function startPreview({ port = Number(process.env.POOL_GUARD_PREVIEW_PORT || 19924) } = {}) {
  const f = await fixture({ realTime:true, withWrites:true });
  const { config, provider, service, state } = f;
  config.env = 'development';
  const auth = new AuthService(config);
  const outer = express();
  // No provider URL or secret is used in this isolated, loopback-only fixture.
  for (const row of state.channels.filter(c=>c.type==='bark')) {
    delete row.credentials;
    row.credentialFields = [{name:'deviceKey',masked:'****0000'}];
    row.config = { ...row.config, level:'timeSensitive', endpoint:'https://api.day.app/push', group:'站长值班',
      levelSchedule:{ enabled:true, timezone:'Asia/Shanghai', periods:[{start:'22:00',end:'08:00',level:'passive'}] } };
  }
  provider.saveNotificationChannel = async (input,id) => {
    const old = state.channels.findIndex(c => c.id===id);
    const row = { id:id || randomUUID(), name:input.name,type:input.type,enabled:input.enabled,config:input.config,
      credentialFields:input.type==='bark' ? [{name:'deviceKey',masked:'****0000'}] : [] };
    if (old < 0) state.channels.push(row);
    else state.channels[old]=row;
    return row;
  };
  provider.deleteNotificationChannel = async id => { state.channels = state.channels.filter(c=>c.id!==id); };
  provider.testNotificationChannel = async () => ({ simulated:true });
  const settings = { getStatus:()=>({
    databaseSetupEnabled:false, setupRequired:false,
    database:{ read:{ configured:true,source:'environment',connection:{ user:'test',database:'pool_guard_fixture' } },
      maintenance:{ configured:false } },
    authentication:{ mode:'local',sub2apiBaseUrlConfigured:false },
    cleanup:{ enabled:false,previewTtlMinutes:60,retention:{},automatic:{ enabled:false,time:'03:00',targets:[],backupWaitMinutes:15 } }
  }) };
  outer.get('/preview', async (req,res,next)=>{
    try { await auth.login(req,res,{ username:config.adminUser,password:config.adminPassword }); res.redirect('/#pool-guard'); }
    catch(error){ next(error); }
  });
  outer.use((req,res,next)=>{
    if (req.method!=='GET' && !/^\/api\/(auth\/|pool-guard\/|settings\/notification-channels)/.test(req.path)) {
      return res.status(403).json({ error:{ message:'隔离预览仅开放号池保障与示例渠道。' } });
    }
    next();
  });
  const metrics = { getOverview:()=>({activity:{dau:0,mau:0},usage:{requests_today:0,spend_month:0},users:{available_users:0,new_month:0},
    timezones:{usage:'Asia/Shanghai',finance:'Asia/Shanghai'},payments:[],coverage:{daily_from:'2026-11-22'},generatedAt:new Date().toISOString()}) };
  outer.use(createApp({ config,auth,settings,metrics,database:{},poolGuard:service,providerMonitor:provider }));
  await service.scan();
  await f.settle();
  service.start();
  let server;
  try {
    for (let i=0;i<20 && !server;i++) {
      try {
        server = await new Promise((resolve,reject)=>{
          const listener=outer.listen({host:'127.0.0.1',port,exclusive:true},()=>resolve(listener));
          listener.once('error',reject);
        });
      } catch(error) { if (error.code!=='EADDRINUSE' || i===19) throw error; port++; }
    }
  } catch(error) { auth.close(); await f.close(); throw error; }
  let stopped=false;
  return {port:server.address().port,fixture:f,async stop(){
    if (stopped) return;
    stopped=true;
    auth.close(); server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await f.close();
  }};
}
if (require.main===module) startPreview().then(preview=>{
  console.log(`Operations Center, isolated fixture (no real sends/writes): http://127.0.0.1:${preview.port}/preview`);
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>preview.stop().then(()=>process.exit(0)));
}).catch(error=>{console.error(error);process.exitCode=1;});
module.exports={startPreview};

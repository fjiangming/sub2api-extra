'use strict';

// In-memory transport for the original operations UI. Nothing here reads a real session or server.
function createCenterPreview() {
  const $ = id => document.getElementById(id);
  const channels = PoolAlerts.catalog(PoolAlerts.fixtures);
  let channelId = 0, guard, nextPanel;
  const timezone = 'Asia/Shanghai';
  const generatedAt = new Date(PoolGuard.BASE).toISOString();
  const today = '2026-12-29';
  const date = (start,days) => new Date(Date.parse(start) + 86400000*days).toISOString().slice(0,10);
  const ranges = { start:date(today,-6), end:today, days:7 };
  const pagination = { total:0, page:1, pages:1, totalPages:1, pageSize:20, hasNext:false };
  const empty = { items:[], ...pagination, pagination };
  const settings = {
    databaseSetupEnabled:false, setupRequired:false,
    database:{ read:{configured:true, source:'environment',connection:{user:'demo_read',database:'operations_demo'}},maintenance:{ configured:false } },
    authentication:{ mode:'sub2api',sub2apiBaseUrlConfigured:false },
    cleanup:{ enabled:false,previewTtlMinutes:60,retention:{}, automatic:{enabled:false,time:'03:00',targets:[],backupWaitMinutes:15} }
  };
  function channelApi(path, options) {
    const method = options.method || 'GET';
    const [,id,action] = path.match(/^\/api\/settings\/notification-channels(?:\/([^/]+)(?:\/(test))?)?$/) || [];
    if (!id && method==='GET') return { items: structuredClone(channels) };
    const index = channels.findIndex(c=>c.id===id);
    if (id && index < 0) throw new Error('示例渠道已移除');
    if (action==='test' && method==='POST') {
      if (!channels[index].enabled) throw new Error('该渠道已停用');
      return { simulated:true };
    }
    if (method==='DELETE' && index>=0) { channels.splice(index,1); return null; }
    if (method==='PUT' && index>=0 || method==='POST' && !id) {
      const { name,type,enabled,config } = JSON.parse(options.body);
      if (!name?.trim() || name.length > 120 || !Object.hasOwn(PoolAlerts.types,type)) throw new Error('请检查渠道名称与类型');
      const row = { id:id || 'demo-custom-' + (++channelId),name:name.trim(),type,enabled:enabled===true };
      if (type==='bark') row.config={ level:config?.level,levelSchedule:config?.levelSchedule };
      if (index>=0) channels[index] = row;
      else channels.push(row);
      return { ...row };
    }
    throw new Error('离线目录不支持此操作');
  }

  function groupData(path,params) {
    const items = guard.groups().map(g=>{
      const status = g.condition==='stale' ? 'pending' : PoolGuard.metrics(g).rate > g.p.error ? 'failed' : 'ok';
      const accounts = g.accounts.map(a=>({ id:a.id,name:a.name,rate:a.ratio || 1,status:a.active?'active':'inactive',
        schedulable:a.on,comparison:a.active?'normal':'skipped' }));
      const history = status==='pending' ? [] : Array.from({length:10},(_,i)=>{
        const bad = status==='failed' && [0,1,4].includes(i);
        return { at:new Date(PoolGuard.BASE-60000*i).toISOString(),status:bad?'failed':'ok',model:g.model,profileRevision:1,
          httpStatus:bad?503:200,code:bad?'HTTP 503':'请求成功',elapsedMs:bad?2741:659+9*g.id+i };
      });
      return {id:String(g.id),name:g.name,platform:g.platform.toLowerCase(),rate:1.25,groupStatus:'active',
        profile:{model:g.model,keyConfigured:true,protocol:'responses',revision:1},accounts,accountCount:accounts.length,
        enabledAccounts:accounts.filter(a=>a.status==='active').length,anomalyCount:0,unknownCount:0,
        status,history,result:history[0] || null};
    });
    if (path.endsWith('/findings')) return { ...empty,summary:{open:0,unknown:0,resolved:0} };
    if (path.includes('/groups/')) return items.find(g=>g.id===path.split('/').pop());
    const count = status=>items.filter(g=>g.status===status).length;
    const search = params.get('search')?.trim().toLowerCase();
    const platform = params.get('platform');
    const shown = items.filter(g=>(!search || (g.name+g.profile.model+g.id).toLowerCase().includes(search)) &&
      (!platform || platform==='all' || g.platform===platform));
    return { ...pagination, items:shown,total:shown.length,
      summary:{groups:items.length,activeGroups:items.length,ok:count('ok'),failed:count('failed'),pending:count('pending'),
        anomalies:0,anomalyGroups:0,unknown:0},
      policy:{ automatic:false,revision:1,intervalMinutes:10,timeoutSeconds:30,concurrency:2,maxOutputTokens:32 },
      histories:Object.fromEntries(items.map(g=>[g.id,g.history])),source:{ready:true,at:generatedAt},
      platforms:[...new Set(items.map(g=>g.platform))],run:null };
  }

  function metrics(path,params) {
    const end = params.get('end') || today;
    const start = params.get('start') || date(end,-29);
    const days = Math.min(365,Math.max(1,1+(Date.parse(end)-Date.parse(start))/86400000));
    const range = { start,end,days };
    const trend = Array.from({length:days},(_,i)=>{
      const total_requests = 63250 + i*725 + Math.round(5700*Math.sin(1.8*i));
      return {date:date(start,i),total_requests,total_tokens:total_requests*284,actual_cost:total_requests*.008,
        activeUsers:345+i*3+Math.round(Math.sin(i)*24),newUsers:12+(i*11)%17};
    });
    const total = key=>trend.reduce((n,row)=>n+row[key],0);
    const payments = trend.map(r=>({date:r.date,currency:'CNY',gross_received:r.newUsers*24}));
    const gross = payments.reduce((n,r)=>n+r.gross_received,0);
    if (path==='/api/overview') return { generatedAt,timezones:{usage:timezone,finance:timezone}, activity:{dau:trend.at(-1).activeUsers,mau:952},
      usage:{requests_today:trend.at(-1).total_requests,spend_month:total('actual_cost')}, users:{available_users:1680,new_month:total('newUsers')},
      payments:[{currency:'CNY',orders_month:total('newUsers'),paid_month:gross}], coverage:{daily_from:start} };
    if (path.endsWith('/users')) return { timezone,trend,summary:{ active_users:952,new_users:total('newUsers'),
      first_observed_users:276,retained_users:1732,available_users:1680 },activation7d:{rate:.74,activated_7d:74,mature_registrations:100},
      cohorts:trend.map(r=>({cohort_date:r.date,registered:r.newUsers,retained_d1:11,retained_d7:8,retained_d30:6})) };
    if (path.endsWith('/finance')) return { timezone,payments,refunds:[],anomalies:{},caveats:[],
      credits:payments.map(p=>({date:p.date,source:'充值',events:p.gross_received/24,credited_amount:p.gross_received})),
      summary:[{currency:'CNY',order_type:'充值',gross_received:gross,netReceived:gross,estimated_cash_refund:0,orders:total('newUsers')}] };
    const stats = requests=>({ requests,input_tokens:requests*223,output_tokens:requests*61,total_tokens:requests*284,
      actual_cost:requests*.008,total_cost:requests*.009,account_cost:requests*.006,average_duration_ms:1658 });
    const n = total('total_requests');
    if (path.endsWith('/dimensions')) return { rows:guard.groups().map((g,i)=>({
      label:params.get('dimension')==='model'?g.model:g.name,...stats(Math.round(n*[.36,.2,.13,.09,.06,.12,.04][i]))
    })) };
    return { timezone,trend,range,summary:{ ...stats(n), total_requests:n,active_users:952 },
      coverage:{stored_buckets:days,available_from:start},limitations:[] };
  }

  function fixture(path,params) {
    const options = { today,earliest:date(today,-90),defaultRange:ranges,timezone,maxDays:90,platforms:['openai','anthropic','gemini'] };
    const range = { ...ranges,start:params.get('start') || ranges.start,end:params.get('end') || today };
    const common = { ...empty,generatedAt,timezone,query:{range},range,warnings:[],groups:[],trend:[],summary:{} };
    if (path.startsWith('/api/group-monitor')) return groupData(path,params);
    if (path.startsWith('/api/metrics/') || path==='/api/overview') return metrics(path,params);
    switch (path) {
      case '/api/settings':return settings;
      case '/api/latency/options':return options;
      case '/api/latency/requests':return { ...common,summary:{ records:0,slow_records:0,error_records:0,ttft_samples:0 } };
      case '/api/latency/live':return { ...common,status:{enabled:false,bytes:0,maxBytes:0,droppedEvents:0} };
      case '/api/request-errors/options':return { ...options, outcomes:{},causes:{upstream:'上游'},failureTypes:{http:'HTTP 错误'} };
      case '/api/request-errors/report': {
        const summary = { failed:0,http:0,stream:0,affectedUsers:0,recovered:0,total:0,sourceRows:0,failedAttempts:0,
          disconnected:0,unknown:0,unlinked:0,retryFailed:0 };
        const days = Array.from({ length:Math.min(365,Math.max(1,(Date.parse(range.end)-Date.parse(range.start))/86400000+1)) },
          (_,i)=>({ ...summary,date:date(range.start,i) }));
        return { ...common,days,summary,selected:summary,options:{ groups:guard.groups().map(g=>({id:g.id,name:g.name})),providers:[] },matrix:[],failureTypes:[] };
      }
      case '/api/conversation-logs/status': return { timezone,configured:false,records:0,gaps:0,storage:{},diskBytes:0,
        policy:{ enabled:false,version:1,excludedUserIds:[],allowedModels:[],mode:'masked',retention:7,capacity:1024,reserve:128 } };
      case '/api/conversation-logs/records':
      case '/api/conversation-logs/sessions':return { ...common,summary:{ total:0,requests:0 } };
      case '/api/user-profiles/options':return options;
      case '/api/user-profiles':return { ...common,coverage:{selected:{status:'matched'}},recent:{...range,available:true},
        platforms:[],models:{requests:[],tokens:[],cost:[]},concentration:[],attention:{declining:0,low_balance:0},
        summary:{users:0,cost:0,requests:0,tokens:0,multi_users:0} };
      case '/api/user-profiles/users':return { ...common,totalConsumption:0 };
      case '/api/user-messages/status':return {deliveryEnabled:false};
      case '/api/domain-access/options':return { ...options,domains:['old.example'],target:'api.example',defaultStart:range.start };
      case '/api/domain-access/report':return { ...common,query:range,days:Array.from({length:7},(_,i)=>({
        date:date(range.end,i-6),old:89-i*7,target:230+i*19 })),target:'api.example',
        summary:{ users:137,periodUsers:52,requests:476,unknown:0 },status:{status:'ready',identitySource:{},gaps:[]} };
      case '/api/billing-recovery/status':return { automaticEnabled:false,credentialsConfigured:false };
      case '/api/cost-analysis/daily-profit':
      case '/api/cost-analysis/accounting/report':
        return { ...common,periods:[],providerSummaries:[],summary:{ days:0,completeDays:0 },cumulative:{},currency:'CNY',notices:[] };
      case '/api/cost-analysis/accounting/balances':return { ...empty,userBalance:0,capturedAt:generatedAt };
      case '/api/cost-analysis/accounting/provider-balances':return { ...empty,summary:{} };
      case '/api/cost-analysis/automatic-income/users':return { ...empty,summary:{} };
      case '/api/storage':return { generatedAt,database:{database:'operations_demo',database_bytes:5033164800},
        totals:{candidateBytes:2936012800,protectedBytes:2097152000},growth:{available:true,databaseBytesPerDay:33554432,sampleCount:15},
        maintenance:{},physicalReleaseNote:'候选关系大小不等于实际可释放空间。',filesystem:{ reason:'离线演示不读取主机磁盘。' },
        relations:[{schema_name:'public',table_name:'usage_logs',cleanupCandidate:true,total_bytes:2936012800,
          heap_bytes:2097152000,index_bytes:838860800,estimated_live_rows:754421,estimated_dead_rows:659,last_autovacuum:generatedAt}] };
      case '/api/retention/policy':return { cleanupEnabled:false,nativeConfiguration:{note:'离线评审，执行已禁用。'},
        policies:[{id:'usage',label:'用量明细',tables:['usage_logs'],retentionDays:90,effect:'保留日汇总'}] };
      case '/api/retention/automation':return { ...settings.cleanup.automatic,schedule:{time:'03:00',timezone},blockers:[] };
      case '/api/capabilities':return { version:{version:'0.2.30'},configuredTimezone:timezone,
        schema:{ compatible:true,missingRequired:[],checkedAt:generatedAt,tables:Object.fromEntries(
          ['users','usage_logs','accounts','groups'].map(name=>[name,{exists:true,columns:['id','created_at','updated_at']}])) } };
      default:return common;
    }
  }

  async function api(url,options={}) {
    const [path,query] = url.split('?');
    if (path.startsWith('/api/settings/notification-channels')) return channelApi(path,options);
    if (options.method && options.method!=='GET') throw new Error('原模块为离线只读预览，未提交任何操作。');
    return structuredClone(fixture(path,new URLSearchParams(query)));
  }
  function mount(navigate) {
    const root = $('pool-guard-root').attachShadow({mode:'open'});
    root.append($('guard-template').content.cloneNode(true));
    guard = createPoolGuard(root,{api,openChannels:()=>{
      navigate('settings');
      requestAnimationFrame(()=>$('preview-channels').scrollIntoView({block:'start'}));
    }});
    const returnToQuota = () => { nextPanel = 'quota'; navigate('pool-guard'); };
    const channelsPanel = $('notification-channel-list').closest('.panel');
    channelsPanel.id = 'preview-channels';
    $('settings-metrics').after(channelsPanel);
    channelsPanel.querySelector('.panel-heading p').textContent = '离线示例目录 · 号池保障与供应商分组共用';
    const add = $('notification-channel-add');
    const back = $('notification-back-pool');
    back.id = 'return-quota';
    back.className = 'button secondary';
    back.type = 'button';
    back.innerHTML = '<i data-lucide="bell-ring"></i><span>号池保障 · 额度提醒</span>';
    back.addEventListener('click',returnToQuota);
    const actions = document.createElement('div');
    actions.className='preview-shortcuts';
    add.replaceWith(actions);
    actions.append(back,add);
    const form = $('notification-channel-form');
    for (const field of [form.elements.config,form.elements.credentials,form.elements.barkDeviceKey,form.elements.barkEndpoint]) {
      field.disabled = true;
      field.closest('label').hidden = true;
    }
    form.querySelector('p.muted').textContent = '仅保存本次演示的名称、类型、启用状态及 Bark 提醒级别。无真实凭据，不发送消息。';
    document.querySelectorAll('#view-settings form,#login-view').forEach(el=>el.inert=true);
    const protect = ()=>{
      document.querySelectorAll('input[type=password]:not(:disabled),#view-settings form:not([inert])').forEach(el=>{
        if (el.tagName==='FORM') el.inert=true;
        else { el.disabled=true; el.placeholder='离线只读'; }
      });
    };
    protect();
    new MutationObserver(changes=>{
      if (changes.some(c=>Array.from(c.addedNodes).some(n=>n.nodeType===1))) protect();
    }).observe($('app-shell'),{subtree:true,childList:true});

    const shortcuts = document.createElement('div');
    shortcuts.className = 'preview-shortcuts';
    shortcuts.innerHTML = '<button class="button secondary" type="button"><i data-lucide="shield-check"></i>号池保障</button>' +
      '<button class="button secondary" type="button"><i data-lucide="bell-ring"></i>订阅额度提醒</button>';
    shortcuts.firstChild.addEventListener('click',()=>{ nextPanel='home'; navigate('pool-guard'); });
    shortcuts.lastChild.addEventListener('click',returnToQuota);
    $('gm-root').before(shortcuts);

    $('logout-button').hidden = true;
    $('module-switcher').className = 'button secondary';
    $('module-switcher').append('全部模块');
  }
  return { api,mount,enter:()=>{ const view = nextPanel; nextPanel = null; return guard.enter(view); },leave:()=>guard.leave() };
}

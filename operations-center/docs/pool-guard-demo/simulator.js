'use strict';

// The clock, hosts, measurements, jobs and receipts are local fixtures. No I/O.
const PoolGuard = (() => {
  const BASE = Date.parse('2026-12-29T20:42:00+08:00');
  const PROMPT = '请生成可直接运行的单文件HTML，使用内联SVG绘制鹈鹕骑自行车的二维循环动画。画面以鹈鹕和自行车为主体，展示清晰的身体结构、踩踏动作和车轮转动，配合协调的背景、配色与层次。动画应流畅自然、衔接连续，并适配不同屏幕尺寸。禁止依赖外部资源，只输出完整HTML，不要代码围栏或解释文字。';
  const modes = { watch: '仅提醒', review: '人工审核', auto: '自动执行' };
  const conditions = {
    revoked: '订阅凭据撤销 · 401', temporary: 'OAuth 401 · 临时过期', client: '用户 Key 鉴权失败 · 401',
    burst: '上游错误激增', exhausted: '订阅池无空位', vendor: '常开 Key 异常',
    empty: '常开池全部不可用', invalid: '用户参数错误', stale: '监控数据中断',
    quiet: '低流量单次失败', ok: '主力池恢复'
  };
  const alerts = typeof module !== 'undefined' ? require('./alerts.js') : PoolAlerts;
  const topics = { auth: '凭据撤销 401', incident: '服务异常', quota: '额度与重置', quality: '质量异常', change: '调度变更', recovery: '恢复与回收' };
  const copy = obj => structuredClone(obj);
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const fmt = t => new Date(BASE + (t + 8 * 3600) * 1000).toISOString().slice(11, 19);
  const percent = (x, n) => n ? 100 * x / n : null;
  const day = t => Math.floor((BASE / 1000 + t + 28800) / 86400);
  const isSub = a => a.platform === 'OpenAI' && alerts.isPlan(a);
  const group = (s, id) => s.groups.find(g => g.id === Number(id));
  const account = (g, id) => g.accounts.find(a => a.id === Number(id));
  const keys = (g, ids) => g.accounts.filter(a => ids.includes(a.id));
  const all = s => s.groups.flatMap(g => g.accounts.map(a => ({ g, a })));
  const unique = s => [...new Map(all(s).map(r => [r.a.id, r])).values()];

  function makeAccount(g, slot, name, type, options = {}) {
    const id = g.id * 100 + slot;
    const own = type === 'oauth';
    const supported = g.platform !== 'Gemini';
    const a = {
      id, name, type, platform: g.platform, plan: own ? 'plus' : '', active: true, on: slot <= 3,
      auth: 'ok', credentialEpoch: 1, authUntil: null,
      priority: slot === 1 ? 8 : slot === 2 ? 15 : 30, capacity: own ? 6 : 16,
      inflight: slot <= 3 ? [0, 3, 4, 2][slot] : 0,
      route: own ? '自营' : '线路 ' + String.fromCharCode(62 + slot),
      url: own ? '' : 'https://edge-' + id + '.example/v1', ratio: own ? 0 : 0.55 + slot * 0.08,
      balance: own ? null : 91 + (id * 17) % 223, credit: own ? 13.5 + (id % 12) : null,
      left5: own ? (id * 13) % 77 + 12 : null, left7: own ? (id * 29) % 74 + 10 : null,
      reset5: 1260 + id * 141 % 14800, reset7: 36000 + id * 2221 % 470000,
      cards: own ? slot % 2 : null, cardExpiry: 250000, expiry: 3600 * (120 + slot),
      burn5: 4 + id % 9, burn7: 0.5 + id % 3, sampled: -15 - slot * 5,
      updated: -80, revision: 1, locked: false, shared: false, incompatible: false,
      direct: own ? false : supported, reference: 'fp-2026.12-A', promptVersion: 1,
      perf: 99.6 - (slot % 4) * 0.2, ttft: 540 + (id * 127) % 1150,
      tps: 60 + (id * 53) % 84, samples: 120 + (id * 19) % 720,
      pelican: null, fp: 'none', fpSpec: '3:3:false', checked: -300 - slot * 83, fpChecked: -260 - slot * 80,
      ...options
    };
    if (a.direct) {
      a.pelican = options.pelican ?? [true, true, true, true, true];
      a.fp = options.fp ?? 'match';
    }
    return a;
  }

  function makeGroup(id, name, platform, model, volume, mode, condition) {
    const g = {
      id, name, platform, model, volume, condition, since: -95, series: [], lastWrite: -99999,
      stable: null, leases: [], policyVersion: 1, lastTunedProof: '',
      quota: alerts.defaults(), quotaState: { windows: {}, short: false },
      cursor: 0, nextCheck: 900, lastHealth: '', intervalStart: null, lastSignal: ''
    };
    const add = (...args) => makeAccount(g, ...args);
    const prefix = platform === 'OpenAI' ? '华东' : platform === 'Anthropic' ? '北美' : '亚太';
    const onlyKey = id === 32 || id === 31;
    g.accounts = [
      add(1, onlyKey ? '云桥 · 主线' : prefix + ' · 01', onlyKey ? 'key' : 'oauth',
        onlyKey ? { ratio: 0.6, route: '云桥' } : {
          plan: platform === 'OpenAI' ? 'pro' : 'max', left5: id === 11 ? 8 : 66, left7: id === 12 ? 11 : 72,
          credit: id === 11 ? 4.2 : 18, cardExpiry: id === 11 ? 3 * 3600 : 180000,
          reset5: id === 11 ? 1080 : 9300, reset7: id === 12 ? 8400 : 359200,
          ttft: id === 11 ? 1510 : 680, tps: id === 11 ? 79 : 127, direct: id === 11
        }),
      add(2, onlyKey ? '星洲 · 主线' : prefix + ' · 02', onlyKey ? 'key' : 'oauth', {
        ...(onlyKey ? { route: '星洲' } : { plan: platform === 'OpenAI' ? 'team' : 'max' }),
        ttft: 1130, tps: 89, ...(id === 11 ? { left5: 43, left7: 58, direct: true } : {}),
        ...(id === 32 ? { ttft: 510, tps: 147, perf: 99.99, priority: 10 } : {})
      }),
      add(3, '远帆 · 常开', 'key', {
        ratio: 0.72, route: '远帆', balance: id === 12 ? 8.2 : 162.56,
        perf: id === 11 ? 91.5 : 99.6, ttft: id === 11 ? 2610 : 924, tps: 78,
        pelican: [true, false, true, true, true]
      }),
      add(4, '星港 · 备用 A', 'key', { route: '星港', ratio: 0.96, ttft: 841, tps: 103, priority: 36, perf: 99.98, balance: 247.8 }),
      add(5, '云岸 · 备用 B', 'key', { route: '云岸', ratio: 0.68, ttft: 1320, tps: 88, priority: 40, perf: 99.1, pelican: [true, true, false, true, true] }),
      add(6, '松石 · 维护', 'key', { route: '松石', locked: true, priority: 60, ttft: 480, tps: 149 }),
      add(7, '极光 · 预留', 'key', { route: '极光', ratio: 1.06, ttft: 462, tps: 152, perf: 99.99 })
    ];
    if (id === 11) {
      g.accounts.push(add(8, '北辰 · 共享', 'key', { shared: true, groups: [11, 12], route: '北辰', ratio: 0.63 }));
      g.accounts.push(add(9, '辰海 · 备用 C', 'key', { route: '辰海', fp: 'mismatch', perf: 99.9, ratio: 0.54 }));
      g.accounts.push(add(10, '华南 · 03', 'oauth', { left5: 58, left7: 34, on: false, plan: 'plus', credit: null, direct: true }));
    }
    if (id === 12) {
      g.accounts.push(add(10, '华北 · 免费版', 'oauth', { plan: 'free', credit: null }));
      g.accounts.push(add(11, '华北 · 04', 'oauth', { credit: null, sampled: -5400 }));
      g.accounts.push(add(12, '华北 · 05', 'oauth', { plan: 'plus', on: true }));
    }
    if (id === 21) g.accounts.push(add(9, '银湾 · 已停用', 'key', { active: false }));
    if (id === 32) {
      g.accounts.push(add(9, '南岸 · 旧协议', 'key', { incompatible: true }));
      g.accounts.push(add(10, '海湾 · 熔断', 'key', { on: true, cooling: true, route:'海湾', ttft:470, tps:144 }));
    }
    if (id === 41) g.accounts = g.accounts.slice(0, 2);
    g.p = {
      monitor: true, mode, win: 60, n: 20, error: 8, streak: 4, empty: 10, authNotify: true, floor: 1,
      recover: 2, stable: 120, cool: 60, batch: 1, max: 2, lease: 900,
      minScore: 80, minBalance: 10, maxRate: 1.2, reserve: 5, step: 5, tune: false,
      cold: g.accounts.filter(a => !blocked(a) && [4, 5, 9].includes(a.id % 100)).map(a => a.id),
      adjust: g.accounts.filter(a => !blocked(a) && a.id % 100 <= 5).map(a => a.id)
    };
    g.q = {
      enabled: false, every: 15, budget: 120, spent: 0, day: 0, pelican: true, fp: true,
      rounds: 3, samples: 3, strict: false, timeout: 300, version: 1, pelicanMin: 3,
      successWeight: 40, latencyWeight: 15, speedWeight: 10, pelicanWeight: 35,
      scope: g.accounts.filter(a => a.direct && [1, 3, 4, 5, 9].includes(a.id % 100) && !a.incompatible && a.active).map(a => a.id)
    };
    return g;
  }

  function initial(items = alerts.fixtures) {
    const s = {
      base: BASE, catalog: alerts.catalog(items),
      time: 0, seq: 1, frozen: false, events: [], runs: [], traces: [], muted: {}, failedChannel: '', writes: [],
      settings: {
        tick: 5, fresh: 1800, qualityTTL: 24, minSamples: 30, low5: 15, low7: 15, lowCredit: 5, warnHours: 24,
        critical: 5, resetSoon: 30, lowKey: 10, cooldown: 15, channels: ['demo-bark', 'demo-telegram'], topics: Object.keys(topics),
        authRepeat: 60, warnTemp: false,
        prompt: PROMPT, promptVersion: 1, ref: 'fp-2026.12-A', maxChanges: 6
      },
      groups: [
        makeGroup(11, 'Codex 主力', 'OpenAI', 'gpt-6.2', 410, 'review', 'burst'),
        makeGroup(12, 'GPT 标准', 'OpenAI', 'gpt-5.5', 284, 'auto', 'exhausted'),
        makeGroup(21, 'Claude 高速', 'Anthropic', 'claude-opus-4-6', 198, 'review', 'ok'),
        makeGroup(22, 'Claude 日常', 'Anthropic', 'claude-sonnet-4-6', 148, 'watch', 'ok'),
        makeGroup(31, 'Gemini Pro', 'Gemini', 'gemini-3-pro', 124, 'watch', 'ok'),
        makeGroup(32, 'GPT 经济', 'OpenAI', 'gpt-5.4-mini', 226, 'auto', 'ok'),
        makeGroup(41, 'Codex 新线', 'OpenAI', 'gpt-6.3', 40, 'watch', 'stale')
      ]
    };
    s.groups[1].accounts.push(account(s.groups[0], 1108));
    for (const g of s.groups) {
      g.q.day = day(s.time);
      for (let t = -3595; t <= 0; t += 5) {
        const condition = t < g.since ? 'ok' : g.condition;
        g.series.push(sample(g, t, condition, false));
      }
      g.intervalStart = noCapacity(g) ? g.since : null;
    }
    emit(s, s.groups[0], 'quality', 'warn', '指纹候选不符', '辰海 · 备用 C 的候选与目标不符，排除自动启用，等待复核。', { at: -230, ids: [1109] });
    emit(s, s.groups[1], 'incident', 'info', '常开 Key 已承接请求', '自营订阅池无空位，远帆 · 常开仍可用。网关回退不涉及调度开关变更。', { at: -76 });
    markRevoked(s, s.groups[1], account(s.groups[1], 1212), 'token_invalidated', -52);
    for (const g of s.groups) scanQuota(s,g);
    for (const g of s.groups) evaluate(s, g);
    for (const { g, a } of unique(s)) a.alerts = warnings(s, g, a);
    s.traces = [example(s, s.groups[0], '主力池错误激增'), example(s, s.groups[1], '订阅无空位，常开承接')];
    return s;
  }

  const fpSpec = q => [q.rounds, q.samples, q.strict].join(':');
  function score(s, g, a) {
    const fresh = time => Number.isFinite(time) && time <= s.time && s.time - time <= s.settings.qualityTTL * 3600;
    const pelican = a.pelican && a.promptVersion === s.settings.promptVersion && fresh(a.checked) ?
      percent(a.pelican.filter(Boolean).length, a.pelican.length) : null;
    const q = g.q;
    const fp = a.reference === s.settings.ref && fresh(a.fpChecked) && a.fpSpec === fpSpec(q) ? a.fp : 'none';
    const parts = [
      ['业务成功率', a.perf, q.successWeight],
      ['首字时延', clamp(100 - (a.ttft - 500) / 35, 0, 100), q.latencyWeight],
      ['输出速度', Math.min(100, a.tps / 1.2), q.speedWeight]
    ];
    if (pelican !== null && q.pelican) parts.push(['鹈鹕通过率', pelican, q.pelicanWeight]);
    const points = Math.round(parts.reduce((sum, [, n, w]) => sum + n * w, 0) / parts.reduce((sum, [, , w]) => sum + w, 0));
    const sufficient = a.samples >= s.settings.minSamples && fresh(a.updated) &&
      [a.perf, a.ttft, a.tps, points].every(Number.isFinite);
    const reason = !sufficient ? '业务样本不足' : a.needsRecheck ? '检测待复核' : fp === 'mismatch' ? '指纹候选不符' :
      a.fp === 'mismatch' ? '旧指纹待复核' :
      q.fp && fp !== 'match' ? '指纹未验证' : q.pelican && pelican === null ? '鹈鹕未验证' :
      q.pelican && a.pelican.length < q.pelicanMin ? '鹈鹕样本不足' :
      !q.pelican && !q.fp ? '未设检测方法' : points < g.p.minScore ? '低于质量线' : '';
    return { points: sufficient ? points : null, fp, pelican, parts, reason };
  }

  function blocked(a) {
    if (a.auth === 'revoked') return '凭据撤销 401';
    if (a.auth === 'temporary') return '认证冷却';
    if (a.auth === 'pending') return '待重新验证';
    if (!a.active) return '账号停用';
    if (a.expired) return '账号到期';
    if (a.cooling) return '主站熔断冷却';
    if (a.locked) return '人工锁定';
    if (a.shared) return '跨组共享';
    if (a.incompatible) return '模型不兼容';
    return '';
  }

  function unavailable(g, a) {
    if (!a || !a.on || !a.active || a.incompatible || a.cooling || a.auth !== 'ok' || a.expired || a.inflight >= a.capacity ||
        a.balance === 0 || a.left5 === 0 || a.left7 === 0) return true;
    if (a.managed) return false;
    return g.condition === 'empty' || g.condition === 'exhausted' && isSub(a) ||
      g.condition === 'vendor' && a.type === 'key' ||
      g.condition === 'burst' && (a.id % 100 === 2 || a.id % 100 === 3);
  }
  const primaryReady = g => g.accounts.filter(a => !a.managed && !unavailable(g, a));
  const ready = g => g.accounts.filter(a => !unavailable(g, a));
  const noCapacity = g => ready(g).length === 0;

  function check(s, g, a, kind = 'cold') {
    const p = g.p;
    const q = score(s, g, a);
    const reason = blocked(a) ||
      (kind === 'cold' && (a.managed || g.leases.some(l => l.id === a.id)) ? '托管变更待核对' : '') ||
      (kind === 'cold' && a.on ? '调度已开' : '') ||
      (kind === 'adjust' && (!a.on || a.managed || unavailable(g, a)) ? '非可用常开' : '') ||
      (!p[kind].includes(a.id) ? '未授权' : '') ||
      (g.condition === 'stale' || metrics(g).missing ? '监控中断' : '') ||
      (!a.capacity || a.inflight >= a.capacity ? '并发已满' : '') ||
      (a.expiry <= s.time ? '账号到期' : '') ||
      (!Number.isFinite(a.sampled) || s.time < a.sampled || s.time - a.sampled > s.settings.fresh ? '额度过期' : '') ||
      (a.type === 'key' && !Number.isFinite(a.balance) ? '余额未知' : '') ||
      (a.type === 'key' && (!Number.isFinite(a.ratio) || a.ratio < 0) ? '倍率未知' : '') ||
      (a.type === 'key' && a.balance <= p.minBalance ? '余额不足' : '') ||
      (a.type === 'key' && a.ratio > p.maxRate ? '倍率超限' : '') ||
      (a.type === 'oauth' && (![a.left5, a.left7].every(Number.isFinite) || Math.min(a.left5, a.left7) <= p.reserve) ? '额度保留' : '') ||
      q.reason;
    return { a, q, reason };
  }
  // Quality wins before cost. The subscription switch acts on open traffic, not this ordering.
  function rank(s, g, kind = 'cold') {
    return g.accounts.filter(a => kind === 'cold' ? !a.on : a.on && !a.managed)
      .map(a => check(s, g, a, kind)).sort((x, y) =>
        Number(!!x.reason) - Number(!!y.reason) || y.q.points - x.q.points || x.a.ratio - y.a.ratio || x.a.id - y.a.id);
  }
  function warnings(s, g, a) {
    const k = s.settings;
    if (a.auth !== 'ok') return [blocked(a)];
    if (!a.active || !g.p.monitor) return [];
    if (g.condition === 'stale' || !Number.isFinite(a.sampled) || s.time < a.sampled || s.time - a.sampled > k.fresh) return ['快照过期'];
    const list = [];
    if (a.type === 'oauth') {
      if (a.left5 == null || a.left7 == null) list.push('窗口余量未知');
      const rule = alerts.isPlan(a) ? alerts.rules(s,g) : k;
      if (a.left5 != null && a.left5 <= rule.low5) list.push('5h 余量低');
      if (a.left7 != null && a.left7 <= rule.low7) list.push('7d 余量低');
      if (a.platform === 'OpenAI' && a.credit !== null && a.credit <= k.lowCredit) list.push('积分不足');
      if (a.platform === 'OpenAI' && a.cards && a.cardExpiry > s.time && a.cardExpiry - s.time <= k.warnHours * 3600) list.push('重置卡将到期');
      if ([a.reset5,a.reset7].some(t=>Number.isFinite(t) && t > s.time && t - s.time <= k.resetSoon * 60)) list.push('窗口即将重置');
    } else if (a.balance == null) list.push('余额未知');
    else if (a.balance <= k.lowKey) list.push('余额不足');
    if (a.expiry - s.time <= k.warnHours * 3600) list.push(a.expiry <= s.time ? '账号已到期' : '账号将到期');
    return list;
  }

  // Five-second buckets. n = completed service requests, not upstream attempts.
  function sample(g, t, condition, helped) {
    if (condition === 'stale') return { t, n: 0, bad: 0, own: 0, key: 0, invalid: 0, tail: 0, missing: true };
    const j = Math.floor(t / 5), idx = j + g.id * 13;
    const wave = 0.89 + 0.17 * Math.sin(j / 18) + 0.08 * Math.cos(j / 5) + 0.08 * Math.cos(idx / 9)
      + 0.10 * Math.sin(idx * 2.1) + 0.15 * Math.sin(j / 41);
    const quiet = condition === 'quiet';
    const n = quiet ? (t === g.since + 5 ? 1 : 0) : Math.max(1, Math.round(g.volume * wave / 12));
    const invalid = ['invalid', 'client'].includes(condition) ? Math.round(n * 0.42) : 0;
    const serving = ready({ ...g, condition }).filter(a => !a.managed || helped);
    const hasOwn = serving.some(a => a.type === 'oauth');
    const hasKey = serving.some(a => a.type === 'key');
    let bad = idx % 23 === 0 ? 1 : 0;
    if (condition === 'burst') bad = Math.ceil(n * (0.12 + 0.04 * Math.cos(idx / 5)));
    if (condition === 'vendor') bad = hasOwn ? Math.floor(n * 0.22) : n;
    if (helped && !quiet && condition !== 'invalid') bad = 0;
    if (quiet || !serving.length) bad = n;
    const good = n - bad;
    const fraction = !hasOwn ? 0 : !hasKey ? 1 : condition === 'burst' && helped ? 0.44 : 0.8 + 0.1 * Math.cos(idx / 11);
    const own = Math.round(good * fraction);
    return { t, n, bad, invalid, own, key: good - own, tail: bad === n ? bad : 0, missing: false };
  }
  function sum(rows) {
    let n = 0, bad = 0, own = 0, key = 0, invalid = 0, tail = 0, missing = 0;
    for (const r of rows) {
      n += r.n; bad += r.bad; own += r.own; key += r.key; invalid += r.invalid;
      if (r.missing) { missing++; tail = 0; }
      else tail = r.n === r.bad ? tail + r.tail : r.tail;
    }
    return { n, bad, own, key, invalid, tail, missing, rate: percent(bad, n) };
  }
  const metrics = (g, seconds = g.p.win) => sum(g.series.slice(-seconds / 5));
  function health(s, g) {
    const m = metrics(g), p = g.p;
    if (!p.monitor) return { level: 'muted', label: '暂停监控', reason: '分组监控已关闭', m };
    if (m.missing) return { level: 'muted', label: '数据缺失', reason: '窗口不完整，已冻结自动变更', m };
    const gap = g.intervalStart == null ? 0 : s.time - g.intervalStart;
    const why = [];
    if (g.authIncident && ready(g).length < p.floor) why.push(`凭据撤销后可用 ${ready(g).length} 个，低于保底 ${p.floor} 个`);
    if (gap >= p.empty && noCapacity(g)) why.push(`无可用容量 ${gap} 秒`);
    if (m.n >= p.n && m.rate >= p.error) why.push(`${p.win} 秒内 ${m.bad}/${m.n} 失败，错误率 ${m.rate.toFixed(1)}% ≥ ${p.error}%`);
    if (m.tail >= p.streak) why.push(`连续 ${m.tail} 次失败`);
    if (why.length) return { level: 'danger', label: '异常', reason: why.join('；'), m };
    if (g.leases.some(l => l.opened)) return { level: 'info', label: '兜底中', reason: '备用已接管，等待主力池稳定', m };
    if (g.condition === 'exhausted' && g.platform === 'OpenAI' && g.accounts.some(isSub))
      return { level: 'warn', label: '订阅满载', reason: '已由常开账号承接，未开启冷备', m };
    if (m.n < p.n) return { level: 'muted', label: '样本不足', reason: '不按错误率扩容', m };
    if (m.rate > p.recover || noCapacity(g)) return { level: 'warn', label: '观察', reason: '等待下一次采样', m };
    return { level: 'good', label: '正常', reason: '未触发扩容', m };
  }
  function emit(s, g, topic, level, title, detail, extra = {}) {
    const at = extra.at ?? s.time;
    const key = [g?.id, topic, title, extra.ids?.join(',')].join(':');
    const limited = !extra.windowEvent && !['auth', 'change', 'recovery', 'test'].includes(topic) &&
      at - (s.muted[key] ?? -Infinity) < s.settings.cooldown * 60;
    const route = alerts.route(s,extra.windowEvent ? g : null,topic);
    const reason = extra.silent ? extra.silentReason || '仅审计' : limited ? '冷却期内合并' : route.reason;
    const send = !reason;
    const deliveries = send ? route.enabled.map(c => ({
      id:c.id, name:alerts.label(c), ok: c.id !== s.failedChannel, attempts: 1
    })) : [];
    if (send && !extra.windowEvent) s.muted[key] = at;
    const e = { id: s.seq++, at, gid: g?.id, version: g?.policyVersion, topic, level, title, detail, deliveries,
      limited, ids: [], reason, skipped:route.skipped, ...extra };
    s.events.unshift(e);
    if (e.write) {
      s.writes = s.writes.filter(item => at - item.at < 60);
      s.writes.push({ at, count: e.ids.length });
    }
    s.events.length = Math.min(300, s.events.length);
    return e;
  }
  function room(s) {
    const recent = s.writes.filter(item => s.time - item.at < 60);
    return Math.max(0, s.settings.maxChanges - recent.reduce((n, item) => n + item.count, 0));
  }
  const canNotify = s => !s.catalogError && alerts.resolve(s,s.settings.channels).enabled.length > 0 &&
    ['change','recovery'].every(topic => s.settings.topics.includes(topic));
  function decision(s, g) {
    const p = g.p, h = health(s, g);
    const rows = rank(s, g), eligible = rows.filter(r => !r.reason);
    const opened = g.leases.filter(l => l.opened).length;
    const slots = Math.min(p.batch, p.max - opened, room(s));
    // Do not spend another slot based on samples preceding the simulated 10s warm-up.
    const wait = Math.max(p.cool, opened && ready(g).length ? p.win + 5 : 0) - (s.time - g.lastWrite);
    const stop = s.frozen ? '全站执行已冻结' : !p.monitor ? '监控已关闭' : p.mode === 'watch' ? '仅提醒，不执行' :
      !canNotify(s) ? '变更与恢复通知未就绪' : h.level !== 'danger' ? h.reason : wait > 0 ? `冷却剩余 ${wait} 秒` :
      room(s) < 1 ? '全站动作额度已用完' : slots < 1 ? '已达在用冷备上限' :
      !eligible.length ? '无合规冷备，需人工介入' : '';
    const targets = !stop ? eligible.slice(0, slots) : [];
    return { h, rows, eligible, opened, stop, targets };
  }
  function gaps(s,g) {
    const d = decision(s,g), reasons = [];
    if (!g.p.monitor) return ['分组监控已关，无法判断可用性'];
    if (d.h.m.missing) return ['采集窗口不完整，先恢复监控'];
    const hot = primaryReady(g).filter(a => a.type === 'key');
    if (!hot.length) reasons.push('没有可用的常开 Key');
    else if (hot.every(a => !Number.isFinite(a.balance) || a.balance <= g.p.minBalance ||
        !Number.isFinite(a.sampled) || s.time - a.sampled > s.settings.fresh)) reasons.push('常开 Key 余额不足或过期');
    if (!d.eligible.length && !d.opened) reasons.push(g.p.cold.length ? '无合规冷备，请复核质量与门槛' : '未授权冷备');
    if (!ready(g).length) reasons.push('可用容量为零');
    if (g.p.mode === 'watch') reasons.push('仅提醒，需人工保障');
    if (!canNotify(s)) reasons.push('变更与恢复通知没有可用渠道');
    if (g.accounts.some(a=>alerts.selected(g,a)) && g.quota.enabled && alerts.route(s,g,'quota').reason)
      reasons.push('订阅提醒无法投递');
    if (d.opened >= g.p.max) reasons.push('已达冷备托管上限');
    if (s.frozen) reasons.push('全站变更冻结');
    return reasons;
  }
  const tuneProof = (g, a) => [g.policyVersion, a.id, a.credentialEpoch, a.checked, a.fpChecked, a.reference].join(':');
  function tuning(s, g) {
    const p = g.p;
    if (s.frozen || !canNotify(s) || !p.monitor || !p.tune || p.mode === 'watch' || room(s) < 1 ||
        s.time - g.lastWrite < p.cool ||
        g.leases.length || health(s, g).level !== 'good') return null;
    const seen = new Set();
    for (const candidate of rank(s, g, 'adjust')) {
      const { a, reason } = candidate;
      const pool = isSub(a);
      if (reason || seen.has(pool)) continue;
      seen.add(pool);
      if (a.priority <= 0 || tuneProof(g, a) === g.lastTunedProof) continue;
      if (ready(g).some(peer => isSub(peer) === pool && peer.id !== a.id && peer.priority <= a.priority)) return candidate;
    }
    return null;
  }
  function signature(g, targets) {
    return g.policyVersion + ':' + g.q.version + ':' + targets.map(({ a, q }) =>
      [a.id, a.credentialEpoch, a.revision, a.priority, q.points, a.checked, a.fpChecked].join('.')).join(',');
  }
  function execute(s, g, kind, expected, origin) {
    if (!['open','tune'].includes(kind)) return false;
    const plan = decision(s, g);
    const targets = kind === 'open' ? plan.targets : [tuning(s, g)].filter(Boolean);
    if (!targets.length || expected !== signature(g, targets)) return false;
    const before = ready(g).length;
    const opened = kind === 'open', ids = targets.map(x => x.a.id);
    const changes = targets.map(({ a, q }) => {
      const old = a.priority;
      if (opened) { a.managed = true; a.on = true; }
      if ((!opened || g.p.tune) && g.p.adjust.includes(a.id)) a.priority = Math.max(0, old - g.p.step);
      a.revision++;
      g.leases.push({ id: a.id, opened, old, priority: a.priority, revision: a.revision, at: s.time,
        deadline: s.time + g.p.lease, warned: false, verified: false, kind, version: g.policyVersion });
      const resource = a.type === 'key' ? 'Key ×' + a.ratio.toFixed(2) : '自营 OAuth';
      return `${a.name} #${a.id} · ${resource} · ${q.points} 分 · ${opened ? '关 → 开' : '常开'} · 优先级 ${old}${old === a.priority ? ' 不变' : ' → ' + a.priority}`;
    });
    g.lastWrite = s.time;
    if (!opened) g.lastTunedProof = tuneProof(g, targets[0].a);
    g.intervalStart = noCapacity(g) ? s.time : null;
    g.stable = null;
    const reason = opened ? plan.h.reason : '健康窗口内优先同池高质量账号';
    const evidence = opened ? plan.rows : rank(s,g,'adjust');
    const e = emit(s, g, 'change', 'info', opened ? `${origin}启用 ${ids.length} 个冷备` : `${origin}调整优先级`,
      [reason, ...changes, `可用账号 ${before} → ${ready(g).length} 个，${fmt(s.time + g.p.lease)} 复核。等待新样本验证。`].join('。\n'),
      { ids, write: true, origin, kind, evidence: evidence.map(r => ({ id: r.a.id, points: r.q.points, reason: r.reason })) });
    for (const l of g.leases.filter(l => ids.includes(l.id))) l.event = e.id;
    return true;
  }
  // Low errors while a reserve serves traffic do not demonstrate recovery of the original pool.
  function primaryHealthy(s,g) {
    if (['empty', 'vendor', 'burst', 'stale'].includes(g.condition)) return false;
    const known = primaryReady(g).filter(a => a.expiry > s.time && Number.isFinite(a.sampled) &&
      a.sampled <= s.time && s.time - a.sampled <= s.settings.fresh && (a.type === 'key' ?
        a.balance > g.p.minBalance : a.left5 > g.p.reserve && a.left7 > g.p.reserve));
    return known.length >= Math.max(1, g.authIncident ? g.p.floor : 1);
  }
  function releaseBlock(s, g, l) {
    if (!l || !g.leases.includes(l)) return '已结束';
    const a = account(g, l.id);
    if (!a || blocked(a) || a.revision !== l.revision || !a.on || a.priority !== l.priority) return '人工变更或范围冲突';
    if (l.opened && !g.p.cold.includes(l.id) || l.old !== l.priority && !g.p.adjust.includes(l.id)) return '授权已撤回';
    if (s.frozen || !g.p.monitor || g.p.mode === 'watch' || !canNotify(s)) return '执行已冻结';
    const m = metrics(g);
    if (m.missing || m.n < g.p.n) return '监控数据不足';
    if (l.opened && !primaryReady(g).length) return '无可用主力或常开兜底';
    if (l.opened && (!primaryHealthy(s,g) || m.rate > g.p.recover || health(s,g).level === 'danger')) return '主力池尚未恢复或低于保底';
    if (l.opened && a.inflight) return '仍有在途请求';
    if (room(s) < 1) return '全站动作额度已用完';
    return '';
  }
  function release(s, g, l, origin) {
    if (releaseBlock(s, g, l)) return false;
    const a = account(g, l.id);
    if (l.opened) { a.on = false; a.managed = false; }
    a.priority = l.old;
    a.revision++;
    g.leases = g.leases.filter(item => item.id !== l.id);
    g.lastWrite = s.time;
    g.stable = null;
    emit(s, g, 'recovery', 'good', l.opened ? '已回收冷备' : '优先级已还原',
      `${origin} · ${a.name} #${a.id}，${l.opened ? '开 → 关，' : ''}优先级 ${l.priority} → ${l.old}。关联动作 #${l.event}。`,
      { ids: [l.id], write: true, origin });
    return true;
  }
  function evaluate(s, g) {
    const p = g.p, plan = decision(s, g), h = plan.h;
    if (!p.monitor) { g.lastHealth = ''; g.stable = null; return; }
    if (h.label !== g.lastHealth) {
      if (h.level === 'danger' || h.m.missing) {
        const recommendation = plan.targets.map(x => `#${x.a.id} · ${x.q.points} 分`).join('、');
        const next = recommendation ? (p.mode === 'review' ? '待审核启用 ' : '拟自动启用 ') + recommendation : plan.stop;
        emit(s,g,'incident',h.level,h.m.missing ? '监控信号中断' : '分组保障条件触发',
          next && next !== h.reason ? h.reason + '。' + next + '。' : h.reason);
      }
      else if (g.lastHealth && h.level === 'good') emit(s, g, 'recovery', 'good', '服务指标恢复', `${p.win} 秒错误率 ${h.m.rate.toFixed(1)}%，可用账号 ${ready(g).length} 个。`);
      g.lastHealth = h.label;
    }
    if (h.level === 'danger' && !plan.eligible.length && g.lastSignal !== 'empty') {
      emit(s, g, 'incident', 'danger', '无合规冷备', '自动扩容受阻，需人工介入。未放宽账号范围或质量要求。');
      g.lastSignal = 'empty';
    } else if (plan.eligible.length || h.level !== 'danger') g.lastSignal = '';
    const serving = !h.m.missing && h.m.n >= p.n && h.m.rate <= p.recover && h.level !== 'danger' && !noCapacity(g);
    const recovered = serving && primaryHealthy(s,g);
    if (recovered) g.stable ??= s.time;
    else g.stable = null;
    for (const l of g.leases) {
      if (!l.verified && s.time - l.at >= p.win + (l.opened ? 5 : 0) && !h.m.missing && h.m.n >= p.n) {
        l.verified = true;
        emit(s, g, 'change', serving ? 'good' : 'warn', serving ? '变更后指标达标' : '变更后仍需观察',
          `关联动作 #${l.event} · 窗口 ${h.m.n} 次请求，失败 ${h.m.bad} 次，错误率 ${h.m.rate.toFixed(1)}%。`, { ids: [l.id] });
      }
      if (!l.warned && s.time >= l.deadline) {
        l.warned = true;
        emit(s, g, 'change', 'warn', '托管到期复核', `#${l.id} · ${releaseBlock(s, g, l) || '等待安全回收'}。`, { ids: [l.id] });
      }
    }
    if (s.frozen || p.mode !== 'auto') return;
    if (plan.targets.length) { execute(s, g, 'open', signature(g, plan.targets), '自动'); return; }
    if (g.leases.length && recovered && s.time - g.lastWrite >= p.cool && s.time - g.stable >= p.stable) {
      const l = [...g.leases].reverse().find(x => (x.opened || s.time >= x.deadline) && !releaseBlock(s, g, x));
      if (l) { release(s, g, l, '持续恢复'); return; }
    }
    const tune = tuning(s, g);
    if (tune) execute(s, g, 'tune', signature(g, [tune]), '自动');
  }

  function probeBlock(g, a) {
    if (!a || blocked(a)) return a ? blocked(a) : '账号不存在';
    if (a.balance === 0 || a.left5 === 0 || a.left7 === 0) return '额度已耗尽';
    if (!a.direct) return a.type === 'oauth' ? '无定向通道' : '协议未适配';
    return '';
  }
  const cost = g => Number(g.q.pelican) + (g.q.fp ? g.q.rounds * g.q.samples : 0);
  const probeTargets = g => keys(g, g.q.scope).filter(a => !probeBlock(g, a));
  function probe(s, g, outcome = 'normal', origin = '单次', expectedVersion = g.q.version) {
    const q = g.q;
    if (expectedVersion !== q.version) return { error: '配置版本变化，本轮已停止' };
    if (s.frozen || !g.p.monitor || metrics(g).missing) return { error: '数据不可用或执行已冻结' };
    if (q.fp && q.strict && q.samples !== 3) return { error: '严格模式每轮需 3 个样本' };
    const targets = probeTargets(g);
    if (!targets.length || !cost(g)) return { error: '没有合规的巡检目标或检测方法' };
    if (q.day !== day(s.time)) { q.day = day(s.time); q.spent = 0; }
    if (q.spent + cost(g) > q.budget) return { error: '今日请求预算不足，未发起检测' };
    const a = targets[g.cursor % targets.length];
    g.cursor = (g.cursor + 1) % targets.length;
    q.spent += cost(g);
    const timeout = outcome === 'timeout' || q.timeout < 8 + (q.fp ? q.rounds * q.samples * 2 : 0);
    const pelican = !q.pelican ? null : timeout ? '未知' : outcome === 'weak' ? '异常' : '正常';
    const fp = !q.fp ? null : timeout ? '未知' : outcome === 'mismatch' ? '候选不符' : q.samples < 3 ? '仅排名' : '候选相符';
    a.needsRecheck = timeout;
    if (q.pelican && !timeout) {
      const old = a.promptVersion === s.settings.promptVersion && s.time - a.checked <= s.settings.qualityTTL * 3600 ?
        (a.pelican || []) : [];
      a.pelican = [...old, pelican === '正常'].slice(-5);
      a.promptVersion = s.settings.promptVersion;
      a.checked = s.time;
    }
    if (q.fp && !timeout) {
      a.fp = fp === '候选不符' ? 'mismatch' : fp === '仅排名' ? 'ranking' : 'match';
      a.reference = s.settings.ref;
      a.fpSpec = fpSpec(q);
      a.fpChecked = s.time;
    }
    const result = { id: s.seq++, gid: g.id, aid: a.id, at: s.time, origin, pelican, fp,
      requests: cost(g), version: q.version, ref: s.settings.ref, promptVersion: s.settings.promptVersion,
      score: score(s, g, a).points, rounds: q.rounds, samples: q.samples, timeout };
    s.runs.unshift(result);
    s.runs.length = Math.min(120, s.runs.length);
    const abnormal = pelican === '异常' || fp === '候选不符';
    emit(s, g, 'quality', abnormal || timeout ? 'warn' : 'good', timeout ? '检测结果未知' : abnormal ? '质量检测异常' : '定向检测结束',
      [a.name + ' #' + a.id, pelican && '鹈鹕 ' + pelican, fp && '指纹 ' + fp, `预留 ${cost(g)} 次请求`].filter(Boolean).join(' · '),
      { ids: [a.id], silent: !abnormal && !timeout });
    return result;
  }
  // Account state and upstream attempts are separate from the final HTTP result.
  function authKind(e) {
    if (e.platform !== 'OpenAI' || e.type !== 'oauth') return 'ignored';
    if (e.source === 'account') {
      if (e.status === 'error' && /^Token revoked \(401\):/i.test(String(e.reason || '').trim())) return 'revoked';
      return 'ignored';
    }
    if (e.source !== 'upstream' || e.http !== 401) return 'ignored';
    if (['token_revoked', 'token_invalidated'].includes(e.code)) return 'revoked';
    if (e.detail === 'Unauthorized' || e.refreshMissing === true) return 'permanent';
    return e.refreshCapable ? 'temporary' : 'unconfirmed';
  }
  function authMessage(s, g, a, at, reminder) {
    const related = s.groups.filter(x => account(x, a.id));
    const affected = related.map(x => x.name + ' #' + x.id).join('、');
    const capacity = metrics(g).missing || !g.p.monitor ? '容量未知，禁止自动变更' :
      `剩余可用 ${ready(g).length} 个，常开 Key ${primaryReady(g).filter(x => x.type === 'key').length} 个，${ready(g).length < g.p.floor ? '低于保底，评估授权冷备' : '容量满足保底，不因单号失效扩容'}`;
    a.lastReminder = at;
    const authorized = related.find(x => x.p.monitor && x.p.authNotify);
    emit(s, g, 'auth', 'danger', reminder ? '401 未恢复 · 再提醒' : '订阅凭据撤销 · 401',
      `P1 · ${a.name} #${a.id} · ${a.plan} · ${a.authCode}。主站 error，已退出调度。涉及 ${affected}。${capacity}。请人工重新授权并复核。`,
      { at, ids: [a.id], requiresAck: true, epoch: a.credentialEpoch, silent: !authorized });
  }
  function markRevoked(s, g, a, evidence = 'token_revoked', at = s.time) {
    if (!a || account(g, a.id) !== a || a.auth === 'revoked') return false;
    const event = typeof evidence === 'string' ? { source: 'upstream', http: 401, code: evidence } : evidence;
    if (event.epoch != null && event.epoch !== a.credentialEpoch) return false;
    if (authKind({ ...event, platform: a.platform, type: a.type }) !== 'revoked') return false;
    a.auth = 'revoked';
    a.authCode = event.source === 'account' ? 'Token revoked (401)' : event.code;
    a.authAt = at;
    a.revision++;
    a.active = false;
    a.on = false;
    a.inflight = 0;
    a.ack = false;
    a.authUntil = null;
    a.managed = false;
    for (const linked of s.groups.filter(x => account(x, a.id))) {
      const lease = linked.leases.find(l => l.id === a.id);
      if (lease) {
        linked.leases = linked.leases.filter(l => l.id !== a.id);
        emit(s,linked,'change','warn','凭据撤销，终止托管',`动作 #${lease.event} 已失效。保留主站关调度状态，不自动回滚。`,{ ids:[a.id] });
      }
      linked.authIncident = true;
      linked.stable = null;
      if (noCapacity(linked)) linked.intervalStart ??= at;
    }
    authMessage(s,g,a,at,false);
    return true;
  }
  function acknowledge(s, g, a, epoch) {
    if (!a || a.auth !== 'revoked' || a.credentialEpoch !== epoch || a.ack) return false;
    a.ack = true;
    emit(s,g,'config','info','已确认凭据告警',`#${a.id} 仍处于异常状态。仅停止重复通知，不恢复调度。`,{ ids:[a.id], silent:true });
    return true;
  }
  function reverify(s, g, a, epoch) {
    if (!a || a.auth !== 'revoked' || a.credentialEpoch !== epoch || s.frozen || a.shared || a.managed) return false;
    // This represents two independent external confirmations, never a retry of the failed token.
    a.credentialEpoch++;
    a.revision++;
    a.active = true;
    a.auth = 'ok';
    a.locked = true;
    a.on = false;
    a.pelican = null;
    a.fp = 'none';
    a.samples = 0;
    a.sampled = null;
    a.left5 = a.left7 = a.credit = a.cards = null;
    a.alerts = [];
    g.authIncident = g.accounts.some(x => x.auth === 'revoked');
    emit(s, g, 'recovery', 'good', '重新授权已验证', `${a.name} #${a.id} · 新凭据验证通过，保持关调度与人工锁定，旧质量样本失效。`, { ids: [a.id] });
    return true;
  }
  function quotaEvent(s,g,item,simulation = false) {
    const { level,title,detail,...data } = item;
    return emit(s,g,'quota',level,(simulation ? '演练 · ' : '') + title,detail,{
      ...data, windowEvent:true, quotaVersion:g.quota.version, simulation,
      silent:simulation && !item.stage && !g.quota.reset, silentReason:'重置通知已关闭'
    });
  }
  function scanQuota(s,g) {
    return alerts.scan(s,g).map(item => quotaEvent(s,g,item));
  }
  function simulateQuota(s,g,id,scenario) {
    const item = alerts.preview(s,g,id,scenario);
    return item && quotaEvent(s,g,item,true);
  }
  function resources(s) {
    for (const { g, a } of unique(s)) {
      if (a.auth === 'revoked' && !a.ack && s.settings.authRepeat && g.p.monitor && g.p.authNotify &&
          s.time - a.lastReminder >= 60 * s.settings.authRepeat) authMessage(s, g, a, s.time, true);
      if (!g.p.monitor || g.condition === 'stale' || !a.active) continue;
      a.expired = a.expiry <= s.time;
      if (a.auth === 'temporary') {
        if (s.time >= a.authUntil) {
          a.auth = 'ok';
          a.revision++;
          emit(s, g, 'recovery', 'good', '临时认证冷却结束', `#${a.id} · 模拟主站已刷新并验证成功。`, { ids: [a.id] });
        } else continue;
      }
      const events = [];
      const fresh = Number.isFinite(a.sampled) && s.time >= a.sampled && s.time - a.sampled <= s.settings.fresh;
      if (a.type === 'oauth' && fresh) {
        for (const [hour, span] of [[5, 18000], [7, 604800]]) {
          const reset = 'reset' + hour, left = 'left' + hour;
          if (Number.isFinite(a[reset]) && a[reset] <= s.time) {
            a[reset] += span;
            a['confirmed'+hour] = s.time;
            a[left] = 100;
            events.push((hour === 5 ? '5h' : '7d') + ' 窗口已重置');
          } else if (!unavailable(g, a) && Number.isFinite(a[left]) && a[left] >= 0 && a[left] <= 100) {
            a[left] = Math.max(0, a[left] - a['burn' + hour] / 720);
          }
        }
      }
      if (!unavailable(g, a) && a.type === 'key' && a.balance !== null) a.balance = Math.max(0, a.balance - 0.002 * a.ratio);
      if (s.time % 30 === 0 && fresh) {
        a.sampled = s.time;
        if (!unavailable(g, a)) a.updated = s.time;
      }
      if (events.length && !alerts.isPlan(a)) emit(s, g, 'quota', 'good', '订阅窗口重置', a.name + ' · ' + events.join('、'), { ids: [a.id] });
      const next = warnings(s, g, a);
      const plan = alerts.isPlan(a);
      const raised = next.filter(w => !a.alerts?.includes(w) && !(plan && ['5h 余量低','7d 余量低','窗口即将重置'].includes(w)));
      if (raised.length && (!plan || alerts.selected(g,a))) emit(s, g, 'quota', 'warn', raised.join('、'), `${a.name} #${a.id} · ${a.type === 'oauth' ?
        !fresh || a.left5 == null || a.left7 == null ? '余量待核验' : '5h ' + Math.floor(a.left5) + '% / 7d ' + Math.floor(a.left7) + '%' :
        a.balance == null ? '余额待核验' : '余额 ' + a.balance.toFixed(2) + ' USD'}`,
        { ids:[a.id], windowEvent:plan, quotaVersion:plan ? g.quota.version : undefined });
      a.alerts = next;
    }
    for (const g of s.groups) scanQuota(s,g);
  }

  function step(s, seconds, { capture, frame } = {}) {
    for (let i = 0; i < seconds; i += 5) {
      s.time += 5;
      if (!s.replaying) resources(s);
      for (const g of s.groups) {
        if (frame && frame.condition !== g.condition) setCondition(g, frame.condition, s.time);
        const helped = g.leases.some(l => l.opened && s.time - l.at >= 10 && !unavailable(g, account(g,l.id)));
        const bucket = frame ? frame.bucket : sample(g, s.time, g.condition, helped);
        if (capture?.g.id === g.id) capture.frames.push({ condition: g.condition, bucket: copy(bucket) });
        g.series.push(bucket);
        if (g.series.length > 720) g.series.shift();
        if (noCapacity(g)) g.intervalStart ??= s.time;
        else g.intervalStart = null;
        if (!s.replaying && g.q.enabled && s.time >= g.nextCheck) {
          g.nextCheck = s.time + g.q.every * 60;
          const result = probe(s, g, 'normal', '定时');
          if (result.error) emit(s, g, 'quality', 'warn', '定时巡检未执行', result.error);
        }
        if (!s.replaying && day(s.time) !== g.q.day) { g.q.spent = 0; g.q.day = day(s.time); }
        evaluate(s, g);
      }
    }
  }

  function setCondition(g, kind, t) {
    g.condition = kind;
    g.since = t;
    g.intervalStart = noCapacity(g) ? t : null;
    g.stable = null;
  }
  const authTargets = g => g.accounts.filter(a => isSub(a) && a.on && a.active && !blocked(a));
  function signal(s, g, kind, aid) {
    if (!Object.hasOwn(conditions, kind)) return false;
    const target = aid ? authTargets(g).find(a => a.id === aid) : authTargets(g)[0];
    if (['revoked','temporary'].includes(kind) && !target) return false;
    // An account event cannot clear an ongoing group outage.
    if (kind === 'revoked') return markRevoked(s,g,target,'token_invalidated');
    if (kind === 'temporary') {
      target.auth = 'temporary';
      target.authUntil = s.time + 600;
      target.revision++;
      if (noCapacity(g)) g.intervalStart ??= s.time;
      emit(s, g, 'incident', 'warn', 'OAuth 401 · 临时冷却', `#${target.id} · 未确认撤销，由主站尝试刷新；10 分钟后复核。`,
        { ids:[target.id], silent:!g.p.monitor || !s.settings.warnTemp });
    } else setCondition(g, kind, s.time);
    return true;
  }
  function inject(s, g, kind, aid) {
    if (!signal(s, g, kind, aid)) return false;
    emit(s, g, 'test', 'info', '故障演练', conditions[kind], { silent: true });
    const trace = record(s, g, conditions[kind]);
    s.traces.unshift(trace);
    s.traces.length = Math.min(s.traces.length, 10);
    evaluate(s,g);
    step(s, g.p.win, { capture: trace });
    return true;
  }
  function record(s, g, name) {
    // Immutable monitoring window and policy. Never reuse the live state in a replay.
    return copy({ time: s.time, settings: s.settings, catalog:s.catalog, catalogError:s.catalogError,
      g, frozen: s.frozen, writes: s.writes, name, frames: [] });
  }
  function example(s, g, name) {
    const trace = record(s,g,'示例 · ' + name);
    for (let t = 5; t <= 600; t += 5) {
      const condition = t < 180 ? g.condition : 'ok';
      trace.frames.push({ condition, bucket: sample(g, s.time + t, condition, false) });
    }
    return trace;
  }
  function project(trace, policy, scenario, mode) {
    const g = copy(trace.g);
    const s = { base:BASE, time: trace.time, groups: [g], settings: copy(trace.settings), frozen: trace.frozen,
      catalog:copy(trace.catalog),catalogError:trace.catalogError,
      events: [], muted: {}, writes: copy(trace.writes), seq: 10000, replaying: true };
    if (policy) g.p = copy(policy);
    const fixed = mode === 'history';
    const points = [];
    if (!fixed) {
      // A simulation begins from the selected snapshot, then injects exogenous load.
      setCondition(g,'ok',s.time);
      g.series = Array.from({ length: 60 }, (_, i) => sample(g, s.time + (i - 59) * 5, 'ok', false));
      signal(s, g, scenario);
      g.lastHealth = '';
    }
    const duration = fixed ? trace.frames.length * 5 : 600;
    for (let t = 0; t <= duration; t += 5) {
      if (!fixed && t === 180) setCondition(g, 'ok', s.time + 5);
      if (t === 0) evaluate(s, g);
      else step(s, 5, { frame: fixed ? trace.frames[t / 5 - 1] : null });
      const d = decision(s, g);
      const active = g.leases.filter(l => l.opened).map(l => l.id);
      points.push({ t, at: s.time, rate: d.h.m.missing ? null : d.h.m.rate, active, count: active.length,
        decision: d.targets.length ? '待审核：' + d.targets.map(x => '#' + x.a.id).join('、') : d.stop,
        label: d.h.label, n: d.h.m.n, bad: d.h.m.bad, eligible: d.eligible.map(x => x.a.id) });
    }
    const events = [...s.events].reverse();
    return { points, events, changes: events.filter(e => e.write), max: Math.max(...points.map(p => p.count)) };
  }

  return { BASE, PROMPT, modes, topics, alerts, scanQuota, simulateQuota, conditions, copy, fmt, day, percent, group, account, all, unique,
    initial, isSub, score, blocked, check, rank, warnings, ready, primaryReady, unavailable, metrics,
    sum, health, decision, gaps, room, tuning, signature, execute, release, releaseBlock, evaluate, emit,
    authTargets, authKind, markRevoked, acknowledge, reverify, cost, probe, probeBlock, probeTargets, step, inject, record, project };
})();

if (typeof module !== 'undefined') module.exports = PoolGuard;

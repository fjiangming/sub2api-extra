'use strict';

// Only public assets enter the artifact. The original app and its server stay untouched.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const dest = process.argv[2] && path.resolve(process.argv[2]);
if (!dest || path.extname(dest).toLowerCase() !== '.html') throw new Error('Usage: node export-center.cjs <new-file.html>');
const read = file => fs.readFileSync(path.join(__dirname,file),'utf8').replace(/\r\n?/g,'\n');
const vendors = {
  'vendor/echarts.js':'echarts/dist/echarts.min.js',
  'vendor/lucide.js':'lucide/dist/umd/lucide.min.js',
  'vendor/dompurify.js':'dompurify/dist/purify.min.js'
};
const readPublic = file => {
  if (Object.hasOwn(vendors,file)) return read('../../node_modules/' + vendors[file]);
  if (!/^[a-z-]+\.(css|js|html)$/.test(file)) throw new Error('Unexpected public asset: ' + file);
  return read('../../public/' + file);
};
const change = (src,marker,value) => {
  if (src.split(marker).length !== 2) throw new Error('Unexpected operations center template: ' + marker);
  return src.replace(marker,()=>value);
};
function previewApp(source) {
  const from = source.indexOf('async function api(path, options = {})');
  const to = source.indexOf('function toast(message');
  if (from < 0 || to <= from) throw new Error('Check API boundary');
  let app = source.slice(0,from) + 'const preview = createCenterPreview();\nconst api = preview.api;\n\n' + source.slice(to);
  app = change(app,'const poolGuardUi = window.PoolGuardUi.create({',
    'const poolGuardUi = { load:preview.enter,leave:preview.leave,reset:()=>{} }; void ({');
  app = change(app,"$('notification-back-pool').addEventListener('click', () => navigate('pool-guard'));",'');
  app = change(app,'function setConnection(ok, text) {',`function setConnection(ok, text) {
    if (ok) text = '示例数据';`);
  app = change(app,"toast('测试通知已发送')","toast('已模拟测试，没有发送真实消息')");
  app = change(app,"toast('消息渠道已保存')","toast('示例渠道已保存，仅本次演示有效')");
  app = change(app,'initialize();',`
    setDefaultDates('usage-filter',30);
    setDefaultDates('users-filter',30);
    setDefaultDates('finance-filter',30);
    setCurrentMonthDefaults('cost-analysis-filter');
    preview.mount(navigate);
    showApp({user:{name:'离线演示'}});
    navigate('pool-guard');`);
  // No access to existing sessions, even when opened under the same local origin.
  return `(function(sessionStorage,localStorage,fetch){\n${app}\n})(undefined,undefined,undefined);`;
}

const scripts = [];
let html = readPublic('index.html')
  .replace(/  <link rel="stylesheet" href="\/([^"?]+)(?:\?[^"]*)?">/g,(_,file)=>'<style>\n' + readPublic(file) + '\n</style>')
  .replace(/  <script src="\/([^"?]+)(?:\?[^"]*)?" defer><\/script>\n/g,(_,file)=>{
    if (file==='app.js') scripts.push(...['alerts.js','simulator.js','demo.js','center-preview.js'].map(read),previewApp(readPublic(file)));
    else if (file==='notification-channel-ui.js') {
      let editor = change(readPublic(file),'el.barkDeviceKey.required=!existing;', 'el.barkDeviceKey.required=false;');
      editor = change(editor,'label.hidden=bark;', 'label.hidden=true;');
      editor = change(editor,"label.querySelector('textarea').disabled=bark;", "label.querySelector('textarea').disabled=true;");
      scripts.push(editor);
    } else if (file!=='pool-guard-ui.js') scripts.push(readPublic(file));
    return '';
  });
if (!scripts.length || /<script src=|<link rel="stylesheet"/.test(html)) throw new Error('Check public asset tags');
html = change(html,'<div id="pg-root" class="pg-root"></div>','<div id="pool-guard-root"></div>');
const inner = read('index.html').split('<body>')[1].split('</body>')[0];
const css = read('style.css').replaceAll(':root',':host');
html = change(html,'</head>',`<link rel="icon" href="data:,"><style>${read('center-preview.css')}</style></head>`);
const notices = ['lucide/LICENSE','echarts/LICENSE','echarts/NOTICE','dompurify/LICENSE','dompurify/LICENSE-MPL']
  .map(file=>file+'\n'+read('../../node_modules/'+file)).join('\n').replaceAll('&','&amp;').replaceAll('<','&lt;');
const sources = scripts.map(src=>src.replace(/^\/\/# sourceMappingURL=.*$/gm,'').replace(/<\/script/gi,'<\\/script'));
const hashes = sources.map(src=>"'sha256-" + createHash('sha256').update(src).digest('base64') + "'");
html = change(html,'<title>Sub2API 运营中心</title>',`<title>运营中心 · 号池保障 · 离线评审</title>
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${hashes.join(' ')}; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'">`);
html = change(html,'</body>',`<template id="guard-template"><style>${css}</style>${inner}</template>
  <template id="third-party-notices"><pre>${notices}</pre></template>\n` +
  sources.map(src=>'<script>'+src+'</script>').join('\n') + '\n</body>');
fs.writeFileSync(dest,html,{ flag:'wx' });
console.log(dest);

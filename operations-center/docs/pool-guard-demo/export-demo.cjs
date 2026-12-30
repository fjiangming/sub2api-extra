'use strict';

// Bundle the fixed demo only, never the operations-center runtime or its configuration.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const dest = process.argv[2] && path.resolve(process.argv[2]);
if (!dest || path.extname(dest).toLowerCase() !== '.html') {
  throw new Error('Usage: node export-demo.cjs <new-file.html>');
}
const read = file => fs.readFileSync(path.join(__dirname,file),'utf8').replace(/\r\n?/g,'\n');
const scripts = ['../../node_modules/lucide/dist/umd/lucide.min.js','../../node_modules/echarts/dist/echarts.min.js','alerts.js','simulator.js','demo.js'];
const notices = ['lucide/LICENSE','echarts/LICENSE','echarts/NOTICE'].map(file =>
  file + '\n' + read('../../node_modules/' + file)).join('\n').replaceAll('&','&amp;').replaceAll('<','&lt;');
let html = read('index.html');
function replace(marker,content) {
  if (!html.includes(marker)) throw new Error('Template changed: ' + marker);
  html = html.replace(marker,() => content);
}
const sources = scripts.map(file => {
  replace(`  <script defer src="${file}"></script>\n`,'');
  return read(file).replace(/^\/\/# sourceMappingURL=.*$/gm,'').replace(/<\/script/gi,'<\\/script');
});
const digests = sources.map(src=>"'sha256-" + createHash('sha256').update(src).digest('base64') + "'");
replace("script-src 'self' file:",'script-src ' + digests.join(' '));
replace("style-src 'self' file: 'unsafe-inline'","style-src 'unsafe-inline'");
replace("img-src 'self' file: data:",'img-src data:');
replace('<link rel="stylesheet" href="style.css">','<style>' + read('style.css') + '</style>');
replace('</body>', `<template id="third-party-notices"><pre>${notices}</pre></template>\n` +
  sources.map(src=>'<script>' + src + '</script>').join('\n') + '\n</body>');
fs.writeFileSync(dest,html,{ flag:'wx' });
console.log(dest);

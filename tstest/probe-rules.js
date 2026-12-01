/* 一次性探查：把 data.js 在 node 里跑起来，逐条看规则字段缺什么。
   用 window 桩，因为 data.js 是浏览器脚本（window.TS = ...）。 */
const fs = require('fs');
const vm = require('vm');
const path = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai/js/data.js';
const code = fs.readFileSync(path, 'utf8');

const sandbox = { window: {}, console: console };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox);
const D = sandbox.window.TS.DATA;

console.log('规则总数', D.RULES.length);
const keys = {};
D.RULES.forEach((r) => Object.keys(r).forEach((k) => (keys[k] = (keys[k] || 0) + 1)));
console.log('字段出现次数', keys);

const noCite = D.RULES.filter((r) => !r.cite);
console.log('\n没有 cite（法规编号）的：', noCite.length);
noCite.forEach((r) => console.log('  -', r.market, '|', r.title));

const noRef = D.RULES.filter((r) => !r.ref);
console.log('\n没有 ref（官方链接）的：', noRef.length);

const dateRe = /\d{4}-\d{2}-\d{2}|\d{4}年\d{1,2}月|\d{4}\.\d{1,2}/;
const withDate = D.RULES.filter((r) => dateRe.test((r.cite || '') + ' ' + (r.detail || '')));
console.log('\n正文/条号里出现日期的：', withDate.length);
withDate.forEach((r) => console.log('  -', r.market, r.title, '::', r.cite));

const checkStat = {};
D.RULES.forEach((r) => {
  const c = (r.ref && r.ref.check) || 'none';
  checkStat[c] = (checkStat[c] || 0) + 1;
});
console.log('\n链接核验状态分布', checkStat);

const urls = new Set(D.RULES.filter((r) => r.ref).map((r) => r.ref.url));
console.log('不同 URL 数', urls.size);

/* 同一 URL 被多条规则复用的（说明它是"门户"，不是单条法规的原文） */
const byUrl = {};
D.RULES.forEach((r) => {
  if (!r.ref) return;
  (byUrl[r.ref.url] = byUrl[r.ref.url] || []).push(r.market + '|' + r.title);
});
const shared = Object.keys(byUrl).filter((u) => byUrl[u].length > 1);
console.log('\n被多条规则共用的 URL：', shared.length);
shared.forEach((u) => console.log('  ', byUrl[u].length + ' 条 →', u));

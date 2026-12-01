/* 数据层自查：规则条数、官方链接完整性、市场可选性、调性词库 */
global.window = { TS: {} };
require('D:/workbuddy/2026-11-24-12-29-42/tradescope-ai/js/data.js');
const D = window.TS.DATA;
console.log('规则数:', D.RULES.length);
console.log('缺链接:', JSON.stringify(D.refMissing()));
console.log('市场:', D.MARKETS.map((m) => m.code + (m.soon ? '(soon)' : '')).join(','));
console.log('可选市场:', D.usableMarkets().map((m) => m.code).join(','));
console.log('调性:', D.TONES.map((t) => t.id + '/' + t.zh).join(' , '));
const bad = D.RULES.filter((r) => !r.ref || !/^https:\/\//.test(r.ref.url));
console.log('无 https 链接的条目:', bad.length, bad.map((r) => r.title).join(' | '));
// 链接去重统计
const hosts = {};
D.RULES.forEach((r) => {
  if (!r.ref) return;
  const h = r.ref.url.replace(/^https:\/\//, '').split('/')[0];
  hosts[h] = (hosts[h] || 0) + 1;
});
console.log('域名数:', Object.keys(hosts).length);
console.log('TOP 域名:', Object.entries(hosts).sort((a, b) => b[1] - a[1]).slice(0, 5).map((x) => x[0] + '×' + x[1]).join(', '));

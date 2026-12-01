/* 只删本轮测试自己造的数据：按名字/状态精确匹配，不做范围性清空 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const TEST_NAMES = ['端到端验收', '真实链路', '真实账号验收'];
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2500));
  const out = await page.evaluate(async (names) => {
    const rows = await TS.store.listSummaries();
    const mine = rows.filter(r => {
      const n = (r.product && r.product.name) || '';
      return names.some(t => n.indexOf(t) >= 0) || r.status === 'selfcheck';
    });
    const removed = [];
    for (const r of mine) {
      try { await TS.store.deleteRecord(r.id); removed.push(r.id + ' | ' + r.product.name); }
      catch (e) { removed.push('失败 ' + r.id + ' :: ' + e.message); }
    }
    const left = (await TS.store.listSummaries()).length;
    return { removed, left };
  }, TEST_NAMES);
  console.log('删除 ' + out.removed.length + ' 条：');
  out.removed.forEach(x => console.log('  ' + x));
  console.log('剩余记录：' + out.left);
  await browser.close();
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

/* 截一张"后台能看见反馈"的图（2026-11-28）
 * 只为一件事：让改动肉眼可验。文案对不对、会不会挤成一团，跑断言看不出来。
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const BASE = 'http://127.0.0.1:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ROWS = [
  { id: 1, owner_id: 'u-a', owner_name: 'xin69534@gmail.com', product_name: '竹制桌面收纳盒', category: 'home', markets: ['DE'], score: 63, verdict: '需补齐再评估', status: 'analyzed', payload: { fb: { verpackg: { r: 'stale', note: '2026 年起豁免门槛降了，这条还写着必须注册 LUCID', at: '2026-11-27T21:12:00Z', ver: 'r2026.11.27.1' }, gpsr: { r: 'missing', note: '还有欧代信息要在详情页展示，这里没写', at: '2026-11-27T21:14:00Z', ver: 'r2026.11.27.1' } } }, created_at: '2026-11-27T21:10:00Z' },
  { id: 2, owner_id: 'u-b', owner_name: '139****9000', product_name: '陶瓷马克杯', category: 'home', markets: ['DE'], score: 64, verdict: '需补齐再评估', status: 'analyzed', payload: {}, created_at: '2026-11-26T09:00:00Z' },
  { id: 3, owner_id: 'u-c', owner_name: 'wu****@qq.com', product_name: '折叠露营椅', category: 'outdoor', markets: ['US'], score: 71, verdict: '可小批量测试', status: 'analyzed', payload: {}, created_at: '2026-11-25T18:00:00Z' }
];

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 120000 });
  const ctx = await b.createBrowserContext();
  const p = await ctx.newPage();
  await p.setViewport({ width: 1280, height: 860, deviceScaleFactor: 2 });
  await p.evaluateOnNewDocument(`(() => { try { localStorage.clear(); } catch (e) {}
    window.__MOCK_ROWS = ${JSON.stringify(ROWS)}; window.__MOCK_ADMIN = true; })()`);
  await p.setRequestInterception(true);
  p.on('request', (r) => {
    if (r.url().indexOf('workbuddy-cloud-sdk.js') >= 0) return r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    r.continue();
  });
  await p.goto(BASE + '/app.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
  await sleep(1200);
  await p.click('#navAdmin');
  await sleep(1200);
  await p.evaluate(() => {
    document.querySelectorAll('#adminRecords details.adm-fb').forEach((d) => { d.open = true; });
    document.getElementById('adminRecords').scrollIntoView({ block: 'center' });
  });
  await sleep(300);
  const el = await p.$('#adminRecords');
  await el.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/shot-admin-fb.png' });
  const note = await p.evaluate(() => document.getElementById('adminRecNote').textContent);
  console.log('已存 shot-admin-fb.png；名单说明：' + note);
  await b.close();
})().catch((e) => { console.error('崩了：', e.message); process.exit(1); });

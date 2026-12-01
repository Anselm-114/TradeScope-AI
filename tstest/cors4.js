const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', m => { const t = m.text(); if (/cors policy|access-control/i.test(t)) logs.push(t.slice(0, 220)); });
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2000));

  const out = await page.evaluate(async () => {
    const uid = TS.cloud.userId();
    const base = 'https://tradescope-ai.app.workbuddy.host/.cloud/storage/object/runtime/users/' + uid + '/c4_';
    // 用 SDK 自己产出的签名请求头，保证 auth 正确
    const auth = 'Bearer ' + '';
    const res = [];
    // 从一次真实 SDK 调用里偷头（简单办法：用 storage 的 fileApi headers 不可见，改为直接读 SDK 发过的）
    return { note: 'need headers' };
  });

  // 改为：抓 SDK 请求的真实头，再在页面里重放各种组合
  let cap = null;
  page.on('request', r => { if (r.url().indexOf('/storage/object/runtime') >= 0 && r.method() === 'POST' && !cap) cap = r.headers(); });
  await page.evaluate(async () => {
    const bl = await new Promise(res => { const c = document.createElement('canvas'); c.width = 8; c.height = 8; c.toBlob(res, 'image/jpeg'); });
    try { await TS.cloud.storage().upload(TS.cloud.storage().userPath(TS.cloud.userId(), 'p/h_' + Date.now() + '.jpg'), bl, { contentType: 'image/jpeg' }); } catch (e) {}
  });
  await new Promise(r => setTimeout(r, 1500));

  if (!cap) { console.log('没抓到头'); await browser.close(); return; }
  const a = cap.authorization, k = cap['x-wb-webapp-access-key'];
  const combos = await page.evaluate(async (auth, key) => {
    const uid = TS.cloud.userId();
    const base = 'https://tradescope-ai.app.workbuddy.host/.cloud/storage/object/runtime/users/' + uid + '/c4_';
    const list = [
      { n: 'auth+key', h: { authorization: auth, 'x-wb-webapp-access-key': key, 'content-type': 'application/json' } },
      { n: 'auth+key+x-upsert', h: { authorization: auth, 'x-wb-webapp-access-key': key, 'content-type': 'application/json', 'x-upsert': 'false' } }
    ];
    const r = [];
    for (const c of list) {
      try {
        const resp = await fetch(base + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) + '.jpg', { method: 'POST', headers: c.h, body: '{}' });
        r.push({ n: c.n, status: resp.status });
      } catch (e) { r.push({ n: c.n, thrown: e.message }); }
    }
    return r;
  }, a, k);

  await new Promise(r => setTimeout(r, 800));
  combos.forEach(x => console.log('  ' + JSON.stringify(x)));
  console.log('=== CORS 抱怨 ===');
  [...new Set(logs)].slice(0, 3).forEach(l => console.log('  ' + l));
  await browser.close();
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const H = JSON.parse(fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/headers.json', 'utf8')).headers;
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 180000 });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', m => { const t = m.text(); if (/cors|access-control|blocked/i.test(t)) logs.push(t.slice(0, 300)); });
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 1500));

  const res = await page.evaluate(async (auth, key) => {
    const uid = TS.cloud.userId();
    const base = 'https://tradescope-ai.app.workbuddy.host/.cloud/storage/object/runtime/users/' + uid + '/c3_';
    const combos = [
      { name: '仅 content-type', h: { 'content-type': 'application/json' } },
      { name: '+authorization', h: { 'content-type': 'application/json', authorization: auth } },
      { name: '+access-key', h: { 'content-type': 'application/json', authorization: auth, 'x-wb-webapp-access-key': key } },
      { name: '+client-info', h: { 'content-type': 'application/json', authorization: auth, 'x-wb-webapp-access-key': key, 'x-client-info': 'storage-js/2.112.3' } },
      { name: '全齐 +x-upsert', h: { 'content-type': 'application/json', authorization: auth, 'x-wb-webapp-access-key': key, 'x-client-info': 'storage-js/2.112.3', 'x-upsert': 'false' } }
    ];
    const out = [];
    for (const c of combos) {
      try {
        const r = await fetch(base + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '.jpg', { method: 'POST', headers: c.h, body: '{}' });
        out.push({ n: c.name, status: r.status, body: (await r.text()).slice(0, 80) });
      } catch (e) { out.push({ n: c.name, thrown: e.message }); }
      await new Promise(r => setTimeout(r, 200));
    }
    return out;
  }, H.authorization, H['x-wb-webapp-access-key']);

  await new Promise(r => setTimeout(r, 1000));
  await browser.close();
  res.forEach(x => console.log('  ' + JSON.stringify(x)));
  console.log('=== CORS 抱怨 ===');
  [...new Set(logs)].slice(0, 5).forEach(l => console.log('  ' + l));
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

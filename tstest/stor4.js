const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 180000 });
  const page = await browser.newPage();
  let cap = null;
  page.on('request', r => {
    if (r.url().indexOf('/storage/') >= 0 && r.method() === 'POST' && !cap) {
      cap = { url: r.url(), headers: r.headers() };
    }
  });
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2000));
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 200; c.height = 150;
    const b = await new Promise(res => c.toBlob(res, 'image/jpeg'));
    try { await TS.store.putImage(b, { name: 'p.jpg', type: 'image/jpeg' }); } catch (e) {}
  });
  await new Promise(r => setTimeout(r, 3000));
  await browser.close();

  if (!cap) { console.log('没抓到 storage POST'); return; }
  console.log('URL：' + cap.url);
  console.log('头：' + Object.entries(cap.headers).filter(([k]) => !/authorization|access-key/.test(k)).map(([k, v]) => k + '=' + v).join(' | '));
  console.log('auth 长度=' + String(cap.headers.authorization || '').length + '  key 长度=' + String(cap.headers['x-wb-webapp-access-key'] || '').length);

  for (const t of [
    { name: 'JSON 空对象', body: '{}', ct: 'application/json' },
    { name: 'JSON prefix', body: JSON.stringify({ prefix: 'users/', limit: 10 }), ct: 'application/json' }
  ]) {
    try {
      const r = await fetch(cap.url, { method: 'POST', headers: { ...cap.headers, 'content-type': t.ct }, body: t.body });
      console.log(`[${t.name}] HTTP ${r.status} :: ${(await r.text()).slice(0, 240)}`);
    } catch (e) {
      console.log(`[${t.name}] 抛错 ${e.message} | cause=${(e.cause && (e.cause.code || e.cause.message)) || '无'}`);
    }
  }
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

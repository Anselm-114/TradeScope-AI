const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 180000 });
  const page = await browser.newPage();
  const pre = {};
  page.on('response', async r => {
    const u = r.url();
    if (r.request().method() === 'OPTIONS' && u.indexOf('workbuddy.host') >= 0) {
      const key = u.indexOf('/storage/') >= 0 ? 'STORAGE' : (u.indexOf('/database/') >= 0 ? 'DATABASE' : 'OTHER');
      if (!pre[key] && !pre[key + '_url']) {
        try {
          const h = await r.allHeaders();
          pre[key] = h;
          pre[key + '_url'] = u.replace('https://tradescope-ai.app.workbuddy.host', '');
        } catch (e) {}
      }
    }
  });
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 1200));
  await page.evaluate(async () => {
    try { await TS.store.listSummaries(); } catch (e) {}
    try {
      const b = document.createElement('canvas');
      const bl = await new Promise(res => { b.width = 8; b.height = 8; b.toBlob(res, 'image/jpeg'); });
      await TS.cloud.storage().upload(TS.cloud.storage().userPath(TS.cloud.userId(), 'p/x.jpg'), bl, { contentType: 'image/jpeg' });
    } catch (e) {}
  });
  await new Promise(r => setTimeout(r, 2500));
  await browser.close();

  const pick = h => h ? Object.keys(h).filter(k => /access-control|vary|content-type/i.test(k)).map(k => '    ' + k + ': ' + h[k]).join('\n') : '    （没抓到）';
  console.log('=== DATABASE preflight ' + (pre.DATABASE_url || '') + ' ===');
  console.log(pick(pre.DATABASE));
  console.log('=== STORAGE preflight ' + (pre.STORAGE_url || '') + ' ===');
  console.log(pick(pre.STORAGE));
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

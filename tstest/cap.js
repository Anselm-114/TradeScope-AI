const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 180000 });
  const page = await browser.newPage();
  let cap = null;
  page.on('request', r => { if (r.url().indexOf('/storage/object/') >= 0 && !cap) cap = { url: r.url(), headers: r.headers() }; });
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 1500));
  await page.evaluate(async () => {
    try { await TS.cloud.storage().createSignedUrl('users/' + TS.cloud.userId() + '/x.jpg', 600); } catch (e) {}
  });
  await new Promise(r => setTimeout(r, 1500));
  await browser.close();
  if (!cap) { console.log('没抓到'); process.exit(1); }
  fs.writeFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/headers.json', JSON.stringify(cap, null, 1));
  console.log('已保存；URL 尾段：' + cap.url.slice(-40));
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

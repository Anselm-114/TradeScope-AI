const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2500));
  const out = await page.evaluate(async () => {
    const uid = TS.cloud.userId();
    const res = {};
    for (const p of ['users/' + uid, 'users/' + uid + '/products', 'users/' + uid + '/products/2026-11-24', 'users/' + uid + '/p']) {
      try {
        const r = await TS.cloud.storage().list(p, { limit: 100 });
        res[p] = [JSON.stringify(r).slice(0, 600)];
      } catch (e) { res[p] = ['ERR ' + e.message]; }
    }
    return res;
  });
  Object.keys(out).forEach(k => {
    console.log('=== ' + k + ' ===');
    out[k].forEach(x => console.log('  ' + x));
  });
  await browser.close();
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

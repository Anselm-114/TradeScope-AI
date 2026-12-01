/* 确认浏览器档案里的登录态还有效 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile',
    args: ['--no-sandbox'],
    protocolTimeout: 200000
  });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(2500);
  const info = await page.evaluate(async () => {
    const out = { uid: null, mail: null, gate: null, count: null, err: null };
    try {
      out.uid = TS.cloud.userId();
      out.mail = TS.cloud.displayName();
      out.gate = document.getElementById('gate') ? !document.getElementById('gate').hidden : 'no-gate';
      if (out.uid) out.count = await TS.store.count();
    } catch (e) {
      out.err = e.message;
    }
    return out;
  });
  console.log(JSON.stringify(info, null, 1));
  await browser.close();
})().catch((e) => {
  console.error('崩：' + e.message);
  process.exit(1);
});

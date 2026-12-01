const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const p = await b.newPage();
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2000));
  const out = await p.evaluate(() => {
    const keys = Object.keys(localStorage).filter((k) => k.indexOf('ts.email.') === 0);
    keys.forEach((k) => { if (localStorage.getItem(k) === 'probe@example.com') localStorage.removeItem(k); });
    return { removed: keys.length, left: Object.keys(localStorage).filter((k) => k.indexOf('ts.email.') === 0).length };
  });
  console.log('清理测试邮箱标记：' + JSON.stringify(out));
  await b.close();
})();

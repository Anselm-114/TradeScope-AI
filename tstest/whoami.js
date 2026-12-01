const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 120000 });
  const p = await b.newPage();
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 3000));
  const s = await p.evaluate(() => {
    const g = document.getElementById('authGate');
    return {
      gateHidden: g ? g.hidden : null,
      acct: (document.getElementById('acct') || {}).hidden,
      mail: (document.getElementById('acctMail') || {}).textContent,
      msg: (document.getElementById('authMsg') || {}).textContent,
      hint: (document.getElementById('authHint') || {}).textContent,
      hasSession: !!(window.TS && TS.cloud && TS.cloud.session && TS.cloud.session()),
      href: location.href
    };
  });
  console.log(JSON.stringify(s, null, 1));
  await b.close();
})();

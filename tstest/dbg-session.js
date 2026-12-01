const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const p = await b.newPage();
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2200));
  const out = await p.evaluate(() => {
    const c = TS.cloud;
    let sess = null;
    try { sess = c.session ? c.session() : null; } catch (e) {}
    return {
      displayName: c.displayName(),
      userId: c.userId(),
      acctMail: (document.getElementById('acctMail') || {}).textContent,
      sessionKeys: sess ? Object.keys(sess) : null,
      userKeys: sess && sess.user ? Object.keys(sess.user) : null,
      user: sess && sess.user ? JSON.parse(JSON.stringify(sess.user)) : null
    };
  });
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();

/* 上线后只看不说：线上那份 config.js 到底把闸门拨到哪一边。
   不点「发送验证码」——那会真发一条短信出去，没必要为了验证去骚扰一个号。 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = 'https://tradescope-ai.app.workbuddy.host/app.html?sharecode=PF545XQTIW';
(async () => {
  const b = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'],
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/.profile-live-invite-' + process.pid,
  });
  const p = await b.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e.message).slice(0, 160)));
  await p.setViewport({ width: 1440, height: 950 });
  await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 1500));
  const r = await p.evaluate(() => ({
    flag: window.TS_INVITE_REQUIRED,
    build: (window.TS_BUILD || {}).ver,
    inviteHidden: (document.getElementById('authInviteWrap') || {}).hidden,
    codeHidden: (document.getElementById('authCodeWrap') || {}).hidden,
    sub: (document.querySelector('.auth-sub') || {}).textContent || '',
    hint: (document.getElementById('authInviteHint') || {}).textContent || '',
  }));
  console.log(JSON.stringify({ ...r, errs }, null, 1));
  await b.close().catch(() => {});
})();

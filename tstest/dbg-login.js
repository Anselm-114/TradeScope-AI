const puppeteer = require('puppeteer-core');
const fs = require('fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const BASE = 'http://127.0.0.1:8123';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  p.on('console', m => console.log('CONSOLE', m.type(), m.text().slice(0, 200)));
  await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await p.evaluateOnNewDocument(() => {
    window.__MOCK_ANON = true;
    window.__MOCK_OTP_EXISTING = true;
  });
  await p.setRequestInterception(true);
  p.on('request', r => {
    if (r.url().indexOf('workbuddy-cloud-sdk.js') >= 0) return r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    r.continue();
  });
  await p.goto(BASE + '/app.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
  await sleep(800);

  await p.click('#authPhone');
  await p.type('#authPhone', '13900139000');
  await p.click('#btnSendCode');
  await sleep(900);
  console.log('after send:', JSON.stringify(await p.evaluate(() => ({
    last: window.__MOCK_LAST_OTP,
    codeHidden: document.getElementById('authCodeWrap').hidden,
    inviteHidden: document.getElementById('authInviteWrap').hidden,
    msg: document.getElementById('authMsg').textContent,
    btnRect: (function () { const b = document.getElementById('btnVerify'); const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, top: r.top }; })()
  }))));

  await p.evaluate(() => { document.getElementById('authCode').value = '123456'; });
  try {
    await p.click('#btnVerify');
    console.log('clicked ok');
  } catch (e) {
    console.log('click failed:', e.message.slice(0, 100));
  }
  await sleep(900);
  console.log('after verify:', JSON.stringify(await p.evaluate(() => ({
    gated: !document.getElementById('authGate').hidden,
    msg: document.getElementById('authMsg').textContent,
    lastVerify: window.__MOCK_LAST_VERIFY
  }))));

  /* 再测刷新 */
  await p.reload({ waitUntil: 'networkidle2' });
  await sleep(1000);
  console.log('after reload:', JSON.stringify(await p.evaluate(() => ({
    gated: !document.getElementById('authGate').hidden,
    acct: (document.getElementById('acctMail') || {}).textContent,
    who: localStorage.getItem('ts.who.u-test-001'),
    hasSession: !!(window.TS && TS.cloud.current && TS.cloud.current())
  }))));
  await b.close();
})();

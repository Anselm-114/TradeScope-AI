/* 真实发码：把 verificationId 存下来，等回传验证码后在同一浏览器档案里完成验证 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const EMAIL = process.argv[2] || 'xin69534@gmail.com';
const PROFILE = 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: PROFILE,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  const net = [];
  page.on('response', (r) => {
    if (r.url().indexOf('workbuddy') >= 0 && r.request().method() !== 'OPTIONS')
      net.push(r.status() + ' ' + r.request().method() + ' ' + r.url().slice(0, 90));
  });

  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await page.waitForFunction(() => document.getElementById('authGate') && !document.getElementById('authGate').hidden, {
    timeout: 30000
  });

  const res = await page.evaluate(async (email) => {
    try {
      const r = await TS.cloud.sendCode(email);
      return { ok: !!(r && r.data && r.data.verificationId), raw: r, err: r && r.error ? TS.cloud.errText(r.error, 'x') : null };
    } catch (e) {
      return { thrown: TS.cloud.errText(e, 'x') };
    }
  }, EMAIL);

  console.log('发码结果：' + JSON.stringify(res).slice(0, 400));
  console.log('网络：' + JSON.stringify(net.slice(-6)));

  if (res.ok) {
    /* 每次发码都「追加」，绝不覆盖。
       原因：发码会让上一封的码作废，但只要 id 留着，用户回哪一封的码都能配对；
       按 sentAt 还能反查是哪一封。之前覆盖式写入导致旧码配新 id，白折腾两轮。 */
    let prev = { email: EMAIL, ids: [] };
    try {
      prev = JSON.parse(fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/otp.json', 'utf8'));
    } catch (e) {}
    if (!Array.isArray(prev.ids)) prev.ids = [];
    const idTok = res.raw.data.verificationId;
    let expAt = 0;
    try {
      expAt = JSON.parse(Buffer.from(idTok.split('.')[1], 'base64').toString()).exp * 1000;
    } catch (e) {}
    prev.email = EMAIL;
    prev.ids.push({
      verificationId: idTok,
      isExistingUser: !!res.raw.data.isExistingUser,
      sentAt: new Date().toISOString(),
      expiresAt: expAt ? new Date(expAt).toISOString() : ''
    });
    fs.writeFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/otp.json', JSON.stringify(prev, null, 1));
    console.log('已追加 id，累计 ' + prev.ids.length + ' 封');
    console.log('这一封有效到：' + (expAt ? new Date(expAt).toLocaleString('zh-CN') : '未知'));
    console.log('verificationId 已存：' + String(idTok).slice(0, 12) + '…');
    console.log('isExistingUser=' + res.raw.data.isExistingUser);
  } else {
    console.log('发码失败，未写入 otp.json');
  }

  await browser.close();
  process.exit(res.ok ? 0 : 1);
})().catch((e) => {
  console.error('中断：', e.message);
  process.exit(2);
});

const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PROFILE = 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile';

(async () => {
  const otp = JSON.parse(fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/otp.json', 'utf8'));
  const code = process.argv[2];
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', userDataDir: PROFILE,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const page = await browser.newPage();
  const net = [];
  page.on('response', async (r) => {
    if (r.url().indexOf('workbuddy.host') >= 0 && r.request().method() !== 'OPTIONS') {
      let body = '';
      try { body = (await r.text()).slice(0, 400); } catch (e) {}
      net.push(r.status() + ' ' + r.request().method() + ' ' + r.url().split('/.cloud')[1] + ' :: ' + body);
    }
  });
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2000));

  // 直接调底层 SDK，绕过我们自己的翻译层，拿原始返回
  const raw = await page.evaluate(async (o, token) => {
    const c = TS.cloud._client ? TS.cloud._client() : null;
    try {
      const r = await TS.cloud.verifyCode({ email: o.email, verificationId: o.verificationId, isExistingUser: o.isExistingUser, token: token });
      return { raw: JSON.parse(JSON.stringify(r || {})), signed: TS.cloud.signedIn(), uid: TS.cloud.userId() };
    } catch (e) {
      return { thrown: { name: e && e.name, message: e && e.message, kind: e && e.kind, status: e && e.status, stack: String(e && e.stack).slice(0, 300) } };
    }
  }, otp, code);

  console.log('=== 原始返回 ===');
  console.log(JSON.stringify(raw, null, 1));
  console.log('=== 网络 ===');
  net.forEach(x => console.log(x));
  await browser.close();
})().catch(e => { console.error('崩了：' + e.message); process.exit(1); });

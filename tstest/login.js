/* 登录：把用户给的码，依次配对到所有还没过期的 verificationId 上。
   发码会让上一封作废，所以历史上多个 id 里只有一个能对上——全试一遍就能找到。 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PROFILE = 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile';

(async () => {
  const code = String(process.argv[2] || '').trim();
  if (!/^\d{4,8}$/.test(code)) { console.error('用法：node login.js 123456'); process.exit(2); }
  const o = JSON.parse(fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/otp.json', 'utf8'));
  const now = Date.now() / 1000;

  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', userDataDir: PROFILE,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2500));

  if (await page.evaluate(() => TS.cloud.signedIn())) {
    console.log('已有登录态，跳过验码。uid=' + await page.evaluate(() => TS.cloud.userId()));
    await browser.close(); return;
  }

  for (const item of o.ids) {
    const p = (() => { try { return JSON.parse(Buffer.from(item.verificationId.split('.')[1], 'base64').toString()); } catch (e) { return {}; } })();
    const alive = (p.exp || 0) > now;
    console.log(`试 ${item.tag}  有效=${alive ? '是' : '已过期'}`);
    if (!alive) continue;
    const r = await page.evaluate(async (o2, token) => {
      try {
        const res = await TS.cloud.verifyCode(o2);
        if (res && res.error) return { ok: false, msg: res.error.message || '', kind: res.error.kind || '' };
        return { ok: true, uid: TS.cloud.userId(), name: TS.cloud.displayName() };
      } catch (e) { return { ok: false, msg: e && e.message || '', kind: e && e.kind || '' }; }
    }, { email: o.email, verificationId: item.verificationId, isExistingUser: !!item.isExistingUser, token: code });

    if (r.ok) {
      console.log('  ✓ 登录成功  uid=' + r.uid + '  账号=' + r.name);
      fs.writeFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/session.json', JSON.stringify({ uid: r.uid, name: r.name, at: new Date().toISOString() }));
      await page.reload({ waitUntil: 'networkidle2' });
      await new Promise(x => setTimeout(x, 2500));
      console.log('  刷新后仍有登录态：' + await page.evaluate(() => TS.cloud.signedIn()));
      await browser.close(); return;
    }
    console.log('  ✗ ' + (r.msg || '').slice(0, 110));
  }
  console.log('\n所有可用 id 都配不上这个码。请用最新一封邮件里的码，或让我重发。');
  await browser.close();
})().catch(e => { console.error('崩了：' + e.message); process.exit(1); });

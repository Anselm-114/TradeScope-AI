/* 探测：云服务后端的「手机号验证码」通道到底开没开。
   方法：在真页面里调 SDK 的 auth.sendOtp({phone})，看服务端怎么回。
   用的是 13800138000（空号），不会打扰真人。
   - 返回 verificationId  → 通道是通的，能发
   - 返回 error          → 通道没开 / 被拒，原文照抄，不做推断 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = 'https://tradescope-ai.app.workbuddy.host/app.html?sharecode=PF545XQTIW';

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 90000 });
  const p = await b.newPage();
  await p.goto(URL, { waitUntil: 'networkidle2' });
  await new Promise(r => setTimeout(r, 2500));

  const has = await p.evaluate(() => !!(window.TS && TS.cloud && TS.cloud.client));
  console.log('SDK 就绪:', has);

  /* 1. 手机号（188 段随手挑一个空号） */
  const phone = await p.evaluate(async () => {
    try {
      const c = TS.cloud.client();
      const res = await c.auth.sendOtp({ phone: '13800138000' });
      return { data: res.data, error: res.error && { kind: res.error.kind, code: res.error.code, status: res.error.status, message: res.error.message } };
    } catch (e) { return { threw: String(e && e.message || e) }; }
  });
  console.log('\n[phone] 13800138000 →', JSON.stringify(phone, null, 1));

  /* 2. 邮箱通道做对照：如果邮箱能发、手机不能发，就说明是短信通道没开，不是代码问题 */
  const mail = await p.evaluate(async () => {
    try {
      const c = TS.cloud.client();
      const res = await c.auth.sendOtp({ email: 'probe-not-a-real-box@example.com' });
      return { data: res.data, error: res.error && { kind: res.error.kind, code: res.error.code, status: res.error.status, message: res.error.message } };
    } catch (e) { return { threw: String(e && e.message || e) }; }
  });
  console.log('\n[email] 对照 →', JSON.stringify(mail, null, 1));

  await b.close();
})().catch(e => { console.error('异常', e); process.exit(1); });

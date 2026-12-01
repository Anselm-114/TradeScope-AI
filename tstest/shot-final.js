const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const p = await b.newPage();

  // 首页市场区（6 张卡）
  await p.setViewport({ width: 1440, height: 1000 });
  await p.goto('http://127.0.0.1:8123/index.html', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 1200));
  const el = await p.$('#markets');
  await el.scrollIntoView();
  await new Promise((r) => setTimeout(r, 500));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/f1-markets.png' });

  // 市场选择页（6 个选项）
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2400));
  await p.evaluate(() => { location.hash = 'new'; });
  await new Promise((r) => setTimeout(r, 700));
  await p.evaluate(() => document.getElementById('btnToStep2').click());
  await new Promise((r) => setTimeout(r, 1000));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/f2-marketpick.png' });

  // 登录卡：新用户的邀请码框
  await p.evaluate(() => {
    const gate = document.getElementById('authGate');
    gate.hidden = false;
    document.getElementById('authCodeWrap').hidden = false;
    document.getElementById('authInviteWrap').hidden = false;
    document.getElementById('authMsg').textContent = '验证码已发到 you@example.com。你这个邮箱还没有账号，填上邀请码就能开一个。';
    document.getElementById('authCode').value = '';
    document.getElementById('authInvite').value = '';
  });
  await new Promise((r) => setTimeout(r, 500));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/f3-auth.png' });

  // 手机端登录卡
  await p.setViewport({ width: 375, height: 780, isMobile: true });
  await new Promise((r) => setTimeout(r, 600));
  const overflow = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  console.log('手机登录卡溢出检查：' + JSON.stringify(overflow));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/f4-auth-m375.png' });

  // 手机端市场选择
  await p.evaluate(() => { document.getElementById('authGate').hidden = true; });
  await new Promise((r) => setTimeout(r, 400));
  const overflow2 = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  console.log('手机市场页溢出检查：' + JSON.stringify(overflow2));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/f5-market-m375.png', fullPage: true });

  await b.close();
})();

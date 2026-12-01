const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const p = await b.newPage();
  await p.setViewport({ width: 375, height: 780, isMobile: true });
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2500));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/shot-m375-plain.png' });

  await p.evaluate(() => {
    document.getElementById('migTitle').textContent = '有 1 条旧记录没搬过来';
    document.getElementById('migText').textContent = '原因：服务端拒绝了这次写入：这条数据不属于当前账号，或登录已经过期。刷新后重新登录再试。记录还在这台设备的浏览器里，点「重试」可以再搬一次；已经搬过去的不重复。详情在「方法与边界」。';
    document.getElementById('btnMigRetry').hidden = false;
    document.getElementById('btnMigClose').hidden = false;
    document.getElementById('migBanner').hidden = false;
  });
  await new Promise((r) => setTimeout(r, 400));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/shot-m375-banner.png' });

  await p.evaluate(() => { location.hash = 'method'; });
  await new Promise((r) => setTimeout(r, 1500));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/shot-m375-method.png', fullPage: false });

  await p.setViewport({ width: 320, height: 700, isMobile: true });
  await p.evaluate(() => { location.hash = 'new'; });
  await new Promise((r) => setTimeout(r, 600));
  const narrow320 = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  console.log('320 宽：' + JSON.stringify(narrow320));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/shot-m320.png' });

  await p.setViewport({ width: 1440, height: 1000 });
  await p.evaluate(() => { location.hash = 'method'; });
  await new Promise((r) => setTimeout(r, 1200));
  await p.evaluate(() => window.scrollTo(0, 1500));
  await new Promise((r) => setTimeout(r, 400));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/shot-desk-method.png' });
  await b.close();
})();

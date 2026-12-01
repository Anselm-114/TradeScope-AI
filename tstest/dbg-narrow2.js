const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const p = await b.newPage();
  await p.setViewport({ width: 375, height: 780 });
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2500));
  const probe = () => p.evaluate(() => {
    const w = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { w: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right), sw: el.scrollWidth }; };
    return {
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
      shell: w('.shell'), rail: w('.rail'), railNav: w('.rail-nav'), main: w('.main'), mainEl: w('main'), view: w('#view-new'),
      cols: getComputedStyle(document.querySelector('.shell')).gridTemplateColumns,
      bannerHidden: document.getElementById('migBanner').hidden
    };
  });
  console.log('横幅隐藏：' + JSON.stringify(await probe(), null, 1));
  await p.evaluate(() => {
    document.getElementById('migTitle').textContent = '有 1 条旧记录没搬过来';
    document.getElementById('migText').textContent = '原因：服务端拒绝了这次写入：这条数据不属于当前账号，或登录已经过期。刷新后重新登录再试。记录还在这台设备的浏览器里，点「重试」可以再搬一次；已经搬过去的不重复。详情在「方法与边界」。';
    document.getElementById('btnMigRetry').hidden = false;
    document.getElementById('btnMigClose').hidden = false;
    document.getElementById('migBanner').hidden = false;
  });
  await new Promise((r) => setTimeout(r, 400));
  console.log('横幅显示：' + JSON.stringify(await probe(), null, 1));
  await b.close();
})();

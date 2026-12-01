const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const P = 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile';

(async () => {
  const b = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: P,
    args: ['--no-sandbox'],
    protocolTimeout: 200000
  });
  const p = await b.newPage();
  p.on('pageerror', (e) => console.log('PAGEERROR ' + e.message));
  p.on('console', (m) => {
    if (m.type() === 'error') console.log('CONSOLE ' + m.text().slice(0, 160));
  });

  await p.setViewport({ width: 1440, height: 1000 });
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 2600));
  await p.evaluate(() => {
    location.hash = 'new';
  });
  await new Promise((r) => setTimeout(r, 800));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/s1-new-desk.png', fullPage: true });

  // 展开可选区
  await p.evaluate(() => {
    document.getElementById('moreBox').open = true;
  });
  await new Promise((r) => setTimeout(r, 400));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/s2-more-open.png', fullPage: true });

  // 填几项看进度条
  await p.evaluate(() => {
    const set = (id, v) => {
      const el = document.getElementById(id);
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set('fName', '竹制桌面收纳盒');
    set('fCat', 'home');
    document.getElementById('fCat').dispatchEvent(new Event('change', { bubbles: true }));
    set('fMaterial', '竹');
    set('fCost', '18.5');
  });
  await new Promise((r) => setTimeout(r, 500));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/s3-more-filled.png', fullPage: true });
  const more = await p.evaluate(() => ({
    count: document.getElementById('moreCount').textContent,
    tip: document.getElementById('moreTip').textContent
  }));
  console.log('进度：' + JSON.stringify(more));

  // 手机档
  await p.setViewport({ width: 375, height: 780, isMobile: true });
  await p.evaluate(() => {
    window.scrollTo(0, 0);
  });
  await new Promise((r) => setTimeout(r, 600));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/s4-new-m375.png', fullPage: true });
  const ov = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  console.log('手机溢出：' + JSON.stringify(ov));

  // 方法页
  await p.setViewport({ width: 1440, height: 1000 });
  await p.evaluate(() => {
    location.hash = 'method';
  });
  await new Promise((r) => setTimeout(r, 1000));
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/s5-method-desk.png' });
  await p.evaluate(() => {
    document.querySelector('.m-maint').open = true;
    window.scrollTo(0, document.body.scrollHeight);
  });
  await new Promise((r) => setTimeout(r, 500));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/s6-method-maint.png' });

  await b.close();
})();

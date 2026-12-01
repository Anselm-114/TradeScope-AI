/* 桌面胶囊版：最终实拍。
   两个坑，都踩过了：
   1) puppeteer 的 clip / element 截图会触发重绘，把已结束的 CSS 动画重新从头跑，
      截到的是开场中间帧（实测 currentTime 500ms -> 58ms），看起来像颜色发灰。
   2) 先 cancel 动画也不行：重绘时动画会被重新创建，还是从 0 开始。
   可靠办法：emulateMediaFeatures 把 prefers-reduced-motion 设成 reduce，
   命中 CSS 里那条 `animation: none`，静态样式与正常态完全一致，只是没有入场动作。
   顺带这也验证了「系统减弱动效时浮条照常出现」。 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'http://127.0.0.1:8123';
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/preview';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0';

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 120000 });

  for (const c of [
    { n: 'pill-1440', w: 1440, h: 900, dsf: 2 },
    { n: 'pill-1280', w: 1280, h: 800, dsf: 2 },
    { n: 'pill-390', w: 390, h: 844, dsf: 2, mobile: true }
  ]) {
    const p = await b.newPage();
    if (!c.mobile) await p.setUserAgent(UA);
    await p.setViewport({ width: c.w, height: c.h, deviceScaleFactor: c.dsf, isMobile: !!c.mobile, hasTouch: !!c.mobile });
    await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await p.goto(BASE + '/index.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(1600);
    await p.screenshot({ path: OUT + '/' + c.n + '.png' });
    await p.close();
  }

  /* 4 倍特写 */
  const p = await b.newPage();
  await p.setUserAgent(UA);
  await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 4 });
  await p.goto(BASE + '/index.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
  await sleep(1600);
  const q = await p.evaluate(() => {
    const r = document.querySelector('#installBar').getBoundingClientRect();
    return { x: r.left - 18, y: r.top - 18, width: r.width + 36, height: r.height + 36 };
  });
  await p.screenshot({ path: OUT + '/pill-zoom.png', clip: q });
  await p.close();

  /* 说明面板展开态：用页面自己的文案（copyFor('desktop')），不手写一份假的。
     掐掉 beforeinstallprompt，走的就是「怎么装」这条分支。 */
  const p2 = await b.newPage();
  await p2.setUserAgent(UA);
  await p2.setCacheEnabled(false);
  await p2.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await p2.evaluateOnNewDocument(() => {
    const orig = window.addEventListener;
    window.addEventListener = function (type) {
      if (type === 'beforeinstallprompt') return;
      return orig.apply(this, arguments);
    };
  });
  await p2.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
  await p2.goto(BASE + '/index.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
  await sleep(1600);
  await p2.click('#installBtn');
  await sleep(400);
  const info = await p2.evaluate(() => {
    const h = document.querySelector('#installHint');
    const q = h.getBoundingClientRect();
    return { hidden: h.hidden, w: Math.round(q.width), top: Math.round(q.top), bottom: Math.round(q.bottom), inside: q.top >= 0 && q.bottom <= innerHeight && q.right <= innerWidth };
  });
  console.log('hint', JSON.stringify(info));
  await sleep(200);
  await p2.screenshot({ path: OUT + '/pill-hint.png' });
  await p2.close();
  await b.close();
  console.log('done');
})();

/* 线上落定帧：手机 390 与桌面 1440，开屏退干净之后截。
   用途：发布后肉眼核对线上真实长相（不经过本地文件）。 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = 'https://tradescope-ai.app.workbuddy.host/?sharecode=PF545XQTIW';
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/preview';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 120000 });
  for (const c of [
    { n: 'live-phone', w: 390, h: 844, dsf: 3, m: true },
    { n: 'live-desk', w: 1440, h: 900, dsf: 2, m: false }
  ]) {
    const p = await b.newPage();
    await p.setViewport({ width: c.w, height: c.h, deviceScaleFactor: c.dsf, isMobile: c.m, hasTouch: c.m });
    await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(2600);
    await p.screenshot({ path: OUT + '/' + c.n + '.png' });
    const info = await p.evaluate(() => {
      const s = document.querySelector('#splash');
      const bar = document.querySelector('#installBar');
      return {
        ver: window.TS_BUILD && window.TS_BUILD.ver,
        splash: s ? getComputedStyle(s).opacity : 'gone',
        bar: bar ? Math.round(bar.getBoundingClientRect().top) + '/' + Math.round(innerHeight) : 'none'
      };
    });
    console.log(c.n, JSON.stringify(info));
    await p.close();
  }
  await b.close();
})();

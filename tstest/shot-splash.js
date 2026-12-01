/* 开屏在手机与工作台页上的落定帧。定格方式同 probe-splash.js。 */
const puppeteer = require('puppeteer-core');
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/preview';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  for (const c of [
    { name: 'sp-phone-landing', url: '/index.html', w: 390, h: 844, dsf: 3, mobile: true },
    { name: 'sp-desk-landing', url: '/index.html', w: 1440, h: 900, dsf: 2, mobile: false },
    { name: 'sp-phone-app', url: '/app.html', w: 390, h: 844, dsf: 3, mobile: true }
  ]) {
    const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });
    const p = await b.newPage();
    await p.setViewport({ width: c.w, height: c.h, deviceScaleFactor: c.dsf, isMobile: c.mobile, hasTouch: c.mobile });
    await p.goto(BASE + c.url, { waitUntil: 'domcontentloaded' });
    await p.evaluate(() => {
      document.getAnimations().forEach((a) => {
        try {
          a.pause();
          a.currentTime = 520;
        } catch (e) {}
      });
    });
    await sleep(250);
    const info = await p.evaluate(() => {
      const m = document.querySelector('#splash .splash-mark');
      const r = m.getBoundingClientRect();
      return { size: Math.round(r.width), cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2), vw: innerWidth, vh: innerHeight };
    });
    console.log(c.name, JSON.stringify(info));
    await p.screenshot({ path: OUT + '/' + c.name + '.png' });
    await b.close();
  }
})();

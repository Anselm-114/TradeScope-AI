/* 桌面右下角胶囊版安装条的实拍 + 几何回读。
   UA 必须伪装成真实 Edge/Windows：pwa.js 靠 UA 判断 desktop，
   headless 自带的 HeadlessChrome 会走错分支，浮条根本不出现。 */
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
    { n: 'pill-1024', w: 1024, h: 768, dsf: 2 }
  ]) {
    const p = await b.newPage();
    await p.setUserAgent(UA);
    await p.setViewport({ width: c.w, height: c.h, deviceScaleFactor: c.dsf });
    await p.goto(BASE + '/index.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2', timeout: 60000 });
    await sleep(2400);
    const info = await p.evaluate(() => {
      const bar = document.querySelector('#installBar');
      if (!bar || bar.hidden) return { shown: false };
      const r = bar.getBoundingClientRect();
      const cs = getComputedStyle(bar);
      const inner = ['.install-ico', '.install-txt b', '.install-btn', '.install-x']
        .map((s) => { const e = document.querySelector(s); if (!e || !e.offsetWidth) return s + ':gone';
          const q = e.getBoundingClientRect(); return s + ':' + Math.round(q.width) + 'x' + Math.round(q.height); });
      return {
        shown: true,
        w: Math.round(r.width), h: Math.round(r.height),
        right: Math.round(innerWidth - r.right), bottom: Math.round(innerHeight - r.bottom),
        radius: cs.borderRadius, pos: cs.position, inner
      };
    });
    console.log(c.n, JSON.stringify(info));
    await p.screenshot({ path: OUT + '/' + c.n + '.png' });
    await p.close();
  }

  /* 点「怎么装」展开说明面板，看它有没有从胶囊上方掉出去 */
  const p = await b.newPage();
  await p.setUserAgent(UA);
  await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
  await p.goto(BASE + '/index.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
  await sleep(2200);
  await p.click('#installBtn');
  await sleep(500);
  const hint = await p.evaluate(() => {
    const h = document.querySelector('#installHint');
    const r = h ? h.getBoundingClientRect() : null;
    return r ? { w: Math.round(r.width), top: Math.round(r.top), bottom: Math.round(r.bottom), hidden: h.hidden, inside: r.top >= 0 && r.bottom <= innerHeight } : { missing: true };
  });
  console.log('hint', JSON.stringify(hint));
  await p.screenshot({ path: OUT + '/pill-hint.png' });
  await p.close();
  await b.close();
})();

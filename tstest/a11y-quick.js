/* 无障碍基础体检：只查「机器能判定、且真的会挡住人」的那几类。
   不追求 WCAG 全量，只找出「屏幕上有点击目标、却没有可读名字」这种硬伤。 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const Q = '?sharecode=PF545XQTIW';

(async () => {
  const b = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'],
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/.profile-a11y-' + process.pid,
  });
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 900 });

  for (const file of ['index.html', 'app.html']) {
    await p.goto(BASE + '/' + file + Q, { waitUntil: 'networkidle2', timeout: 30000 })
      .catch((e) => console.log('goto 失败：' + e.message));
    await new Promise((r) => setTimeout(r, 1500));

    const r = await p.evaluate(() => {
      const q = (s) => Array.from(document.querySelectorAll(s));
      const vis = (el) => {
        const bb = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return bb.width > 1 && bb.height > 1 && cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
      };
      const name = (el) =>
        (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim();
      return {
        imgNoAlt: q('img').filter((e) => vis(e) && !e.hasAttribute('alt')).map((e) => e.getAttribute('src')),
        btnNoName: q('button').filter((e) => vis(e) && !name(e) && !e.querySelector('img[alt]')).length,
        linkNoName: q('a').filter((e) => vis(e) && !name(e) && !e.querySelector('img[alt]')).length,
        inputNoLabel: q('input,select,textarea').filter((e) => {
          if (!vis(e) || e.type === 'hidden') return false;
          if (e.getAttribute('aria-label') || e.getAttribute('aria-labelledby')) return false;
          if (e.id && document.querySelector('label[for="' + e.id + '"]')) return false;
          if (e.closest('label')) return false;
          if (e.getAttribute('placeholder') || e.getAttribute('title')) return false;
          return true;
        }).map((e) => e.id || e.name || e.type),
        h1: q('h1').length,
        lang: document.documentElement.lang,
        viewport: (document.querySelector('meta[name=viewport]') || {}).content,
        scrollX: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    console.log('\n=== ' + file + ' ===');
    console.log(JSON.stringify(r, null, 1));
  }

  /* 手机宽度下的横向溢出 —— 这是他最容易被别人看到的场景 */
  await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  for (const file of ['index.html', 'app.html']) {
    await p.goto(BASE + '/' + file + Q, { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 1200));
    const o = await p.evaluate(() => ({
      innerW: window.innerWidth,
      scrollW: document.documentElement.scrollWidth,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      wide: Array.from(document.querySelectorAll('body *'))
        .filter((e) => {
          const bb = e.getBoundingClientRect();
          return bb.width > 2 && bb.right > window.innerWidth + 1;
        })
        .slice(0, 5)
        .map((e) => (e.className || e.tagName) + ' right=' + Math.round(e.getBoundingClientRect().right)),
    }));
    console.log('\n=== ' + file + ' @390px ===');
    console.log(JSON.stringify(o, null, 1));
  }

  await b.close().catch(() => {});
})();

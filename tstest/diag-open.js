/* 诊断：一次「打开」到底引发了几次页面加载？
 *
 * 怀疑对象：js/pwa.js 里 2026-11-26 加的 controllerchange → location.reload()。
 * 如果 SW 每次都被判定为「新版」（ETag/字节变化），它会反复 claim → 反复 reload，
 * 表现就是用户说的「一闪一闪」。
 *
 * 用持久 profile，模拟「装过、有 SW 缓存」的老用户，连开 3 次。
 * 每次只统计：本次 document 是第几次加载、期间发生了几次导航、controller 换人几次。
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'https://tradescope-ai.app.workbuddy.host';
const PAGE = process.argv[3] || 'index.html';
const PROFILE = 'D:/workbuddy/2026-11-24-12-29-42/tstest/.profile-diag';
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/preview';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  fs.mkdirSync(PROFILE, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: PROFILE,
    args: ['--no-sandbox', '--disable-gpu'],
    protocolTimeout: 180000
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });

  /* 每个 document 一创建就打点：这是本次会话里第几次加载 */
  await page.evaluateOnNewDocument(() => {
    try {
      var k = 'ts.diag.loads';
      var n = parseInt(sessionStorage.getItem(k) || '0', 10) + 1;
      sessionStorage.setItem(k, String(n));
      window.__loadIdx = n;
      window.__t0 = performance.now();
      window.__cc = 0;
      if (navigator.serviceWorker) {
        navigator.serviceWorker.addEventListener('controllerchange', function () {
          window.__cc++;
          try { console.log('[diag] controllerchange #' + window.__cc); } catch (e) {}
        });
      }
      /* splash 什么时候真的消失 */
      window.__splashGone = null;
      document.addEventListener('DOMContentLoaded', function () {
        var s = document.getElementById('splash');
        if (!s) { window.__splashGone = 0; return; }
        var tick = function () {
          var cs = getComputedStyle(s);
          if (cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.02) {
            if (window.__splashGone === null) window.__splashGone = Math.round(performance.now());
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    } catch (e) {}
  });

  const rows = [];
  for (let round = 1; round <= 3; round++) {
    let navs = 0;
    const onNav = (f) => { if (f === page.mainFrame()) navs++; };
    page.on('framenavigated', onNav);

    const url = BASE + '/' + PAGE + '?sharecode=PF545XQTIW';
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    const tOpen = Date.now();
    /* 等足够久，任何 reload 都该在这段时间里发生完 */
    await sleep(5000);

    const info = await page.evaluate(() => ({
      loadIdx: window.__loadIdx,
      cc: window.__cc,
      splashGone: window.__splashGone,
      swReloads: (function () { try { return sessionStorage.getItem('ts.sw.reloads'); } catch (e) { return 'n/a'; } })(),
      ctrl: navigator.serviceWorker && navigator.serviceWorker.controller
        ? navigator.serviceWorker.controller.scriptURL.replace(location.origin, '') : null,
      navType: (performance.getEntriesByType('navigation')[0] || {}).type || null,
      caches: null
    })).catch((e) => ({ err: String(e.message).slice(0, 120) }));

    const cacheKeys = await page.evaluate(async () => {
      try { return await caches.keys(); } catch (e) { return ['ERR']; }
    }).catch(() => ['ERR']);
    info.caches = cacheKeys;

    page.off('framenavigated', onNav);
    rows.push({
      round, ms: Date.now() - tOpen,
      本次第几次加载: info.loadIdx,
      期间导航次数: navs,
      controller换人: info.cc,
      splash消失ms: info.splashGone,
      sw自刷新计数: info.swReloads,
      受控于: info.ctrl,
      缓存: (cacheKeys || []).join(','),
      nav类型: info.navType
    });
  }

  console.log(JSON.stringify(rows, null, 1));

  const bad = rows.filter((r) => r.期间导航次数 > 1 || r.controller换人 > 0);
  console.log('\n=== 判定 ===');
  if (bad.length) {
    console.log('✗ 同一窗口内发生了额外导航 / controller 换人：');
    bad.forEach((r) => console.log('  第' + r.round + '次：导航 ' + r.期间导航次数 + ' 次，controllerchange ' + r.controller换人 + ' 次'));
  } else {
    console.log('✓ 三次打开都是 1 次导航、0 次 controllerchange');
  }

  await page.screenshot({ path: OUT + '/diag-open-final.png' });
  await browser.close();
})();

/* 「先黑屏」到底有多长——把冷启动和装好之后的启动放在一起量
 *
 * 用户看到的黑，不是网页画的，是**窗口已经建好、但 HTML 还没到**的那段空窗。
 * 所以可测的量是：从导航发起到拿到首字节（responseStart）用了多久。
 *
 * 两组对照，同一个 profile：
 *   A 冷：全新的 profile，什么都没有 → 必须走网络 + 装 SW，这是下限最坏情况
 *   B 热：同一 profile，SW 已装好、预缓存已在 → 现在的代码应该从本地磁盘直接返回
 *
 * B 用 --app 打开，因为要测的就是「从桌面图标打开」这条路（独立窗口）。
 * 如果 B 的 responseStart 掉到 A 的零头，说明导航确实没在等网络，
 * 那扇「黑屏」的窗口就被压掉了。
 *
 * 用法：node nav-warm.js [base]
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'http://127.0.0.1:8123';
const PROFILE = 'D:/workbuddy/2026-11-24-12-29-42/tstest/.profile-warm';
const URL = BASE + '/index.html?sharecode=PF545XQTIW';

let pass = 0;
let fail = 0;
function chk(name, ok, detail) {
  if (ok) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; console.log('  \u2717 ' + name + (detail !== undefined ? '  \u2190 ' + detail : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const timing = (page) => page.evaluate(() => {
  const n = performance.getEntriesByType('navigation')[0];
  const paints = performance.getEntriesByType('paint') || [];
  const fp = paints.find((p) => p.name === 'first-paint');
  const fcp = paints.find((p) => p.name === 'first-contentful-paint');
  const r = n || {};
  return {
    ttfb: r.responseStart != null ? Math.round(r.responseStart) : null,
    dcl: r.domContentLoadedEventEnd != null ? Math.round(r.domContentLoadedEventEnd) : null,
    load: r.loadEventEnd != null ? Math.round(r.loadEventEnd) : null,
    firstPaint: fp ? Math.round(fp.startTime) : null,
    fcp: fcp ? Math.round(fcp.startTime) : null,
    transfer: r.transferSize,
    fromCache: r.transferSize === 0
  };
});

async function closeQuiet(b) {
  try { await b.close(); } catch (e) {
    try { b.process().kill(); } catch (e2) {}
  }
}

(async () => {
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}

  console.log('\n== A. 冷启动（全新 profile，必须走网络）==');
  let cold = null;
  {
    const b = await puppeteer.launch({
      executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], userDataDir: PROFILE
    });
    const p = await b.newPage();
    await p.setViewport({ width: 900, height: 700 });
    await p.goto(URL, { waitUntil: 'networkidle2', timeout: 40000 });
    cold = await timing(p);
    console.log('  ' + JSON.stringify(cold));
    chk('冷启动拿到了 navigation 计时', cold.ttfb !== null && cold.ttfb >= 0, JSON.stringify(cold));
    /* 装好 SW 并等预缓存落地，后面的热启动才有东西可命中 */
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => true)).catch(() => {});
    const cached = await p.waitForFunction(async () => {
      const ks = await caches.keys();
      for (const k of ks) {
        const c = await caches.open(k);
        const r = await c.keys();
        if (r.some((x) => /\/index\.html$/.test(x.url))) return true;
      }
      return false;
    }, { timeout: 25000 }).then(() => true).catch(() => false);
    chk('预缓存已建立（热启动的前提）', cached === true);
    await closeQuiet(b);
  }

  console.log('\n== B. 装好之后从图标打开（独立窗口，应该命中缓存）==');
  {
    const b = await puppeteer.launch({
      executablePath: EDGE,
      headless: 'new',
      args: ['--no-sandbox', '--app=' + URL, '--window-size=900,700'],
      defaultViewport: null,
      userDataDir: PROFILE
    });
    await sleep(2500);
    const pages = await b.pages();
    const p = pages[0];
    const warm = await timing(p);
    const mode = await p.evaluate(() => matchMedia('(display-mode: standalone)').matches);
    console.log('  ' + JSON.stringify(warm));
    chk('确实是独立窗口（这条测的就是「从图标打开」）', mode === true, String(mode));
    chk('导航不是从网络拿的（transferSize 为 0 或极小）',
      warm.transfer === 0 || warm.transfer < 2000, String(warm.transfer));

    /* 主断言：热启动的首字节必须明显快于冷启动。
       线上冷启动含 DNS/TCP/TLS，通常 200ms 以上；本地更快，所以用相对值 0.6 兜住，
       同时卡一个绝对上限 300ms——再长就说明它又在等网络了。 */
    chk('热启动首字节明显快于冷启动',
      cold && warm.ttfb !== null && warm.ttfb <= Math.max(60, cold.ttfb * 0.6),
      JSON.stringify({ cold: cold && cold.ttfb, warm: warm.ttfb }));
    chk('热启动首字节在 300ms 以内（这段就是黑屏的窗口）',
      warm.ttfb !== null && warm.ttfb <= 300, String(warm.ttfb));
    await closeQuiet(b);
  }

  console.log('\n\u7ed3\u679c\uff1a' + pass + ' \u901a\u8fc7\uff0c' + fail + ' \u5931\u8d25');
  process.exit(fail === 0 ? 0 : 1);
})();

/* 直接问 Edge 自己：这个已安装的 PWA，它存下来的 manifest 到底是什么。
 *
 * 为什么要看这个：Windows 上 PWA 冷启动时，窗口出现到首帧之间那一帧底色，
 * 由浏览器按**安装时存下的 manifest 快照**（不是线上当前的 manifest）来画。
 * 用户已经重装过，但仍全黑 —— 要么快照里的背景色不对，要么根本没走这条路。
 * 猜没有意义，Edge 自己有一页 edge://web-app-internals 列着全部快照。
 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

(async () => {
  const b = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--enable-features=WebAppInternals'],
  });
  const p = await b.newPage();

  for (const url of ['edge://web-app-internals', 'edge://apps']) {
    try {
      await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
      await new Promise((r) => setTimeout(r, 1200));
      const txt = await p.evaluate(() => document.body ? document.body.innerText : '');
      console.log('\n===== ' + url + ' （' + txt.length + ' 字）=====');
      const i = txt.toLowerCase().indexOf('tradescope');
      if (i >= 0) {
        console.log(txt.slice(Math.max(0, i - 800), i + 2400));
      } else {
        console.log(txt.slice(0, 1500));
      }
    } catch (e) {
      console.log('\n===== ' + url + ' 打不开：' + e.message);
    }
  }
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1); });

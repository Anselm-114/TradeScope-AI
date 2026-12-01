/* 只做两件事：放大看胶囊细节、强制展开说明面板看有没有出界。
   为什么不用点 #installBtn 展开：headless 里 beforeinstallprompt 可能真的触发，
   点下去走的是浏览器安装流程，不是「怎么装」面板。所以直接在 evaluate 里
   调页面自己的 show('desktop')，走的是同一条代码路径，但不依赖事件。 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'http://127.0.0.1:8123';
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/preview';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0';

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 120000 });

  /* 1. 4 倍放大看清楚 */
  const p = await b.newPage();
  await p.setUserAgent(UA);
  await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 4 });
  await p.goto(BASE + '/index.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
  await sleep(2400);
  const r = await p.evaluate(() => {
    const q = document.querySelector('#installBar').getBoundingClientRect();
    return { x: Math.max(0, q.left - 14), y: Math.max(0, q.top - 14), width: q.width + 28, height: q.height + 28 };
  });
  await p.screenshot({ path: OUT + '/pill-zoom.png', clip: r });
  await p.close();

  /* 2. 说明面板：直接把 hidden 摘掉，量它落在哪 */
  const p2 = await b.newPage();
  await p2.setUserAgent(UA);
  await p2.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
  await p2.goto(BASE + '/index.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
  await sleep(2200);
  const hint = await p2.evaluate(() => {
    const h = document.querySelector('#installHint');
    h.innerHTML = '在电脑上装，按这个顺序找：<br /><b>① 地址栏最右边</b>：有个「显示器 + 向下箭头」的小图标，点它就是安装。<br /><b>② 这条浮条上如果写的是「安装」</b>：直接点它，会弹浏览器自己的安装确认框。<br /><b>③ 右上角「…」</b> → 「应用」→ 「安装此站点为应用」。';
    h.hidden = false;
    const q = h.getBoundingClientRect();
    return {
      w: Math.round(q.width), h: Math.round(q.height),
      left: Math.round(q.left), top: Math.round(q.top), right: Math.round(q.right),
      inside: q.top >= 0 && q.bottom <= innerHeight && q.left >= 0 && q.right <= innerWidth
    };
  });
  console.log('hint', JSON.stringify(hint));
  await sleep(300);
  await p2.screenshot({ path: OUT + '/pill-hint.png' });
  await p2.close();
  await b.close();
})();

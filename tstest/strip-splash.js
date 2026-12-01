/* 开屏动画帧序列：把 6 个时间点定格成一张横条，用来肉眼判断"是不是一闪"。
   定格方式：Animation.pause() + currentTime 定点，不靠 sleep 抓。
   用法：node strip-splash.js [baseUrl] [outName]
   默认打本地 8123；传线上地址可验线上效果。 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'http://127.0.0.1:8123';
const OUTNAME = process.argv[3] || 'splash-strip';
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/preview';
const FRAMES = [0, 160, 330, 460, 540, 700, 860, 1000];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
  const files = [];
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 120000 });
  for (let i = 0; i < FRAMES.length; i++) {
    const p = await b.newPage();
    await p.setViewport({ width: 390, height: 700, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await p.goto(BASE + '/index.html?sharecode=PF545XQTIW', { waitUntil: 'domcontentloaded' });
    await p.evaluate((t) => {
      document.getAnimations().forEach((a) => {
        try { a.pause(); a.currentTime = t; } catch (e) {}
      });
    }, FRAMES[i]);
    await sleep(180);
    const f = path.join(OUT, 'sf-' + i + '.png');
    await p.screenshot({ path: f, clip: { x: 0, y: 0, width: 390, height: 700 } });
    files.push(f);
    await p.close();
  }
  await b.close();

  /* 拼横条：一个本地 HTML 把 8 帧排一行，再截整页 */
  const html = '<html><body style="margin:0;background:#eef2f8;font:11px system-ui">' +
    '<div style="display:flex;gap:6px;padding:10px">' +
    files.map((f, i) => '<div style="text-align:center">' +
      '<img src="file:///' + f.replace(/\\/g, '/') + '" style="width:210px;display:block;border-radius:8px">' +
      '<div style="padding:4px 0;color:#42506b">' + FRAMES[i] + ' ms</div></div>').join('') +
    '</div></body></html>';
  const hp = path.join(OUT, '_strip.html');
  fs.writeFileSync(hp, html);
  const b2 = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--allow-file-access-from-files'] });
  const p2 = await b2.newPage();
  await p2.setViewport({ width: 210 * FRAMES.length + 6 * (FRAMES.length - 1) + 20, height: 480, deviceScaleFactor: 2 });
  await p2.goto('file:///' + hp.replace(/\\/g, '/'), { waitUntil: 'load' });
  await sleep(300);
  const outFile = path.join(OUT, OUTNAME + '.png');
  await p2.screenshot({ path: outFile, fullPage: true });
  await b2.close();
  console.log('OK ' + outFile);
})();

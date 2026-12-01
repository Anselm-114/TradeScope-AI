/* 截图核对：报告头的版本行 + 旧版横幅（不进回归，纯人工看） */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const APP = 'http://127.0.0.1:8123/app.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const p = await browser.newPage();
  await p.evaluateOnNewDocument(() => {
    try {
      Object.defineProperty(navigator, 'serviceWorker', { get: () => undefined, configurable: true });
    } catch (e) {}
  });
  await p.setViewport({ width: 1440, height: 1100, deviceScaleFactor: 2 });
  await p.setRequestInterception(true);
  p.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0) req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    else req.continue();
  });
  await p.goto(APP, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 25000 });
  await sleep(300);
  await p.click('#btnDemo');
  await sleep(300);
  await p.evaluate(() => document.querySelector('[data-mk="DE"]').click());
  await p.click('#btnToStep2');
  await sleep(250);
  await p.click('#btnRun');
  await p.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  await sleep(2200);

  const head = await p.$('.rp-head');
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/out/rules-head.png', clip: await head.boundingBox().then((b) => ({ x: b.x, y: b.y - 90, width: b.width, height: b.height + 130 })) });

  /* 合规清单里带生效日期的那一条 */
  const item = await p.evaluateHandle(() => {
    const its = Array.from(document.querySelectorAll('.comp-item'));
    return its.filter((e) => e.textContent.indexOf('GPSR') >= 0)[0];
  });
  const bb = await item.boundingBox();
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/out/rules-item.png', clip: { x: bb.x - 4, y: bb.y - 4, width: Math.min(bb.width + 8, 1150), height: bb.height + 8 } });

  /* 旧版横幅 */
  const rid = await p.evaluate(() => location.hash.replace(/^#report\//, ''));
  await p.evaluate(() => {
    const id = location.hash.replace(/^#report\//, '');
    return TS.store.getRecord(id).then((rec) => {
      rec.result.rules.ver = 'r2026.10.01.1';
      rec.result.rules.asof = '2026-10-01';
      return TS.store.saveRecord(rec);
    });
  });
  await p.evaluate((id) => {
    location.hash = '#history';
    return new Promise((res) => setTimeout(() => { location.hash = '#report/' + id; setTimeout(res, 900); }, 320));
  }, rid);
  const top = await p.$('#reportRoot');
  const tb = await top.boundingBox();
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/out/rules-banner.png', clip: { x: tb.x, y: tb.y, width: tb.width, height: 300 } });

  /* 手机宽度下版本行会不会挤爆 */
  await p.setViewport({ width: 390, height: 900, deviceScaleFactor: 2 });
  await sleep(400);
  const mTop = await p.$('#reportRoot');
  const mb = await mTop.boundingBox();
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/out/rules-mobile.png', clip: { x: mb.x, y: mb.y, width: mb.width, height: 320 } });

  await browser.close();
  console.log('shots done');
})();

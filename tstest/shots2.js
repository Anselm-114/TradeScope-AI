const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 1000 });
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2500));
  await p.evaluate(() => { location.hash = 'method'; });
  await new Promise((r) => setTimeout(r, 1500));
  const el = await p.$('#migCard');
  await el.scrollIntoView();
  await new Promise((r) => setTimeout(r, 400));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/shot-desk-migcard.png' });

  await p.setViewport({ width: 375, height: 780, isMobile: true });
  await new Promise((r) => setTimeout(r, 800));
  const el2 = await p.$('#migCard');
  await el2.scrollIntoView();
  await new Promise((r) => setTimeout(r, 400));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/shot-m375-migcard.png' });
  await b.close();
})();

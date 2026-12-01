const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 180000 });
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 1080, deviceScaleFactor: 1 });
  await p.goto('https://tradescope-ai.app.workbuddy.host/app.html?demo=1&go=1&sharecode=PF545XQTIW', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#reportSheet', { timeout: 120000 });
  await new Promise((r) => setTimeout(r, 1200));
  const box = await p.evaluate(() => {
    const el = document.getElementById('reportSheet');
    const r = el.getBoundingClientRect();
    window.scrollTo(0, r.top + window.scrollY);
    return null;
  });
  await new Promise((r) => setTimeout(r, 400));
  await p.screenshot({ path: 'shot-live-report.png' });
  await b.close();
  console.log('ok');
})();

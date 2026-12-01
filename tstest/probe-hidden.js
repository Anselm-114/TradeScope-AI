const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 900 });
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2500));
  const out = await p.evaluate(() => {
    const list = [];
    document.querySelectorAll('[hidden]').forEach((el) => {
      const d = getComputedStyle(el).display;
      if (d !== 'none') list.push((el.id || el.className || el.tagName) + ' → display:' + d);
    });
    return { view: location.hash, list };
  });
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();

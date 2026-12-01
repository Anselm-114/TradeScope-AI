const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 1000 });
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2600));
  const out = await p.evaluate(() => {
    const box = document.getElementById('moreBox');
    const body = box.querySelector('.more-body');
    const mat = document.getElementById('fMaterial');
    return {
      tag: box.tagName,
      open: box.open,
      hasOpenAttr: box.hasAttribute('open'),
      bodyDisplay: getComputedStyle(body).display,
      bodyH: Math.round(body.getBoundingClientRect().height),
      matDisplay: getComputedStyle(mat).display,
      matH: Math.round(mat.getBoundingClientRect().height),
      boxDisplay: getComputedStyle(box).display,
      boxClass: box.className
    };
  });
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();

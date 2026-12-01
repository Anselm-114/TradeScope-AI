/* 探针：window.print() 在 headless Chromium 里到底触发哪些事件、同步还是异步 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox'], protocolTimeout: 90000 });
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body><h1>t</h1></body></html>');

  const r = await page.evaluate(() => new Promise((resolve) => {
    const log = [];
    window.addEventListener('beforeprint', () => log.push('beforeprint@' + (Date.now() - t0)));
    window.addEventListener('afterprint', () => log.push('afterprint@' + (Date.now() - t0)));
    const mq = window.matchMedia('print');
    mq.addEventListener('change', (e) => log.push('mq.print=' + e.matches + '@' + (Date.now() - t0)));
    const t0 = Date.now();
    let threw = null;
    try { window.print(); } catch (e) { threw = String(e).slice(0, 80); }
    log.push('print()返回@' + (Date.now() - t0) + (threw ? ' 抛错:' + threw : ''));
    setTimeout(() => resolve({ log, blockedMs: Date.now() - t0 }), 1200);
  }));

  console.log('=== headless Chromium ===');
  r.log.forEach(l => console.log('  ' + l));
  console.log('  总耗时:', r.blockedMs + 'ms');
  console.log('  有 beforeprint:', r.log.some(l => l.indexOf('beforeprint') === 0));
  await browser.close();
})();

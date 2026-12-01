const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ENTRY = 'https://tradescope-ai.app.workbuddy.host/?sharecode=PF545XQTIW';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile-diag', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const page = await browser.newPage();
  const bad = [];
  page.on('response', (r) => { if (r.status() >= 400) bad.push(r.status() + '  ' + r.url()); });
  page.on('requestfailed', (r) => bad.push('FAILED ' + r.failure().errorText + '  ' + r.url()));
  await page.goto(ENTRY, { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 6000));
  console.log('=== 非 2xx / 失败请求 ===');
  console.log(bad.length ? bad.join('\n') : '（没有）');
  const sw = await page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    return { has: !!r, scope: r && r.scope, active: !!(r && r.active) };
  });
  console.log('=== SW ===', JSON.stringify(sw));
  const far = await page.evaluate(async () => {
    const r = await fetch('manifest.json');
    const j = r.ok ? await r.json() : null;
    let iconStatus = [];
    if (j) for (const i of j.icons) {
      const rr = await fetch(i.src, { cache: 'no-store' });
      iconStatus.push(i.src + ' -> ' + rr.status);
    }
    return { man: r.status, iconStatus };
  });
  console.log('=== manifest 与图标 ===', JSON.stringify(far, null, 1));
  await browser.close();
})();

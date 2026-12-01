const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2000));
  const out = await page.evaluate(() => {
    const rec = { id: 'cyc1', product: { name: 'X', category: 'home', material: 'bamboo' }, targetMarkets: ['DE'], status: 'draft' };
    let res;
    try { res = TS.engine.analyze(rec); } catch (e) { return { analyzeThrew: e.message }; }
    rec.result = res;
    const found = [];
    (function walk(o, path, seen) {
      if (!o || typeof o !== 'object' || found.length > 4) return;
      if (seen.indexOf(o) >= 0) { found.push(path); return; }
      seen.push(o);
      Object.keys(o).forEach(k => walk(o[k], path + '.' + k, seen));
    })(res, 'result', [rec]);
    let strOk = true, err = '';
    try { JSON.stringify(rec); } catch (e) { strOk = false; err = e.message.slice(0, 90); }
    return { stringifyOk: strOk, err, cyclePaths: found, resultKeys: Object.keys(res).slice(0, 12) };
  });
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

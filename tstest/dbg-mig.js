/* 调试：迁移过程中到底发了几个 POST，被掐断的那个之后发生了什么 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log('  console: ' + m.text().slice(0, 120)); });

  await page.goto('http://127.0.0.1:8123/index.html', { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    const db = await new Promise((res) => {
      const r = indexedDB.open('tradescope');
      r.onsuccess = () => res(r.result);
    });
    const add = (rec) => new Promise((res) => { const tx = db.transaction('records', 'readwrite'); tx.objectStore('records').put(rec); tx.oncomplete = res; });
    const t = '2026-10-03T00:00:00.000Z';
    await add({ id: 'rec_legacy_5', createdAt: t, updatedAt: t, product: { name: '旧版·第五批', category: 'home', imageIds: [] }, targetMarkets: ['US'], status: 'analyzed' });
    await add({ id: 'rec_legacy_6', createdAt: t, updatedAt: t, product: { name: '旧版·第六批', category: 'home', imageIds: [] }, targetMarkets: ['US'], status: 'analyzed' });
    db.close();
    Object.keys(localStorage).filter((k) => k.indexOf('ts.migrated') === 0).forEach((k) => localStorage.removeItem(k));
  });

  await page.evaluateOnNewDocument(() => {
    window.__abortArm = 2;
    window.__abortHits = 0;
    window.__postLog = [];
    const raw = window.fetch;
    window.fetch = function (input, init) {
      try {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        const m = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        if (m === 'POST' && url.indexOf('ts_records') >= 0) {
          window.__abortHits++;
          const n = window.__abortHits;
          const kill = window.__abortArm && n === window.__abortArm;
          window.__postLog.push({ n, url: url.slice(url.indexOf('/rest/')), kill, body: (init && init.body || '').slice(0, 120) });
          if (kill) return Promise.reject(new TypeError('Failed to fetch'));
        }
      } catch (e) {}
      return raw.apply(this, arguments);
    };
  });

  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => { const m = window.TS && TS.migration && TS.migration.state(); return m && !m.running && m.stat; }, { timeout: 90000 }).catch(() => {});
  await sleep(1200);
  const out = await page.evaluate(() => ({ log: window.__postLog, stat: TS.migration.state().stat, hits: window.__abortHits }));
  console.log(JSON.stringify(out, null, 1));

  /* 清场 */
  await page.evaluate(async () => {
    const db = TS.cloud.db();
    for (const id of ['rec_legacy_5', 'rec_legacy_6']) await db.from('ts_records').delete().eq('client_id', id).select('client_id');
    await new Promise((res) => { const r = indexedDB.deleteDatabase('tradescope'); r.onsuccess = r.onerror = r.onblocked = () => res(); setTimeout(res, 1200); });
    Object.keys(localStorage).filter((k) => k.indexOf('ts.migrated') === 0).forEach((k) => localStorage.removeItem(k));
  });
  await browser.close();
})().catch((e) => { console.error('崩：' + e.message); process.exit(1); });

/* 调试并发合并：为什么没有判定为冲突 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const APP = 'http://127.0.0.1:8123/app.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const A = await browser.newPage();
  const B = await browser.newPage();
  for (const p of [A, B]) {
    await p.goto(APP, { waitUntil: 'networkidle2' });
    await sleep(2000);
    await p.evaluate(() => { window.__notes = []; TS.store.onNote((t) => window.__notes.push(t)); });
  }

  await A.evaluate(async () => {
    const old = await TS.store.getRecord('rec_dbg_multi');
    if (old) await TS.store.deleteRecord('rec_dbg_multi');
    const rec = { id: 'rec_dbg_multi', createdAt: new Date().toISOString(), product: { name: '调试原始', category: 'home', imageIds: [] }, targetMarkets: ['DE'], status: 'analyzed' };
    TS.engine.analyze(rec);
    await TS.store.saveRecord(rec);
  });
  await A.evaluate(() => TS.store.getRecord('rec_dbg_multi').then((r) => (window.__r = r)));
  await B.evaluate(() => TS.store.getRecord('rec_dbg_multi').then((r) => (window.__r = r)));

  console.log('A 载入时 updatedAt = ' + (await A.evaluate(() => window.__r.updatedAt)));

  const bOut = await B.evaluate(async () => {
    const r = window.__r;
    r.result.ai = { total: 3, done: 3, finishedAt: new Date().toISOString(), image: {}, markets: {} };
    r.product.name = 'B 补了模型';
    await TS.store.saveRecord(r);
    return { updatedAt: r.updatedAt, notes: window.__notes };
  });
  console.log('B 写完：' + JSON.stringify(bOut));

  await sleep(1500);

  const probe = await A.evaluate(async () => {
    const db = TS.cloud.db();
    const remote = await db.from('ts_records').select('client_id,updated_at').eq('client_id', 'rec_dbg_multi').maybeSingle();
    return {
      mine: window.__r.updatedAt,
      localAi: window.__r.result.ai ? window.__r.result.ai.total : 'none',
      remote: remote.data,
      err: remote.error || null
    };
  });
  console.log('A 保存前：' + JSON.stringify(probe, null, 1));

  const aOut = await A.evaluate(async () => {
    const r = window.__r;
    r.product.name = 'A 勾了东西';
    try {
      await TS.store.saveRecord(r);
    } catch (e) {
      return { err: e.message };
    }
    return { notes: window.__notes, ai: r.result.ai ? r.result.ai.total : 'none', name: r.product.name };
  });
  console.log('A 写完：' + JSON.stringify(aOut));

  const dbNow = await A.evaluate(async () => {
    const row = (await TS.cloud.db().from('ts_records').select('payload').eq('client_id', 'rec_dbg_multi').maybeSingle()).data;
    return { name: row && row.payload.product.name, ai: row && row.payload.result.ai && row.payload.result.ai.total };
  });
  console.log('云端：' + JSON.stringify(dbNow));

  await A.evaluate(() => TS.store.deleteRecord('rec_dbg_multi'));
  await browser.close();
})().catch((e) => { console.error('崩：' + e.message); process.exit(1); });

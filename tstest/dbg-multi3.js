/* 调试第三段：A 写 total=4 之后，云端到底是不是 4 */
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
    await sleep(1800);
    await p.evaluate(() => { window.__notes = []; TS.store.onNote((t) => window.__notes.push(t)); });
  }
  const dbAi = (p) =>
    p.evaluate(async () => {
      const row = (await TS.cloud.db().from('ts_records').select('updated_at,payload').eq('client_id', 'rec_dbg3').maybeSingle()).data;
      return { up: row && row.updated_at, ai: row && row.payload.result.ai && row.payload.result.ai.total, name: row && row.payload.product.name };
    });

  await A.evaluate(async () => {
    const o = await TS.store.getRecord('rec_dbg3');
    if (o) await TS.store.deleteRecord('rec_dbg3');
    const rec = { id: 'rec_dbg3', createdAt: new Date().toISOString(), product: { name: '基线', category: 'home', imageIds: [] }, targetMarkets: ['DE'], status: 'analyzed' };
    TS.engine.analyze(rec);
    rec.result.ai = { total: 3, done: 3, finishedAt: new Date(Date.now() - 60000).toISOString() };
    await TS.store.saveRecord(rec);
  });

  await A.evaluate(() => TS.store.getRecord('rec_dbg3').then((r) => (window.__r = r)));
  await sleep(1600);
  await B.evaluate(() => TS.store.getRecord('rec_dbg3').then((r) => (window.__r = r)));
  console.log('初始：' + JSON.stringify(await dbAi(A)));

  /* A 写更新的模型结果 */
  const aOut = await A.evaluate(async () => {
    window.__r.result.ai = { total: 4, done: 4, finishedAt: new Date().toISOString() };
    await TS.store.saveRecord(window.__r);
    return { notes: window.__notes, ai: window.__r.result.ai.total };
  });
  await sleep(600);
  console.log('A 写完：' + JSON.stringify(aOut) + ' 云端 ' + JSON.stringify(await dbAi(A)));

  await sleep(1600);
  const bOut = await B.evaluate(async () => {
    window.__r.product.name = 'B 旧副本覆盖';
    try {
      await TS.store.saveRecord(window.__r);
    } catch (e) {
      return { err: e.message, notes: window.__notes };
    }
    return { notes: window.__notes, ai: window.__r.result.ai && window.__r.result.ai.total, name: window.__r.product.name };
  });
  console.log('B 写完：' + JSON.stringify(bOut) + ' 云端 ' + JSON.stringify(await dbAi(A)));

  await A.evaluate(() => TS.store.deleteRecord('rec_dbg3'));
  await browser.close();
})().catch((e) => { console.error('崩：' + e.message); process.exit(1); });

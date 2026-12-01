const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const p = await b.newPage();
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2500));
  const out = await p.evaluate(async () => {
    const db = TS.cloud.db();
    const rows = (await db.from('ts_records').select('client_id').limit(300)).data || [];
    const mine = rows.filter((r) => /^rec_(legacy|v7|abort)/.test(r.client_id));
    for (const r of mine) await db.from('ts_records').delete().eq('client_id', r.client_id).select('client_id');
    return mine.map((r) => r.client_id);
  });
  console.log('deleted ' + out.length + ': ' + out.join(', '));
  await b.close();
})();

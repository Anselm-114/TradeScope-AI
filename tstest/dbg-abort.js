/* 调试：确认 puppeteer 能拦住发往 ts_records 的 POST */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await sleep(2000);

  let post = 0;
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (u.indexOf('ts_records') >= 0) {
      console.log('  HTTP ' + req.method() + ' ' + u.slice(0, 110));
      if (req.method() === 'POST') {
        post++;
        if (post === 2) {
          console.log('  >>> abort #2');
          req.abort('failed');
          return;
        }
      }
    }
    req.continue();
  });

  const out = await page.evaluate(async () => {
    const res = [];
    for (const n of [1, 2]) {
      const rec = {
        id: 'rec_abort_test_' + n,
        createdAt: new Date().toISOString(),
        product: { name: '掐断测试 ' + n, category: 'home', imageIds: [] },
        targetMarkets: ['DE'],
        status: 'draft'
      };
      try {
        await TS.store.saveRecord(rec);
        res.push('ok ' + n);
      } catch (e) {
        res.push('fail ' + n + ' :: ' + e.message);
      }
    }
    return res;
  });
  console.log(JSON.stringify(out, null, 1));

  await page.evaluate(async () => {
    for (const n of [1, 2]) {
      await TS.cloud.db().from('ts_records').delete().eq('client_id', 'rec_abort_test_' + n).select('client_id');
    }
  });
  await browser.close();
})().catch((e) => { console.error('崩：' + e.message); process.exit(1); });

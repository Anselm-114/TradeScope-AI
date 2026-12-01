const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const p = await b.newPage();
  await p.setViewport({ width: 375, height: 780, isMobile: true });
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2500));
  const id = await p.evaluate(async () => {
    const rec = { id: 'rec_shot_report', createdAt: new Date().toISOString(), product: { name: '窄屏报告截图', category: 'home', material: '竹', imageIds: [] }, targetMarkets: ['DE'], status: 'analyzed' };
    TS.engine.analyze(rec);
    await TS.store.saveRecord(rec);
    return rec.id;
  });
  await p.evaluate((x) => { location.hash = 'report/' + x; }, id);
  await new Promise((r) => setTimeout(r, 1200));
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await new Promise((r) => setTimeout(r, 500));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/shot-m375-report-bottom.png' });
  await p.evaluate(() => window.scrollTo(0, 0));
  await new Promise((r) => setTimeout(r, 400));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/shot-m375-report-top.png' });
  await p.evaluate(async () => { await TS.store.deleteRecord('rec_shot_report'); });
  await b.close();
})();

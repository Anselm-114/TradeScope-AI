const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('ERR ' + e.message));
  await p.setViewport({ width: 1440, height: 1000 });
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await new Promise(r => setTimeout(r, 2600));
  const id = await p.evaluate(async () => {
    const rec = { id:'rec_jump_dbg', createdAt:new Date().toISOString(), product:{ name:'竹制收纳盒', category:'home', material:'竹', color:'原木色', dimensions:{l:'30',w:'18',h:'22',unit:'cm'}, weight:{value:'0.9',unit:'kg'}, cost:{value:'18.5',currency:'CNY'}, subcategory:'', description:'三层可叠放，客厅与办公桌都能用，解决桌面小物散乱的问题。包装内含主体与螺丝。', imageIds:[] }, targetMarkets:['DE','US'], status:'analyzed' };
    TS.engine.analyze(rec);
    await TS.store.saveRecord(rec);
    return rec.id;
  });
  await p.evaluate(x => { location.hash = 'report/' + x; }, id);
  await new Promise(r => setTimeout(r, 1800));
  const before = await p.evaluate(() => ({ y: Math.round(scrollY), docH: Math.round(document.body.scrollHeight) }));
  await p.evaluate(() => document.querySelector('.rp-tldr [data-scroll]').click());
  for (const ms of [300, 900, 1500, 2500]) {
    await new Promise(r => setTimeout(r, ms === 300 ? 300 : 600));
    const s = await p.evaluate(() => {
      const el = document.getElementById('secCompliance');
      return { y: Math.round(scrollY), top: Math.round(el.getBoundingClientRect().top), offset: Math.round(el.getBoundingClientRect().top + scrollY) };
    });
    console.log(ms + 'ms → ' + JSON.stringify(s));
  }
  console.log('before ' + JSON.stringify(before));
  await p.evaluate(async () => { await TS.store.deleteRecord('rec_jump_dbg'); });
  await b.close();
})();

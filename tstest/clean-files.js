const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2500));
  const out = await page.evaluate(async () => {
    const uid = TS.cloud.userId();
    const st = TS.cloud.storage();
    const prefix = 'users/' + uid + '/';
    const r = await st.list('users/' + uid, { limit: 100 });
    const objs = ((r && r.data && r.data.objects) || []).map(o => o.name).filter(n => n.indexOf(prefix) === 0);
    const names = objs;
    const failed = [];
    for (const n of names) {
      try { await st.remove([n]); } catch (e) { failed.push(n + ' :: ' + e.message); }
    }
    const r2 = await st.list('users/' + uid, { limit: 100 });
    const left = ((r2 && r2.data && r2.data.objects) || []).length;
    return { total: names.length, failed, left, sample: names.slice(0, 12) };
  });
  console.log('待删对象：' + out.total);
  out.sample.forEach(n => console.log('  ' + n.replace(/^users\/\d+\//, '')));
  console.log('删除失败：' + out.failed.length);
  out.failed.slice(0, 5).forEach(x => console.log('  ' + x));
  console.log('剩余对象：' + out.left);
  await browser.close();
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

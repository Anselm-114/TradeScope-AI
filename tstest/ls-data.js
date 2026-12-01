const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2500));
  const out = await page.evaluate(async () => {
    const rows = await TS.store.listSummaries();
    let files = [];
    try { const lr = await TS.cloud.storage().list('users/' + TS.cloud.userId() + '/products', { limit: 100 }); files = (lr && lr.data) || []; } catch (e) { files = [{ name: '(list 失败: ' + e.message + ')' }]; }
    return {
      records: rows.map(r => ({ id: r.id, name: r.product && r.product.name, status: r.status, created: r.createdAt })),
      files: (Array.isArray(files) ? files : []).map(f => ({ name: f.name || String(f), size: f.metadata && f.metadata.size }))
    };
  });
  console.log('=== 记录 ' + out.records.length + ' 条 ===');
  out.records.forEach(r => console.log('  ' + r.id + ' | ' + r.name + ' | ' + r.status + ' | ' + String(r.created).slice(11, 19)));
  console.log('=== 存储对象 ' + out.files.length + ' 个 ===');
  out.files.forEach(f => console.log('  ' + f.name + ' (' + f.size + ')'));
  await browser.close();
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

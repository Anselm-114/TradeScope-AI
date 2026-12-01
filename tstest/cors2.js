const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 180000 });
  const page = await browser.newPage();
  const logs = [];
  page.on('console', m => logs.push(m.type() + ': ' + m.text()));
  page.on('pageerror', e => logs.push('pageerror: ' + e.message));
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 1500));

  const r = await page.evaluate(async () => {
    // 用一个已知存在的图路径，直接 fetch，绕过 SDK
    const uid = TS.cloud.userId();
    const url = location.origin.replace('127.0.0.1:8123', '') + '';
    const target = 'https://tradescope-ai.app.workbuddy.host/.cloud/storage/object/runtime/users/' + uid + '/corsprobe_' + Date.now() + '.jpg';
    const out = {};
    try {
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'content-type': 'application/json' }, // 不带鉴权，只看 CORS 判定
        body: '{}'
      });
      out.status = res.status;
      out.text = (await res.text()).slice(0, 120);
    } catch (e) {
      out.thrown = e.message;
    }
    return out;
  });
  await new Promise(r => setTimeout(r, 1200));
  await browser.close();
  console.log('fetch 结果：' + JSON.stringify(r));
  console.log('=== console ===');
  logs.filter(l => /cors|access-control|blocked|ERR_FAILED/i.test(l)).slice(0, 8).forEach(l => console.log('  ' + l.slice(0, 400)));
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

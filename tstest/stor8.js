const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const page = await browser.newPage();
  const reqs = [];
  page.on('request', r => { if (r.url().indexOf('/storage/') >= 0) reqs.push(r.method() + ' ' + r.url().slice(-30) + ' :: ' + JSON.stringify(r.headers())); });
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2000));

  const diag = await page.evaluate(async () => {
    const d = { patched: !!window.fetch.__tsStripped, sdkFetchOwn: null };
    // SDK 客户端是否自带一份 fetch（绕开 window.fetch）
    try {
      const st = TS.cloud.storage();
      d.storageKeys = Object.keys(st).slice(0, 12);
      const b = st.from('runtime');
      d.hasOwnFetch = typeof b.fetch === 'function';
      d.sameAsWindow = b.fetch === window.fetch;
    } catch (e) { d.err = e.message; }

    // 手动发一个带 x-client-info 的请求：如果补丁生效，它应该被摘掉并成功
    const uid = TS.cloud.userId();
    const u = 'https://tradescope-ai.app.workbuddy.host/.cloud/storage/object/runtime/users/' + uid + '/manual_' + Date.now() + '.jpg';
    try {
      const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json', 'x-client-info': 'storage-js/2.112.3' }, body: '{}' });
      d.manual = { status: r.status, body: (await r.text()).slice(0, 90) };
    } catch (e) { d.manual = { thrown: e.message }; }

    // 再走一次 SDK，观察它到底发了什么
    try {
      const bl = await new Promise(res => { const c = document.createElement('canvas'); c.width = 8; c.height = 8; c.toBlob(res, 'image/jpeg'); });
      const r = await TS.cloud.storage().upload(TS.cloud.storage().userPath(uid, 'p/diag_' + Date.now() + '.jpg'), bl, { contentType: 'image/jpeg' });
      d.sdkUpload = r && r.error ? { err: r.error.message } : { ok: true };
    } catch (e) { d.sdkUpload = { throw: e.message }; }
    return d;
  });

  await new Promise(r => setTimeout(r, 1500));
  console.log(JSON.stringify(diag, null, 1));
  console.log('=== 实际请求头 ===');
  reqs.forEach(x => {
    const has = /x-client-info/.test(x);
    console.log('  ' + (has ? '[含 x-client-info] ' : '[已摘掉] ') + x.slice(0, 150));
  });
  await browser.close();
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

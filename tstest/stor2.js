const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const reqs = [];
  page.on('request', r => { if (r.url().indexOf('.cloud/storage') >= 0) reqs.push('REQ ' + r.method() + ' ' + r.url() + ' | hdr=' + JSON.stringify(Object.keys(r.headers()))); });
  page.on('requestfailed', r => { if (r.url().indexOf('.cloud/storage') >= 0) reqs.push('FAIL ' + r.method() + ' ' + r.url() + ' :: ' + (r.failure() && r.failure().errorText)); });
  page.on('response', r => { if (r.url().indexOf('.cloud/storage') >= 0) reqs.push('RES ' + r.status() + ' ' + r.request().method() + ' ' + r.url()); });

  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2500));

  const out = await page.evaluate(async () => {
    const res = { uid: TS.cloud.userId() };
    const st = TS.cloud.storage();
    res.bucketKeys = st && st.bucketId ? st.bucketId : String(Object.keys(st || {}));
    try { const b = st.from('runtime'); res.hasFrom = !!b; res.fnKeys = Object.keys(Object.getPrototypeOf(b)).slice(0, 20); } catch (e) { res.fromErr = e.message; }

    // 1) 列表：只读，能过说明路径与鉴权没问题
    try {
      const r = await st.from('runtime').list('users/' + TS.cloud.userId() + '/products');
      res.list = r && r.error ? { err: r.error.message, kind: r.error.kind, status: r.error.status } : { ok: true, n: (r.data || []).length };
    } catch (e) { res.listThrow = { name: e.name, msg: e.message }; }

    // 2) 一个极小的 blob 上传，排除体积因素
    const tiny = new Blob([new Uint8Array([255, 216, 255, 217])], { type: 'image/jpeg' });
    const path = 'users/' + TS.cloud.userId() + '/products/2026-11-24/probe_' + Date.now() + '.jpg';
    try {
      const r = await st.from('runtime').upload(path, tiny, { contentType: 'image/jpeg', upsert: true });
      res.upload = r && r.error ? { err: r.error.message, kind: r.error.kind, status: r.error.status } : { ok: true, path: r.data && r.data.path };
    } catch (e) { res.uploadThrow = { name: e.name, msg: e.message, kind: e.kind, status: e.status }; }
    return res;
  });

  console.log(JSON.stringify(out, null, 1));
  console.log('=== storage 请求 ===');
  reqs.forEach(x => console.log('  ' + x));
  await browser.close();
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const page = await browser.newPage();
  const net = [];
  page.on('requestfailed', r => { if (r.url().indexOf('/storage/') >= 0) net.push('FAIL ' + r.method() + ' :: ' + (r.failure() && r.failure().errorText)); });
  page.on('response', r => { if (r.url().indexOf('/storage/') >= 0 && r.request().method() !== 'OPTIONS') net.push(r.status() + ' ' + r.request().method()); });
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2000));

  const out = await page.evaluate(async () => {
    const res = {};
    const c = document.createElement('canvas'); c.width = 300; c.height = 200;
    const g = c.getContext('2d'); g.fillStyle = '#eee'; g.fillRect(0, 0, 300, 200);
    g.fillStyle = '#333'; g.font = 'bold 20px sans-serif'; g.fillText('PROBE', 20, 60);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
    const ab = await blob.arrayBuffer();
    const st = TS.cloud.storage();
    const uid = TS.cloud.userId();
    const mk = tag => st.userPath(uid, 'products/2026-11-24/' + tag + '_' + Date.now() + '.jpg');

    async function tryIt(name, fn) {
      try {
        const r = await fn();
        res[name] = r && r.error ? { err: r.error.message, kind: r.error.kind } : { ok: true };
      } catch (e) { res[name] = { throw: e.message }; }
      await new Promise(r => setTimeout(r, 150));
    }

    const p1 = mk('modblob');
    await tryIt('模块 upload(Blob)', () => st.upload(p1, blob, { contentType: 'image/jpeg', cacheControl: '3600' }));

    const p2 = mk('modraw');
    await tryIt('模块 upload(Uint8Array)', () => st.upload(p2, new Uint8Array(ab), { contentType: 'image/jpeg', cacheControl: '3600' }));

    const p3 = mk('instraw');
    await tryIt('实例 update(Uint8Array)', () => st.from('runtime').update(p3, new Uint8Array(ab), { contentType: 'image/jpeg' }));

    const p4 = mk('instblob');
    await tryIt('实例 upload(Blob)', () => st.from('runtime').upload(p4, blob, { contentType: 'image/jpeg' }));

    // 谁成功就用谁验证签名+下载
    const okPath = res['模块 upload(Uint8Array)'] && res['模块 upload(Uint8Array)'].ok ? p2
      : res['实例 update(Uint8Array)'] && res['实例 update(Uint8Array)'].ok ? p3
      : res['模块 upload(Blob)'] && res['模块 upload(Blob)'].ok ? p1
      : res['实例 upload(Blob)'] && res['实例 upload(Blob)'].ok ? p4 : null;
    res.okPath = okPath;
    if (okPath) {
      const s = await st.createSignedUrl(okPath, 3600);
      res.sign = s && s.error ? { err: s.error.message } : { ok: true };
      if (s && !s.error) {
        const r2 = await fetch(s.data.signedUrl);
        const b2 = await r2.arrayBuffer();
        res.down = { status: r2.status, bytes: b2.byteLength, orig: blob.size, match: b2.byteLength === blob.size };
      }
      const d = await TS.store.imageForModel(okPath);
      res.forModel = d ? d.length : 0;
    }
    return res;
  });

  console.log(JSON.stringify(out, null, 1));
  console.log('=== 网络 ===');
  net.forEach(x => console.log('  ' + x));
  await browser.close();
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 180000 });
  const page = await browser.newPage();
  const net = [];
  page.on('requestfailed', r => { if (r.url().indexOf('/storage/') >= 0) net.push('FAIL ' + r.method() + ' ' + r.url().slice(-40) + ' :: ' + (r.failure() && r.failure().errorText)); });
  page.on('response', r => { if (r.url().indexOf('/storage/') >= 0 && r.request().method() !== 'OPTIONS') net.push(r.status() + ' ' + r.request().method() + ' ' + r.url().slice(-46)); });
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2000));

  const out = await page.evaluate(async () => {
    const res = {};
    const c = document.createElement('canvas'); c.width = 420; c.height = 320;
    const g = c.getContext('2d');
    g.fillStyle = '#f2eee6'; g.fillRect(0, 0, 420, 320);
    g.fillStyle = '#2f2f2f'; g.font = 'bold 30px sans-serif'; g.fillText('BAMBOO DESK ORGANIZER', 22, 70);
    g.fillRect(30, 110, 360, 12); g.fillRect(30, 150, 360, 12); g.fillRect(30, 190, 360, 12);
    g.fillStyle = '#7a6242'; g.fillRect(30, 230, 360, 22);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
    res.origBytes = blob.size;
    const ab = await blob.arrayBuffer();

    const st = TS.cloud.storage();
    const path = st.userPath(TS.cloud.userId(), 'products/2026-11-24/raw_' + Date.now() + '.jpg');

    // 关键试验：传 Uint8Array（非 Blob）→ SDK 走裸二进制分支，不发 multipart
    try {
      const r = await st.upload(path, new Uint8Array(ab), { contentType: 'image/jpeg', cacheControl: '3600' });
      res.upload = r && r.error ? { err: r.error.message, kind: r.error.kind } : { ok: true, path: r.data && r.data.path };
    } catch (e) { res.uploadThrow = { msg: e.message, name: e.name }; }

    if (res.upload && res.upload.ok) {
      res.path = path;
      const s = await st.createSignedUrl(path, 3600);
      if (s && s.error) { res.signErr = s.error.message; }
      else {
        res.signedHead = s.data.signedUrl.slice(0, 70);
        const r2 = await fetch(s.data.signedUrl);
        res.fetchStatus = r2.status;
        const got = await r2.arrayBuffer();
        res.downBytes = got.byteLength;
        res.bytesMatch = got.byteLength === res.origBytes;
        // 下载接口 + 模型读图
        const d = await TS.store.imageForModel(path);
        res.dataUrlLen = d ? d.length : 0;
        const ai = await TS.ai.analyzeImage({ product: { name: 'probe' } }, d);
        res.ai = ai && ai.ok ? { summary: String(ai.data.summary || '').slice(0, 120), unsure: (ai.data.unsure || []).length } : { err: ai && ai.err };
      }
    }
    return res;
  });

  console.log(JSON.stringify(out, null, 1));
  console.log('=== 网络 ===');
  net.slice(-8).forEach(x => console.log('  ' + x));
  await browser.close();
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

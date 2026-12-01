const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 180000 });
  const page = await browser.newPage();
  const net = [];
  page.on('requestfailed', r => { if (r.url().indexOf('/storage/') >= 0) net.push('FAIL ' + r.method() + ' ' + r.url().slice(-30) + ' :: ' + (r.failure() && r.failure().errorText)); });
  page.on('response', r => { if (r.url().indexOf('/storage/') >= 0 && r.request().method() !== 'OPTIONS') net.push(r.status() + ' ' + r.request().method() + ' ' + r.url().slice(-34)); });
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2000));

  const out = await page.evaluate(async () => {
    const res = {};
    const c = document.createElement('canvas'); c.width = 420; c.height = 320;
    const g = c.getContext('2d');
    g.fillStyle = '#f2eee6'; g.fillRect(0, 0, 420, 320);
    g.fillStyle = '#2f2f2f'; g.font = 'bold 28px sans-serif'; g.fillText('BAMBOO DESK ORGANIZER', 20, 66);
    g.fillRect(28, 110, 364, 12); g.fillRect(28, 150, 364, 12); g.fillRect(28, 190, 364, 12);
    g.fillStyle = '#7a6242'; g.fillRect(28, 228, 364, 22);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
    res.origBytes = blob.size;
    const ab = await blob.arrayBuffer();
    const st = TS.cloud.storage();

    const mk = (tag) => st.userPath(TS.cloud.userId(), 'products/2026-11-24/' + tag + '_' + Date.now() + '.jpg');

    // A: PUT + Uint8Array（裸二进制分支）
    const pA = mk('putraw');
    try {
      const r = await st.update(pA, new Uint8Array(ab), { contentType: 'image/jpeg', cacheControl: '3600', upsert: true });
      res.A = r && r.error ? { err: r.error.message, kind: r.error.kind } : { ok: true, path: r.data && r.data.path };
    } catch (e) { res.A = { throw: e.message }; }

    // B: PUT + Blob（还是走 FormData，作为对照）
    const pB = mk('putblob');
    try {
      const r = await st.update(pB, blob, { contentType: 'image/jpeg', cacheControl: '3600' });
      res.B = r && r.error ? { err: r.error.message } : { ok: true };
    } catch (e) { res.B = { throw: e.message }; }

    const target = (res.A && res.A.ok) ? pA : ((res.B && res.B.ok) ? pB : null);
    res.picked = target;
    if (target) {
      const s = await st.createSignedUrl(target, 3600);
      if (s && s.error) res.signErr = s.error.message;
      else {
        const r2 = await fetch(s.data.signedUrl);
        res.fetchStatus = r2.status;
        const got = await r2.arrayBuffer();
        res.downBytes = got.byteLength;
        res.bytesMatch = got.byteLength === res.origBytes;
        const d = await TS.store.imageForModel(target);
        res.dataUrlLen = d ? d.length : 0;
        const ai = await TS.ai.analyzeImage({ product: { name: 'probe' } }, d);
        res.ai = ai && ai.ok ? { summary: String(ai.data.summary || '').slice(0, 130), unsure: (ai.data.unsure || []).length } : { err: ai && ai.err };
      }
    }
    return res;
  });

  console.log(JSON.stringify(out, null, 1));
  console.log('=== 网络 ===');
  net.slice(-10).forEach(x => console.log('  ' + x));
  await browser.close();
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

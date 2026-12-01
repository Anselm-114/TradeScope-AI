const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const net = [];
  page.on('requestfailed', r => net.push('FAILED ' + r.method() + ' ' + r.url().slice(0, 120) + ' :: ' + (r.failure() && r.failure().errorText)));
  page.on('response', async r => {
    if (r.url().indexOf('workbuddy.host') >= 0) {
      let b = ''; try { b = (await r.text()).slice(0, 200); } catch (e) {}
      net.push(r.status() + ' ' + r.request().method() + ' ' + r.url().replace('https://tradescope-ai.app.workbuddy.host', '') + ' :: ' + b);
    }
  });
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2500));

  const out = await page.evaluate(async () => {
    // 造一张真实的 JPEG：canvas → blob
    const c = document.createElement('canvas'); c.width = 400; c.height = 300;
    const g = c.getContext('2d');
    g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, 400, 300);
    g.fillStyle = '#3a3a3a'; g.font = 'bold 34px sans-serif'; g.fillText('TELESCOPE PROBE', 20, 80);
    g.fillRect(40, 120, 320, 14); g.fillRect(40, 160, 320, 14); g.fillRect(40, 200, 320, 14);
    const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.9));
    const res = { blobSize: blob ? blob.size : 0 };
    try {
      const id = await TS.store.putImage(blob, { name: 'probe.jpg', type: 'image/jpeg' });
      res.putImage = id;
      const url = await TS.store.imageURL(id, true);
      res.signedUrl = url ? url.slice(0, 130) : null;
      // 真的把图取回来
      const r2 = await fetch(url);
      res.fetchStatus = r2.status;
      const buf = await r2.arrayBuffer();
      res.bytes = buf.byteLength;
      // 模型读这张图
      const dm = await TS.store.imageForModel(id);
      res.dataUrlHead = dm ? dm.slice(0, 60) : null;
      res.dataUrlLen = dm ? dm.length : 0;
      const ai = await TS.ai.analyzeImage({ product: { name: 'probe' } }, dm);
      res.ai = ai && ai.ok ? { seen: String(ai.data.summary || '').slice(0, 160), unsure: (ai.data.unsure || []).length } : { err: ai && ai.err };
    } catch (e) {
      res.thrown = { name: e && e.name, message: e && e.message, kind: e && e.kind, status: e && e.status, stack: String(e && e.stack).slice(0, 400) };
    }
    return res;
  });

  console.log('=== 结果 ===');
  console.log(JSON.stringify(out, null, 1));
  console.log('=== 网络 ===');
  net.slice(-14).forEach(x => console.log('  ' + x));
  await browser.close();
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

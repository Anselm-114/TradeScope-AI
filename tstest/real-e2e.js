const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let pass = 0, fail = 0;
const fails = [];
function chk(n, ok, x) {
  if (ok) { pass++; console.log('  OK   ' + n + (x ? ' — ' + x : '')); }
  else { fail++; fails.push(n + (x ? ' — ' + x : '')); console.log(' FAIL  ' + n + (x ? ' — ' + x : '')); }
}
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 160)));
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2500));

  chk('已登录', await page.evaluate(() => TS.cloud.signedIn()), await page.evaluate(() => TS.cloud.userId()));

  const r = await page.evaluate(async () => {
    const out = { steps: [] };
    const t0 = () => performance.now();
    let t = t0();

    // ---- 1. 画一张真实商品图并上传 ----
    const c = document.createElement('canvas'); c.width = 720; c.height = 540;
    const g = c.getContext('2d');
    g.fillStyle = '#efe9df'; g.fillRect(0, 0, 720, 540);
    g.fillStyle = '#7a5c3a'; g.fillRect(70, 300, 580, 200);          // 竹木底座
    g.fillStyle = '#b98b57'; g.fillRect(70, 120, 580, 26);            // 上层
    g.fillRect(70, 200, 580, 26);                                     // 中层
    g.fillStyle = '#5c4227'; g.fillRect(90, 300, 30, 200); g.fillRect(600, 300, 30, 200);
    g.fillStyle = '#2b2b2b'; g.font = 'bold 34px sans-serif'; g.fillText('BAMBOO DESK ORGANIZER', 80, 70);
    g.fillStyle = '#8b6b45'; g.font = '22px sans-serif'; g.fillText('3 TIER / 32 x 24 x 28 cm', 80, 445);
    const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.9));
    out.origBytes = blob.size;

    const path = await TS.store.putImage(blob, { name: 'real.jpg', type: 'image/jpeg' });
    out.path = path;
    out.steps.push({ step: '上传原图', ms: Math.round(t0() - t), id: path });
    t = t0();
    if (!path) return { ...out, fatal: 'putImage 返回空' };

    // ---- 2. 签名地址取图 ----
    const url = await TS.store.imageURL(path, true);
    out.signed = url ? url.slice(0, 80) : '';
    if (!url) return { ...out, fatal: '签名地址为空' };
    const resp = await fetch(url);
    const got = await resp.arrayBuffer();
    out.downBytes = got.byteLength;
    out.bytesMatch = got.byteLength === out.origBytes;
    out.steps.push({ step: '签名取图', ms: Math.round(t0() - t), status: resp.status });
    t = t0();

    // ---- 3. 下载接口 → 缩到 768 → dataURL ----
    const dm = await TS.store.imageForModel(path);
    out.dataUrlLen = dm ? dm.length : 0;
    out.dataUrlHead = dm ? dm.slice(0, 46) : '';
    out.steps.push({ step: '下载+缩放', ms: Math.round(t0() - t) });
    t = t0();

    // ---- 4. 真模型读这张已上传到云存储的图 ----
    try {
      const ai = await TS.ai.analyzeImage(dm);
      out.ai = ai && ai.ok
        ? {
            seen: String((ai.data.category || '') + ' · ' + (ai.data.appearance || '')).slice(0, 240),
            use: String(ai.data.likelyUse || '').slice(0, 100),
            unsure: (ai.data.unsure || []).length,
            model: ai.model
          }
        : { err: ai && ai.err };
      out.steps.push({ step: '模型读图', ms: Math.round(t0() - t) });
    } catch (e) { out.ai = { thrown: e.message }; }

    // ---- 5. 完整记录：规则 + 落库 + 读回 ----
    t = t0();
    const rec = {
      id: 'rec_real_' + Date.now(), schemaVersion: 1, createdAt: new Date().toISOString(),
      product: { name: '真实链路 · 竹制三层桌面收纳', category: 'home', material: 'bamboo', cost: { value: 26, currency: 'CNY' } },
      targetMarkets: ['DE'], status: 'draft', engine: 'rules-v1'
    };
    rec.product.imageIds = [path];
    TS.engine.analyze(rec); /* 原地写入，返回同一个对象 */
    if (out.ai && out.ai.seen) rec.result.ai = { image: out.ai };
    await TS.store.saveRecord(rec);
    out.steps.push({ step: '写库', ms: Math.round(t0() - t) });
    t = t0();

    const back = await TS.store.getRecord(rec.id);
    out.back = back ? { name: back.product.name, score: back.result.score.total, imgs: (back.product.imageIds || []).length } : null;
    out.steps.push({ step: '读回', ms: Math.round(t0() - t) });

    // ---- 6. 读回后还能用路径取图（跨会话可用性）----
    const url2 = await TS.store.imageURL(path, true);
    out.url2ok = !!url2;

    out.recId = rec.id;
    try { return JSON.parse(JSON.stringify(out)); } catch (e) { return { serializeError: e.message, keyList: Object.keys(out) }; }
  });

  console.log('路径：' + r.path);
  console.log('步骤耗时：' + (r.steps || []).map(s => s.step + ' ' + s.ms + 'ms').join(' / '));
  console.log('模型读图：' + JSON.stringify(r.ai));
  if (r.fatal) { console.log('致命：' + r.fatal); }
  console.log('---');
  chk('上传到云存储成功', !!r.path, r.path);
  chk('签名地址可取', !!r.signed);
  chk('下载字节与上传一致', r.bytesMatch, r.origBytes + ' → ' + r.downBytes);
  chk('缩图后得到 dataURL', r.dataUrlLen > 5000, r.dataUrlLen + ' 字符');
  chk('模型读懂已上传的图', !!(r.ai && r.ai.seen), r.ai && r.ai.seen ? r.ai.seen.slice(0, 90) : JSON.stringify(r.ai));
  chk('模型自列不确定项', !!(r.ai && r.ai.unsure >= 1), r.ai && r.ai.unsure);
  chk('记录写库后读回一致', !!(r.back && r.back.name === '真实链路 · 竹制三层桌面收纳'), JSON.stringify(r.back));
  chk('读回保留图片路径', !!(r.back && r.back.imgs === 1));
  chk('页面零 JS 报错', errs.length === 0, errs.slice(0, 2).join(' | '));
  console.log('\n' + (fail ? 'FAIL ' + fail + ' / 共 ' + (pass + fail) : '全过 ' + pass + ' 项'));
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

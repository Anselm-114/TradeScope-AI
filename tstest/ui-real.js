/* 真人路径：选图上传 → 填表 → 分析 → 报告页缩略图 → 模型补全 → 历史 → 删除 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let pass = 0, fail = 0;
const fails = [];
function chk(n, ok, x) {
  if (ok) { pass++; console.log('  OK   ' + n + (x ? ' — ' + x : '')); }
  else { fail++; fails.push(n); console.log(' FAIL  ' + n + (x ? ' — ' + x : '')); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 400000 });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 140)));
  const bad = [];
  page.on('response', r => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.request().method() + ' ' + r.url().replace('https://tradescope-ai.app.workbuddy.host', '').slice(0, 90)); });
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 140)); });

  // 先造一张真实 JPEG 落到磁盘
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(2500);
  const b64 = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 900; c.height = 700;
    const g = c.getContext('2d');
    g.fillStyle = '#f5f1e8'; g.fillRect(0, 0, 900, 700);
    g.fillStyle = '#8a6a44'; g.fillRect(120, 380, 660, 230);
    g.fillStyle = '#c1996a'; g.fillRect(120, 170, 660, 30); g.fillRect(120, 260, 660, 30);
    g.fillStyle = '#5d4326'; g.fillRect(150, 380, 34, 230); g.fillRect(716, 380, 34, 230);
    g.fillStyle = '#222'; g.font = 'bold 40px sans-serif'; g.fillText('BAMBOO DESK ORGANIZER', 130, 100);
    g.fillStyle = '#7a5a38'; g.font = '26px sans-serif'; g.fillText('3 TIER  |  32 x 24 x 28 cm', 130, 560);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
    const ab = await blob.arrayBuffer();
    let s = '';
    const u8 = new Uint8Array(ab);
    for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
    return btoa(s);
  });
  fs.writeFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/sample.jpg', Buffer.from(b64, 'base64'));
  chk('造好待上传的实拍图', fs.statSync('D:/workbuddy/2026-11-24-12-29-42/tstest/sample.jpg').size > 5000, fs.statSync('D:/workbuddy/2026-11-24-12-29-42/tstest/sample.jpg').size + ' 字节');

  // ---- 1. 界面上传 ----
  await page.evaluate(() => { location.hash = 'new'; });
  await sleep(600);
  const input = await page.$('#fileInput');
  await input.uploadFile('D:/workbuddy/2026-11-24-12-29-42/tstest/sample.jpg');
  await page.waitForFunction(() => document.querySelectorAll('#thumbs .thumb img').length > 0, { timeout: 30000 }).catch(() => {});
  // 等图真的解码完，再读 naturalWidth
  await page.waitForFunction(() => { const i = document.querySelector('#thumbs .thumb img'); return i && i.complete && i.naturalWidth > 0; }, { timeout: 20000 }).catch(() => {});
  const thumb = await page.evaluate(() => {
    const im = document.querySelector('#thumbs .thumb img');
    return im ? { src: im.src.slice(0, 60), w: im.naturalWidth, h: im.naturalHeight, complete: im.complete } : null;
  });
  chk('上传后出现缩略图', !!thumb, thumb && thumb.src);
  chk('缩略图是真的加载出来了（naturalWidth>0）', !!(thumb && thumb.w > 0), thumb && thumb.w + 'x' + thumb.h);

  // ---- 2. 填表 + 分析 ----
  await page.evaluate(() => {
    document.getElementById('fName').value = '竹制三层桌面收纳（真实账号验收）';
    document.getElementById('fMaterial').value = 'bamboo';
    document.getElementById('fCost').value = '26';
    const cat = document.getElementById('fCat'); if (cat) cat.value = 'home';
  });
  await page.evaluate(() => document.getElementById('btnToStep2').click());
  await sleep(500);
  // 选德国
  await page.evaluate(() => { const b = document.querySelector('[data-mk="DE"]'); if (b) b.click(); });
  await page.evaluate(() => document.getElementById('btnRun').click());
  await page.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 40000 });
  await sleep(1500);

  const rep = await page.evaluate(() => ({
    title: (document.getElementById('rpTitle') || {}).textContent || '',
    secs: document.querySelectorAll('#reportRoot .rp-sec').length,
    reportImg: Array.from(document.querySelectorAll('#reportRoot .rp-cover')).map(function (d) { return { src: (d.src || '').slice(0, 40), w: d.naturalWidth }; }),
    strip: (document.getElementById('aiStrip') || {}).textContent || ''
  }));
  chk('报告页生成', /出海评估报告/.test(rep.title), rep.title.slice(0, 40));
  chk('报告段落齐全', rep.secs >= 6, rep.secs + ' 段');
  chk('报告头的商品图真的解码出来了', rep.reportImg.length > 0 && rep.reportImg[0].w > 0, JSON.stringify(rep.reportImg.slice(0, 1)));

  // ---- 3. 等模型层跑完 ----
  const okAi = await page.waitForFunction(() => {
    const t = (document.getElementById('aiStrip') || {}).textContent || '';
    return /模型分析完成|项成功|重跑/.test(t);
  }, { timeout: 180000 }).then(() => true).catch(() => false);
  const strip = await page.evaluate(() => (document.getElementById('aiStrip') || {}).textContent || '');
  chk('模型层跑完并收尾', okAi, strip.replace(/\s+/g, ' ').slice(0, 120));

  const aiBlocks = await page.evaluate(() => {
    const t = document.getElementById('reportRoot').textContent || '';
    return {
      hasVision: /图上|外观|识别/.test(t),
      hasL10n: /标题|卖点/.test(t),
      banned: /待填：/.test(t)
    };
  });
  chk('报告里出现模型读图文字', aiBlocks.hasVision);

  /* 关键：模型跑完 ≠ 已落库。轮询数据库，确认真的写进去了再刷新。 */
  const idNow = await page.evaluate(() => location.hash.split('/')[1] || '');
  let persisted = false;
  let waited = 0;
  for (let i = 0; i < 24; i++) {
    persisted = await page.evaluate(async (id) => {
      const r = await TS.store.getRecord(id);
      return !!(r && r.result && r.result.ai && r.result.ai.finishedAt);
    }, idNow);
    if (persisted) break;
    await sleep(700);
    waited += 700;
  }
  chk('模型结果真的写进了云端（不是只画在界面上）', persisted, '等待 ' + waited + 'ms');

  // ---- 4. 落库后刷新仍在 ----
  const recId = await page.evaluate(() => (location.hash.split('/')[1] || ''));
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(3000);
  const after = await page.evaluate(async (id) => {
    const r = await TS.store.getRecord(id);
    return r ? { name: r.product.name, score: r.result.score.total, aiDone: !!(r.result.ai && r.result.ai.finishedAt), img: (r.product.imageIds || []).length } : null;
  }, recId);
  chk('刷新后记录仍在且内容完整', !!(after && after.name), JSON.stringify(after));
  chk('刷新后模型结果也落库了', !!(after && after.aiDone));

  // ---- 5. 历史页 ----
  await page.evaluate(() => { location.hash = 'history'; });
  await sleep(2000);
  const hist = await page.evaluate(() => ({
    cards: document.querySelectorAll('#histRoot .hist-card').length,
    hasOurs: (document.getElementById('histRoot').textContent || '').indexOf('真实账号验收') >= 0,
    count: (document.getElementById('navCount') || {}).textContent || ''
  }));
  chk('历史页有记录', hist.cards > 0, hist.cards + ' 张卡 / 侧栏 ' + hist.count);
  chk('历史页能找到这条', hist.hasOurs);

  chk('全流程零 JS 报错', errs.length === 0, [...new Set(errs)].slice(0, 2).join(' | '));
  if (bad.length) { console.log('--- 失败请求 ---'); [...new Set(bad)].forEach(x => console.log('  ' + x)); }
  console.log('\n' + (fail ? 'FAIL ' + fail + ' / 共 ' + (pass + fail) : '全过 ' + pass + ' 项'));
  console.log('待清理记录 id：' + recId);
  fs.writeFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/last-rec.txt', recId);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

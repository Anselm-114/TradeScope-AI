/* V2 · 需求 1：把输入压到最少，但不说谎
 *
 * 这一节的两个入口都很容易做成"看起来智能"：
 *   链接抓取 → 假进度条 + "正在抓取页面…" + 一段编出来的商品介绍
 *   看图预填 → 直接把模型的猜测写进表单，用户不检查就下一步
 *
 * 所以这套测试盯的是"边界诚不诚实"：
 *   一、链接只解析字符串本身：平台 / 站点 / 商品词 / ASIN，且明确说没请求过页面
 *   二、解析结果**不自动**改写任何输入框——要用户点一下才写
 *   三、看图预填同理：只给建议 + 明确列出"图上判断不了的"
 *   四、抓页面的能力现在是 ready:false，调用会明确失败，而不是假装在抓
 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const APP = 'http://127.0.0.1:8123/app.html';
const IMG = 'D:/workbuddy/2026-11-24-12-29-42/tstest/d1-build.png';

let pass = 0, fail = 0;
const bad = [];
function chk(n, ok, ex) {
  if (ok) { pass++; console.log('  ✓ ' + n + (ex ? ' — ' + ex : '')); }
  else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 240000
  });
  const p = await browser.newPage();
  const perrs = [];
  p.on('pageerror', (e) => perrs.push(String(e.message).slice(0, 160)));
  await p.evaluateOnNewDocument(() => {
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.register) {
        navigator.serviceWorker.register = () => Promise.resolve({ scope: '', active: null, waiting: null, unregister: () => Promise.resolve() });
      }
    } catch (e) {}
  });
  await p.setViewport({ width: 1440, height: 1000 });
  await p.setRequestInterception(true);
  p.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0) req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    else req.continue();
  });
  await p.goto(APP, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.waitForFunction(() => document.getElementById('authGate') && document.getElementById('authGate').hidden === true, { timeout: 25000 });
  await sleep(400);

  console.log('\n== 一、链接解析：平台与站点认得出 ==');
  const matrix = await p.evaluate(() => {
    const cases = [
      ['https://www.amazon.de/Bambus-Schreibtisch-Organizer/dp/B0C1234XYZ/ref=sr_1_3?k=schreibtisch+organizer', 'Amazon', 'DE'],
      ['https://www.amazon.com/dp/B08N5WRWNW', 'Amazon', 'US'],
      ['https://www.amazon.co.jp/dp/B08N5WRWNW', 'Amazon', 'JP'],
      ['https://www.mercadolivre.com.br/organizador-de-mesa/p/MLB123456', 'Mercado Livre', 'BR'],
      ['https://www.coupang.com/vp/products/1234567890', 'Coupang', 'KR'],
      ['https://shopee.vn/ke-de-ban-hoc-i.123.456', 'Shopee', 'VN'],
      ['https://www.rakuten.co.jp/item/123456/', 'Rakuten', 'JP'],
      ['https://www.walmart.com/ip/Bamboo-Desk-Organizer/123456789', 'Walmart', 'US']
    ];
    return cases.map((c) => {
      const r = TS.refparse.parse(c[0]);
      return { in: c[0], wantP: c[1], wantM: c[2], ok: r.ok, p: r.platform, m: r.marketCode, w: r.words };
    });
  });
  const badPlat = matrix.filter((r) => !r.ok || r.p !== r.wantP);
  chk('8 个平台全部认得出', badPlat.length === 0, badPlat.map((r) => r.in.slice(8, 30) + '→' + r.p).join(' | ') || '8/8');
  const badMk = matrix.filter((r) => r.m !== r.wantM);
  chk('站点对应的市场判得对（不错认到别国）', badMk.length === 0,
    badMk.map((r) => r.wantM + '→' + r.m).join(' | ') || matrix.map((r) => r.m).join(','));

  console.log('\n== 二、只读字符串：不把 ID 当商品词 ==');
  const detail = await p.evaluate(() => {
    const a = TS.refparse.parse('https://www.amazon.de/Bambus-Schreibtisch-Organizer-2-Schubladen/dp/B0C1234XYZ/ref=sr_1_3?k=schreibtisch');
    const b = TS.refparse.parse('www.amazon.de/dp/B0C1234XYZ');
    const c = TS.refparse.parse('https://www.google.com/search?q=desk+organizer');
    const d = TS.refparse.parse('abc');
    const e = TS.refparse.parse('');
    const f = TS.refparse.parse('https://www.1688.com/offer/1234567890.html');
    return {
      asin: a.asin,
      words: a.words,
      hasQuery: a.hasQuery,
      noProto: { ok: b.ok, host: b.host, p: b.platform, m: b.marketCode },
      other: { ok: c.ok, p: c.platform, msg: c.message, words: c.words },
      junk: { ok: d.ok, msg: d.message },
      empty: { ok: e.ok, msg: e.message },
      b2b: { p: f.platform, m: f.marketCode, words: f.words }
    };
  });
  chk('ASIN 单独抓出来（可拿去自己复核）', detail.asin === 'B0C1234XYZ', detail.asin);
  chk('ASIN 没混进商品词', detail.words.every((w) => !/^B0[A-Z0-9]{8}$/i.test(w)), detail.words.join('/'));
  chk('ref=sr_1_3 没混进商品词', detail.words.every((w) => w.indexOf('=') < 0), detail.words.join('/'));
  chk('从 slug 里取到了真商品词', detail.words.join(' ').toLowerCase().indexOf('bambus') >= 0, detail.words.slice(0, 5).join('/'));
  chk('商品词不超过 8 个（不堆一屏）', detail.words.length <= 8, detail.words.length + ' 个');
  chk('搜索参数被单独标出来', detail.hasQuery === true);
  chk('不带协议也能解析（App 里复制出来的常见情况）',
    detail.noProto.ok && detail.noProto.host === 'www.amazon.de' && detail.noProto.p === 'Amazon' && detail.noProto.m === 'DE',
    detail.noProto.host + ' / ' + detail.noProto.p);
  chk('非电商站点：承认没认出平台，但仍给商品词',
    detail.other.ok && detail.other.p === '' && /没识别出平台/.test(detail.other.msg), detail.other.msg.slice(0, 24));
  chk('乱码输入：直接说这不像网址，不硬凑',
    detail.junk.ok === false && /不像一个网址|没有域名/.test(detail.junk.msg), detail.junk.msg);
  chk('空输入：一句话让人去贴', detail.empty.ok === false && !!detail.empty.msg, detail.empty.msg);
  chk('B2B 站（1688）认得出平台、但不硬给市场', detail.b2b.p === '1688' && detail.b2b.m === null,
    detail.b2b.p + ' / ' + String(detail.b2b.m));

  console.log('\n== 三、抓页面：现在没这能力，就说没有 ==');
  const cap = await p.evaluate(async () => {
    let err = null;
    try {
      await TS.refparse.fetch('https://www.amazon.de/dp/B0C1234XYZ');
    } catch (e) {
      err = e;
    }
    return { ready: TS.refparse.ready, code: err && err.code, msg: (err && err.message) || '' };
  });
  chk('ready 是 false（界面不会假装在抓）', cap.ready === false);
  chk('调它会明确失败，错误码 not_available', cap.code === 'not_available', String(cap.code));
  chk('失败理由说得清（没服务端代理）', /服务端|代理/.test(cap.msg), cap.msg.slice(0, 30));

  console.log('\n== 四、界面：解析结果不自动改写输入框 ==');
  await p.click('#btnDemo');
  await sleep(300);
  await p.evaluate(() => {
    document.getElementById('fName').value = '我自己的商品名';
    document.getElementById('fDesc').value = '我自己写的描述';
  });
  await p.evaluate(() => {
    document.getElementById('fRefLink').value = 'https://www.amazon.de/Bambus-Schreibtisch-Organizer/dp/B0C1234XYZ';
    document.getElementById('btnParseRef').click();
  });
  await sleep(500);
  const refUi = await p.evaluate(() => {
    const out = document.getElementById('refOut');
    return {
      shown: !out.hidden,
      platform: (out.querySelector('.ref-head b') || {}).textContent || '',
      host: (out.querySelector('.ref-host') || {}).textContent || '',
      chips: Array.from(out.querySelectorAll('.kw')).map((x) => x.textContent),
      note: (out.querySelector('.ref-note') || {}).textContent || '',
      asin: (out.querySelector('code') || {}).textContent || '',
      name: document.getElementById('fName').value,
      desc: document.getElementById('fDesc').value,
      hasPickMk: !!out.querySelector('[data-pickmk]')
    };
  });
  chk('解析结果出现在链接输入框下方', refUi.shown);
  chk('显示了平台与站点', /亚马逊/.test(refUi.platform) && /amazon\.de/.test(refUi.host), refUi.platform + ' · ' + refUi.host);
  chk('商品词做成了可点的词块', refUi.chips.length >= 2, refUi.chips.join('/'));
  chk('ASIN 印出来让人自己核', refUi.asin === 'B0C1234XYZ', refUi.asin);
  chk('明说没请求过那个页面', /没有请求过那个页面/.test(refUi.note), refUi.note.slice(0, 30));
  chk('★没有自动改写商品名', refUi.name === '我自己的商品名', refUi.name);
  chk('★没有自动改写描述', refUi.desc === '我自己写的描述', refUi.desc);
  chk('给了"选为目标市场"的按钮（德国在首发市场里）', refUi.hasPickMk);

  const wrote = await p.evaluate(() => {
    document.getElementById('refToName').click();
    document.getElementById('refToDesc').click();
    return {
      name: document.getElementById('fName').value,
      desc: document.getElementById('fDesc').value
    };
  });
  chk('点了"用这几个词"才写进商品名，且是追加不是覆盖',
    /我自己的商品名/.test(wrote.name) && /Bambus/i.test(wrote.name), wrote.name.slice(0, 50));
  chk('点"追加到描述"才写进描述', /我自己写的描述/.test(wrote.desc) && wrote.desc.length > 8, wrote.desc.slice(0, 30));

  const pick = await p.evaluate(() => {
    document.querySelector('[data-pickmk]').click();
    return { on: document.querySelector('[data-mk="DE"]').classList.contains('on') };
  });
  chk('"选为目标市场"真的选上了德国', pick.on === true);

  const refBad = await p.evaluate(() => {
    document.getElementById('fRefLink').value = '这不是链接';
    document.getElementById('btnParseRef').click();
    const out = document.getElementById('refOut');
    return { bad: !!out.querySelector('.ref-card.bad'), text: out.textContent.slice(0, 40) };
  });
  chk('解析失败给红卡片，不硬凑结果', refBad.bad && /不像一个网址|没有域名/.test(refBad.text), refBad.text);

  console.log('\n== 五、图片预填：是建议，不是替你填表 ==');
  const noImg = await p.evaluate(() => {
    /* 取"这一下新加的那条"，而不是整块文本：前面几步已经弹过好几条 toast，
       读整块会一直匹配到旧的。也不去清空 host——那是模拟"别处把它清空"，
       会把 toast 自己的定时器搞成操作孤儿节点，测出来的就不是这件事了。 */
    const host = document.getElementById('toastHost');
    const before = host ? host.children.length : 0;
    document.getElementById('btnPrefill').click();
    const added = host && host.children.length > before ? host.children[host.children.length - 1] : null;
    return added ? added.textContent : (host || {}).textContent || '';
  });
  chk('没传图就点预填：提示先传图，不空转', /先传一张商品图/.test(noImg), noImg.slice(0, 24));

  const input = await p.$('#fileInput');
  const accept = await p.evaluate(() => document.getElementById('fileInput').getAttribute('accept'));
  chk('图片入口接受常见三种格式', /image\/jpeg/.test(accept) && /image\/png/.test(accept) && /image\/webp/.test(accept), accept);
  await input.uploadFile(IMG);
  await p.waitForFunction(() => document.querySelectorAll('#thumbs img[data-img]').length > 0, { timeout: 20000 });
  await sleep(1200);
  const uploaded = await p.evaluate(() => ({
    thumbs: document.querySelectorAll('#thumbs img[data-img]').length,
    prefillBtn: !!(document.getElementById('btnPrefill') && !document.getElementById('btnPrefill').hidden),
    label: (document.getElementById('btnPrefill') || {}).textContent || ''
  }));
  chk('图片传上来了（有缩略图）', uploaded.thumbs >= 1, uploaded.thumbs + ' 张');
  chk('图片旁边出现"让模型看图预填"入口', uploaded.prefillBtn, uploaded.label);

  const before = await p.evaluate(() => ({
    cat: document.getElementById('fCat').value,
    desc: document.getElementById('fDesc').value
  }));
  await p.evaluate(() => document.getElementById('btnPrefill').click());
  await p.waitForFunction(() => !!document.querySelector('.prefill-card'), { timeout: 25000 }).catch(() => {});
  await sleep(500);
  const pf = await p.evaluate(() => {
    const c = document.querySelector('.prefill-card');
    const after = {
      cat: document.getElementById('fCat').value,
      desc: document.getElementById('fDesc').value
    };
    if (!c) return { exists: false, after };
    return {
      exists: true,
      text: c.textContent,
      lines: Array.from(c.querySelectorAll('.pf-line span')).map((x) => x.textContent),
      unsure: (c.querySelector('.pf-unsure') || {}).textContent || '',
      note: (c.querySelector('.pf-note') || {}).textContent || '',
      hasCatBtn: !!document.getElementById('pfCat'),
      hasDescBtn: !!document.getElementById('pfDesc'),
      model: (c.querySelector('.ai-model') || {}).textContent || '',
      after
    };
  });
  chk('预填卡片出现了', pf.exists);
  chk('用的是"推断"标记，不是"已识别"', /推断/.test(pf.text) || /判断/.test(pf.text), (pf.text || '').slice(0, 20));
  chk('给出品类判断/外观/用途几行', (pf.lines || []).length >= 2, (pf.lines || []).join('/'));
  chk('★列出"图上判断不了、必须你自己填"的项', /必须你自己填|判断不了/.test(pf.unsure) && pf.unsure.length > 10,
    (pf.unsure || '').slice(0, 40));
  chk('★没有自动改品类', pf.after && pf.after.cat === before.cat, before.cat + ' → ' + (pf.after && pf.after.cat));
  chk('★没有自动改描述', pf.after && pf.after.desc === before.desc, '描述未被改');
  chk('提醒"这是模型的判断，不是事实"', /不是事实/.test(pf.note), (pf.note || '').slice(0, 30));

  const applied = await p.evaluate(() => {
    /* 示例商品本身就是 home 类，模型也猜 home——选一个明确不同的起点，
       否则"点按钮改品类"这条根本测不出来（改了跟没改一样） */
    const cat = document.getElementById('fCat');
    const start = Array.from(cat.options).map((o) => o.value).filter((v) => v && v !== 'home')[0] || 'other';
    cat.value = start;
    const before2 = cat.value;
    if (document.getElementById('pfCat')) document.getElementById('pfCat').click();
    if (document.getElementById('pfDesc')) document.getElementById('pfDesc').click();
    return { start: before2, cat: cat.value, desc: document.getElementById('fDesc').value };
  });
  chk('点了"品类设为…"才真的改品类', applied.cat !== applied.start, applied.start + ' → ' + applied.cat);
  chk('点了"写进描述"才追加描述', applied.desc.length > before.desc.length, '+' + (applied.desc.length - before.desc.length) + ' 字');

  chk('全程页面零报错', perrs.length === 0, perrs.slice(0, 2).join(' | '));

  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
  if (fail) { console.log('失败项：\n - ' + bad.join('\n - ')); process.exit(1); }
})();

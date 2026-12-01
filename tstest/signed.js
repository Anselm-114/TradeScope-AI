/* 签名地址过期：把「一年后才发生的事」压缩到两分钟里验证
 *
 * 分三层验证，缺一层都不算数：
 *   1. 服务端真的会让地址失效（用 2 秒 TTL，2 秒后取图必须被拒）
 *   2. 应用真的会算「快过期了」并换签（把 TTL 缩到 130 秒，等缓存进入换签窗口）
 *   3. 记录里存的必须是对象路径，不能是签名地址（否则第二天打开就是一片空白）
 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const APP = 'http://127.0.0.1:8123/app.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0,
  fail = 0;
const fails = [];
function chk(n, ok, x) {
  if (ok) {
    pass++;
    console.log('  OK   ' + n + (x ? ' — ' + x : ''));
  } else {
    fail++;
    fails.push(n);
    console.log(' FAIL  ' + n + (x ? ' — ' + x : ''));
  }
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile',
    args: ['--no-sandbox'],
    protocolTimeout: 400000
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 160)));
  await page.goto(APP, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(2500);

  /* 造一条带图的真实记录 */
  const setup = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 360;
    const g = c.getContext('2d');
    g.fillStyle = '#c1996a';
    g.fillRect(0, 0, 480, 360);
    g.fillStyle = '#2a3348';
    g.font = 'bold 28px sans-serif';
    g.fillText('TTL TEST', 30, 190);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    const path = await TS.store.putImage(blob);
    const rec = {
      id: 'rec_ttl_test',
      createdAt: new Date().toISOString(),
      product: { name: '签名有效期测试', category: 'home', material: '竹', imageIds: [path] },
      targetMarkets: ['DE'],
      status: 'analyzed'
    };
    TS.engine.analyze(rec);
    await TS.store.saveRecord(rec);
    return { path, id: rec.id, bytes: blob.size };
  });
  chk('造好一条带图的记录', !!setup.path && setup.path.indexOf('users/') === 0, setup.path + ' / ' + setup.bytes + ' 字节');

  /* ---------- 0. 「3600 秒」这个常量到底对不对 ----------
     以前这条只能靠「等一小时」验证，等不起就等于没验证。现在改成读服务端
     签在 token 里的 exp：地址能活多久是它说了算，不是我们传的参数说了算。 */
  console.log('\n0. 服务端签发的真实有效期');
  const ttlProbe = await page.evaluate(async (p) => {
    const url = await TS.store.imageURL(p, true); /* 走应用真正那条路，让缓存被填上 */
    const cached = TS.store.urlTTLOf(p);
    let iat = 0;
    let exp = 0;
    let hasToken = false;
    const m = /[?&]token=([^&]+)/.exec(url || '');
    if (m) {
      hasToken = true;
      const seg = decodeURIComponent(m[1]).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const pad = seg + '='.repeat((4 - (seg.length % 4)) % 4);
      const pl = JSON.parse(atob(pad));
      exp = Number(pl.exp) || 0;
      iat = Number(pl.iat) || 0;
    }
    return { cached: cached, hasToken: hasToken, exp: exp, iat: iat, now: Math.floor(Date.now() / 1000) };
  }, setup.path);
  const span = ttlProbe.exp - (ttlProbe.iat || ttlProbe.now);
  chk('签名地址里确实带 token，且能解出 exp', ttlProbe.hasToken && ttlProbe.exp > 0, 'exp=' + ttlProbe.exp);
  chk(
    '服务端给的有效期就是 3600 秒（和代码里的常量一致，不是我们猜的）',
    span >= 3590 && span <= 3610,
    (ttlProbe.iat ? 'iat→exp' : 'now→exp') + ' = ' + span + ' 秒'
  );
  /* 缓存里记的是「从取到这一步开始还剩多久」，本来就会比 3600 少几秒
     （签发 + 网络往返），差 0–10 秒是对的，差几十秒就说明读错了值。 */
  chk(
    '应用缓存里记的剩余寿命来自这个真实值（比 3600 少几秒的往返）',
    ttlProbe.cached > 3585 && ttlProbe.cached <= 3600,
    'cache=' + ttlProbe.cached + ' 秒，比 3600 少 ' + (3600 - ttlProbe.cached) + ' 秒'
  );
  chk('这个地址此刻还没过期', ttlProbe.exp > ttlProbe.now, '还剩 ' + (ttlProbe.exp - ttlProbe.now) + ' 秒');

  /* ---------- 1. 服务端确实会让地址失效 ---------- */
  console.log('\n1. 服务端到期就拒（2 秒 TTL）');
  const shortOne = await page.evaluate(async (path) => {
    const r = await TS.cloud.storage().createSignedUrl(path, 2);
    const url = (r && r.data && r.data.signedUrl) || '';
    let first = 0;
    try {
      first = (await fetch(url)).status;
    } catch (e) {
      first = -1;
    }
    return { url, first };
  }, setup.path);
  chk('2 秒地址刚签发时能取到（HTTP 200）', shortOne.first === 200, 'HTTP ' + shortOne.first);
  await sleep(3500);
  const after = await page.evaluate(async (url) => {
    try {
      const r = await fetch(url);
      return { status: r.status, text: (await r.text()).slice(0, 80) };
    } catch (e) {
      return { status: -1, text: e.message };
    }
  }, shortOne.url);
  chk('过期后同一个地址取不到（不再 200）', after.status !== 200, 'HTTP ' + after.status + ' ' + after.text.replace(/\s+/g, ' '));

  /* ---------- 2. 应用会算「快过期」并换签 ---------- */
  console.log('\n2. 缓存到期前主动换签（TTL 缩到 130 秒）');
  await page.evaluate(() => {
    location.hash = 'report/rec_ttl_test';
  });
  await page.waitForFunction(
    () => {
      const im = document.querySelector('#reportRoot .rp-cover');
      return im && im.complete && im.naturalWidth > 0;
    },
    { timeout: 30000 }
  ).catch(() => {});

  const firstDraw = await page.evaluate(() => {
    const im = document.querySelector('#reportRoot .rp-cover');
    return im ? { src: im.src, w: im.naturalWidth } : null;
  });
  chk('报告头商品图先正常显示', !!(firstDraw && firstDraw.w > 0), firstDraw && firstDraw.w + 'px');

  const cached = await page.evaluate(async (path) => {
    TS.store.setUrlTTL(130);
    const url = await TS.store.imageURL(path, true);
    const im = document.querySelector('#reportRoot .rp-cover');
    if (im) im.src = url; /* 让这张图用上「短命」地址，模拟挂了很久的页面 */
    return { url, stale: TS.store.urlStale(path) };
  }, setup.path);
  chk('刚换的短命地址还不算过期', cached.stale === false, 'stale=' + cached.stale);

  /* 等它进入换签窗口（130 秒 TTL、26 秒提前量、30 秒窗口 → 约 100 秒后） */
  const becameStale = await page
    .waitForFunction((p) => TS.store.urlStale(p), { timeout: 150000, polling: 2000 }, setup.path)
    .then(() => true)
    .catch(() => false);
  chk('缓存进入「快过期」状态并被识别', becameStale, becameStale ? '已进入换签窗口' : '等到超时');

  const redraw = await page.evaluate(async () => {
    const before = document.querySelector('#reportRoot .rp-cover').src;
    document.dispatchEvent(new Event('visibilitychange'));
    /* 等换签完成：src 变了，而且新地址真的能解码 */
    const t0 = Date.now();
    while (Date.now() - t0 < 20000) {
      await new Promise((r) => setTimeout(r, 400));
      const im = document.querySelector('#reportRoot .rp-cover');
      if (im && im.src !== before && im.complete && im.naturalWidth > 0) {
        return {
          changed: true,
          differs: im.src !== before,
          before: before.slice(-40),
          after: im.src.slice(-40),
          w: im.naturalWidth,
          ms: Date.now() - t0
        };
      }
    }
    return { changed: false, before: before.slice(0, 60) };
  });
  chk('切回页面时自动换签，图没变空白', redraw.changed, redraw.changed ? redraw.w + 'px / ' + redraw.ms + 'ms' : JSON.stringify(redraw));
  chk('换签换的是新地址（签名参数不同）', !!(redraw.changed && redraw.differs), (redraw.before || '') + ' → ' + (redraw.after || ''));

  /* ---------- 3. 记录里不能存签名地址 ---------- */
  console.log('\n3. 记录里存的是路径，不是签名地址（决定第二天还能不能打开）');
  const invariant = await page.evaluate(async () => {
    const rec = await TS.store.getRecord('rec_ttl_test');
    const raw = JSON.stringify(rec);
    return {
      ids: rec.product.imageIds,
      hasToken: /X-Amz|token=|Signature=|expires=/i.test(raw),
      hasHttp: /https?:\/\//i.test(raw)
    };
  });
  chk('imageIds 是云存储路径', invariant.ids.every((p) => p.indexOf('users/') === 0), invariant.ids.join(','));
  chk('payload 里没有签名地址 / token', !invariant.hasToken && !invariant.hasHttp, 'token=' + invariant.hasToken + ' http=' + invariant.hasHttp);

  /* 关掉页面重进：等价于「第二天再打开」——地址全部重新签发 */
  await page.evaluate(() => TS.store.setUrlTTL(3600));
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(2500);
  await page.evaluate(() => {
    location.hash = 'report/rec_ttl_test';
  });
  const nextDay = await page
    .waitForFunction(
      () => {
        const im = document.querySelector('#reportRoot .rp-cover');
        return im && im.complete && im.naturalWidth > 0;
      },
      { timeout: 30000 }
    )
    .then(() => true)
    .catch(() => false);
  const urlNow = await page.evaluate(async () => {
    const rec = await TS.store.getRecord('rec_ttl_test');
    const u = await TS.store.imageURL(rec.product.imageIds[0], true);
    return { u: u.slice(0, 70), stale: TS.store.urlStale(rec.product.imageIds[0]) };
  });
  chk('重新打开后商品图照样加载（不依赖上次的地址）', nextDay);
  const fresh = await page.evaluate(async () => {
    const rec = await TS.store.getRecord('rec_ttl_test');
    const u = await TS.store.imageURL(rec.product.imageIds[0], true);
    try {
      return (await fetch(u)).status;
    } catch (e) {
      return -1;
    }
  });
  chk('重新签发的地址可以真实取图', fresh === 200, 'HTTP ' + fresh + ' / ' + urlNow.u);

  chk('全程零 JS 报错', errs.length === 0, [...new Set(errs)].slice(0, 2).join(' | '));

  /* 清场 */
  await page.evaluate(async () => {
    await TS.store.deleteRecord('rec_ttl_test');
  });
  const left = await page.evaluate(async () => ({
    count: await TS.store.count()
  }));
  console.log('\n清场后记录数：' + left.count);
  console.log('\n' + (fail ? 'FAIL ' + fail + ' / 共 ' + (pass + fail) : '全过 ' + pass + ' 项'));
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('崩：' + e.message);
  process.exit(1);
});

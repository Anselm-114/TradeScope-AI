/* 图标专项（2026.11.25.5 换标）
 *
 * 换一个图标看起来是小事，实际上它有四处副本：icons/ 下 5 个 PNG、两个 HTML 的
 * favicon data URI、开屏方块、页内 30/34px 小标记。五处只要有一处没跟上，
 * 表现是「主屏是新的、打开还是旧的 TS」，或者「小标记糊成一团」，而且都不会报错。
 *
 * 所以这里分三层验：
 *   A 文件层：在不在、尺寸对不对、manifest 引的路径能不能落到文件
 *   B 像素层：真的画出来了吗——环是白的、指针是橙的且在右上、缺口对着指针、
 *             maskable 的安全区别碰边、any 版四角透明
 *   C 一致性：几何清单（生成器写出）必须原样出现在两个 HTML 里，
 *             防止「改了 PNG 忘了改 favicon」这种漂移
 *
 * 像素断言不靠肉眼、也不靠「文件大小变了」这种假证据：把 PNG 画进 canvas 数像素。
 */
const fs = require('fs');
const crypto = require('crypto');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';
const BASE = 'http://127.0.0.1:8123';
const GEO = JSON.parse(fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/icons-geometry.json', 'utf8'));

let pass = 0, fail = 0; const bad = [];
function chk(n, ok, ex) {
  if (ok) { pass++; console.log('  ✓ ' + n); }
  else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex !== undefined ? '  → ' + ex : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pngMeta(file) {
  if (!fs.existsSync(file)) return null;
  const b = fs.readFileSync(file);
  const sig = b.slice(0, 8).toString('hex');
  if (sig !== '89504e470d0a1a0a') return { sig, bad: true };
  return { sig, w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length, md5: crypto.createHash('md5').update(b).digest('hex') };
}

/* 把图摊成像素，回一堆统计量回来。所有判断都在 node 侧做，页面里只数数。 */
async function pixels(page, file) {
  const b64 = fs.readFileSync(file).toString('base64');
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('decode fail')); });
    const w = img.naturalWidth, h = img.naturalHeight;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, w, h).data;
    const cx = w / 2, cy = h / 2;
    let white = 0, orange = 0, blue = 0, trans = 0, ox = 0, oy = 0, oc = 0, maxR = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
      if (a < 16) { trans++; continue; }
      if (r > 235 && g > 235 && b > 235) white++;
      else if (r > 195 && g > 95 && g < 205 && b < 140) {
        orange++; ox += x; oy += y; oc++;
        const dd = Math.hypot(x - cx, y - cy); if (dd > maxR) maxR = dd;
      } else if (b > 90 && b >= r && b >= g) blue++;
    }
    const px = (deg, rr) => {
      const rad = deg * Math.PI / 180;
      const x = Math.round(cx + rr * Math.cos(rad)), y = Math.round(cy + rr * Math.sin(rad));
      if (x < 0 || y < 0 || x >= w || y >= h) return null;
      const i = (y * w + x) * 4;
      return { r: d[i], g: d[i + 1], b: d[i + 2], a: d[i + 3] };
    };
    const isWhite = (p) => !!p && p.a > 128 && p.r > 235 && p.g > 235 && p.b > 235;
    const isOrange = (p) => !!p && p.a > 128 && p.r > 195 && p.g > 95 && p.g < 205 && p.b < 140;
    /* 边框带：外圈 12%。maskable 的标记必须不碰这里，否则系统一裁就断 */
    const band = Math.round(w * 0.12);
    let bandMark = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (x > band && x < w - band && y > band && y < h - band) continue;
      const i = (y * w + x) * 4, a = d[i + 3];
      if (a < 16) continue;
      const p = { r: d[i], g: d[i + 1], b: d[i + 2], a: 255 };
      if (isWhite(p) || isOrange(p)) bandMark++;
    }
    const corners = [d[3], d[(w - 1) * 4 + 3], d[((h - 1) * w) * 4 + 3], d[((h - 1) * w + w - 1) * 4 + 3]];
    const R = 0.269 * w; // 138/512 —— 环的中线半径
    return {
      w, h, total: w * h, white, orange, blue, trans, maxR,
      ox: ox / (oc || 1), oy: oy / (oc || 1),
      corners,
      gap45: px(-45, R), upLeft: px(225, R), bottom: px(90, R),
      bandMark
    };
  }, b64);
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 800, height: 800, deviceScaleFactor: 1 });

  /* ============ A 文件层 ============ */
  console.log('\n[文件]');
  const F = {
    any512: ROOT + '/icons/icon-512.png',
    any192: ROOT + '/icons/icon-192.png',
    mask512: ROOT + '/icons/icon-maskable-512.png',
    mask192: ROOT + '/icons/icon-maskable-192.png',
    apple: ROOT + '/icons/apple-touch-icon-180.png',
  };
  const meta = {};
  for (const k of Object.keys(F)) meta[k] = pngMeta(F[k]);
  chk('5 个 PNG 都在', Object.keys(F).every((k) => meta[k]), Object.keys(F).filter((k) => !meta[k]).join(','));
  chk('都是真 PNG（签名对）', Object.keys(F).every((k) => meta[k] && !meta[k].bad));
  chk('icon-512 是 512×512', meta.any512 && meta.any512.w === 512 && meta.any512.h === 512, meta.any512 && meta.any512.w + '×' + meta.any512.h);
  chk('icon-192 是 192×192', meta.any192 && meta.any192.w === 192 && meta.any192.h === 192, meta.any192 && meta.any192.w + '×' + meta.any192.h);
  chk('maskable-512 是 512×512', meta.mask512 && meta.mask512.w === 512 && meta.mask512.h === 512);
  chk('maskable-192 是 192×192', meta.mask192 && meta.mask192.w === 192 && meta.mask192.h === 192);
  chk('apple-touch 是 180×180', meta.apple && meta.apple.w === 180 && meta.apple.h === 180);
  chk('四个文件互不相同（没有拷错）',
    new Set([meta.any512.md5, meta.any192.md5, meta.mask512.md5, meta.mask192.md5, meta.apple.md5]).size === 5);

  const manifest = JSON.parse(fs.readFileSync(ROOT + '/manifest.json', 'utf8'));
  const list = manifest.icons || [];
  chk('manifest 声明了 4 个图标', list.length === 4, list.length);
  chk('manifest 的图标路径都落到真实文件',
    list.every((i) => fs.existsSync(ROOT + '/' + i.src.split('?')[0])),
    list.map((i) => i.src.split('?')[0]).join(' '));
  chk('manifest 同时有 any 和 maskable',
    list.some((i) => i.purpose === 'any') && list.some((i) => i.purpose === 'maskable'));

  /* ============ B 像素层 ============ */
  console.log('\n[像素]');
  const p512 = await pixels(page, F.any512);
  const pMask = await pixels(page, F.mask512);
  const pApple = await pixels(page, F.apple);

  const wr = p512.white / p512.total, or = p512.orange / p512.total;
  chk('512 里有环（白像素 6%~22%）', wr > 0.06 && wr < 0.22, (wr * 100).toFixed(1) + '%');
  chk('512 里有指针（橙像素 2%~14%）', or > 0.02 && or < 0.14, (or * 100).toFixed(1) + '%');
  chk('512 底色仍是蓝（>50%）', p512.blue / p512.total > 0.5, (100 * p512.blue / p512.total).toFixed(1) + '%');
  chk('指针在右上（橙色重心 x>中心、y<中心）', p512.ox > 256 && p512.oy < 256,
    'x=' + p512.ox.toFixed(0) + ' y=' + p512.oy.toFixed(0));
  chk('缺口正对指针：45° 处不是白', !(p512.gap45 && p512.gap45.a > 128 && p512.gap45.r > 235 && p512.gap45.g > 235 && p512.gap45.b > 235),
    JSON.stringify(p512.gap45));
  chk('环在对侧连着：225° 处是白', !!(p512.upLeft && p512.upLeft.a > 128 && p512.upLeft.r > 235), JSON.stringify(p512.upLeft));
  chk('环在正下方连着：90° 处是白', !!(p512.bottom && p512.bottom.a > 128 && p512.bottom.r > 235), JSON.stringify(p512.bottom));
  chk('指针冲出环外（尖端半径 > 环外沿 157）', p512.maxR > 157, 'maxR=' + p512.maxR.toFixed(0));
  chk('any 版四角透明（安装后是圆角方块）', p512.corners.every((a) => a < 20), JSON.stringify(p512.corners));
  chk('maskable 版四角不透明（没有透明角）', pMask.corners.every((a) => a > 200), JSON.stringify(pMask.corners));
  chk('maskable 标记不碰外圈 12%（系统随便裁）', pMask.bandMark === 0, pMask.bandMark + ' 个标记像素越界');
  chk('maskable 的指针比 any 小（缩进了安全区）', pMask.maxR < p512.maxR * 0.92,
    pMask.maxR.toFixed(0) + ' vs ' + p512.maxR.toFixed(0));
  chk('apple 版不透明（iOS 带透明会变黑角）', pApple.corners.every((a) => a > 200), JSON.stringify(pApple.corners));
  chk('apple 版也画出来了（有白有橙）', pApple.white > 500 && pApple.orange > 300, pApple.white + '/' + pApple.orange);

  /* ============ C 一致性 ============ */
  console.log('\n[一致性]');
  const idx = fs.readFileSync(ROOT + '/index.html', 'utf8');
  const app = fs.readFileSync(ROOT + '/app.html', 'utf8');

  for (const [name, src] of [['index.html', idx], ['app.html', app]]) {
    chk(name + ' 的 favicon 是内联 SVG', /rel="icon" href="data:image\/svg\+xml,[^"]+"/.test(src));
    chk(name + ' 没有旧标残留（TS 字母已删）', !/%3ETS|\>TS\<\/text/.test(src));
    const fav = (src.match(/rel="icon" href="data:image\/svg\+xml,([^"]+)"/) || [])[1] || '';
    const svg = decodeURIComponent(fav);
    chk(name + ' 的 favicon 几何 = 生成器清单（ring）', svg.indexOf(GEO.ring.replace(/\s+/g, ' ')) >= 0);
    chk(name + ' 的 favicon 几何 = 生成器清单（指针）',
      svg.replace(/\s+/g, ' ').indexOf(GEO.needle) >= 0 && svg.replace(/\s+/g, ' ').indexOf(GEO.head) >= 0);
    chk(name + ' 开屏方块用的是图形标记，不是文字', /splash-mark"><svg/.test(src.replace(/\s+/g, ' ')));
    chk(name + ' 页内黑标（glyph）也是图形标记', src.indexOf('<span class="glyph">TS</span>') < 0 && (src.match(/class="glyph"><svg/g) || []).length >= 1,
      (src.match(/class="glyph"><svg/g) || []).length + ' 处');
    const geoOk = src.replace(/\s+/g, ' ').indexOf(GEO.ring) >= 0 && src.replace(/\s+/g, ' ').indexOf(GEO.needle) >= 0;
    chk(name + ' 页内标记与生成器同坐标（不会和 PNG 长得不一样）', geoOk);
  }

  const sw = fs.readFileSync(ROOT + '/sw.js', 'utf8');
  /* 断言意图是「换标之后 SW 版本已经往前走过」，不是「现在正好是 v4」。
     写死 v4 的话，下次正经升到 v5 反而会红——测的不是意图，是字符串。
     所以只卡下界：>= 4（v3 是换标前那一版）。 */
  const swVer = (sw.match(/var VERSION = 'v(\d+)'/) || [, '0'])[1] | 0;
  chk('sw 版本已升（图标换了，旧缓存必须作废）', swVer >= 4, 'sw VERSION = v' + swVer);
  chk('sw 预缓存里有两个图标', /icons\/icon-192\.png/.test(sw) && /icons\/icon-512\.png/.test(sw));

  /* 图标地址必须带版本参数。
   *
   * 这条守的是根因，不是「现在正好是 v=5」。
   * 图标文件名永远不变（icon-192.png），换了内容只有让 URL 跟着变，才能绕开
   * 设备上那层 HTTP 缓存——上一版就是栽在这：文件换了、文件名没换，
   * 用户删掉重装之后还是抓到系统里那份旧的。
   * 所以断言不是「等于某个具体数字」，而是「必须有一个，而且两处必须一样」，
   * 下次换图把 v 改成 6 也不会红。 */
  const MVS = list.map((i) => (i.src.match(/[?&]v=([\w.]+)/) || [])[1] || '');
  chk('manifest 每个图标都带版本参数', MVS.every(Boolean), MVS.join(',') || '一个都没有');
  chk('manifest 里 4 个图标的版本参数统一', new Set(MVS.filter(Boolean)).size === 1, MVS.join(','));
  const wantV = MVS[0] || '';
  for (const [name, src] of [['index.html', idx], ['app.html', app]]) {
    const m = src.match(/apple-touch-icon-180\.png\?v=([\w.]+)/);
    chk(name + ' 的 apple-touch-icon 带版本且与 manifest 一致', !!m && m[1] === wantV,
      (m ? m[1] : '无') + ' vs manifest ' + wantV);
    const mm = src.match(/rel="manifest" href="manifest\.json\?v=([\w.]+)/);
    chk(name + ' 的 manifest 链接也带版本参数', !!mm, mm ? 'v=' + mm[1] : '没有，浏览器会缓存旧 manifest');
  }

  /* ============ D 真浏览器渲染 ============ */
  console.log('\n[渲染]');
  const desk = await browser.newPage();
  await desk.setViewport({ width: 1280, height: 820, deviceScaleFactor: 1 });
  await desk.evaluateOnNewDocument(() => {
    try { localStorage.clear(); } catch (e) {}
    try { navigator.serviceWorker.register = () => Promise.resolve({ unregister: () => Promise.resolve() }); } catch (e) {}
  });
  await desk.goto(BASE + '/index.html?sharecode=PF545XQTIW', { waitUntil: 'domcontentloaded' });
  await sleep(300);

  // 开屏：标记必须落在方块内，不能溢出
  /* 先掐掉 splashMark 的缩放动画再量。不等动画走完是因为 0.77s 起就开始退场，
     量到的会是动画中途的插值而不是布局尺寸——这种假失败最费时间。 */
  await desk.addStyleTag({ content: '.splash-mark{animation:none!important}' });
  await sleep(60);
  const box = await desk.evaluate(() => {
    const m = document.querySelector('#splash .splash-mark');
    const s = m && m.querySelector('svg');
    if (!m || !s) return null;
    const a = m.getBoundingClientRect(), b = s.getBoundingClientRect();
    return { mw: Math.round(a.width), mh: Math.round(a.height), over: b.right > a.right + 1 || b.bottom > a.bottom + 1 || b.left < a.left - 1 || b.top < a.top - 1 };
  });
  chk(
    '开屏方块是正方形，边长在 84–104 的设计区间内',
    box && box.mw === box.mh && box.mw >= 84 && box.mw <= 104,
    JSON.stringify(box)
  );
  chk('开屏标记不溢出方块', box && box.over === false);

  // favicon 真的能解码（不是写错一个字符就白屏的那种）
  const favOk = await desk.evaluate(async () => {
    const href = document.querySelector('link[rel="icon"]').getAttribute('href');
    const img = new Image();
    img.src = href;
    try { await new Promise((res, rej) => { img.onload = res; img.onerror = rej; }); } catch (e) { return { ok: false, why: 'decode' }; }
    const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let solid = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 128) solid++;
    return { ok: true, w: cv.width, solid };
  });
  chk('favicon 能解码成图', favOk.ok, favOk.why);
  chk('favicon 画得出内容（不是空白）', favOk.ok && favOk.solid > favOk.w * favOk.w * 0.3, JSON.stringify(favOk));

  const nav = await desk.evaluate(() => {
    const g = document.querySelector('.site-nav .glyph svg');
    if (!g) return null;
    const r = g.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  chk('导航里的小标记渲染出尺寸（30px 方块撑满）', nav && nav.w === 30 && nav.h === 30, JSON.stringify(nav));
  await desk.close();

  const mob = await browser.newPage();
  await mob.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await mob.evaluateOnNewDocument(() => {
    try { localStorage.clear(); } catch (e) {}
    try { navigator.serviceWorker.register = () => Promise.resolve({ unregister: () => Promise.resolve() }); } catch (e) {}
  });
  await mob.goto(BASE + '/app.html?sharecode=PF545XQTIW', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  const auth = await mob.evaluate(() => {
    const g = document.querySelector('.auth-brand .glyph svg');
    if (!g) return null;
    const r = g.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  chk('登录卡里的小标记渲染出尺寸（34px）', auth && auth.w === 34 && auth.h === 34, JSON.stringify(auth));
  await mob.close();

  await browser.close();
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：' + bad.join('、')); process.exit(1); }
})().catch((e) => { console.error('异常', e); process.exit(1); });

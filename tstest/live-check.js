/* 线上验收（只看线上，不看本地）：换标 + 开屏是否真的到线上了。
 * 这一份不进 run-all，是发布后手动跑的探针。 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = 'https://tradescope-ai.app.workbuddy.host/?sharecode=PF545XQTIW';
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/preview';
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT);
let pass = 0, fail = 0; const bad = [];
const chk = (n, ok, ex) => { if (ok) { pass++; console.log('  ✓ ' + n); } else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 线上该是哪一版？从本地 config.js 读，不写死。
 * 这条断言的真意是「线上跑的就是我刚发的这份」，不是「线上正好是某个数字」——
 * 写死数字的话每发一版都要改一次测试，改着改着就没人看了。 */
const LOCAL_VER = (fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tradescope-ai/js/config.js', 'utf8')
  .match(/ver:\s*'([^']+)'/) || [])[1] || '';

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });

  /* 1. 首访：开屏该出现，然后在 1.5s 内自己消失 */
  const p = await b.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e.message).slice(0, 160)));
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await p.goto(URL, { waitUntil: 'domcontentloaded' });

  const early = await p.evaluate(() => {
    const el = document.getElementById('splash');
    if (!el) return { present: false };
    const cs = getComputedStyle(el);
    const svg = el.querySelector('svg');
    return { present: true, pe: cs.pointerEvents, hasSvg: !!svg, op: cs.opacity };
  });
  chk('线上有开屏层', early.present === true, JSON.stringify(early));
  chk('开屏里是图形标记（不是 TS 文字）', early.hasSvg === true);
  chk('开屏不挡点击', early.pe === 'none', early.pe);

  // 停住动画拍一张，证明画出来的确实新标
  await p.addStyleTag({ content: '.splash{animation:none!important;opacity:1!important;visibility:visible!important}' });
  await sleep(200);
  const tile = await p.$('#splash .splash-mark');
  if (tile) await tile.screenshot({ path: OUT + '/live-splash.png' });
  await p.reload({ waitUntil: 'domcontentloaded' });
  await sleep(2000);
  const late = await p.evaluate(() => {
    const el = document.getElementById('splash');
    if (!el) return { gone: true };
    const cs = getComputedStyle(el);
    return { gone: cs.visibility === 'hidden' || Number(cs.opacity) === 0, vis: cs.visibility, op: cs.opacity };
  });
  chk('2 秒内自己消失（不依赖脚本）', late.gone === true, JSON.stringify(late));

  const head = await p.evaluate(() => ({
    icon: (document.querySelector('link[rel="icon"]') || {}).href || '',
    apple: (document.querySelector('link[rel="apple-touch-icon"]') || {}).href || '',
    manifest: (document.querySelector('link[rel="manifest"]') || {}).href || '',
    build: (window.TS_BUILD || {}).ver || ''
  }));
  chk('favicon 是新的（含暖色指针）', /FF9A3D/i.test(decodeURIComponent(head.icon)), head.icon.slice(0, 40));
  chk('设备执行到的就是本地这一版（' + LOCAL_VER + '）', head.build === LOCAL_VER, head.build);
  chk('apple-touch-icon 指向 180 那张', /apple-touch-icon-180\.png/.test(head.apple), head.apple);
  /* 这轮改动的核心：让图标 URL 带版本号，绕开设备上那层 HTTP 缓存。
     线上必须真的带上了，否则等于没改。 */
  const appleV = (head.apple.match(/[?&]v=([\w.]+)/) || [])[1] || '';
  chk('线上 apple-touch-icon 带版本参数', !!appleV, appleV || '没带，iOS 可能还是旧图');
  chk('线上 manifest 链接带版本参数', /[?&]v=[\w.]+/.test(head.manifest), head.manifest);

  // 图标本体：线上取回来比 md5
  const iconOk = await p.evaluate(async () => {
    const r = await fetch('./icons/icon-512.png', { credentials: 'same-origin' });
    const buf = new Uint8Array(await r.arrayBuffer());
    const img = new Image();
    const url = URL.createObjectURL(new Blob([buf], { type: 'image/png' }));
    img.src = url;
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64;
    const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0, 64, 64);
    const d = ctx.getImageData(0, 0, 64, 64).data;
    let orange = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] > 195 && d[i + 1] > 95 && d[i + 1] < 205 && d[i + 2] < 140) orange++;
    }
    return { status: r.status, w: img.naturalWidth, orange };
  });
  chk('线上 icon-512 能取到且是 512 宽', iconOk.status === 200 && iconOk.w === 512, JSON.stringify(iconOk));
  chk('线上图标里确有暖色指针（不是旧 TS 蓝块）', iconOk.orange > 30, 'orange=' + iconOk.orange);

  /* manifest 里的图标地址才是「添加到主屏幕」真正抓的那个 */
  const man = await p.evaluate(async () => {
    const r = await fetch('manifest.json?v=' + Date.now(), { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  });
  const mv = man ? man.icons.map((i) => (i.src.match(/[?&]v=([\w.]+)/) || [])[1] || '') : [];
  chk('线上 manifest 里每个图标都带版本参数', !!man && mv.length === 4 && mv.every(Boolean) && new Set(mv).size === 1,
    mv.join(',') || '取不到 manifest');

  await p.screenshot({ path: OUT + '/live-landing.png' });
  chk('全程无 JS 报错', errs.length === 0, errs.join(' | '));
  await p.close();

  /* 2. 应用页：清掉缓存后再开一次，确认登录卡与页内标记 */
  const q = await b.newPage();
  const errs2 = [];
  q.on('pageerror', (e) => errs2.push(String(e.message).slice(0, 160)));
  await q.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await q.goto(URL.replace('/?', '/app.html?'), { waitUntil: 'domcontentloaded' });
  await sleep(1200);
  const appInfo = await q.evaluate(() => {
    const g = document.querySelector('.auth-brand .glyph svg') || document.querySelector('.rail .glyph svg');
    const gate = document.getElementById('authGate');
    return { glyph: !!g, gate: gate ? !gate.hidden : null, build: (window.TS_BUILD || {}).ver || '' };
  });
  chk('应用页登录卡里的标记也是图形', appInfo.glyph === true);
  chk('应用页版本号一致', appInfo.build === LOCAL_VER, appInfo.build);
  chk('应用页无 JS 报错', errs2.length === 0, errs2.join(' | '));
  await q.screenshot({ path: OUT + '/live-app.png' });
  await q.close();

  await b.close();
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：' + bad.join('、')); process.exit(1); }
})().catch((e) => { console.error('异常', e); process.exit(1); });

/* iOS 启动图（apple-touch-startup-image）验证。
 *
 * 用户原话：「从桌面应用打开和手机打开，仍然会先黑屏然后再闪，然后再弹出界面。」
 * 「从链接打开不黑」—— 这一句把根因钉死了：链接是标签页，贴在已有窗口里；
 * 图标是独立窗口，系统先按自己的规矩画一帧，再等网页。
 *
 * 那一帧归 iOS 画，网页的 CSS / JS 一句都插不进去。唯一能让它从黑变浅的东西，
 * 就是 head 里的 apple-touch-startup-image。没配 = 默认深色底 = 必黑。
 * 所以这套测试不是「锦上添花」，它守的是「那一下黑到底还在不在」。
 *
 * 断言分四层：
 *   A 结构：条数、media 与文件名是否对得上、media 是否重复
 *   B 文件：每条 href 真能取到、PNG 真实像素 = 文件名 = media 尺寸 × DPR
 *   C 同色：启动图底色 = manifest.background_color = 内联 body 底色 = .splash 底色
 *   D 求值：media 语法在浏览器里真能匹配（matchMedia），且不同机型不互相抢
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'http://127.0.0.1:8123';
const ROOT = path.resolve(__dirname, '..', 'tradescope-ai');
const PY = 'python';

let pass = 0, fail = 0;
const chk = (name, ok, detail) => {
  if (ok) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
};

/* 抠出真正的 link 标签：注释里也写了这个词，直接 grep 会多数一条。
   上一轮 cache-update 就栽在「断言匹配到注释」上，这里从一开始就按标签前缀匹配。 */
function links(html) {
  const out = [];
  const re = /<link\b[^>]*rel="apple-touch-startup-image"[^>]*>/g;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const media = (tag.match(/media="([^"]*)"/) || [])[1] || '';
    const href = (tag.match(/href="([^"]*)"/) || [])[1] || '';
    out.push({ tag, media, href });
  }
  return out;
}

/* media 里的 device-width / height / dpr */
function parseMedia(media) {
  const num = (k) => {
    const m = media.match(new RegExp('\\(\\s*' + k + '\\s*:\\s*(\\d+)px\\s*\\)'));
    return m ? +m[1] : null;
  };
  const dpr = (media.match(/\(-webkit-device-pixel-ratio\s*:\s*(\d+)\)/) || [])[1];
  return { w: num('device-width'), h: num('device-height'), dpr: dpr ? +dpr : null };
}

function pngSize(buf) {
  if (buf.slice(1, 4).toString() !== 'PNG') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

(async () => {
  const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appHtml = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

  /* 落地页落地页：manifest.start_url 指向 app.html，主屏图标永远进 app.html。
     index.html 也配了同一批图，但那页底色是纯白，与 #f7f9fc 差 8/255。
     权衡：落地页被「添加到主屏幕」的概率很低，而缺图就是全黑；
     3% 的色差在任何屏幕上不可见，全黑一眼就看见。所以留图、不强行同色。
     app.html 才是主路径，那一页必须零色差 —— C 层断言只对它严格执行。 */
  const appLinks = links(appHtml);
  const idxLinks = links(idxHtml);

  console.log('\n【A 结构】');
  chk('app.html 有 12 条启动图', appLinks.length === 12, '实际 ' + appLinks.length);
  chk('index.html 有 12 条启动图', idxLinks.length === 12, '实际 ' + idxLinks.length);

  const dup = new Set();
  let mediaOk = true, mediaDup = null, mediaMismatch = [];
  for (const l of appLinks) {
    if (dup.has(l.media)) { mediaOk = false; mediaDup = l.media; }
    dup.add(l.media);
    const pm = parseMedia(l.media);
    const fn = path.basename(l.href.split('?')[0]);
    const m = fn.match(/^s-(\d+)x(\d+)@(\d)x\.png$/);
    if (!m) { mediaMismatch.push(fn + ' 文件名格式不对'); continue; }
    const [, fw, fh, fdpr] = m.map(Number);
    if (pm.w !== fw || pm.h !== fh || pm.dpr !== fdpr) {
      mediaMismatch.push(`${fn} ↔ media(${pm.w}×${pm.h}@${pm.dpr})`);
    }
  }
  chk('12 条 media 互不重复', mediaOk, mediaDup || '');
  chk('media 尺寸与文件名逐个对得上', mediaMismatch.length === 0, mediaMismatch.join('; '));

  const hasPortrait = appLinks.every((l) => /orientation\s*:\s*portrait/.test(l.media));
  chk('每条都限竖屏（避免横屏误配错图）', hasPortrait);

  console.log('\n【B 文件】');
  let httpBad = [], sizeBad = [], realBad = [];
  for (const l of appLinks) {
    const rel = l.href.split('?')[0];
    const url = BASE + '/' + rel.replace(/^\.?\//, '');
    let buf = null;
    try {
      const r = await fetch(url);
      if (!r.ok) { httpBad.push(rel + ' → ' + r.status); continue; }
      buf = Buffer.from(await r.arrayBuffer());
    } catch (e) { httpBad.push(rel + ' → ' + e.message); continue; }

    const sz = pngSize(buf);
    const pm = parseMedia(l.media);
    const fn = path.basename(rel).match(/^s-(\d+)x(\d+)@(\d)x\.png$/);
    if (!sz) { sizeBad.push(rel + ' 不是合法 PNG'); continue; }
    const expectW = pm.w * pm.dpr, expectH = pm.h * pm.dpr;
    if (sz.w !== expectW || sz.h !== expectH) {
      sizeBad.push(`${fn[0]} 实际 ${sz.w}×${sz.h}，应为 ${expectW}×${expectH}`);
    }
    if (+fn[1] * +fn[3] !== sz.w || +fn[2] * +fn[3] !== sz.h) {
      realBad.push(`${fn[0]} 文件名 ${fn[1]}×${fn[2]}@${fn[3]}x ≠ 实际 ${sz.w}×${sz.h}`);
    }
  }
  chk('每条 href 都能取到（HTTP 200）', httpBad.length === 0, httpBad.join('; '));
  chk('PNG 真实像素 = media 尺寸 × DPR', sizeBad.length === 0, sizeBad.join('; '));
  chk('文件名写的 CSS 尺寸 × DPR = 文件真实尺寸', realBad.length === 0, realBad.join('; '));

  /* 四角必须就是底色。PIL 读的是解码后的像素，不是猜的。
     这一条守的是「启动图上不能有边、不能有渐变」—— 有边就意味着
     系统图交到网页那一刻会出现一道可见的框。 */
  const py = `
import json,sys
from PIL import Image
out=[]
for p in sys.argv[1:]:
    im=Image.open(p).convert('RGB'); w,h=im.size
    out.append([list(im.getpixel(c)) for c in [(0,0),(w-1,0),(0,h-1),(w-1,h-1)]])
print(json.dumps(out))
`;
  const files = appLinks.map((l) => path.join(ROOT, l.href.split('?')[0]));
  let corners = null;
  try {
    corners = JSON.parse(execFileSync(PY, ['-c', py, ...files], { encoding: 'utf8' }));
  } catch (e) { corners = null; }
  const BG = [247, 249, 252];
  const allBg = corners && corners.every((cs) => cs.every(
    (c) => c[0] === BG[0] && c[1] === BG[1] && c[2] === BG[2]));
  chk('12 张图四角都是 #f7f9fc', !!allBg,
    corners ? JSON.stringify(corners.find((cs) => !cs.every(
      (c) => c[0] === BG[0] && c[1] === BG[1] && c[2] === BG[2]))) : '解码失败');

  console.log('\n【C 同色】');
  chk('manifest.background_color = #f7f9fc',
    (manifest.background_color || '').toLowerCase() === '#f7f9fc',
    manifest.background_color);
  const inline = (appHtml.match(/<style>html,body\{background-color:(#[0-9a-fA-F]{3,6})\}/) || [])[1];
  chk('app.html 内联首帧底色 = #f7f9fc',
    (inline || '').toLowerCase() === '#f7f9fc', inline || '没找到');
  /* .splash 在 tokens.css 里是两套：落地页直接用 #fff，工作台由
     body.app-body .splash 覆盖成 var(--surface-1)。
     真正要跟启动图同色的是**工作台那一套**——主屏图标进的就是 app.html。
     只查基础的 .splash 会读到 #fff，那是落地页的值，不是这条路径的值。 */
  const tokensCss = fs.readFileSync(path.join(ROOT, 'css/tokens.css'), 'utf8');
  const surface1 = (tokensCss.match(/--surface-1\s*:\s*(#[0-9a-fA-F]{3,6})/) || [])[1];
  chk('--surface-1 = #f7f9fc', (surface1 || '').toLowerCase() === '#f7f9fc', surface1 || '没找到');
  const appBodySplash = /body\.app-body\s+\.splash\s*\{[^}]*background\s*:\s*var\(--surface-1\)/.test(tokensCss);
  chk('工作台的 .splash 用 var(--surface-1)（不写死色值）', appBodySplash);

  console.log('\n【D 求值】');
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox'],
  });
  try {
    const page = await browser.newPage();
    await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });

    /* 三个代表机型：小屏 375×812、主流 390×844、大屏 430×932。
       Chromium 认 -webkit-device-pixel-ratio，所以这里能验的正是 iOS 会求值的那个表达式。 */
    const cases = [
      { w: 375, h: 812, dpr: 3, want: '375x812@3x' },
      { w: 390, h: 844, dpr: 3, want: '390x844@3x' },
      { w: 430, h: 932, dpr: 3, want: '430x932@3x' },
    ];
    for (const c of cases) {
      await page.setViewport({
        width: c.w, height: c.h, deviceScaleFactor: c.dpr,
        isMobile: true, hasTouch: true,
      });
      const hit = await page.evaluate((list) => {
        return list.map((m) => ({ m, on: window.matchMedia(m).matches }))
          .filter((x) => x.on).map((x) => x.m);
      }, appLinks.map((l) => l.media));
      const file = hit.length === 1
        ? (appLinks.find((l) => l.media === hit[0]).href.match(/s-([\d]+x[\d]+@\dx)/) || [])[1]
        : null;
      chk(`${c.w}×${c.h}@${c.dpr} 只命中 1 条且是 ${c.want}`,
        hit.length === 1 && file === c.want,
        `命中 ${hit.length} 条：${file || '-'}`);
    }
  } finally {
    await browser.close();
  }

  console.log(`\n通过 ${pass} / ${pass + fail}`);
  if (fail) process.exit(1);
})().catch((e) => { console.error('崩了：', e); process.exit(1); });

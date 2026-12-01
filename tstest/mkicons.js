/* 图标生成器（2026-11-25 换标）
 *
 * 造型：一枚「断环 + 指针」。
 *   - 环 = Scope（镜头 / 罗盘圈），缺口开在右上 45°，也就是指针冲出去的那一面。
 *   - 指针尾部收成尖，从环心穿出、越过缺口指向右上，暖色（琥珀→珊瑚）。
 *     读法：从圈里冲出去 = 出海；朝右上 = 增长；环不封口 = 不设上限。
 *   - 为什么不用 "TS" 两个字：主屏 48px 下字母只是字母，形不成图形记忆，
 *     而且换个字体就变形。图形标记不依赖字体。
 *
 * 关键约束：环的缺口和指针必须由**同一组数字**算出来（下面的 P 对象）。
 * 手写两套坐标，一定会在某次微调后错位——指针压到环上，或者缺口裂得太开。
 *
 * 输出 icons/ 下 5 个 PNG：
 *   icon-192/512           any      圆角 + 透明角
 *   icon-maskable-192/512  maskable 满底，标记缩到安全区（系统会裁成各种形状）
 *   apple-touch-icon-180   apple    满底不透明（iOS 自己裁圆角，带透明会变黑角）
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai/icons';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

/* ---- 几何：全部以 512 画布为基准，换尺寸只做整体缩放 ---- */
const P = {
  C: 256,        // 圆心
  R: 138,        // 环中线半径
  SW: 38,        // 环粗细
  GH: 31,        // 缺口半角（度），以右上 45° 为中心
  TIP: 210,      // 箭头尖到圆心的距离
  BASE: 126,     // 箭头底边到圆心的距离
  HH: 58,        // 箭头底边半宽
  HW: 21,        // 杆半宽
  TAIL: -48,     // 杆尾越过圆心多少（负 = 到另一侧，像罗盘针）
};
/* maskable 的安全区是半径 40% 的圆（512 下 204.8），箭头尖在 210，
   所以必须缩。0.86 之后尖在 180，四周留够，怎么裁都不掉内容。 */
const MASKABLE_K = 0.86;

const rad = (d) => (d * Math.PI) / 180;
const pt = (deg, r = P.R) => [P.C + r * Math.cos(rad(deg)), P.C + r * Math.sin(rad(deg))];
const n2 = (v) => Math.round(v * 10) / 10;

/* 环：从缺口靠右的一端出发，顺时针绕 300° 回到缺口靠上的一端 */
const A1 = pt(-45 + P.GH).map(n2);
const A2 = pt(-45 - P.GH).map(n2);
const RING = `M ${A1[0]} ${A1[1]} A ${P.R} ${P.R} 0 1 1 ${A2[0]} ${A2[1]}`;

/* 指针：在 rotate(-45) 的局部坐标里沿 +x 画，整组转回去 */
const NEEDLE =
  `M ${P.C + P.TAIL} ${P.C} Q ${P.C + P.TAIL + 28} ${P.C - P.HW} ${P.C - 6} ${P.C - P.HW}` +
  ` L ${P.C + P.BASE + 12} ${P.C - P.HW} L ${P.C + P.BASE + 12} ${P.C + P.HW}` +
  ` L ${P.C - 6} ${P.C + P.HW} Q ${P.C + P.TAIL + 28} ${P.C + P.HW} ${P.C + P.TAIL} ${P.C} Z`;
const HEAD =
  `M ${P.C + P.TIP} ${P.C} L ${P.C + P.BASE} ${P.C - P.HH} L ${P.C + P.BASE} ${P.C + P.HH} Z`;

/* 标记本体：和 index.html / app.html 里的 favicon、splash 用同一组坐标。
   id 加前缀是因为同一页可能有多份（开屏 + 隐藏的 SVG 精灵）。 */
function mark(k, idPrefix, withGlow) {
  const f = k;
  return `<g transform="translate(${P.C} ${P.C}) scale(${k}) translate(${-P.C} ${-P.C})">
      <path d="${RING}" fill="none" stroke="#FFFFFF" stroke-width="${P.SW}" stroke-linecap="round"/>
      <g transform="rotate(-45 ${P.C} ${P.C})"${withGlow ? ` filter="url(#${idPrefix}glow)"` : ''}>
        <path d="${NEEDLE}" fill="url(#${idPrefix}ng)"/>
        <path d="${HEAD}" fill="url(#${idPrefix}ng)" stroke="url(#${idPrefix}ng)"
              stroke-width="${n2(10 * f)}" stroke-linejoin="round"/>
      </g>
    </g>`;
}

function defs(idPrefix, f) {
  return `<defs>
      <linearGradient id="${idPrefix}ng" x1="0" y1="1" x2="1" y2="0">
        <stop offset="0" stop-color="#FFD166"/>
        <stop offset="55%" stop-color="#FF9A3D"/>
        <stop offset="100%" stop-color="#FF6B4A"/>
      </linearGradient>
      <filter id="${idPrefix}glow" x="-40%" y="-40%" width="180%" height="180%">
        <feDropShadow dx="0" dy="${n2(4 * f)}" stdDeviation="${n2(7 * f)}"
          flood-color="#7A1F00" flood-opacity="0.30"/>
      </filter>
    </defs>`;
}

function html(size, mode) {
  const maskable = mode === 'maskable';
  const apple = mode === 'apple';
  const radius = maskable || apple ? 0 : Math.round(size * 0.225);
  const k = maskable ? MASKABLE_K : 1;
  const f = size / 512;

  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;width:${size}px;height:${size}px;overflow:hidden;background:transparent}
    .box{width:${size}px;height:${size}px;border-radius:${radius}px;position:relative;overflow:hidden;
      background:linear-gradient(145deg,#3D6BFF 0%,#1B4DFF 46%,#0B2AAE 100%)}
    /* 左上一点高光、右下一点压暗：不是装饰，是让蓝块看起来像「面」而不是「纸」 */
    .box::before{content:"";position:absolute;inset:0;
      background:radial-gradient(120% 90% at 26% 16%,rgba(255,255,255,.17),rgba(255,255,255,0) 60%)}
    .box::after{content:"";position:absolute;inset:0;
      background:radial-gradient(120% 80% at 72% 106%,rgba(4,12,60,.20),rgba(4,12,60,0) 58%)}
    svg{position:relative;display:block;width:${size}px;height:${size}px}
  </style></head><body><div class="box">
  <svg viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
    ${defs('ic', f)}
    ${mark(k, 'ic', true)}
  </svg></div></body></html>`;
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const jobs = [
    [512, 'any', 'icon-512.png'],
    [192, 'any', 'icon-192.png'],
    [512, 'maskable', 'icon-maskable-512.png'],
    [192, 'maskable', 'icon-maskable-192.png'],
    [180, 'apple', 'apple-touch-icon-180.png'],
  ];
  for (const [size, mode, name] of jobs) {
    await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
    await page.setContent(html(size, mode), { waitUntil: 'load' });
    await new Promise((r) => setTimeout(r, 60));
    await page.screenshot({ path: `${OUT}/${name}`, omitBackground: mode === 'any' });
    const st = fs.statSync(`${OUT}/${name}`);
    console.log('  ✓', name, size + 'px', mode, st.size + 'B');
  }
  await browser.close();

  /* 顺手把 favicon 的 data URI 和开屏用的内联 SVG 打出来，
     两处 HTML 直接粘，省得手工编码转义出错 */
  const fav = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 512 512'>` +
    `<rect width='512' height='512' rx='115' fill='%231B4DFF'/>` +
    `<path d='${RING}' fill='none' stroke='%23fff' stroke-width='${P.SW}' stroke-linecap='round'/>` +
    `<g transform='rotate(-45 256 256)'>` +
    `<path d='${NEEDLE}' fill='%23FF9A3D'/>` +
    `<path d='${HEAD}' fill='%23FF9A3D'/></g></svg>`;
  fs.writeFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/favicon.txt', fav, 'utf8');
  console.log('\n  favicon data URI 已写到 tstest/favicon.txt（' + fav.length + ' 字符）');

  /* 几何清单：PNG、favicon、开屏、页内小标记，四处都是同一组坐标。
     把它落成文件，icon.js 才能断言「四处没有漂移」——
     没有这份清单，改一次形状就得靠肉眼看四遍。 */
  fs.writeFileSync(
    'D:/workbuddy/2026-11-24-12-29-42/tstest/icons-geometry.json',
    JSON.stringify({ ring: RING, needle: NEEDLE, head: HEAD, P, maskableK: MASKABLE_K }, null, 2),
    'utf8'
  );
  console.log('  几何清单：tstest/icons-geometry.json');
})();

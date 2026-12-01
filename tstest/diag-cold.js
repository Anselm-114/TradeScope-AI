/* 冷启动：全新页面（等价于新开一个窗口）在 CSS 到达之前画的是什么颜色？
 *
 * 这是「一白一黑」里那个「黑」的唯一候选：
 * 系统深色时，浏览器给新文档的默认底色是深灰；页面 CSS 里写了 color-scheme: light，
 * 但那是 CSS 到了之后才生效的。于是顺序变成 深灰 → 白 → 开屏 → 落地页。
 */
const puppeteer = require('puppeteer-core');
const zlib = require('zlib');
const fs = require('fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'https://tradescope-ai.app.workbuddy.host';
const PAGE = process.argv[3] || 'index.html';
const DARK = !!process.env.DARK;
const TAG = DARK ? 'cold-dark' : 'cold-light';
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/preview';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function decodePNG(buf) {
  let p = 8, w = 0, h = 0, bd = 0, ct = 0, il = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bd = data[8]; ct = data[9]; il = data[12]; }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (bd !== 8 || il !== 0) return null;
  const ch = ct === 6 ? 4 : ct === 2 ? 3 : ct === 4 ? 2 : 1;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  const out = Buffer.alloc(h * stride);
  let ip = 0;
  for (let y = 0; y < h; y++) {
    const ft = raw[ip++]; const rs = y * stride; const ps = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const cur = raw[ip + x];
      const a = x >= ch ? out[rs + x - ch] : 0;
      const b = y > 0 ? out[ps + x] : 0;
      const c = x >= ch && y > 0 ? out[ps + x - ch] : 0;
      let v;
      if (ft === 0) v = cur; else if (ft === 1) v = cur + a; else if (ft === 2) v = cur + b;
      else if (ft === 3) v = cur + ((a + b) >> 1);
      else { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        v = cur + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      out[rs + x] = v & 0xff;
    }
    ip += stride;
  }
  return { w, h, ch, px: out };
}
function stat(img, box) {
  let sum = 0, n = 0, r = 0, g = 0, b = 0;
  const [x0, x1, y0, y1] = box
    ? [Math.floor(img.w * box[0]), Math.floor(img.w * box[1]), Math.floor(img.h * box[2]), Math.floor(img.h * box[3])]
    : [0, img.w, 0, img.h];
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
    const i = y * img.w * img.ch + x * img.ch;
    r += img.px[i]; g += img.px[i + 1]; b += img.px[i + 2];
    sum += 0.299 * img.px[i] + 0.587 * img.px[i + 1] + 0.114 * img.px[i + 2]; n++;
  }
  return n ? { lum: sum / n, rgb: [Math.round(r / n), Math.round(g / n), Math.round(b / n)] } : null;
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/.profile-cold',
    args: ['--no-sandbox', '--disable-gpu'], protocolTimeout: 180000
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 900, height: 600 });
  if (DARK) await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  /* 停在空白页，等价于「窗口刚打开、还没加载任何东西」 */
  await page.goto('about:blank');
  await sleep(200);

  const cdp = await page.target().createCDPSession();
  const frames = [];
  cdp.on('Page.screencastFrame', async (f) => {
    frames.push({ t: Math.round(f.metadata.timestamp * 1000), data: f.data });
    try { await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); } catch (e) {}
  });
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: 300, maxHeight: 200 });

  await page.goto(BASE + '/' + PAGE + '?sharecode=PF545XQTIW', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  await sleep(2500);
  await cdp.send('Page.stopScreencast');

  const rows = [];
  for (const f of frames) {
    let img = null;
    try { img = decodePNG(Buffer.from(f.data, 'base64')); } catch (e) {}
    if (!img) continue;
    const s = stat(img), m = stat(img, [0.3, 0.7, 0.3, 0.7]);
    rows.push({ t: f.t, lum: s.lum, rgb: s.rgb, mid: m.rgb });
  }
  const t0 = rows.length ? rows[0].t : 0;
  rows.forEach((r) => (r.t -= t0));

  console.log('\n=== ' + (DARK ? '深色系统' : '浅色系统') + ' · ' + PAGE + ' 冷启动 ===');
  console.log('t_ms   全屏亮度  全屏RGB              中心RGB');
  rows.forEach((r) => {
    console.log(
      String(r.t).padStart(5) + '  ' + r.lum.toFixed(1).padStart(7) +
      '  rgb(' + r.rgb.join(',') + ')' + '      rgb(' + r.mid.join(',') + ')'
    );
  });

  const dark = rows.filter((r) => r.lum < 120);
  console.log('\n第一帧：rgb(' + (rows[0] ? rows[0].rgb.join(',') : '?') + ')  亮度 ' + (rows[0] ? rows[0].lum.toFixed(1) : '?'));
  console.log('暗帧数量（亮度<120）：' + dark.length + (dark.length ? ' → ' + dark.map((r) => r.t + 'ms rgb(' + r.rgb.join(',') + ')').join(' | ') : ''));

  const pick = [rows[0], rows[Math.floor(rows.length * 0.2)], rows[Math.floor(rows.length * 0.45)], rows[Math.floor(rows.length * 0.7)]].filter(Boolean);
  rows.slice(0, 6).forEach((r, i) => {
    const f = frames[i];
    if (f) fs.writeFileSync(OUT + '/' + TAG + '-' + String(r.t).padStart(4, '0') + '.png', Buffer.from(f.data, 'base64'));
  });
  console.log('前 6 帧已存：' + TAG + '-*.png');
  await browser.close();
})();

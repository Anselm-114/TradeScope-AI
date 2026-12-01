/* 诊断：把「打开」全过程逐帧录下来，算每帧平均亮度，找突跳 = 闪。
 *
 * 为什么必须用 CDP screencast 而不是 screenshot：
 * Page.captureScreenshot / element.screenshot 会触发重绘，已经把动画从头重启
 * （上一轮实测 currentTime 从 500ms 倒回 58ms）。screencast 是被动接收浏览器
 * 已经绘制出来的帧，不改动动画状态，看到的就是用户眼睛看到的。
 *
 * 输出：每帧时间戳 + 平均亮度 + 中心区亮度；|Δ| 超阈值标为「跳变」。
 */
const puppeteer = require('puppeteer-core');
const zlib = require('zlib');
const fs = require('fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'https://tradescope-ai.app.workbuddy.host';
const PAGE = process.argv[3] || 'index.html';
const TAG = process.argv[4] || 'idx';
const PROFILE = 'D:/workbuddy/2026-11-24-12-29-42/tstest/.profile-diag';
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/preview';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- 极简 PNG 解码：只处理 8bit、非隔行 ---------- */
function decodePNG(buf) {
  let p = 8, w = 0, h = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (bitDepth !== 8 || interlace !== 0) return null;
  const ch = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  const out = Buffer.alloc(h * stride);
  let ip = 0;
  for (let y = 0; y < h; y++) {
    const ft = raw[ip++];
    const rowStart = y * stride;
    const prevStart = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const cur = raw[ip + x];
      const a = x >= ch ? out[rowStart + x - ch] : 0;
      const b = y > 0 ? out[prevStart + x] : 0;
      const c = x >= ch && y > 0 ? out[prevStart + x - ch] : 0;
      let v;
      if (ft === 0) v = cur;
      else if (ft === 1) v = cur + a;
      else if (ft === 2) v = cur + b;
      else if (ft === 3) v = cur + ((a + b) >> 1);
      else {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        v = cur + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[rowStart + x] = v & 0xff;
    }
    ip += stride;
  }
  return { w, h, ch, px: out };
}

function luma(img, box) {
  let sum = 0, n = 0;
  const x0 = box ? Math.floor(img.w * box[0]) : 0;
  const x1 = box ? Math.floor(img.w * box[1]) : img.w;
  const y0 = box ? Math.floor(img.h * box[2]) : 0;
  const y1 = box ? Math.floor(img.h * box[3]) : img.h;
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const i = y * img.w * img.ch + x * img.ch;
      sum += 0.299 * img.px[i] + 0.587 * img.px[i + 1] + 0.114 * img.px[i + 2];
      n++;
    }
  }
  return n ? sum / n : 0;
}

(async () => {
  fs.mkdirSync(PROFILE, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', userDataDir: PROFILE,
    args: ['--no-sandbox', '--disable-gpu'], protocolTimeout: 180000
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 900, height: 600 });
  /* 模拟系统深色：CSS 到达之前，UA 默认底色由 color-scheme 决定。
     如果那时是黑的，用户看到的就是「一白一黑」里的那个黑。 */
  if (process.env.DARK) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  }

  const url = BASE + '/' + PAGE + '?sharecode=PF545XQTIW';
  /* 先垫一次，让 SW / 字体进缓存，模拟「老用户第二次以后打开」 */
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {});
  await sleep(1500);

  const cdp = await page.target().createCDPSession();
  const frames = [];
  cdp.on('Page.screencastFrame', async (f) => {
    frames.push({ t: Math.round(f.metadata.timestamp * 1000), data: f.data });
    try { await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); } catch (e) {}
  });
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: 360, maxHeight: 240 });

  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  await sleep(3500);
  await cdp.send('Page.stopScreencast');

  /* 解帧 */
  const rows = [];
  for (const f of frames) {
    let img = null;
    try { img = decodePNG(Buffer.from(f.data, 'base64')); } catch (e) {}
    if (!img) continue;
    rows.push({ t: f.t, all: luma(img), mid: luma(img, [0.3, 0.7, 0.3, 0.7]) });
  }
  const base = rows.length ? rows[0].t : 0;
  rows.forEach((r) => { r.t -= base; });

  console.log('\n== ' + PAGE + ' 逐帧亮度（相对 ms）==');
  console.log('t_ms    全屏亮度  中心亮度   Δ全屏   Δ中心');
  let prev = null;
  const jumps = [];
  for (const r of rows) {
    const da = prev ? r.all - prev.all : 0;
    const dm = prev ? r.mid - prev.mid : 0;
    const flag = Math.abs(da) >= 10 || Math.abs(dm) >= 12 ? ' ←跳' : '';
    if (flag) jumps.push({ t: r.t, da: Math.round(da), dm: Math.round(dm) });
    console.log(
      String(r.t).padStart(6) + '  ' +
      r.all.toFixed(1).padStart(8) + '  ' + r.mid.toFixed(1).padStart(8) + '  ' +
      da.toFixed(1).padStart(6) + '  ' + dm.toFixed(1).padStart(6) + flag
    );
    prev = r;
  }

  console.log('\n== 跳变汇总（' + rows.length + ' 帧）==');
  if (!jumps.length) console.log('无跳变');
  jumps.forEach((j) => console.log('  ' + j.t + 'ms  全屏Δ' + j.da + '  中心Δ' + j.dm));

  /* 挑 6 张关键时刻存盘，人工复核 */
  const pick = [];
  const span = rows.length ? rows[rows.length - 1].t : 1;
  for (let i = 0; i < 6; i++) pick.push(Math.round((span * i) / 5));
  const idx = pick.map((t) => {
    let best = 0, bd = 1e9;
    rows.forEach((r, i2) => { const d = Math.abs(r.t - t); if (d < bd) { bd = d; best = i2; } });
    return best;
  });
  const uniq = [...new Set(idx)];
  uniq.forEach((i2) => {
    const f = frames[i2];
    if (f) fs.writeFileSync(OUT + '/frame-' + TAG + '-' + String(rows[i2].t).padStart(4, '0') + '.png', Buffer.from(f.data, 'base64'));
  });
  console.log('\n存帧：' + uniq.map((i2) => 'frame-' + TAG + '-' + String(rows[i2].t).padStart(4, '0') + '.png').join(', '));

  await browser.close();
})();

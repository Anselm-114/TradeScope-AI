/* 现场投屏体检：比赛用投影/电视的分辨率五花八门，加上系统缩放 125%，
 * 实际视口可能是 1024×768、1280×720、1152×864 这类"非设计宽度"。
 *
 * 这篇只查三件会当场翻车的事：
 *   1. 横向溢出（出现左右滚动条 = 画面被切，投影上看不见右边）
 *   2. 关键元素被挤出视口（按钮点不到）
 *   3. 字号小到看不清（投影距离 3 米，11px 等于看不见）
 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VIEWPORTS = [
  { w: 1024, h: 768, label: '1024×768（老投影）' },
  { w: 1280, h: 720, label: '1280×720（常见投影）' },
  { w: 1152, h: 864, label: '1152×864（1440 屏 + 125% 缩放）' },
  { w: 1366, h: 768, label: '1366×768（笔记本）' },
  { w: 1920, h: 1080, label: '1920×1080（大屏）' }
];

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });

  for (const vp of VIEWPORTS) {
    const p = await b.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.evaluateOnNewDocument(() => {
      try { Object.defineProperty(navigator, 'serviceWorker', { get: () => undefined, configurable: true }); } catch (e) {}
    });
    await p.setViewport({ width: vp.w, height: vp.h, deviceScaleFactor: 1 });
    await p.setRequestInterception(true);
    p.on('request', (r) => {
      if (r.url().indexOf('127.0.0.1:8123') < 0) return r.abort('failed').catch(() => {});
      r.continue().catch(() => {});
    });

    await p.goto(BASE + '/app.html?demo=1&go=1', { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 30000 }).catch(() => {});
    await sleep(1500);

    const r = await p.evaluate(() => {
      const de = document.documentElement;
      /* 溢出判定：比视口宽 2px 以上就算。1px 是滚动条舍入，不算。 */
      const overflowX = de.scrollWidth - de.clientWidth;
      /* 找出真凶：谁比视口宽 */
      const wide = [];
      document.querySelectorAll('body *').forEach((el) => {
        if (el.closest('.pdf-stage, .pdf-a4, .no-print')) return;
        const b = el.getBoundingClientRect();
        if (b.width > de.clientWidth + 2 && b.height > 0) {
          wide.push((el.className || el.tagName) + ' ' + Math.round(b.width));
        }
      });
      /* 关键可点元素是否在视口内 */
      const keys = ['btnPdfTop', 'btnExcel', 'btnBack1'];
      const offscreen = [];
      keys.forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        const b = el.getBoundingClientRect();
        if (b.right > de.clientWidth + 1 || b.left < -1) offscreen.push(id + ' @' + Math.round(b.left) + '→' + Math.round(b.right));
      });
      /* 正文最小字号：投影 3 米外 12px 以下基本读不了 */
      let minFs = 99, minSel = '';
      document.querySelectorAll('#reportRoot *, .rail *').forEach((el) => {
        if (!el.textContent || !el.textContent.trim()) return;
        const fs = parseFloat(getComputedStyle(el).fontSize);
        if (fs && fs < minFs) { minFs = fs; minSel = (el.className || el.tagName).toString().slice(0, 30); }
      });
      return {
        overflowX,
        wide: wide.slice(0, 4),
        offscreen,
        minFs: Math.round(minFs * 10) / 10,
        minSel,
        report: !!document.getElementById('reportSheet'),
        score: ((document.getElementById('scoreBand') || {}).textContent || '').slice(0, 6)
      };
    });

    console.log('\n[' + vp.label + ']');
    console.log('  报告生成：' + (r.report ? '是' : '否') + '  评分：' + r.score);
    console.log('  横向溢出：' + (r.overflowX > 2 ? '★ ' + r.overflowX + 'px  ' + r.wide.join(' | ') : '无'));
    console.log('  按钮出界：' + (r.offscreen.length ? '★ ' + r.offscreen.join(', ') : '无'));
    console.log('  最小字号：' + r.minFs + 'px  (' + r.minSel + ')' + (r.minFs < 10.5 ? '  ★ 投影看不清' : ''));
    if (errs.length) console.log('  页面异常：' + errs.slice(0, 2).join(' | '));

    await p.screenshot({ path: 'out/vp-' + vp.w + '.png', clip: { x: 0, y: 0, width: vp.w, height: Math.min(vp.h, 900) } });
    await p.close();
  }

  await b.close();
})();

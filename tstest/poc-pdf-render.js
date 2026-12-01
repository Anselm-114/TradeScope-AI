/* 可行性验证：真实报告 → A4 宽度重排 → 截图。
   只回答三个问题：
     1. 695px（A4 内容宽）下版式是不是桌面版，而不是手机窄栏
     2. 截图清不清晰、grid 有没有塌
     3. 一页耗时多少、内存扛不扛得住
   不改产品代码，只往页面里临时注入。 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const LIB = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tradescope-ai/vendor/modern-screenshot.js', 'utf8');
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/poc-out';

async function boot(browser, vp) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 200)); });
  await page.setViewport(vp);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
      req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    } else req.continue();
  });
  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await page.waitForFunction(() => document.getElementById('authGate') && document.getElementById('authGate').hidden === true, { timeout: 20000 });
  page._errs = errs;
  return page;
}

async function toReport(page) {
  const input = await page.$('input[type=file]');
  await input.uploadFile('D:/workbuddy/2026-11-24-12-29-42/tstest/pixel.png');
  await page.waitForFunction(() => document.querySelectorAll('#thumbs .thumb').length === 1, { timeout: 15000 });
  await page.click('#btnDemo');
  await new Promise((r) => setTimeout(r, 400));
  await page.evaluate(() => { document.querySelector('[data-mk="DE"]').click(); });
  await page.click('#btnToStep2');
  await new Promise((r) => setTimeout(r, 300));
  await page.click('#btnRun');
  await page.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 30000 });
  await new Promise((r) => setTimeout(r, 1500));
}

const A4 = { w: 695, h: 1009 };   /* 184mm × 267mm @96dpi */

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 300000,
  });

  for (const [tag, vp] of [['桌面', { width: 1440, height: 950 }], ['手机', { width: 390, height: 844 }]]) {
    console.log('\n===== ' + tag + ' ' + vp.width + 'px =====');
    const page = await boot(browser, vp);
    await toReport(page);

    await page.addScriptTag({ content: LIB });

    /* 打出报告的结构，知道有哪些块，后面才能规划分页 */
    const shape = await page.evaluate(() => {
      const root = document.getElementById('reportRoot');
      const walk = (el, d) => {
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName.toLowerCase() + '.' + (el.className || '').toString().split(' ').filter(Boolean).join('.'),
          w: Math.round(r.width), h: Math.round(r.height),
          kids: d < 2 ? Array.from(el.children).map((c) => walk(c, d + 1)) : (el.children.length || 0),
        };
      };
      return walk(root, 0);
    });
    console.log('--- 报告结构（屏幕宽度下）---');
    console.log(JSON.stringify(shape, null, 1).slice(0, 2600));

    /* 造一个 A4 stage，把报告 HTML 搬进去 */
    const built = await page.evaluate((a4) => {
      const root = document.getElementById('reportRoot');
      const old = document.getElementById('pocStage');
      if (old) old.remove();

      const stage = document.createElement('div');
      stage.id = 'pocStage';
      stage.style.cssText =
        'position:fixed;left:-20000px;top:0;width:' + a4.w + 'px;' +
        'background:#fff;padding:0;margin:0;z-index:-1;';
      /* 把 body 上的 app-body 类也带上，报告样式依赖它 */
      stage.className = 'app-body';
      stage.innerHTML = root.innerHTML;
      document.body.appendChild(stage);

      /* 关键测量：同一批元素在「屏幕」和「A4 stage」里的计算样式是否一致 */
      const pick = ['.report', '.rp-head', '.rp-head h2', '.rp-scoreband', '.rp-body', '.rp-sec', '.rp-sec h3', '.market-block'];
      const read = (scope) => pick.map((sel) => {
        const el = scope.querySelector(sel);
        if (!el) return { sel, missing: true };
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
          sel, w: Math.round(r.width), h: Math.round(r.height),
          font: cs.fontSize, lh: cs.lineHeight, cols: cs.gridTemplateColumns,
          pad: cs.padding, display: cs.display,
        };
      });
      return { screen: read(root), a4: read(stage) };
    }, A4);

    console.log('--- 屏幕 vs A4 计算样式 ---');
    built.screen.forEach((s, i) => {
      const a = built.a4[i];
      const same = s.missing || a.missing ? 'skip'
        : (s.font === a.font && s.cols === a.cols && s.display === a.display) ? 'SAME' : 'DIFF';
      console.log(
        ('  ' + same).padEnd(8) + (s.sel || '').padEnd(18) +
        ' font ' + s.font + '/' + a.font +
        '  cols ' + String(s.cols).slice(0, 26) + ' / ' + String(a.cols).slice(0, 26) +
        '  w ' + s.w + '/' + a.w
      );
    });

    const totalH = await page.evaluate(() => Math.ceil(document.getElementById('pocStage').getBoundingClientRect().height));
    const pages = Math.ceil(totalH / A4.h);
    console.log('--- A4 stage 总高 ' + totalH + 'px，按 ' + A4.h + ' 分页 → ' + pages + ' 页 ---');

    /* 截第一页：只渲染 stage 顶部 1009px 的那个窗口 */
    for (const scale of [2, 3]) {
      const t0 = Date.now();
      const info = await page.evaluate(async (a4, scale) => {
        const ms = window.modernScreenshot;
        const stage = document.getElementById('pocStage');
        /* 用一个窗口容器裁出第一页：不切断 DOM，只裁视口 */
        const win = document.createElement('div');
        win.id = 'pocWin';
        win.style.cssText =
          'position:fixed;left:-20000px;top:0;width:' + a4.w + 'px;height:' + a4.h + 'px;' +
          'overflow:hidden;background:#fff;';
        const inner = document.createElement('div');
        inner.style.cssText = 'width:' + a4.w + 'px;';
        inner.innerHTML = stage.innerHTML;
        win.appendChild(inner);
        document.body.appendChild(win);

        const t = performance.now();
        const canvas = await ms.domToCanvas(win, { scale, backgroundColor: '#ffffff', width: a4.w, height: a4.h });
        const dt = Math.round(performance.now() - t);
        const url = canvas.toDataURL('image/png');
        win.remove();
        return { dt, w: canvas.width, h: canvas.height, bytes: Math.round(url.length * 0.75), url };
      }, A4, scale);

      const file = OUT + '/page1-' + tag + '-x' + scale + '.png';
      fs.writeFileSync(file, Buffer.from(info.url.split(',')[1], 'base64'));
      console.log('  scale=' + scale + ' → ' + info.w + '×' + info.h + 'px  ' + Math.round(info.bytes / 1024) + 'KB  ' + info.dt + 'ms  ' + file);
    }

    if (page._errs.length) console.log('  ⚠ 报错：' + page._errs.slice(0, 3).join(' | '));
    await page.close();
  }

  await browser.close();
  console.log('\n完成，看图在 ' + OUT);
})();

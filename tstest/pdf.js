/* 导出 PDF 的入口：按钮在不在、点得到吗、点了会发生什么
 *
 * 2026-11-26 之后，导出不再走 window.print()，而是自己生成 PDF 文件
 * （实现见 js/pdf.js）。所以这套测试的重点变了：
 *   · 按钮在任何设备上都要能点到（以前手机会弹说明层，现在没有了）
 *   · 点下去必须真的调用 TS.pdf.run，不能是一颗死按钮
 *   · 不再出现「这个窗口里可能导不了 PDF」那种把问题推给用户的层
 *
 * 真正的生成过程与文件结构在 pdf-build.js 里验；这里只管入口。
 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');

const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

let pass = 0, fail = 0;
const fails = [];
function chk(n, ok, e) {
  if (ok) { pass++; console.log('  ✓ ' + n + (e ? ' — ' + e : '')); }
  else { fail++; fails.push(n + (e ? ' [' + e + ']' : '')); console.log('  ✗ ' + n + (e ? '  ' + e : '')); }
}

async function boot(browser, vp, opts = {}) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 150)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 150)); });
  if (opts.ua) await page.setUserAgent(opts.ua);
  await page.evaluateOnNewDocument((o) => {
    window.__printCalls = 0;
    window.__pdfRuns = 0;
    window.print = function () {
      window.__printCalls++;
      if (o.printWorks) window.dispatchEvent(new Event('beforeprint'));
    };
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.register) {
        navigator.serviceWorker.register = function () {
          return Promise.resolve({ scope: '', active: null, waiting: null,
            unregister: function () { return Promise.resolve(); } });
        };
      }
    } catch (e) {}
    if (o.standalone) {
      const orig = window.matchMedia.bind(window);
      window.matchMedia = function (q) {
        if (typeof q === 'string' && q.indexOf('display-mode: standalone') >= 0) {
          return { matches: true, media: q, addListener() {}, removeListener() {},
            addEventListener() {}, removeEventListener() {}, onchange: null, dispatchEvent() { return false; } };
        }
        return orig(q);
      };
      try { Object.defineProperty(window.navigator, 'standalone', { value: true, configurable: true }); } catch (e) {}
    }
  }, { printWorks: opts.printWorks !== false, standalone: !!opts.standalone });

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
  await page.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  await new Promise((r) => setTimeout(r, 1200));
}

/* 把入口换成一个计数器，避免真的去渲染 8 页（那是 pdf-build.js 的事） */
async function stubRun(page) {
  await page.evaluate(() => {
    TS.pdf.run = function () { window.__pdfRuns++; return Promise.resolve(true); };
  });
}

async function probe(page, sel) {
  return page.evaluate((s) => {
    const b = document.querySelector(s);
    if (!b) return { exists: false };
    const r = b.getBoundingClientRect();
    const cs = getComputedStyle(b);
    const cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2);
    let top = null, occluded = null;
    if (cx >= 0 && cy >= 0 && cx <= window.innerWidth && cy <= window.innerHeight) {
      top = document.elementFromPoint(cx, cy);
      occluded = top && !(top === b || b.contains(top));
    }
    const lbl = b.querySelector('.btn-lbl');
    return {
      exists: true, hidden: b.hidden, disabled: !!b.disabled,
      w: Math.round(r.width), h: Math.round(r.height),
      left: Math.round(r.left), top: Math.round(r.top),
      inView: r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth,
      display: cs.display, visibility: cs.visibility, opacity: cs.opacity,
      pointerEvents: cs.pointerEvents, occluded, topEl: top ? (top.id || top.className || top.tagName) : null,
      lblShown: lbl ? getComputedStyle(lbl).display !== 'none' : null,
      aria: b.getAttribute('aria-label'), vw: window.innerWidth
    };
  }, sel);
}

/* 旧版那层「这个窗口里可能导不了 PDF」。现在不该再出现。 */
async function oldHelp(page) {
  return page.evaluate(() => {
    const h = document.querySelector('.modal-host .pdf-help');
    if (!h) return { shown: false };
    return { shown: true, title: (h.querySelector('h3') || {}).textContent || '' };
  });
}

/* 新的失败层：只在真的生成失败时才该出现 */
async function failBox(page) {
  return page.evaluate(() => {
    const h = document.querySelector('.modal-host .pdf-fail');
    if (!h) return { shown: false };
    return {
      shown: true,
      title: (h.querySelector('h3') || {}).textContent || '',
      why: ((h.querySelector('.why') || {}).textContent || '').slice(0, 140),
      buttons: Array.from(h.querySelectorAll('.actions button')).map((b) => b.textContent),
      primary: Array.from(h.querySelectorAll('.actions button'))
        .filter((b) => /btn-primary/.test(b.className)).map((b) => b.textContent),
      fitsWidth: h.getBoundingClientRect().width <= window.innerWidth,
      fitsHeight: h.getBoundingClientRect().height <= window.innerHeight
    };
  });
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 200000
  });

  /* ===== A. 桌面 ===== */
  console.log('\nA. 桌面 1440');
  {
    const page = await boot(browser, { width: 1440, height: 950 });
    await toReport(page);
    const p1 = await probe(page, '#btnPrint');
    chk('顶栏按钮可见（带文字）', p1.display !== 'none' && p1.lblShown === true, p1.display + '/' + p1.lblShown);
    chk('顶栏按钮没被遮挡', p1.occluded === false, '被 ' + p1.topEl + ' 盖住');
    chk('顶栏按钮有 aria-label', !!p1.aria, p1.aria);

    await stubRun(page);
    await page.click('#btnPrint');
    await new Promise((r) => setTimeout(r, 400));
    chk('点顶栏按钮调用了导出', (await page.evaluate(() => window.__pdfRuns)) === 1);
    chk('正常路径不弹任何说明层', (await oldHelp(page)).shown === false && (await failBox(page)).shown === false);

    await page.evaluate(() => document.getElementById('btnPrint2').scrollIntoView({ block: 'center' }));
    await new Promise((r) => setTimeout(r, 300));
    await page.click('#btnPrint2');
    await new Promise((r) => setTimeout(r, 400));
    chk('点报告内按钮也调用了导出', (await page.evaluate(() => window.__pdfRuns)) === 2);
    chk('桌面无 JS 报错', page._errs.length === 0, page._errs.join(' | '));
    await page.close();
  }

  /* ===== B. 手机 390 ===== */
  console.log('\nB. 手机 390');
  {
    const page = await boot(browser, { width: 390, height: 844, deviceScaleFactor: 2 });
    await toReport(page);
    const p1 = await probe(page, '#btnPrint');
    chk('手机上顶栏按钮仍在', p1.display !== 'none', p1.display);
    chk('手机上只显示图标、不显示文字', p1.lblShown === false, String(p1.lblShown));
    chk('手机上按钮在视口内', p1.inView === true, 'left=' + p1.left + ' top=' + p1.top);
    chk('手机上按钮没被遮挡', p1.occluded === false, '被 ' + p1.topEl + ' 盖住');
    chk('手机上按钮有足够点击面积', p1.w >= 32 && p1.h >= 32, p1.w + '×' + p1.h);

    await stubRun(page);
    await page.click('#btnPrint');
    await new Promise((r) => setTimeout(r, 400));
    chk('手机上点按钮直接调用导出', (await page.evaluate(() => window.__pdfRuns)) === 1);
    chk('手机无 JS 报错', page._errs.length === 0, page._errs.join(' | '));
    await page.close();
  }

  /* ===== C. iOS 主屏窗口：本轮要改的就是这里 =====
     以前这个场景一点就弹「这个窗口里可能导不了 PDF」，就是用户截图里那层。
     现在生成 PDF 不依赖 print，所以这里必须和桌面一样：直接干，不解释。 */
  console.log('\nC. iOS 主屏独立窗口（以前必弹「导不了」）');
  {
    const page = await boot(browser, { width: 390, height: 844, deviceScaleFactor: 2 },
      { ua: IOS_UA, standalone: true });
    await toReport(page);
    await stubRun(page);
    await page.click('#btnPrint');
    await new Promise((r) => setTimeout(r, 900));

    chk('不再弹「可能导不了 PDF」那一层', (await oldHelp(page)).shown === false);
    chk('直接调用了导出', (await page.evaluate(() => window.__pdfRuns)) === 1);
    chk('也没有白调 print', (await page.evaluate(() => window.__printCalls)) === 0);
    chk('没弹失败层（这个环境是能生成的）', (await failBox(page)).shown === false);
    chk('iOS 无 JS 报错', page._errs.length === 0, page._errs.join(' | '));
    await page.close();
  }

  /* ===== D. 安卓：print 静默失败的浏览器 ===== */
  console.log('\nD. 安卓（print 静默失败）');
  {
    const page = await boot(browser, { width: 390, height: 844, deviceScaleFactor: 2 },
      { ua: ANDROID_UA, printWorks: false });
    await toReport(page);
    await stubRun(page);
    await page.click('#btnPrint');
    await new Promise((r) => setTimeout(r, 900));

    chk('安卓也不再弹说明层', (await oldHelp(page)).shown === false);
    chk('安卓直接调用导出', (await page.evaluate(() => window.__pdfRuns)) === 1);
    chk('没有依赖 print', (await page.evaluate(() => window.__printCalls)) === 0);
    chk('安卓无 JS 报错', page._errs.length === 0, page._errs.join(' | '));
    await page.close();
  }

  /* ===== E. 反向：把 TS.pdf 摘掉，按钮不能变成死的 ===== */
  console.log('\nE. 反向：导出模块不在时');
  {
    const page = await boot(browser, { width: 1440, height: 950 });
    await toReport(page);
    await page.evaluate(() => { delete TS.pdf; });
    await page.click('#btnPrint');
    await new Promise((r) => setTimeout(r, 500));
    const t = await page.evaluate(() => {
      const n = document.querySelector('#toastHost .toast');
      return n ? n.textContent : '';
    });
    chk('明说一句，而不是静默什么都不发生', /刷新|加载/.test(t), t);
    await page.close();
  }

  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
  if (fail) { console.log('失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
})();

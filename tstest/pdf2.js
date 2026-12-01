/* 导出 PDF 的失败路径：生成不了的时候，用户看到什么
 *
 * 正常路径在 pdf.js（入口）+ pdf-build.js（文件）里验。
 * 这套专门问一个问题：**当生成真的走不通时，会不会又是一次「点了没反应」？**
 *
 * 项目里有个老毛病值得记着：window.print() 在各种手机浏览器上是静默失败的——
 * 不报错、不弹窗、事件也不触发。新实现把整条链路换掉了，但「失败要说话」
 * 这条规矩不能跟着丢。所以这里故意把渲染库打断，看它会不会明说。
 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');

let pass = 0, fail = 0;
const bad = [];
function chk(n, ok, ex) {
  if (ok) { pass++; console.log('  ✓ ' + n + (ex ? ' — ' + ex : '')); }
  else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); }
}

/* killLib: 拦截渲染库的请求，模拟「取不到」 */
async function boot(browser, vp, opts = {}) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 160)));
  await page.setViewport(vp);
  await page.evaluateOnNewDocument(() => {
    window.print = function () { window.__printCalls = (window.__printCalls || 0) + 1; };
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.register) {
        navigator.serviceWorker.register = function () {
          return Promise.resolve({ scope: '', active: null, waiting: null,
            unregister: function () { return Promise.resolve(); } });
        };
      }
    } catch (e) {}
  });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (u.indexOf('workbuddy-cloud-sdk.js') >= 0) {
      req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
      return;
    }
    if (opts.killLib && u.indexOf('modern-screenshot.js') >= 0) {
      req.respond({ status: 503, contentType: 'text/plain', body: 'simulated outage' });
      return;
    }
    req.continue();
  });
  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await page.waitForFunction(() => {
    const g = document.getElementById('authGate');
    return g && g.hidden === true;
  }, { timeout: 25000 });
  page._errs = errs;
  return page;
}

async function toReport(page) {
  const input = await page.$('input[type=file]');
  await input.uploadFile('D:/workbuddy/2026-11-24-12-29-42/tstest/pixel.png');
  await page.waitForFunction(() => document.querySelectorAll('#thumbs .thumb').length === 1, { timeout: 20000 });
  await page.click('#btnDemo');
  await new Promise((r) => setTimeout(r, 400));
  await page.evaluate(() => { document.querySelector('[data-mk="DE"]').click(); });
  await page.click('#btnToStep2');
  await new Promise((r) => setTimeout(r, 300));
  await page.click('#btnRun');
  await page.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  await new Promise((r) => setTimeout(r, 1200));
}

async function failBox(page) {
  return page.evaluate(() => {
    const h = document.querySelector('.modal-host .pdf-fail');
    if (!h) return { shown: false };
    return {
      shown: true,
      title: (h.querySelector('h3') || {}).textContent || '',
      body: ((h.querySelector('.pdf-help-body') || {}).textContent || '').slice(0, 120),
      why: ((h.querySelector('.why') || {}).textContent || '').slice(0, 160),
      buttons: Array.from(h.querySelectorAll('.actions button')).map((b) => b.textContent),
      primary: Array.from(h.querySelectorAll('.actions button'))
        .filter((b) => /btn-primary/.test(b.className)).map((b) => b.textContent),
      fitsWidth: h.getBoundingClientRect().width <= window.innerWidth,
      fitsHeight: h.getBoundingClientRect().height <= window.innerHeight,
      busyLeft: !!document.querySelector('.pdf-busy')
    };
  });
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 300000
  });

  /* ===== 一、渲染库取不到：必须明说，不能静默 ===== */
  console.log('\n== 一、渲染库请求失败（模拟断网/被拦）==');
  {
    const page = await boot(browser, { width: 1440, height: 950 }, { killLib: true });
    await toReport(page);

    const t0 = Date.now();
    await page.evaluate(() => { TS.pdf.run(); });
    const got = await page.waitForSelector('.modal-host .pdf-fail', { timeout: 20000 })
      .then(() => true).catch(() => false);
    const took = Date.now() - t0;

    chk('给出了失败说明层（不是点了没反应）', got === true, took + 'ms');
    const f = await failBox(page);
    chk('标题说明了这次没成', /没能生成/.test(f.title), f.title);
    chk('写清了卡在哪一步', /渲染库|网络/.test(f.why), f.why);
    chk('没有把锅甩给用户（不提「你去别的浏览器」）', !/Safari|换个浏览器/.test(f.why + f.body), f.body.slice(0, 60));
    chk('还留了一条能走的路：改用打印', f.buttons.indexOf('改用打印另存为 PDF') >= 0, f.buttons.join('/'));
    chk('主按钮唯一', f.primary.length === 1, f.primary.join('/'));
    chk('失败层不超出屏幕', f.fitsWidth && f.fitsHeight, f.fitsWidth + '/' + f.fitsHeight);
    chk('进度层已经撤掉，没卡在那儿转圈', f.busyLeft === false);

    await page.evaluate(() => {
      const b = Array.from(document.querySelectorAll('.modal-host .pdf-fail .actions button'))
        .find((x) => /改用打印/.test(x.textContent));
      if (b) b.click();
    });
    await new Promise((r) => setTimeout(r, 400));
    chk('点「改用打印」真的调了 print', (await page.evaluate(() => window.__printCalls)) === 1);
    chk('点完说明层关掉了', (await failBox(page)).shown === false);

    await page.close();
  }

  /* ===== 二、Esc 能关掉失败层 ===== */
  console.log('\n== 二、失败层可以关掉，不困住人 ==');
  {
    const page = await boot(browser, { width: 1440, height: 950 }, { killLib: true });
    await toReport(page);
    await page.evaluate(() => { TS.pdf.run(); });
    await page.waitForSelector('.modal-host .pdf-fail', { timeout: 20000 });
    await page.keyboard.press('Escape');
    await new Promise((r) => setTimeout(r, 300));
    chk('按 Esc 关得掉', (await failBox(page)).shown === false);
    await page.close();
  }

  /* ===== 三、失败之后不留垃圾，再来一次还是干净的 ===== */
  console.log('\n== 三、失败后重试，不会堆残留 ==');
  {
    const page = await boot(browser, { width: 1440, height: 950 }, { killLib: true });
    await toReport(page);
    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => { TS.pdf.run(); });
      await page.waitForSelector('.modal-host .pdf-fail', { timeout: 20000 });
      await page.keyboard.press('Escape');
      await new Promise((r) => setTimeout(r, 250));
    }
    const left = await page.evaluate(() => ({
      win: !!document.getElementById('pdfWin'),
      busy: document.querySelectorAll('.pdf-busy').length,
      /* 只数「真的挂在屏幕上」的弹层。页面自带一个 #modalHost（删除确认用的），
         平时是 hidden 的，它不算残留。 */
      modal: Array.from(document.querySelectorAll('.modal-host'))
        .filter((m) => !m.hidden && m.getBoundingClientRect().height > 0).length,
    }));
    chk('没留下离屏舞台', left.win === false);
    chk('没留下进度层', left.busy === 0);
    chk('没留下关不掉的弹层', left.modal === 0, String(left.modal));
    chk('两次失败都报错，页面本身没崩', page._errs.length === 0, page._errs.slice(0, 2).join(' | '));
    await page.close();
  }

  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
  if (fail) { console.log('失败项：\n - ' + bad.join('\n - ')); process.exit(1); }
})();

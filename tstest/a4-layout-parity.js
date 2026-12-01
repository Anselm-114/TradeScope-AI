/* 导出 PDF 的版式一致性：同一份报告，手机导出和电脑导出必须是同一个东西
 *
 * 为什么单独一套：
 * 导出舞台固定 695px 宽（= A4 内容区 184mm），但要的是**桌面版式**。
 * 而 CSS 里的 @media 判的是视口宽，不是容器宽 —— 手机上视口 390px，
 * 860/700/620 三批窄屏规则会全部命中，把报告改成单列版式。
 *
 * 实测过的后果（没压制之前）：
 *   桌面导出 8 页、舞台总高 6671px
 *   手机导出 9 页、舞台总高 7356px
 * 用户在手机上导出的 PDF，和他发给客户的那份不是同一个版面。
 *
 * 这套测试就钉这件事：两边测出来的总高和页数必须一致。
 * 谁再往窄屏里加一条报告样式而忘了在 .pdf-a4 里压回去，这里会红。
 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1';

let pass = 0, fail = 0;
const bad = [];
function chk(n, ok, ex) {
  if (ok) { pass++; console.log('  ✓ ' + n + (ex ? ' — ' + ex : '')); }
  else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); }
}

const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(browser, vp, ua) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 160)));
  if (ua) await page.setUserAgent(ua);
  await page.evaluateOnNewDocument(() => {
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.register) {
        navigator.serviceWorker.register = function () {
          return Promise.resolve({ scope: '', active: null, waiting: null,
            unregister: function () { return Promise.resolve(); } });
        };
      }
    } catch (e) {}
  });
  await page.setViewport(vp);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
      req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    } else req.continue();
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
  await SLEEP(400);
  await page.evaluate(() => { document.querySelector('[data-mk="DE"]').click(); });
  await page.click('#btnToStep2');
  await SLEEP(300);
  await page.click('#btnRun');
  await page.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  await SLEEP(1200);
}

/* 搭同款舞台、量总高与关键元素的布局，再走一遍分页算法得出页数 */
async function measure(page, inject) {
  return page.evaluate((css) => {
    if (css) {
      const st = document.createElement('style');
      st.id = '__break';
      st.textContent = css;
      document.head.appendChild(st);
    }
    const I = TS.pdf._internals;
    const rep = document.querySelector('#reportRoot .report');

    const win = document.createElement('div');
    win.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + I.PAGE_W + 'px;height:' + I.PAGE_H + 'px;overflow:hidden;background:#fff';
    const stage = document.createElement('div');
    stage.className = 'app-body pdf-a4';
    stage.style.cssText = 'position:absolute;left:0;top:0;width:' + I.PAGE_W + 'px;background:#fff;padding:0;margin:0';
    stage.innerHTML = rep.outerHTML;
    win.appendChild(stage);
    document.body.appendChild(win);

    const cs = (sel) => {
      const e = stage.querySelector(sel);
      if (!e) return null;
      const c = getComputedStyle(e);
      const b = e.getBoundingClientRect();
      return { cols: c.gridTemplateColumns, dir: c.flexDirection, h: Math.round(b.height), font: c.fontSize };
    };

    const totalH = Math.ceil(stage.getBoundingClientRect().height);
    const atoms = I.collectAtoms(stage);
    const pages = I.paginate(atoms, totalH);

    const out = {
      totalH: totalH,
      pages: pages.length,
      scoreband: cs('.rp-scoreband'),
      head: cs('.rp-head'),
      kv: cs('.kv'),
      tldr: cs('.rp-tldr-grid'),
      pricing: cs('.pricing-grid'),
    };
    win.remove();
    const junk = document.getElementById('__break');
    if (junk) junk.remove();
    return out;
  }, inject || '');
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 300000
  });

  console.log('\n== 一、桌面 1440 与手机 390，导出的必须是同一份版式 ==');
  const desk = await (async () => {
    const p = await boot(browser, { width: 1440, height: 950 });
    await toReport(p);
    const m = await measure(p);
    chk('桌面无 JS 报错', p._errs.length === 0, p._errs.slice(0, 2).join(' | '));
    await p.close();
    return m;
  })();
  console.log('    桌面：总高 ' + desk.totalH + 'px，' + desk.pages + ' 页');

  const mob = await (async () => {
    const p = await boot(browser, { width: 390, height: 844, deviceScaleFactor: 2 }, IOS_UA);
    await toReport(p);
    const m = await measure(p);
    chk('手机无 JS 报错', p._errs.length === 0, p._errs.slice(0, 2).join(' | '));
    await p.close();
    return m;
  })();
  console.log('    手机：总高 ' + mob.totalH + 'px，' + mob.pages + ' 页');

  chk('两边页数相同', desk.pages === mob.pages, desk.pages + ' vs ' + mob.pages);
  /* 输入框在手机上有 1px 级别的高度差（边框与字体度量的小数，肉眼与打印都看不出），
     十来个加在一起能到 6–8px。所以总高给 12px 的余量，而不是要求逐像素相等。
     真正要一致的是页数与版面结构，上面几条管的就是那个。 */
  chk('两边舞台总高相差不超过 12px（跨平台渲染的舍入余量）',
    Math.abs(desk.totalH - mob.totalH) <= 12, desk.totalH + ' vs ' + mob.totalH);
  chk('评分带列数相同（桌面两列，不是单列）',
    desk.scoreband.cols === mob.scoreband.cols && desk.scoreband.cols.split(' ').length === 2,
    desk.scoreband.cols + ' / ' + mob.scoreband.cols);
  chk('报告头是横向排列（封面图在左，不占满整宽）',
    desk.head.dir === mob.head.dir && mob.head.dir === 'row',
    desk.head.dir + ' / ' + mob.head.dir);
  chk('商品信息两列相同', desk.kv.cols === mob.kv.cols, desk.kv.cols + ' / ' + mob.kv.cols);
  chk('「就三处」三栏相同', desk.tldr.cols === mob.tldr.cols, desk.tldr.cols + ' / ' + mob.tldr.cols);
  chk('定价输入区一行五格（不折成两列）',
    desk.pricing.cols === mob.pricing.cols && mob.pricing.cols.split(' ').length === 5,
    desk.pricing.cols + ' / ' + mob.pricing.cols);

  console.log('\n== 二、反向：把压制规则破掉，上面这几条必须立刻变红 ==');
  {
    /* 模拟「以后有人往窄屏里加了一条，忘了在 .pdf-a4 里压回去」 */
    const p = await boot(browser, { width: 390, height: 844, deviceScaleFactor: 2 }, IOS_UA);
    await toReport(p);
    const broke = await measure(p,
      '.pdf-a4 .rp-scoreband{grid-template-columns:1fr !important}' +
      '.pdf-a4 .rp-head{flex-direction:column !important}');
    chk('破掉之后版式确实变了（证明这套测试看的就是这件事）',
      broke.pages !== desk.pages || Math.abs(broke.totalH - desk.totalH) > 2,
      broke.pages + ' 页 / ' + broke.totalH + 'px，原本 ' + desk.pages + ' 页 / ' + desk.totalH + 'px');
    chk('破掉之后评分带确实退回单列', broke.scoreband.cols.split(' ').length === 1, broke.scoreband.cols);
    await p.close();
  }

  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
  if (fail) { console.log('失败项：\n - ' + bad.join('\n - ')); process.exit(1); }
})();

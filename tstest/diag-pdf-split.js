/* 诊断：切点到底落在哪
 * 复刻 buildStage → collectAtoms → paginate，然后逐页检查：
 * 有没有哪个原子的 [top, bottom] 跨过了切点。跨过 = 那个元素被劈开了。
 * 顺带打印切点上下各两个原子的文字，肉眼也能判。
 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 200)));
  await page.setViewport({ width: 1440, height: 950 });
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    if (r.url().indexOf('workbuddy-cloud-sdk.js') >= 0) r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    else r.continue();
  });
  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await page.waitForFunction(() => {
    const g = document.getElementById('authGate');
    return g && g.hidden === true;
  }, { timeout: 25000 });

  const input = await page.$('input[type=file]');
  await input.uploadFile('D:/workbuddy/2026-11-24-12-29-42/tstest/pixel.png');
  await page.waitForFunction(() => document.querySelectorAll('#thumbs .thumb').length === 1, { timeout: 20000 });
  await page.click('#btnDemo');
  await new Promise((r) => setTimeout(r, 400));
  await page.evaluate(() => { document.querySelector('[data-mk="DE"]').click(); });
  await page.click('#btnToStep2');
  await new Promise((r) => setTimeout(r, 300));
  await page.click('#btnRun');
  await page.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 30000 });
  await new Promise((r) => setTimeout(r, 1500));

  const out = await page.evaluate(() => {
    const I = TS.pdf._internals;
    const rep = document.querySelector('#reportRoot .report');

    /* 复刻 buildStage */
    const win = document.createElement('div');
    win.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + I.PAGE_W + 'px;height:' + I.PAGE_H + 'px;overflow:hidden;background:#fff';
    const stage = document.createElement('div');
    stage.className = 'app-body pdf-a4';
    stage.style.cssText = 'position:absolute;left:0;top:0;width:' + I.PAGE_W + 'px;background:#fff;padding:0;margin:0';
    stage.innerHTML = rep.outerHTML;
    win.appendChild(stage);
    document.body.appendChild(win);

    const totalH = Math.ceil(stage.getBoundingClientRect().height);
    const atoms = I.collectAtoms(stage);
    const pages = I.paginate(atoms, totalH);

    const base = stage.getBoundingClientRect().top;
    function label(el) {
      if (!el) return '';
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 26);
      return el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).split(' ')[0] : '') + ' 「' + t + '」';
    }
    /* 把每一个原子的真实元素也找回来（collectAtoms 只给了坐标） */
    const all = [];
    (function walk(n) {
      for (const c of n.children) {
        const cs = getComputedStyle(c);
        if (cs.display === 'none' || cs.position === 'absolute' || cs.position === 'fixed') continue;
        const r = c.getBoundingClientRect();
        if (r.height < 1) continue;
        all.push({ el: c, top: r.top - base, bottom: r.bottom - base, h: r.height });
        walk(c);
      }
    })(stage);

    /* 切点附近 ±40px 里的所有元素，按 top 排序。这是最关键的证据：
       切点如果落在某元素的 [top,bottom] 之间，它就是被劈的那个。 */
    const near = (cut) => all
      .filter((a) => a.bottom > cut - 40 && a.top < cut + 40 && a.h > 0)
      .sort((x, y) => x.top - y.top)
      .map((a) => ({
        el: label(a.el), top: +a.top.toFixed(1), bottom: +a.bottom.toFixed(1),
        cross: a.top < cut - 0.3 && a.bottom > cut + 0.3,
      }));

    const report = pages.map((p, i) => {
      const crossing = all.filter((a) => a.top < p[1] - 0.5 && a.bottom > p[1] + 0.5 && a.h > 2);
      /* 只报最内层被劈开的：叶子级 */
      const leaves = crossing.filter((c) => !crossing.some((o) => o !== c && o.el.contains(c.el)));
      return {
        page: i + 1,
        from: Math.round(p[0]),
        to: Math.round(p[1]),
        h: Math.round(p[1] - p[0]),
        crossing: leaves.map((c) => ({ el: label(c.el), top: Math.round(c.top), bottom: Math.round(c.bottom) })),
        cut: +p[1].toFixed(1),
        near: near(p[1]),
      };
    });

    win.remove();
    return { totalH, atomCount: atoms.length, pages: report };
  });

  console.log('舞台总高 ' + out.totalH + 'px，原子 ' + out.atomCount + ' 个，' + out.pages.length + ' 页\n');
  for (const p of out.pages) {
    const flag = p.crossing.length ? '  ⚠ 劈开了 ' + p.crossing.length + ' 个元素' : '  ✓';
    console.log('第 ' + p.page + ' 页  [' + p.from + ' → ' + p.to + ']  高 ' + p.h + flag);
    for (const c of p.crossing) console.log('      被劈：' + c.el + '  (' + c.top + '→' + c.bottom + ')');
    for (const n of p.near) {
      console.log('        ' + (n.cross ? '✂ 跨切点 ' : '  ') + n.top + '→' + n.bottom + '  ' + n.el);
    }
  }
  if (errs.length) console.log('\n报错：' + errs.slice(0, 3).join(' | '));
  await browser.close();
})();

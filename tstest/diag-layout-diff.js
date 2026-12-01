/* 诊断：手机和桌面在 A4 舞台里，到底哪个元素的高度不一样
 *
 * 做法：给舞台里每个元素编一个 DOM 路径号（0/2/1/0 这种索引串），
 * 两边分别量高度，然后按同一路径对比。差异最大的排前面。
 * 只读不写，用来定位，不作为回归测试。
 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1';
const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(browser, vp, ua) {
  const page = await browser.newPage();
  if (ua) await page.setUserAgent(ua);
  await page.evaluateOnNewDocument(() => {
    try { navigator.serviceWorker.register = () => Promise.resolve({ unregister: () => Promise.resolve() }); } catch (e) {}
  });
  await page.setViewport(vp);
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    if (r.url().indexOf('workbuddy-cloud-sdk.js') >= 0) r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    else r.continue();
  });
  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await page.waitForFunction(() => { const g = document.getElementById('authGate'); return g && g.hidden === true; }, { timeout: 25000 });
  const inp = await page.$('input[type=file]');
  await inp.uploadFile('D:/workbuddy/2026-11-24-12-29-42/tstest/pixel.png');
  await page.waitForFunction(() => document.querySelectorAll('#thumbs .thumb').length === 1, { timeout: 20000 });
  await page.click('#btnDemo');
  await SLEEP(400);
  await page.evaluate(() => { document.querySelector('[data-mk="DE"]').click(); });
  await page.click('#btnToStep2');
  await SLEEP(300);
  await page.click('#btnRun');
  await page.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  await SLEEP(1200);
  return page;
}

async function heights(page) {
  return page.evaluate(() => {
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

    const map = {};
    (function walk(el, path) {
      for (let i = 0; i < el.children.length; i++) {
        const c = el.children[i];
        const p = path ? path + '.' + i : String(i);
        const r = c.getBoundingClientRect();
        map[p] = {
          tag: c.tagName.toLowerCase(),
          cls: (typeof c.className === 'string' ? c.className : '').split(' ').filter(Boolean).slice(0, 2).join('.'),
          h: Math.round(r.height * 10) / 10,
        };
        walk(c, p);
      }
    })(stage, '');
    const total = Math.ceil(stage.getBoundingClientRect().height);
    win.remove();
    return { total, map };
  });
}

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const d = await boot(b, { width: 1440, height: 950 }, null);
  const desk = await heights(d);
  await d.close();
  const m = await boot(b, { width: 390, height: 844, deviceScaleFactor: 2 }, IOS_UA);
  const mob = await heights(m);
  await m.close();
  await b.close();

  console.log('桌面总高 ' + desk.total + '  手机总高 ' + mob.total + '  差 ' + (mob.total - desk.total));
  const diffs = [];
  for (const p of Object.keys(desk.map)) {
    const a = desk.map[p], c = mob.map[p];
    if (!c) { diffs.push({ p, what: a.tag + '.' + a.cls, a: a.h, c: '缺失', d: 99999 }); continue; }
    const dh = c.h - a.h;
    if (Math.abs(dh) > 0.6) diffs.push({ p, what: c.tag + '.' + c.cls, a: a.h, c: c.h, d: dh });
  }
  diffs.sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
  console.log('\n高度不同的元素 ' + diffs.length + ' 个，差得最多的前 15 个：');
  console.log('  ' + '路径'.padEnd(14) + '元素'.padEnd(34) + '桌面'.padStart(8) + '手机'.padStart(8) + '差'.padStart(8));
  for (const x of diffs.slice(0, 15)) {
    console.log('  ' + x.p.padEnd(14) + String(x.what).padEnd(34) + String(x.a).padStart(8) + String(x.c).padStart(8) + String(x.d).padStart(8));
  }
})();

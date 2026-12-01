/* 线上验收（2026.11.25.2）：真浏览器打开线上地址，验证「设备拿到的」是不是放开缩放的新版。
   curl 只能证明服务器上放对了字节，证明不了浏览器执行的是哪一份。

   这一版把原来的「两指被拦」反了过来，并且带自证：
   注入一个拦截器，探针必须从 false 变 true，否则那个 false 不算证据。 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = 'https://tradescope-ai.app.workbuddy.host/?sharecode=PF545XQTIW';
/* 2026-11-27：EXPECT 原来写死 '2026.11.25.2'，每次发版都要手改，忘改就出一条假红
   （页面明明是新版，脚本说不是）。改成读本地 config.js，与 live-pdf.js 一致。 */
const EXPECT = ((require('fs').readFileSync(require('path').join(__dirname, '../tradescope-ai/js/config.js'), 'utf8').match(/ver:\s*'([^']+)'/) || [])[1]) || '';
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
let pass = 0, fail = 0; const bad = [];
function chk(n, ok, ex) { if (ok) { pass++; console.log('  ✓ ' + n); } else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); } }
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 150000 });
  const p = await b.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e.message).slice(0, 200)));
  await p.setUserAgent(IOS_UA);
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const cdp = await p.target().createCDPSession();
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await p.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(1800);
  console.log('  当前页面：' + p.url().slice(0, 90));

  const meta = await p.evaluate(() => (document.querySelector('meta[name="viewport"]') || {}).content || '');
  chk('线上 meta 已放开缩放（无 maximum-scale / user-scalable）',
    !/maximum-scale/.test(meta) && !/user-scalable/.test(meta), meta);

  /* 自证 + 实测：同一个探针，注入拦截必须变 true */
  const self = await p.evaluate(() => {
    const el = document.body;
    const fire = (n) => {
      const list = [];
      for (let i = 0; i < n; i++) list.push(new Touch({ identifier: i + 1, target: el, clientX: 150 + i * 40, clientY: 400, pageX: 150 + i * 40, pageY: 400 }));
      const ev = new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: list, targetTouches: list, changedTouches: list });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    const before = fire(2);
    const h = (e) => { if (e.touches && e.touches.length > 1 && window.__blk) e.preventDefault(); };
    document.addEventListener('touchmove', h, { passive: false });
    window.__blk = true;
    const injected = fire(2);
    window.__blk = false;
    const after = fire(2);
    document.removeEventListener('touchmove', h);
    return { before, injected, after };
  });
  chk('【自证】注入拦截后探针能测到（false→true）', self.before === false && self.injected === true, JSON.stringify(self));
  chk('线上两指 touchmove 不被拦（双指放大真的生效）', self.after === false, String(self.after));

  const one = await p.evaluate(() => {
    const el = document.body;
    const t = [new Touch({ identifier: 1, target: el, clientX: 150, clientY: 400, pageX: 150, pageY: 400 })];
    const ev = new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: t, targetTouches: t, changedTouches: t });
    el.dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  chk('线上单指 touchmove 不被拦（滚动正常）', one === false, String(one));

  const st = await p.evaluate(() => ({
    build: (window.TS_BUILD && window.TS_BUILD.ver) || '',
    ov: getComputedStyle(document.documentElement).overscrollBehavior,
    bodyOx: getComputedStyle(document.body).overflowX,
    bodyOy: getComputedStyle(document.body).overflowY,
    inputFs: (function () { const el = document.querySelector('.input'); return el ? parseFloat(getComputedStyle(el).fontSize) : null; })(),
    sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth
  }));
  chk('设备执行的 config.js 是 ' + EXPECT, st.build === EXPECT, st.build);
  chk('overscroll-behavior: none（页面仍然不回弹）', st.ov === 'none', st.ov);
  chk('body 用 clip 挡横向', st.bodyOx === 'clip', st.bodyOx);
  chk('body 不是滚动容器（滚动链没断）', st.bodyOy === 'visible', st.bodyOy);
  chk('手机输入框字号 ≥16（iOS 聚焦不放大）', st.inputFs === null || st.inputFs >= 16, String(st.inputFs));
  chk('无横向溢出', st.sw <= st.cw + 1, JSON.stringify(st));

  /* 真能滚：滚轮验证滚动链是通的 */
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 195, y: 500, deltaX: 0, deltaY: 600 });
  await sleep(500);
  const y = await p.evaluate(() => Math.round(window.scrollY));
  chk('页面能真的滚动（没被锁成卡住）', y > 50, 'scrollY=' + y);

  /* 线上 pwa.js 里确实没有拦截代码（取到的那份就是执行的） */
  const js = await p.evaluate(async () => {
    const r = await fetch('./js/pwa.js', { credentials: 'same-origin' });
    const t = await r.text();
    const body = t.replace(/\/\*[\s\S]*?\*\//g, '');
    return { s: r.status, len: t.length, guard: /touches\.length > 1/.test(body), dbl: /lastTapAt/.test(body), gest: /gesturestart/.test(body) };
  });
  chk('线上 pwa.js 里已无两指/双击/gesture 拦截', js.s === 200 && !js.guard && !js.dbl && !js.gest, JSON.stringify(js));

  chk('无 JS 报错', errs.length === 0, errs.join(' | '));
  await b.close();
  console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) process.exit(1);
})().catch(e => { console.error('异常', e); process.exit(1); });

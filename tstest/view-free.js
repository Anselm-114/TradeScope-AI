/* 缩放已放开 / 页面仍然不乱的专项（2026.11.25.2）。
 *
 * 这一版把上一版 view-lock.js（断言「两指被拦」）反了过来：
 * 双指放大要能用，所以两指 touchmove、gesturestart、双击都不该被拦。
 *
 * 方法论，避免以后误读：
 * headless Chromium 里 Input.synthesizePinchGesture 并不真的改变 visualViewport.scale，
 * 所以「捏合之后 scale 还是 1」这种断言通过是假的。真正有区分力的观测是：
 *   A. 事件有没有被 preventDefault —— 这是 iOS/安卓禁缩放的实际机制
 *   B. meta 里有没有限制缩放的指令
 *   C. 页面固定的剩余部分（不回弹、不横向溢出、body 不是滚动容器）有没有被放开缩放搞坏
 *   D. 输入框字号 ≥16px —— iOS 聚焦自动放大的唯一开关
 *
 * 探针自证：注入一个拦截器，同一个探针必须从 false 变 true，
 * 才能证明「false」不是探针失灵。第 1 组就是干这个的。
 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const BASE = 'http://127.0.0.1:8123';
const ROOT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const AND_UA = 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

let pass = 0, fail = 0; const bad = [];
function chk(n, ok, ex) { if (ok) { pass++; console.log('  ✓ ' + n); } else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); } }
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function boot(browser, opt) {
  opt = opt || {};
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message).slice(0, 160)));
  await page.setUserAgent(opt.ua || AND_UA);
  await page.setViewport({
    width: opt.w || 390, height: opt.h || 844, deviceScaleFactor: 2,
    isMobile: opt.desktop ? false : true, hasTouch: opt.desktop ? false : true
  });
  const cdp = await page.target().createCDPSession();
  if (!opt.desktop) await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

  await page.evaluateOnNewDocument(() => {
    try { localStorage.clear(); } catch (e) {}
    try { navigator.serviceWorker.register = function () { return Promise.resolve({ unregister: () => Promise.resolve() }); }; } catch (e) {}
  });

  await page.setRequestInterception(true);
  page.on('request', r => {
    const u = r.url();
    if (u.indexOf('workbuddy-cloud-sdk.js') >= 0) return r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    r.continue();
  });

  await page.goto(BASE + '/app.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
  await sleep(900);

  /* 种一条记录进报告页：报告页才有顶栏导出按钮，交互验证在这页最真实。
     payload 必须是对象（jsonb），传字符串会让 store 的严格模式抛 TypeError。 */
  const id = 'rec_vf_' + Math.random().toString(36).slice(2, 8);
  try {
    await page.evaluate(async (i) => {
      const db = TS.cloud.db();
      await db.from('ts_records').insert({
        client_id: i,
        payload: { product: { name: '蓝牙键盘', category: 'electronics', imageIds: [] }, targetMarkets: ['US'] },
        product_name: '蓝牙键盘', category: 'electronics', markets: ['US'], score: 72,
        verdict: '可小批量测试', status: 'done', cover_path: null,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString()
      });
      location.hash = 'report/' + i;
    }, id);
    await sleep(1100);
  } catch (e) { errs.push('seed: ' + String(e.message).slice(0, 120)); }

  page._cdp = cdp; page._errs = errs; page._id = id;
  return page;
}

/* 往页面里发一个真 TouchEvent / gesture 事件，读它有没有被拦 */
async function fireTouch(page, kind, n, targetSel) {
  return page.evaluate((kind, n, targetSel) => {
    const el = targetSel ? document.querySelector(targetSel) : document.body;
    if (!el) return null;
    const mk = (id, x, y) => new Touch({ identifier: id, target: el, clientX: x, clientY: y, pageX: x, pageY: y });
    const list = [];
    for (let i = 0; i < n; i++) list.push(mk(i + 1, 150 + i * 40, 400));
    let ev;
    if (kind === 'gesturestart') {
      ev = new Event('gesturestart', { bubbles: true, cancelable: true });
    } else {
      ev = new TouchEvent(kind, {
        bubbles: true, cancelable: true,
        touches: list, targetTouches: list, changedTouches: list
      });
    }
    el.dispatchEvent(ev);
    return ev.defaultPrevented;
  }, kind, n, targetSel);
}

/* 双击（两下 touchend 相隔 <300ms，位置相近） */
async function doubleTap(page, sel) {
  return page.evaluate((sel) => {
    const el = sel ? document.querySelector(sel) : document.body;
    if (!el) return null;
    const send = (x, y) => {
      const t = [new Touch({ identifier: 1, target: el, clientX: x, clientY: y, pageX: x, pageY: y })];
      const ev = new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: t });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    const first = send(120, 600);
    const second = send(122, 602);
    return { first, second };
  }, sel);
}

/* 滚动观测只能用滚轮：本环境 Input.synthesizeScrollGesture 对裸页面也不产生滚动（y 恒 0），
   拿它做断言会误判成「滚动被拦了」。mouseWheel 走真实滚动管线。 */
async function wheel(page, dx, dy) {
  await page._cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 195, y: 500, deltaX: dx, deltaY: dy });
  await sleep(450);
  return page.evaluate(() => ({ y: Math.round(window.scrollY), x: Math.round(window.scrollX) }));
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 180000 });

  /* ---------- 0. 静态：源码里不该再有缩放拦截 ---------- */
  console.log('\n0. 源码层：拦截代码已撤干净');
  {
    const pwa = fs.readFileSync(ROOT + '/js/pwa.js', 'utf8');
    const body = pwa.replace(/\/\*[\s\S]*?\*\//g, '');   /* 注释里会提到这些名字，必须剥掉再判 */
    chk('pwa.js 不再监听 gesturestart', !/addEventListener\(\s*['"]gesturestart/.test(body));
    chk('pwa.js 不再监听 touchmove', !/addEventListener\(\s*['"]touchmove/.test(body));
    chk('pwa.js 不再监听 touchend（双击拦截已撤）', !/addEventListener\(\s*['"]touchend/.test(body));

    for (const f of ['app.html', 'index.html']) {
      const html = fs.readFileSync(ROOT + '/' + f, 'utf8');
      const m = (html.match(/<meta name="viewport" content="([^"]*)"/) || [])[1] || '';
      chk(f + '：meta 没有 maximum-scale', !/maximum-scale/.test(m), m);
      chk(f + '：meta 没有 user-scalable=no', !/user-scalable/.test(m), m);
    }
  }

  /* ---------- 1. 探针自证 + 运行时确认没被拦 ---------- */
  console.log('\n1. 探针自证，然后确认运行时确实没拦');
  for (const [name, ua] of [['iPhone', IOS_UA], ['安卓', AND_UA]]) {
    const p = await boot(browser, { ua });

    const meta = await p.evaluate(() => (document.querySelector('meta[name="viewport"]') || {}).content || '');
    chk(name + '：运行时 meta 不含 maximum-scale', !/maximum-scale/.test(meta), meta);

    /* 同一个探针三段：无人拦 → false；注入拦截 → true；撤掉 → false。
       中间那段是自证，没有它，前一个 false 可能只是探针坏了。 */
    const self = await p.evaluate(() => {
      const el = document.body;
      const mk = (i, x, y) => new Touch({ identifier: i, target: el, clientX: x, clientY: y, pageX: x, pageY: y });
      const fire = (n) => {
        const list = [];
        for (let i = 0; i < n; i++) list.push(mk(i + 1, 150 + i * 40, 400));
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
    chk(name + '：【自证】注入拦截器后探针能测到（false→true）',
      self.before === false && self.injected === true, JSON.stringify(self));

    chk(name + '：两指 touchmove 不被拦（双指放大可用）', await fireTouch(p, 'touchmove', 2) === false);
    chk(name + '：三指 touchmove 不被拦', await fireTouch(p, 'touchmove', 3) === false);
    chk(name + '：iOS 的 gesturestart 不被拦', await fireTouch(p, 'gesturestart', 2) === false);
    chk(name + '：gesturechange 不被拦', await fireTouch(p, 'gesturechange', 2) === false);
    chk(name + '：单指 touchmove 也不被拦（滚动正常）', await fireTouch(p, 'touchmove', 1) === false);

    const dbl = await doubleTap(p, null);
    chk(name + '：双击空白处不被拦（放大了能双击缩回）', dbl && dbl.second === false, JSON.stringify(dbl));

    chk(name + '：无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  /* ---------- 2. 页面固定的剩余部分没被放开的缩放带坏 ---------- */
  console.log('\n2. 纵向滚动、不回弹照旧');
  {
    const p = await boot(browser, { ua: IOS_UA });
    await p.evaluate(() => { location.hash = 'method'; });
    await sleep(900);
    const h = await p.evaluate(() => document.documentElement.scrollHeight);
    chk('「方法与边界」页足够长（可测滚动）', h > 2000, 'height=' + h);

    const a = await wheel(p, 0, 600);
    chk('向下滚能滚（滚动链没断）', a.y > 100, JSON.stringify(a));
    const b2 = await wheel(p, 0, -600);
    chk('向上滚能回去', b2.y < a.y, JSON.stringify(b2));

    await p.evaluate(() => window.scrollTo(0, 0));
    await sleep(300);
    const over = await wheel(p, 0, -500);
    chk('滚到顶继续拉：没有被橡皮筋拖出位移', over.y === 0, JSON.stringify(over));

    const ov = await p.evaluate(() => ({
      root: getComputedStyle(document.documentElement).overscrollBehavior,
      htmlOx: getComputedStyle(document.documentElement).overflowX,
      htmlOy: getComputedStyle(document.documentElement).overflowY,
      bodyOy: getComputedStyle(document.body).overflowY,
      bodyOx: getComputedStyle(document.body).overflowX
    }));
    chk('根节点 overscroll-behavior: none（禁回弹/下拉刷新）', ov.root === 'none', JSON.stringify(ov));
    chk('根节点纵向仍可滚（overflow-y 不是 hidden）', ov.htmlOy !== 'hidden', ov.htmlOy);
    /* 踩坑守门：body 一旦变成滚动容器，滚动链会被切断，滚轮/手指都滚不动整页，
       而 PageDown 仍正常，现象极像「页面卡住」。body 只能用 overflow-x: clip。 */
    chk('body 不是滚动容器（overflow-y 仍是 visible）', ov.bodyOy === 'visible', ov.bodyOy);
    chk('body 用 clip 挡横向（不是 hidden）', ov.bodyOx === 'clip', ov.bodyOx);
    await p.close();
  }

  /* ---------- 3. 横向拖不动（带对照组） ---------- */
  console.log('\n3. 横向仍拖不出空白');
  {
    /* 对照组：宽页面无 overflow 限制，横向滚轮必须能滚。
       这一条若红，说明本环境根本不会横向滚，「scrollX 还是 0」就是假通过。 */
    {
      const p = await browser.newPage();
      await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const cdp = await p.target().createCDPSession();
      await p.setContent('<body style="margin:0"><div style="width:2000px;height:3000px;background:linear-gradient(90deg,#fff,#333)">宽</div></body>');
      await sleep(300);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 195, y: 500, deltaX: 400, deltaY: 0 });
      await sleep(450);
      const x = await p.evaluate(() => Math.round(window.scrollX));
      chk('【对照组】宽页面横向能滚 —— 证明下面两条有区分力', x > 0, 'scrollX=' + x);
      await p.close();
    }

    const p = await boot(browser, { ua: AND_UA });
    const ow = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    chk('没有横向溢出（scrollWidth = clientWidth）', ow.sw <= ow.cw + 1, JSON.stringify(ow));
    chk('左拉：scrollX 还是 0', (await wheel(p, -400, 0)).x === 0);
    chk('右拉：scrollX 还是 0', (await wheel(p, 400, 0)).x === 0);
    await p.close();
  }

  /* ---------- 4. 各种宽度都不溢出 ---------- */
  console.log('\n4. 320 / 360 / 390 / 430 宽都不横向溢出');
  for (const w of [320, 360, 390, 430]) {
    const p = await boot(browser, { ua: IOS_UA, w, h: 780 });
    await p.evaluate(() => { location.hash = 'history'; });
    await sleep(600);
    const m = await p.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
      bodySw: document.body.scrollWidth
    }));
    chk(w + 'px 无横向溢出', m.sw <= m.cw + 1 && m.bodySw <= m.cw + 1, JSON.stringify(m));
    await p.close();
  }

  /* ---------- 5. 导航条横向滑动仍然可用 ---------- */
  console.log('\n5. 导航条横向滑动仍然可用');
  {
    const p = await boot(browser, { ua: IOS_UA, w: 390 });
    const rail = await p.evaluate(() => {
      const el = document.querySelector('.rail');
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { overflowX: cs.overflowX, touchAction: cs.touchAction, sw: el.scrollWidth, cw: el.clientWidth };
    });
    chk('导航条仍是可横向滚动的容器', !!rail && (rail.overflowX === 'auto' || rail.overflowX === 'scroll'), JSON.stringify(rail));
    chk('导航条 touch-action 没被锁成只能纵向',
      !!rail && (rail.touchAction === 'auto' || /pan-x/.test(rail.touchAction)), rail && rail.touchAction);
    chk('导航条内容没被裁掉', !!rail && rail.sw >= rail.cw, JSON.stringify(rail));
    await p.close();
  }

  /* ---------- 6. 图片不可拖、不可长按保存 ---------- */
  console.log('\n6. 图片不可拖、不可长按保存');
  {
    const p = await boot(browser, { ua: IOS_UA });
    const img = await p.evaluate(() => {
      const el = document.querySelector('img') || document.querySelector('svg');
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { tag: el.tagName, userDrag: cs.webkitUserDrag || '(不支持)', userSelect: cs.userSelect || cs.webkitUserSelect };
    });
    if (img) {
      chk('图片 -webkit-user-drag 为 none', img.userDrag === 'none', JSON.stringify(img));
      chk('图片不可被选中拖走', img.userSelect === 'none', String(img.userSelect));
    } else {
      chk('本页无 img/svg（跳过）', true);
    }
    /* -webkit-touch-callout 是 WebKit 专有，Chromium 读不到，只能静态校验 */
    const css = fs.readFileSync(ROOT + '/css/tokens.css', 'utf8');
    const at = css.indexOf('img,\nsvg');
    const rule = at >= 0 ? css.slice(at, at + 400) : '';
    chk('CSS 里 img 规则含 -webkit-touch-callout: none（iOS 长按菜单）',
      /-webkit-touch-callout:\s*none/.test(rule), rule.replace(/\s+/g, ' ').slice(0, 120));

    const textSel = await p.evaluate(() => {
      const el = document.querySelector('#view-report p, #view-method p, main p');
      return el ? getComputedStyle(el).userSelect : null;
    });
    chk('正文文字仍可选择（没有过度锁定）', textSel === null || textSel !== 'none', String(textSel));
    await p.close();
  }

  /* ---------- 7. 输入框字号 ≥16px（iOS 聚焦自动放大的唯一开关） ---------- */
  console.log('\n7. 输入框字号：手机 16px、桌面不变');
  {
    const p = await boot(browser, { ua: IOS_UA, w: 390 });
    const fs390 = await p.evaluate(() => {
      const pick = (sel) => {
        const el = document.querySelector(sel);
        return el ? parseFloat(getComputedStyle(el).fontSize) : null;
      };
      return { input: pick('.input'), select: pick('.select'), textarea: pick('.textarea') };
    });
    chk('390px 下 .input 字号 ≥16（iOS 聚焦不放大）', fs390.input !== null && fs390.input >= 16, JSON.stringify(fs390));
    chk('390px 下 .select 字号 ≥16（若存在）', fs390.select === null || fs390.select >= 16, String(fs390.select));
    chk('390px 下 .textarea 字号 ≥16（若存在）', fs390.textarea === null || fs390.textarea >= 16, String(fs390.textarea));
    await p.close();

    const d = await boot(browser, { ua: IOS_UA, w: 1440, h: 900, desktop: true });
    const fsDesk = await d.evaluate(() => {
      const el = document.querySelector('.input');
      return el ? parseFloat(getComputedStyle(el).fontSize) : null;
    });
    chk('1440px 桌面仍是 14px（没把桌面一起放大）', fsDesk === 14, String(fsDesk));
    await d.close();
  }

  /* ---------- 8. 交互没被搞坏 ---------- */
  console.log('\n8. 交互没被搞坏');
  {
    const p = await boot(browser, { ua: IOS_UA });
    chk('可点元素 touch-action 为 manipulation（去 300ms 延迟）',
      await p.evaluate(() => getComputedStyle(document.getElementById('btnPrint')).touchAction) === 'manipulation');

    /* 2026-11-26 起导出改成自己生成 PDF，不再弹「导不了」的说明层。
       这里改成验「点得动、并且真的把活儿交出去」——按钮本身不能因为
       页面禁了缩放就变死。 */
    await p.evaluate(() => {
      window.__pdfRuns = 0;
      TS.pdf.run = function () { window.__pdfRuns++; return Promise.resolve(true); };
    });
    await p.click('#btnPrint');
    await sleep(400);
    chk('点「导出 PDF」真的调用了导出', (await p.evaluate(() => window.__pdfRuns)) === 1);
    chk('不再弹旧的「导不了」说明层', await p.evaluate(() => !!document.querySelector('.pdf-help')) === false);
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  /* ---------- 9. 首页同样放开 ---------- */
  console.log('\n9. 首页同样放开缩放');
  {
    const p = await browser.newPage();
    await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const cdp = await p.target().createCDPSession();
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await p.goto(BASE + '/index.html?sharecode=PF545XQTIW', { waitUntil: 'domcontentloaded' });
    await sleep(600);
    const meta = await p.evaluate(() => (document.querySelector('meta[name="viewport"]') || {}).content || '');
    chk('首页 meta 不含 maximum-scale', !/maximum-scale/.test(meta), meta);
    const blocked = await p.evaluate(() => {
      const el = document.body;
      const mk = (i, x, y) => new Touch({ identifier: i, target: el, clientX: x, clientY: y, pageX: x, pageY: y });
      const list = [mk(1, 150, 400), mk(2, 190, 400)];
      const ev = new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: list, targetTouches: list, changedTouches: list });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    chk('首页两指 touchmove 不被拦', blocked === false, String(blocked));
    const st = await p.evaluate(() => ({
      ov: getComputedStyle(document.documentElement).overscrollBehavior,
      sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth
    }));
    chk('首页根节点仍是 overscroll-behavior: none', st.ov === 'none', st.ov);
    chk('首页无横向溢出', st.sw <= st.cw + 1, JSON.stringify(st));
    await p.close();
  }

  await browser.close();
  console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：' + bad.join('、')); process.exit(1); }
})().catch(e => { console.error('异常', e); process.exit(1); });

/* 第三遍：真实设备形态下的安装引导
 * 覆盖：桌面 Chrome / iPhone Safari / iPhone 微信 / 安卓 Chrome / 已装独立窗口 / 关闭后不再打扰
 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';

const UA = {
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  wechat: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.49(0x18003128) NetType/WIFI Language/zh_CN',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
};

let pass = 0, fail = 0;
function chk(name, ok, info) {
  if (ok) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  →  ' + info : '')); }
}

async function open(browser, opts = {}) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 120)));
  /* 关掉 HTTP 缓存。serve.js 现在发 max-age=60（为了让「缓存对照」那组测试有意义），
     同一个 browser 里的多个 page 共享这份缓存：改完 CSS 立刻跑，后面的用例
     会拿到 60 秒前的旧样式，测试照样绿——那是假绿，比红更危险。 */
  await page.setCacheEnabled(false);
  /* 每个用例从干净状态开始，否则 localStorage 里的「已关闭」会串场 */
  await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch (e) {} });

  if (opts.ua) await page.setUserAgent(opts.ua);
  if (opts.vp) await page.setViewport(opts.vp);

  /* 真实 iOS Safari 不会派发 beforeinstallprompt。headless Chromium 即使换了 iPhone 的 UA
     仍然具备 Chrome 的安装能力，所以必须显式把这个事件掐掉，才算真的模拟 iOS。 */
  if (opts.noBip) {
    await page.evaluateOnNewDocument(() => {
      const orig = window.addEventListener;
      window.addEventListener = function (type) {
        if (type === 'beforeinstallprompt') return;
        return orig.apply(this, arguments);
      };
    });
  }

  /* puppeteer 的 emulateMediaFeatures 不认 display-mode，只能自己盖 matchMedia */
  if (opts.standalone) {
    await page.evaluateOnNewDocument(() => {
      const orig = window.matchMedia;
      window.matchMedia = function (q) {
        if (/display-mode\s*:\s*standalone/.test(String(q))) {
          return {
            matches: true, media: String(q), onchange: null,
            addEventListener() {}, removeEventListener() {},
            addListener() {}, removeListener() {}, dispatchEvent() { return false; }
          };
        }
        return orig.apply(window, arguments);
      };
    });
  }

  await page.goto(BASE + (opts.path || '/index.html'), { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 1800));
  page._errs = errs;
  return page;
}

/* 每次发版都会撞上这一下：Service Worker 从旧版本更到新版本 → controllerchange →
 * 页面自动 reload 一次（js/pwa.js 里写好的行为，真实用户第一次打开也会经历）。
 * 如果 evaluate 正好落在 reload 中间，puppeteer 抛
 * "Execution context was destroyed, most likely because of a navigation"。
 * 这不是产品坏了，是测试太着急——所以退一步，等页面重新站稳再读一次。
 * 只在「确实是导航导致的失败」时重试，别的错误照旧抛出去，不许被这里吞掉。 */
async function state(page, tries = 4) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    try {
      return await page.evaluate(() => {
        const b = document.getElementById('installBar');
        const btn = document.getElementById('installBtn');
        const hint = document.getElementById('installHint');
        if (!b) return null;
        return {
          hidden: b.hidden,
          btn: btn ? btn.textContent : '',
          hintHidden: hint ? hint.hidden : null,
          hintText: hint ? hint.textContent.replace(/\s+/g, '') : '',
          standalone: window.matchMedia('(display-mode: standalone)').matches
        };
      });
    } catch (e) {
      last = e;
      if (!/Execution context was destroyed|detached|navigat/i.test(String(e.message))) throw e;
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  throw new Error('state() 连续 ' + tries + ' 次读到导航中途：' + (last && last.message));
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile-pwa3',
    args: ['--no-sandbox'], protocolTimeout: 200000
  });

  /* ---------- 1. 桌面 Chrome ---------- */
  console.log('\n1. 桌面浏览器');
  {
    const p = await open(browser, { vp: { width: 1440, height: 900 } });
    const s = await state(p);
    chk('安装条出现', s && s.hidden === false, JSON.stringify(s));
    chk('按钮写「安装」', s && s.btn === '安装', s && s.btn);
    chk('说明默认收起', s && s.hintHidden === true);
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  /* ---------- 2. iPhone Safari ---------- */
  console.log('\n2. iPhone Safari');
  {
    const p = await open(browser, { ua: UA.ios, vp: { width: 390, height: 844 }, noBip: true });
    const s = await state(p);
    chk('安装条出现', s && s.hidden === false, JSON.stringify(s));
    chk('按钮写「怎么装」', s && s.btn === '怎么装', s && s.btn);
    await p.click('#installBtn');
    await new Promise((r) => setTimeout(r, 250));
    const s2 = await state(p);
    chk('点开后展开说明', s2.hintHidden === false);
    chk('说明提到「添加到主屏幕」', /添加到主屏幕/.test(s2.hintText), s2.hintText.slice(0, 40));
    chk('说明不会串成微信的话', !/微信里装不了/.test(s2.hintText));
    await p.close();
  }

  /* ---------- 3. iPhone 微信（关键：UA 里也带 Safari） ---------- */
  console.log('\n3. iPhone 微信内置浏览器');
  {
    const p = await open(browser, { ua: UA.wechat, vp: { width: 390, height: 844 }, noBip: true });
    const s = await state(p);
    chk('安装条出现', s && s.hidden === false, JSON.stringify(s));
    chk('按钮写「怎么办」而不是「怎么装」', s && s.btn === '怎么办', s && s.btn);
    await p.click('#installBtn');
    await new Promise((r) => setTimeout(r, 250));
    const s2 = await state(p);
    chk('点开后展开说明', s2.hintHidden === false);
    chk('说明指向「在浏览器打开」', /在浏览器打开/.test(s2.hintText), s2.hintText.slice(0, 50));
    chk('没有误给 iOS 分享按钮的指引', !/分享/.test(s2.hintText), s2.hintText.slice(0, 50));
    await p.close();
  }

  /* ---------- 4. 安卓 Chrome ---------- */
  console.log('\n4. 安卓 Chrome');
  {
    const p = await open(browser, { ua: UA.android, vp: { width: 393, height: 851 } });
    const s = await state(p);
    chk('安装条出现', s && s.hidden === false, JSON.stringify(s));
    chk('按钮文案是安装类', s && /安装|怎么装/.test(s.btn), s && s.btn);
    await p.close();
  }

  /* ---------- 5. 已经装过（独立窗口） ---------- */
  console.log('\n5. 已装成独立窗口');
  {
    const p = await open(browser, { vp: { width: 1440, height: 900 }, standalone: true });
    const s = await state(p);
    chk('独立窗口下不再提示安装', s && s.hidden === true, JSON.stringify(s));
    chk('页面本身正常渲染', await p.evaluate(() => document.body.innerText.length > 50));
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  /* ---------- 6. 关掉之后不该再来烦 ---------- */
  console.log('\n6. 用户关掉提示后');
  {
    const p = await open(browser, { vp: { width: 1440, height: 900 } });
    await p.evaluate(() => {
      const c = document.getElementById('installClose');
      if (c) c.click();
    });
    await new Promise((r) => setTimeout(r, 200));
    const afterClose = await state(p);
    chk('点关闭后立刻消失', afterClose.hidden === true);

    const stored = await p.evaluate(() => localStorage.getItem('ts.install.dismissed.v2'));
    chk('关闭时记下了时间戳', !!stored && parseInt(stored, 10) > 0, String(stored));

    /* 用「不注入 localStorage.clear」的新页面来验持久化，否则一导航就把标记擦了 */
    const p2 = await browser.newPage();
    await p2.setViewport({ width: 1440, height: 900 });
    await p2.goto(BASE + '/index.html', { waitUntil: 'networkidle2' });
    await new Promise((r) => setTimeout(r, 1800));
    const persisted = await p2.evaluate(() => document.getElementById('installBar').hidden);
    chk('再次打开不再弹出（30 天内）', persisted === true, 'hidden=' + persisted);

    /* 把标记改到 31 天前，应该重新出现 */
    await p2.evaluate(() => {
      localStorage.setItem('ts.install.dismissed.v2', String(Date.now() - 31 * 24 * 3600 * 1000));
    });
    await p2.reload({ waitUntil: 'networkidle2' });
    await new Promise((r) => setTimeout(r, 1800));
    const expired = await p2.evaluate(() => document.getElementById('installBar').hidden);
    chk('过了 30 天会重新提示', expired === false, 'hidden=' + expired);

    await p.close();
    await p2.close();
  }

  /* ---------- 7. 工作台不出现安装条 ---------- */
  console.log('\n7. 工作台');
  {
    const p = await open(browser, { path: '/app.html', vp: { width: 1440, height: 900 } });
    const has = await p.evaluate(() => !!document.getElementById('installBar'));
    chk('工作台没有安装条（不打扰主流程）', has === false);
    chk('工作台无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  /* ---------- 8. 卸载之后想重装（2026-11-25 真事，回归） ---------- */
  console.log('\n8. 卸载后重装');
  {
    /* 老版本把「装完了」记进 ts.install.dismissed。localStorage 跟着 origin 走、
       不跟着安装状态走，所以用户把桌面上的应用删掉之后那条记录还在，
       安装入口被自己三十天前的那一笔挡在门外——表现就是「找不到下载按钮」。
       现在换了键名，旧记录必须完全失效，用户不用去清站点数据。 */
    const p = await browser.newPage();
    await p.setViewport({ width: 1440, height: 900 });
    await p.evaluateOnNewDocument(() => {
      try {
        localStorage.clear();
        localStorage.setItem('ts.install.dismissed', String(Date.now()));
      } catch (e) {}
    });
    await p.goto(BASE + '/index.html', { waitUntil: 'networkidle2' });
    await new Promise((r) => setTimeout(r, 1800));
    const s = await state(p);
    chk('旧的「已装机」记录不再挡住入口', s && s.hidden === false, JSON.stringify(s));
    const oldGone = await p.evaluate(() => localStorage.getItem('ts.install.dismissed'));
    chk('老键已被顺手清掉（不留误导）', oldGone === null, String(oldGone));

    /* 「装完了」和「用户关掉了」不能共用一个键：装完页面就在独立窗口里跑，
       standalone() 已经挡掉了入口，再记一笔只会在卸载后反噬。 */
    await p.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await new Promise((r) => setTimeout(r, 150));
    const wrote = await p.evaluate(() => localStorage.getItem('ts.install.dismissed.v2'));
    chk('appinstalled 不写「关闭」抑制', wrote === null, String(wrote));
    await p.close();
  }

  /* ---------- 9. 桌面没有 beforeinstallprompt 也要有入口 ---------- */
  console.log('\n9. 桌面事件没来');
  {
    /* 事件不来 ≠ 装不了。卸载过、拒绝过、浏览器有抑制记录，事件都可能不来；
       而站点本身完全可安装（manifest / 图标 / SW 全合格）。
       以前这种时候按钮永远不出现，用户只能猜菜单在哪。 */
    const p = await open(browser, { vp: { width: 1440, height: 900 }, noBip: true });
    const s = await state(p);
    chk('没有 beforeinstallprompt 也给出入口', s && s.hidden === false, JSON.stringify(s));
    chk('按钮写「怎么装」，不假装能一键装', s && s.btn === '怎么装', s && s.btn);
    await p.click('#installBtn');
    await new Promise((r) => setTimeout(r, 250));
    const s2 = await state(p);
    chk('说明指向浏览器菜单', /安装|应用/.test(s2.hintText), s2.hintText.slice(0, 50));
    chk('没有把 iOS 的话串进来', !/添加到主屏幕/.test(s2.hintText), s2.hintText.slice(0, 50));
    await p.close();
  }

  /* ---------- 10. 入口要显眼到不用找 ---------- */
  console.log('\n10. 入口是否显眼');
  {
    /* 起因：他把应用删了以后重新打开链接，说「找不到下载按钮」。
       原来的安装条排在首屏文案下方，是页面里的一张普通卡片——
       滚过去了也认不出那是安装入口。现在改成固定在视口底部的浮条，
       顶部导航再放一个。这一段就是守这两件事，别哪天被改回去。 */
    const p = await open(browser, { vp: { width: 1440, height: 900 } });

    const geo = () => p.evaluate(() => {
      const b = document.getElementById('installBar');
      const btn = document.getElementById('installBtn');
      const nav = document.getElementById('navInstall');
      const cs = getComputedStyle(b);
      const r = b.getBoundingClientRect();
      const nr = nav ? nav.getBoundingClientRect() : null;
      return {
        pos: cs.position,
        z: parseInt(cs.zIndex, 10) || 0,
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        w: Math.round(r.width),
        h: Math.round(r.height),
        gapRight: Math.round(window.innerWidth - r.right),
        radius: parseInt(cs.borderTopLeftRadius, 10) || 0,
        iw: window.innerWidth,
        ih: window.innerHeight,
        navHidden: nav ? nav.hidden : null,
        navVisible: !!(nr && nr.width > 0 && nr.height > 0),
        padBottom: parseInt(getComputedStyle(document.body).paddingBottom, 10) || 0,
        scrollY: Math.round(window.scrollY),
        btnAnim: getComputedStyle(btn).animationName
      };
    });

    const g1 = await geo();
    /* 桌面（≥900px）是右下角胶囊，手机是底部通栏。两种形态要守的东西不一样，
       所以先判形态再分别断言——不是放宽标准，是前提变了：
       通栏浮条会盖住页面最后一行，必须补 96px；胶囊只占右下角一角，
       padding-bottom 补 96 反而是无谓的空白。 */
    /* 按视口宽度判形态，不按浮条自身宽度反推。
       用 w < iw*0.5 反推的话，一旦布局被改坏（浮条又横跨整屏），它会以为
       「这是手机形态」然后去查手机那几条，真正的错（横跨正文）反而没人报。 */
    const isPill = g1.iw >= 900;
    chk('浮条是 fixed，不随页面滚走', g1.pos === 'fixed', g1.pos);
    chk('浮条落在视口底部', g1.bottom <= g1.ih && g1.bottom >= g1.ih - 60,
      JSON.stringify({ bottom: g1.bottom, ih: g1.ih }));
    chk('浮条没横向超出', g1.w <= g1.iw - 20, g1.w + '/' + g1.iw);
    chk('浮条盖在内容之上', g1.z >= 50, g1.z);
    chk('导航里有第二个入口', g1.navHidden === false && g1.navVisible === true,
      JSON.stringify({ hidden: g1.navHidden, visible: g1.navVisible }));
    if (isPill) {
      /* 桌面：收在右下角，两端是真半圆（border-radius ≥ 高度一半），
         不横跨正文——横条会压住 CAPABILITIES 那一段左列文字。 */
      chk('桌面胶囊收在右下角', g1.gapRight <= 40 && g1.bottom <= g1.ih, JSON.stringify({ gapRight: g1.gapRight }));
      chk('桌面胶囊两端是半圆（不是圆角卡片）', g1.radius >= g1.h / 2, g1.radius + '/' + g1.h);
      chk('桌面胶囊不横跨正文', g1.w < g1.iw * 0.5, g1.w + '/' + g1.iw);
    } else {
      chk('手机通栏给底部补了留白（不被浮条盖住）', g1.padBottom >= 80, g1.padBottom);
    }

    /* 滚到页面中下部：浮条必须还在视野里，否则等于没改 */
    await p.evaluate(() => window.scrollTo(0, Math.round(document.body.scrollHeight * 0.6)));
    await new Promise((r) => setTimeout(r, 400));
    const g2 = await geo();
    chk('滚下去之后浮条仍在视口底部',
      g2.scrollY > 400 && g2.bottom <= g2.ih && g2.bottom >= g2.ih - 60,
      JSON.stringify({ scrollY: g2.scrollY, bottom: g2.bottom, ih: g2.ih }));

    /* 说明面板必须往「上」展开：浮条贴着底边，往下会直接掉出屏幕 */
    await p.click('#installBtn');
    await new Promise((r) => setTimeout(r, 320));
    const geo2 = await p.evaluate(() => {
      const b = document.getElementById('installBar').getBoundingClientRect();
      const h = document.getElementById('installHint').getBoundingClientRect();
      return {
        barTop: Math.round(b.top),
        hintTop: Math.round(h.top),
        hintBottom: Math.round(h.bottom),
        ih: window.innerHeight
      };
    });
    chk('说明面板展开在浮条上方', geo2.hintBottom <= geo2.barTop + 1, JSON.stringify(geo2));
    chk('说明面板整体没有掉出屏幕', geo2.hintTop >= 0 && geo2.hintBottom <= geo2.ih, JSON.stringify(geo2));

    /* 关掉之后两处必须同时消失，不能一处没了另一处还挂着 */
    await p.click('#installClose');
    await new Promise((r) => setTimeout(r, 250));
    const g3 = await geo();
    chk('关掉后浮条与导航入口同时消失',
      g3.navHidden === true && g3.navVisible === false && g3.padBottom < 80,
      JSON.stringify({ hidden: g3.navHidden, visible: g3.navVisible, pad: g3.padBottom }));

    await p.close();

    /* 手机形态单独复测一遍。上面整段是 1440 视口，走的是胶囊分支；
       通栏那套（底部通栏、按钮整行、给页面补 148px）在手机媒体查询里，
       不在这里量就等于没人守了——以后谁把断点写错，也没人会发现。 */
    const ctxM = await browser.createBrowserContext();
    const mp = await ctxM.newPage();
    await mp.setCacheEnabled(false);
    await mp.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await mp.goto(BASE + '/index.html', { waitUntil: 'networkidle2', timeout: 60000 });
    await new Promise((r) => setTimeout(r, 1900));
    const mg = await mp.evaluate(() => {
      const b = document.getElementById('installBar');
      const btn = document.getElementById('installBtn');
      const r = b.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      return {
        hidden: b.hidden,
        w: Math.round(r.width),
        radius: parseInt(getComputedStyle(b).borderTopLeftRadius, 10) || 0,
        h: Math.round(r.height),
        btnW: Math.round(br.width),
        iw: window.innerWidth,
        padBottom: parseInt(getComputedStyle(document.body).paddingBottom, 10) || 0
      };
    });
    chk('手机：浮条仍在（没被桌面规则挤没）', mg.hidden === false, JSON.stringify(mg));
    chk('手机：仍是通栏，不是胶囊', mg.w >= mg.iw - 30 && mg.radius < mg.h / 2, mg.w + '/' + mg.iw + ' r=' + mg.radius);
    chk('手机：安装按钮整行', mg.btnW >= mg.w - 60, mg.btnW + '/' + mg.w);
    chk('手机：底部补了留白（不被浮条盖住）', mg.padBottom >= 80, mg.padBottom);
    await mp.close();
    await ctxM.close();

    /* 减弱动效：可以不动，但必须还在——有些人靠「安静」才敢用。
       必须开一个新的 browser context：上一段刚点过关闭，localStorage 里
       留着一笔「30 天内别再提示」，同一个 profile 打开只会是 hidden，
       那不是样式的问题，是测试自己污染了自己。 */
    const ctx = await browser.createBrowserContext();
    const rp = await ctx.newPage();
    await rp.setCacheEnabled(false);
    await rp.setViewport({ width: 1440, height: 900 });
    await rp.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await rp.goto(BASE + '/index.html', { waitUntil: 'networkidle2', timeout: 60000 });
    await new Promise((r) => setTimeout(r, 1900));
    const ra = await rp.evaluate(() => {
      const b = document.getElementById('installBar');
      return { hidden: b.hidden, anim: getComputedStyle(b).animationName };
    });
    chk('减弱动效下浮条照样出现', ra.hidden === false, JSON.stringify(ra));
    chk('减弱动效下不播动画', ra.anim === 'none', ra.anim);
    await rp.close();
    await ctx.close();
  }

  await browser.close();
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();

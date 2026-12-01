/* PWA 专项测试：可安装性、Service Worker 行为、离线兜底、多屏布局
 * 用独立 profile，不碰已有登录态，测完自动注销 SW 清缓存。
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const ROOT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';

let pass = 0, fail = 0;
function chk(name, ok, info) {
  if (ok) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  →  ' + info : '')); }
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile-pwa',
    args: ['--no-sandbox'],
    protocolTimeout: 200000
  });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text().slice(0, 120)); });

  /* ============ A. 文件就位 ============ */
  console.log('\nA. 必需文件');
  const files = ['manifest.json', 'sw.js', 'js/pwa.js',
    'icons/icon-192.png', 'icons/icon-512.png',
    'icons/icon-maskable-192.png', 'icons/icon-maskable-512.png',
    'icons/apple-touch-icon-180.png'];
  files.forEach((f) => chk(f + ' 存在', fs.existsSync(ROOT + '/' + f)));

  /* ============ B. 首页加载 ============ */
  console.log('\nB. 首页加载与接线');
  await page.goto(BASE + '/index.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 2500));

  const head = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    return {
      manifest: (q('link[rel=manifest]') || {}).href || '',
      theme: (q('meta[name=theme-color]') || {}).content || '',
      apple: (q('link[rel=apple-touch-icon]') || {}).href || '',
      appleCap: (q('meta[name=apple-mobile-web-app-capable]') || {}).content || '',
      pwaLoaded: typeof navigator.serviceWorker !== 'undefined'
    };
  });
  chk('manifest 已挂载', /manifest\.json(\?|$)/.test(head.manifest), head.manifest);
  chk('theme-color 是品牌蓝', head.theme === '#1b4dff', head.theme);
  chk('apple-touch-icon 已挂载', /apple-touch-icon-180\.png(\?|$)/.test(head.apple), head.apple);
  chk('iOS 独立窗口标记', head.appleCap === 'yes', head.appleCap);

  /* ============ C. manifest 内容 ============ */
  console.log('\nC. manifest 内容');
  const man = await page.evaluate(async () => {
    const r = await fetch('manifest.json', { cache: 'no-store' });
    return r.ok ? await r.json() : null;
  });
  chk('manifest 能取到且是合法 JSON', !!man);
  if (man) {
    chk('name / short_name 都不为空', !!man.name && !!man.short_name, man.short_name);
    chk('display 是 standalone', man.display === 'standalone', man.display);
    chk('scope 与 start_url 同源同路径', man.scope === './' && man.start_url.indexOf('./app.html') === 0,
      man.scope + ' | ' + man.start_url);
    chk('start_url 带分享码（否则装完打不开）', /sharecode=/.test(man.start_url), man.start_url);
    const sizes = man.icons.map((i) => i.sizes);
    chk('有 192 与 512 两种尺寸', sizes.indexOf('192x192') >= 0 && sizes.indexOf('512x512') >= 0, sizes.join(','));
    chk('有 maskable 图标', man.icons.some((i) => i.purpose === 'maskable'));
  }

  /* ============ D. 图标真的能解码 ============ */
  console.log('\nD. 图标可解码');
  const iconOk = await page.evaluate(async () => {
    const list = ['icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon-180.png'];
    const out = [];
    for (const src of list) {
      out.push(await new Promise((res) => {
        const im = new Image();
        im.onload = () => res({ src, w: im.naturalWidth, h: im.naturalHeight });
        im.onerror = () => res({ src, w: 0, h: 0 });
        im.src = src;
      }));
    }
    return out;
  });
  iconOk.forEach((i) => chk(i.src + ' 尺寸正确 ' + i.w + 'x' + i.h,
    i.w === i.h && i.w >= 180, i.w + 'x' + i.h));

  /* ============ E. Service Worker 生命周期 ============ */
  console.log('\nE. Service Worker');
  let reg = null;
  try {
    await page.waitForFunction(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const r = await navigator.serviceWorker.getRegistration();
      return !!(r && r.active);
    }, { timeout: 20000 });
    reg = await page.evaluate(async () => {
      const r = await navigator.serviceWorker.getRegistration();
      return r ? { scope: r.scope, state: r.active && r.active.state } : null;
    });
  } catch (e) { reg = null; }
  chk('SW 已注册并激活', !!reg && reg.state === 'activated', JSON.stringify(reg));
  if (reg) chk('SW 作用域覆盖整站', reg.scope === BASE + '/', reg.scope);

  await page.reload({ waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 1200));
  const ctrl = await page.evaluate(() => !!navigator.serviceWorker.controller);
  chk('刷新后 SW 已接管页面', ctrl);

  /* ============ F. 红线：绝不拦截云接口 ============ */
  console.log('\nF. 云服务请求不被拦截');
  const cloudProbe = await page.evaluate(async () => {
    /* /.cloud 不在 SW 白名单里，应直连网络；若被 SW 接管会返回我们自造的 504 空响应 */
    try {
      const r = await fetch('/.cloud/__probe_should_not_be_cached__', { cache: 'no-store' });
      return { reached: true, status: r.status, len: (await r.text()).length };
    } catch (e) {
      return { reached: true, status: 'network-error', msg: String(e.message).slice(0, 60) };
    }
  });
  chk('云路径没有被 SW 换成 504', !(cloudProbe.status === 504 && cloudProbe.len === 0),
    JSON.stringify(cloudProbe));

  const cachedCloud = await page.evaluate(async () => {
    const keys = await caches.keys();
    let hit = 0;
    for (const k of keys) {
      const c = await caches.open(k);
      const reqs = await c.keys();
      hit += reqs.filter((r) => r.url.indexOf('/.cloud') >= 0).length;
    }
    return hit;
  });
  chk('缓存里没有任何 .cloud 记录', cachedCloud === 0, '命中 ' + cachedCloud + ' 条');

  /* ============ G. 离线兜底 ============ */
  console.log('\nG. 离线能打开外壳');
  await page.setOfflineMode(true);
  let offlineOk = false, offlineTitle = '';
  try {
    await page.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 15000 });
    offlineTitle = await page.title();
    offlineOk = offlineTitle.length > 0;
  } catch (e) {
    offlineOk = false;
  }
  chk('断网后 app.html 仍能渲染出页面（不是空白）', offlineOk, offlineTitle);
  await page.setOfflineMode(false);

  /* ============ H. 安装入口不该乱冒 ============ */
  console.log('\nH. 安装入口');
  /* 先记录浏览器有没有真的发安装事件——发了就说明它认定可安装 */
  await page.evaluateOnNewDocument(() => {
    window.__bip = false;
    window.addEventListener('beforeinstallprompt', () => { window.__bip = true; }, true);
  });
  await page.goto(BASE + '/index.html', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 1800));
  const barState = await page.evaluate(() => {
    const b = document.getElementById('installBar');
    const btn = document.getElementById('installBtn');
    if (!b) return 'missing';
    return { bip: !!window.__bip, hidden: b.hidden, text: btn ? btn.textContent : '' };
  });
  chk('installBar 存在', barState !== 'missing');
  if (barState !== 'missing') {
    chk('浏览器认定可安装（beforeinstallprompt 已触发）', barState.bip === true,
      'bip=' + barState.bip);
    chk('可安装时入口显示 / 不可安装时隐藏，二者一致',
      barState.bip ? barState.hidden === false : barState.hidden === true,
      'bip=' + barState.bip + ' hidden=' + barState.hidden);
    chk('走安装流程时按钮写「安装」', !barState.bip || barState.text === '安装', barState.text);
  }

  /* 手动触发安装流程，验证点了不炸 */
  const fakeFlow = await page.evaluate(() => {
    const b = document.getElementById('installBar');
    const btn = document.getElementById('installBtn');
    if (!b || !btn) return 'no-el';
    b.hidden = false;
    btn.click();
    return 'clicked';
  });
  chk('在没有安装事件时点击不报错', fakeFlow === 'clicked', fakeFlow);

  /* ============ I. 多屏布局 ============ */
  console.log('\nI. 多屏不溢出');
  for (const w of [320, 375, 414, 768, 1280]) {
    await page.setViewport({ width: w, height: 800, deviceScaleFactor: 1 });
    await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
    await new Promise((r) => setTimeout(r, 500));
    const m = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
      /* 强行把安装条亮出来，看它自己会不会撑破 */
      barW: (() => {
        const b = document.getElementById('installBar');
        if (!b) return 0;
        b.hidden = false;
        return b.getBoundingClientRect().width;
      })()
    }));
    chk(w + 'px 无横向溢出', m.sw <= m.iw + 1, m.sw + '>' + m.iw);
    chk(w + 'px 安装条不超屏', m.barW <= m.iw, Math.round(m.barW));
  }

  /* ============ J. 零报错 ============ */
  console.log('\nJ. 报错');
  const realErrors = errors.filter((e) =>
    !/favicon|manifest|sw\.js/i.test(e) &&
    !/Failed to load resource.*404/i.test(e)
  );
  chk('全程无 JS 报错', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));

  /* ============ 清场 ============ */
  await page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    if (r) await r.unregister();
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  });
  await browser.close();

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();

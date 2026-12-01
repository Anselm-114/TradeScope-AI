/* 线上环境验收：真实 HTTPS + 分享码 + CloudStudio 网关下的可安装性 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const SITE = 'https://tradescope-ai.app.workbuddy.host';
const CODE = 'PF545XQTIW';
const ENTRY = SITE + '/?sharecode=' + CODE;

let pass = 0, fail = 0;
function chk(n, ok, info) {
  if (ok) { pass++; console.log('  ✓ ' + n); }
  else { fail++; console.log('  ✗ ' + n + (info !== undefined ? '  →  ' + info : '')); }
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile-live',
    args: ['--no-sandbox'], protocolTimeout: 200000
  });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 140)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('C:' + m.text().slice(0, 120)); });

  /* 记录浏览器是否认定可安装 */
  await page.evaluateOnNewDocument(() => {
    window.__bip = false;
    window.addEventListener('beforeinstallprompt', () => { window.__bip = true; }, true);
  });

  console.log('\n1. 线上首页');
  const res = await page.goto(ENTRY, { waitUntil: 'networkidle2', timeout: 60000 });
  chk("首页可访问（200 或 304 缓存协商）", res && (res.status() === 200 || res.status() === 304), res && res.status());
  await new Promise((r) => setTimeout(r, 2500));

  const head = await page.evaluate(() => ({
    manifest: (document.querySelector('link[rel=manifest]') || {}).href || '',
    theme: (document.querySelector('meta[name=theme-color]') || {}).content || '',
    apple: (document.querySelector('link[rel=apple-touch-icon]') || {}).href || ''
  }));
  chk("manifest 链接正确", /\/manifest\.json(\?|$)/.test(head.manifest), head.manifest);
  chk('theme-color 正确', head.theme === '#1b4dff', head.theme);
  chk("apple-touch-icon 正确", /apple-touch-icon-180\.png(\?|$)/.test(head.apple), head.apple);

  console.log('\n2. manifest 内容');
  const man = await page.evaluate(async () => {
    const r = await fetch('manifest.json');
    if (!r.ok) return { err: r.status };
    return await r.json();
  });
  chk('线上 manifest 可取且合法', !!man && !man.err, JSON.stringify(man && man.err));
  if (man && !man.err) {
    chk('start_url 指向工作台并带分享码',
      /app\.html.*sharecode=/.test(man.start_url), man.start_url);
    chk('display 是 standalone', man.display === 'standalone', man.display);
  }

  console.log('\n3. 图标真的加载成功');
  const icons = await page.evaluate(async () => {
    const out = [];
    for (const s of ['icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon-180.png']) {
      out.push(await new Promise((r) => {
        const im = new Image();
        im.onload = () => r({ s, w: im.naturalWidth });
        im.onerror = () => r({ s, w: 0 });
        im.src = s;
      }));
    }
    return out;
  });
  icons.forEach((i) => chk(i.s + ' 可解码 ' + i.w + 'px', i.w > 0, i.w));

  console.log('\n4. Service Worker（HTTPS 下）');
  let reg = null;
  try {
    await page.waitForFunction(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const r = await navigator.serviceWorker.getRegistration();
      return !!(r && r.active);
    }, { timeout: 25000 });
    reg = await page.evaluate(async () => {
      const r = await navigator.serviceWorker.getRegistration();
      return r ? { scope: r.scope, state: r.active && r.active.state } : null;
    });
  } catch (e) { reg = null; }
  chk('SW 已激活', !!reg && reg.state === 'activated', JSON.stringify(reg));

  console.log('\n5. 浏览器是否认为可安装');
  const bip = await page.evaluate(() => !!window.__bip);
  chk('beforeinstallprompt 已触发（判定可安装）', bip === true, String(bip));
  const barShown = await page.evaluate(() => {
    const b = document.getElementById('installBar');
    return b ? !b.hidden : 'missing';
  });
  chk('安装入口已显示', barShown === true, String(barShown));

  console.log('\n6. 首页 → 工作台（分享码靠 cookie 延续）');
  const nav = await page.evaluate(async () => {
    const r = await fetch('app.html', { cache: 'no-store' });
    return { status: r.status, ok: r.ok };
  });
  chk('不带码请求 app.html 也能通（cookie 生效）', nav.ok, JSON.stringify(nav));

  await page.goto(SITE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 2000));
  const appOk = await page.evaluate(() => ({
    title: document.title,
    gate: !!document.getElementById('authGate'),
    body: document.body.innerText.length
  }));
  chk('工作台正常打开', appOk.gate && appOk.body > 100, JSON.stringify(appOk));

  console.log('\n7. 报错');
  const real = errs.filter((e) => !/favicon|404|manifest/i.test(e));
  chk('线上无 JS 报错', real.length === 0, real.slice(0, 3).join(' | '));

  await page.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    if (r) await r.unregister();
    (await caches.keys()).forEach((k) => caches.delete(k));
  });
  await browser.close();
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();

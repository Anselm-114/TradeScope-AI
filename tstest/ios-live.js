/* 线上验收：iOS 装完之后的各种绝境，看能不能自己活过来 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ORIGIN = 'https://tradescope-ai.app.workbuddy.host';
const ROOT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';
const CODE = (fs.readFileSync(ROOT + '/js/config.js', 'utf8').match(/var CODE = '([^']+)'/) || [])[1];

let pass = 0, fail = 0; const fails = [];
function chk(n, c, e) { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; fails.push(n + (e ? ' [' + e + ']' : '')); console.log('  ✗ ' + n + (e ? '  ' + e : '')); } }

async function clearCookies(page) {
  const cdp = await page.target().createCDPSession();
  await cdp.send('Network.clearBrowserCookies');
  await cdp.detach();
}

(async () => {
  console.log('分享码:', CODE);
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox'], protocolTimeout: 240000 });

  /* ---------- A. 正常安装路径 ---------- */
  console.log('\nA. 带码打开（正常安装路径）');
  const ctxA = await browser.createBrowserContext();
  const pA = await ctxA.newPage();
  const badA = [];
  pA.on('response', r => { if (r.status() >= 400) badA.push(r.status() + ' ' + new URL(r.url()).pathname); });
  await pA.goto(ORIGIN + '/app.html?sharecode=' + CODE, { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 5000));

  const swA = await pA.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    return { active: !!(r && r.active), script: r && r.active ? r.active.scriptURL : '' };
  });
  chk('SW 激活', swA.active === true, JSON.stringify(swA));
  chk('SW 脚本地址带分享码', swA.script.indexOf('sharecode=' + CODE) >= 0, swA.script);

  const cacheA = await pA.evaluate(async () => {
    const names = await caches.keys(); const items = []; const bad = [];
    for (const n of names) { const c = await caches.open(n);
      for (const req of await c.keys()) { const u = new URL(req.url);
        items.push(u.pathname); if (u.search) bad.push(u.pathname + u.search); } }
    return { items, bad, buckets: names };
  });
  chk('缓存桶已建（v2）', cacheA.buckets.some(b => b.indexOf('v2') >= 0), cacheA.buckets.join(','));
  chk('关键文件全部落地', ['/app.html', '/js/config.js', '/js/app.js', '/manifest.json'].every(x => cacheA.items.includes(x)),
    '共 ' + cacheA.items.length + ' 条');
  chk('缓存键无 query', cacheA.bad.length === 0, cacheA.bad.join(','));
  chk('打开过程无 4xx', badA.length === 0, badA.join(' | '));

  /* ---------- B. 最要命的场景：主屏图标指向无码地址，且 cookie 没了 ---------- */
  console.log('\nB. 主屏图标指向无码地址 + cookie 丢失（这就是「装完打不开」）');
  await clearCookies(pA);
  await pA.goto(ORIGIN + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 4500));
  const healB = await pA.evaluate(() => ({
    href: location.href,
    code: new URL(location.href).searchParams.get('sharecode'),
    hasGate: !!document.getElementById('authGate'),
    title: document.title,
    text: (document.body.innerText || '').slice(0, 90).replace(/\s+/g, ' ')
  }));
  chk('自动补回分享码', healB.code === CODE, healB.href);
  chk('应用真正打开（不是失效页）', healB.hasGate === true, healB.title + ' | ' + healB.text);
  chk('不再停在「链接不完整」', healB.text.indexOf('链接不完整') < 0, healB.text.slice(0, 40));

  /* ---------- C. 图标指向错误码 ---------- */
  console.log('\nC. 主屏图标指向一个错的分享码');
  await clearCookies(pA);
  await pA.goto(ORIGIN + '/app.html?sharecode=WRONGCODE', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 4500));
  const healC = await pA.evaluate(() => ({
    code: new URL(location.href).searchParams.get('sharecode'),
    hasGate: !!document.getElementById('authGate'),
    text: (document.body.innerText || '').slice(0, 90).replace(/\s+/g, ' ')
  }));
  chk('错码也能被纠正回正确码', healC.code === CODE, String(healC.code));
  chk('错码场景应用仍能打开', healC.hasGate === true, healC.text.slice(0, 40));
  await ctxA.close();

  /* ---------- D. 从来没装过 + 无码：平台 403，这里只记录事实 ---------- */
  console.log('\nD. 全新设备直接访问无码地址（没有 SW，无法自救）');
  const ctxD = await browser.createBrowserContext();
  const pD = await ctxD.newPage();
  await pD.goto(ORIGIN + '/app.html', { waitUntil: 'networkidle2', timeout: 45000 }).catch(() => {});
  await new Promise(r => setTimeout(r, 1500));
  const d = await pD.evaluate(() => ({ title: document.title, code: new URL(location.href).searchParams.get('sharecode') }));
  console.log('  现状：标题「' + d.title + '」，URL 里的码 = ' + d.code);
  /* 这一条断言的是「已知限制」，不是「功能正常」。
     403 由网关在返回 HTML 之前发出，客户端 JS 没有执行机会——所以 config.js 补码、
     SW 自愈，在这里都使不上劲。真正的防线是：装过之后靠 SW 自救（B、C 已验），
     以及从源头保证地址永远带码（A 组已验）。不要以为这里也能修，修不了。 */
  chk('（已知限制）没装过的设备访问无码地址，网关先拦，客户端无法补救',
    d.code === null && d.title.indexOf('链接不完整') >= 0, d.title + ' / ' + d.code);
  await ctxD.close();

  /* ---------- E. 线上四份文件的分享码一致 ---------- */
  console.log('\nE. 线上发布出去的版本确实是最新的');
  const man = await (await fetch(ORIGIN + '/manifest.json?sharecode=' + CODE)).text();
  const appHtml = await (await fetch(ORIGIN + '/app.html?sharecode=' + CODE)).text();
  const idxHtml = await (await fetch(ORIGIN + '/?sharecode=' + CODE)).text();
  const sw = await (await fetch(ORIGIN + '/sw.js?sharecode=' + CODE)).text();
  const manCodes = Array.from(new Set((man.match(/sharecode=[A-Za-z0-9_-]+/g) || [])));
  chk('manifest 里的码全部是 ' + CODE, manCodes.length > 0 && manCodes.every(x => x === 'sharecode=' + CODE), manCodes.join(','));
  chk('app.html 引用了 config.js', appHtml.indexOf('js/config.js') >= 0);
  chk('index.html 引用了 config.js', idxHtml.indexOf('js/config.js') >= 0);
  chk('sw.js 版本已升到 v2', /VERSION = 'v2'/.test(sw), (sw.match(/VERSION = '[^']+'/) || [])[0]);
  chk('sw.js 从自身脚本地址读码（不再 importScripts）',
    sw.indexOf("new URL(self.location.href).searchParams.get('sharecode')") >= 0);

  await browser.close();

  /* ---------- F. 浏览器是否仍判定可安装 ---------- */
  console.log('\nF. 浏览器是否仍判定可安装');
  const b2 = await puppeteer.launch({ executablePath: EDGE, headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile-iolive', args: ['--no-sandbox'], protocolTimeout: 240000 });
  const pF = await b2.newPage();
  let bip = false;
  await pF.evaluateOnNewDocument(() => {
    window.__bip = false;
    window.addEventListener('beforeinstallprompt', () => { window.__bip = true; });
  });
  await pF.goto(ORIGIN + '/?sharecode=' + CODE, { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 6000));
  bip = await pF.evaluate(() => window.__bip === true);
  const manLink = await pF.evaluate(() => {
    const l = document.querySelector('link[rel="manifest"]');
    return l ? l.getAttribute('href') : '';
  });
  chk('manifest 链接带码（否则 Chrome 取不到就判定不可安装）', /sharecode=/.test(manLink), manLink);
  chk('触发 beforeinstallprompt（浏览器认定可安装）', bip === true, String(bip));
  await b2.close();

  console.log('\n================================');
  console.log('通过 ' + pass + ' / ' + (pass + fail) + (fail ? '，失败 ' + fail : '，全部通过'));
  if (fail) { console.log('\n失败项：'); fails.forEach(f => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
})();

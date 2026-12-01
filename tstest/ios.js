/* iOS 专项测试
 *
 * 起因：iOS Safari 忽略 manifest 的 start_url，主屏图标保存的是用户点「添加到主屏幕」
 * 那一刻地址栏里的 URL。所以「地址栏永远带分享码」是 iOS 上唯一能活下去的条件。
 * 这套测试就是为了证明那条不变量成立，以及它被破坏时能自己恢复。
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const ROOT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';
const CODE = (fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8').match(/var CODE = '([^']+)'/) || [])[1];

let pass = 0, fail = 0;
const fails = [];
function chk(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; fails.push(name + (extra ? '  [' + extra + ']' : '')); console.log('  ✗ ' + name + (extra ? '  ' + extra : '')); }
}

function launch() {
  return puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox', '--disable-features=Translate'],
    protocolTimeout: 200000
  });
}

const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

/* 打开一个页面，记录 document 被加载了几次（用来证明 replaceState 不触发刷新） */
async function open(browser, url, opts = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message).slice(0, 140)));
  await page.evaluateOnNewDocument(() => {
    try {
      const n = +(window.sessionStorage.getItem('__loads') || 0);
      window.sessionStorage.setItem('__loads', String(n + 1));
    } catch (e) {}
  });
  if (opts.ua) await page.setUserAgent(opts.ua);
  if (opts.vp) await page.setViewport(opts.vp);
  if (opts.clearStorage) {
    /* 只清第一次。每次导航都清会把刚存下的分享码自己擦掉，
       那样 B、C 两组测的就不是产品行为而是测试自己的手。 */
    await page.evaluateOnNewDocument(() => {
      try {
        if (!window.sessionStorage.getItem('__cleared')) {
          window.localStorage.clear();
          window.sessionStorage.setItem('__cleared', '1');
        }
      } catch (e) {}
    });
  }
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, opts.wait || 900));
  page._errs = errs;
  page._ctx = ctx;
  return page;
}

async function state(page) {
  return page.evaluate(() => {
    let loads = 0;
    try { loads = +(sessionStorage.getItem('__loads') || 0); } catch (e) {}
    const u = new URL(location.href);
    let stored = '';
    try { stored = localStorage.getItem('ts.sharecode') || ''; } catch (e) {}
    return {
      href: location.href,
      path: u.pathname,
      search: u.search,
      hash: u.hash,
      code: u.searchParams.get('sharecode'),
      loads,
      stored,
      histLen: history.length,
      tsCode: window.TS_SHARECODE || '',
      title: document.title,
      hasGate: !!document.getElementById('authGate')
    };
  });
}

(async () => {
  console.log('分享码（读自 js/config.js）:', CODE);
  const browser = await launch();

  /* ================= A. 地址自愈 ================= */
  console.log('\nA. 地址栏自动补码（iOS 上主屏图标保存的就是这个地址）');
  {
    const p = await open(browser, BASE + '/app.html', { clearStorage: true });
    const s = await state(p);
    chk('无码进入 app.html 后，URL 被补上分享码', s.code === CODE, JSON.stringify(s.search));
    chk('页面只加载了一次（replaceState 不触发刷新）', s.loads === 1, 'loads=' + s.loads);
    chk('hash 没被吃掉', await (async () => {
      const p2 = await open(browser, BASE + '/app.html#history', { clearStorage: true });
      const s2 = await state(p2);
      await p2._ctx.close();
      return s2.hash === '#history' && s2.code === CODE;
    })());
    chk('首页也会补码', await (async () => {
      const p3 = await open(browser, BASE + '/', { clearStorage: true });
      const s3 = await state(p3);
      await p3._ctx.close();
      return s3.code === CODE && s3.path === '/';
    })());
    chk('TS_SHARECODE 全局常量已注入', s.tsCode === CODE, s.tsCode);
    chk('页面没有 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p._ctx.close();
  }

  console.log('\nB. 已有的码不被覆盖，并且会被记住');
  {
    const p = await open(browser, BASE + '/app.html?sharecode=CUSTOM7X', { clearStorage: true });
    const s1 = await state(p);
    chk('URL 里已有的码保持原样', s1.code === 'CUSTOM7X', String(s1.code));
    chk('该码被写进 localStorage', s1.stored === 'CUSTOM7X', s1.stored);

    /* 同一 context 内再访问无码地址——应该沿用记住的那个码，而不是回落到内置码 */
    await p.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
    await new Promise(r => setTimeout(r, 800));
    const s2 = await state(p);
    chk('之后无码进入时沿用上次记住的码', s2.code === 'CUSTOM7X', String(s2.code));
    await p._ctx.close();
  }

  console.log('\nC. 换码场景：URL 里的新码会覆盖记住的旧码');
  {
    const p = await open(browser, BASE + '/app.html?sharecode=OLDCODE1', { clearStorage: true });
    await p.goto(BASE + '/app.html?sharecode=NEWCODE2', { waitUntil: 'networkidle2', timeout: 60000 });
    await new Promise(r => setTimeout(r, 700));
    const s = await state(p);
    chk('localStorage 更新为最新码', s.stored === 'NEWCODE2', s.stored);
    await p.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
    await new Promise(r => setTimeout(r, 700));
    const s2 = await state(p);
    chk('再用无码地址进入时补的是最新码', s2.code === 'NEWCODE2', String(s2.code));
    await p._ctx.close();
  }

  /* ================= D. Service Worker ================= */
  console.log('\nD. Service Worker：注册必须带码、预缓存必须真的落地');
  {
    const p = await open(browser, BASE + '/app.html', { clearStorage: true, wait: 4000 });
    const sw = await p.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      return {
        has: !!reg,
        active: !!(reg && reg.active),
        script: reg && reg.active ? reg.active.scriptURL : '',
        scope: reg ? reg.scope : ''
      };
    });
    chk('SW 已激活', sw.active === true, JSON.stringify(sw));
    chk('注册地址带上分享码', sw.script.indexOf('sharecode=' + CODE) >= 0, sw.script);
    chk('scope 覆盖整站', /\/$/.test(sw.scope), sw.scope);

    const cache = await p.evaluate(async () => {
      const names = await caches.keys();
      const out = { buckets: names, items: [], badKeys: [] };
      for (const n of names) {
        const c = await caches.open(n);
        for (const req of await c.keys()) {
          const u = new URL(req.url);
          out.items.push(u.pathname);
          if (u.search) out.badKeys.push(u.pathname + u.search);
        }
      }
      return out;
    });
    const need = ['/index.html', '/app.html', '/js/config.js', '/js/app.js', '/js/cloud.js',
      '/js/pwa.js', '/css/app.css', '/vendor/workbuddy-cloud-sdk.js', '/manifest.json'];
    const missing = need.filter(x => cache.items.indexOf(x) < 0);
    chk('关键文件全部进缓存', missing.length === 0, '缺: ' + missing.join(','));
    chk('缓存键不含 query（离线才能按路径命中）', cache.badKeys.length === 0, cache.badKeys.join(','));
    chk('缓存条目数不少于 18', cache.items.length >= 18, String(cache.items.length));
    await p._ctx.close();
  }

  console.log('\nE. 断网时外壳仍然能打开（这是装成 App 之后最容易被投诉的场景）');
  {
    const p = await open(browser, BASE + '/app.html', { clearStorage: true, wait: 4000 });
    await p.setOfflineMode(true);
    let ok = false, title = '', text = '';
    try {
      await p.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
      await new Promise(r => setTimeout(r, 1200));
      const info = await p.evaluate(() => ({
        title: document.title,
        hasGate: !!document.getElementById('authGate'),
        text: (document.body.innerText || '').slice(0, 120).replace(/\s+/g, ' ')
      }));
      title = info.title;
      ok = info.hasGate || info.title.indexOf('工作台') >= 0;
      text = info.text;
    } catch (e) { text = 'reload 异常: ' + e.message.slice(0, 60); }
    chk('断网后点开仍是应用外壳，不是浏览器错误页', ok, title + ' | ' + text);
    await p.setOfflineMode(false);
    await p._ctx.close();
  }

  /* ================= F. 独立模式 / 安装条 ================= */
  console.log('\nF. 装到主屏之后（独立窗口模式）');
  {
    /* 工作台刻意不放安装条：那里是干活的地方，一条横条会挡住操作。
       这条断言是在守那个设计决定，防止以后有人顺手加上去。 */
    const pApp = await open(browser, BASE + '/app.html', { clearStorage: true, wait: 900 });
    const appBar = await pApp.evaluate(() => !!document.getElementById('installBar'));
    chk('工作台不放安装条（不挡操作）', appBar === false, String(appBar));
    await pApp._ctx.close();

    /* 首页在独立模式下不该再催安装 */
    const ctx = await browser.createBrowserContext();
    const p2 = await ctx.newPage();
    const errs = [];
    p2.on('pageerror', e => errs.push(String(e.message).slice(0, 120)));
    await p2.evaluateOnNewDocument(() => {
      try { localStorage.clear(); } catch (e) {}
      /* 覆盖 matchMedia 的 display-mode 查询，模拟从主屏启动 */
      const orig = window.matchMedia.bind(window);
      window.matchMedia = function (q) {
        if (typeof q === 'string' && q.indexOf('display-mode: standalone') >= 0) {
          return { matches: true, media: q, addListener() {}, removeListener() {},
            addEventListener() {}, removeEventListener() {}, onchange: null, dispatchEvent() { return false; } };
        }
        return orig(q);
      };
      try { Object.defineProperty(window.navigator, 'standalone', { value: true, configurable: true }); } catch (e) {}
    });
    await p2.setUserAgent(IOS_UA);
    await p2.setViewport({ width: 390, height: 844 });
    await p2.goto(BASE + '/', { waitUntil: 'networkidle2', timeout: 60000 });
    await new Promise(r => setTimeout(r, 2200));
    const standaloneState = await p2.evaluate(() => {
      const b = document.getElementById('installBar');
      return { hidden: b ? b.hidden : null, exists: !!b };
    });
    chk('独立窗口里首页不再显示安装条',
      standaloneState.exists === true && standaloneState.hidden === true, JSON.stringify(standaloneState));
    chk('独立模式页面无 JS 报错', errs.length === 0, errs.join(' | '));
    await ctx.close();
  }

  /* ================= G. 布局：多档宽度不能溢出 ================= */
  console.log('\nG. 五档宽度不横向溢出');
  for (const w of [320, 375, 390, 768, 1280]) {
    const p = await open(browser, BASE + '/app.html', { vp: { width: w, height: 800 }, clearStorage: true, wait: 700 });
    const of = await p.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth
    }));
    chk(w + 'px 无横向溢出', of.sw <= of.cw + 1, of.sw + ' > ' + of.cw);
    await p._ctx.close();
  }

  /* ================= H. 首页也要能装 ================= */
  console.log('\nH. 首页（landing）同样要能装、能保住码');
  {
    const p = await open(browser, BASE + '/', { ua: IOS_UA, vp: { width: 390, height: 844 }, clearStorage: true, wait: 1600 });
    const s = await state(p);
    chk('首页 URL 带码', s.code === CODE, s.search);
    const bar = await p.evaluate(() => {
      const b = document.getElementById('installBar');
      return b ? !b.hidden : null;
    });
    chk('首页显示 iOS 安装引导', bar === true, String(bar));
    /* 点开说明，检查文案里确实讲了失败恢复 */
    const text = await p.evaluate(() => {
      const btn = document.getElementById('installBtn');
      if (btn) btn.click();
      const h = document.getElementById('installHint');
      return h ? { hidden: h.hidden, text: h.innerText.replace(/\s+/g, ' ') } : null;
    });
    chk('引导文案展开后可见', text && text.hidden === false, JSON.stringify(text && text.hidden));
    chk('文案说明了打不开时怎么恢复', !!(text && text.text.indexOf('分享链接') >= 0), text && text.text.slice(0, 60));
    chk('首页无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p._ctx.close();
  }

  /* ================= I. 界面里的相对链接不会丢码 ================= */
  console.log('\nI. 站内跳转后仍带码（否则跳一次就回到 403 的可能）');
  {
    const p = await open(browser, BASE + '/', { clearStorage: true, wait: 700 });
    const links = await p.evaluate(() =>
      Array.from(document.querySelectorAll('a[href]')).map(a => a.getAttribute('href'))
        .filter(h => h && h.indexOf('app.html') >= 0)
    );
    chk('首页存在指向工作台的链接', links.length > 0, String(links.length));

    /* 点第一个工作台链接，确认落地的 URL 被补上码 */
    await p.evaluate(() => {
      const a = Array.from(document.querySelectorAll('a[href]')).find(x => (x.getAttribute('href') || '').indexOf('app.html') >= 0);
      if (a) a.click();
    });
    await new Promise(r => setTimeout(r, 1600));
    const s = await state(p);
    chk('跳转后 URL 仍有分享码', s.code === CODE, s.search);
    chk('跳转后仍是应用页面', s.hasGate === true, s.title);
    await p._ctx.close();
  }

  await browser.close();

  console.log('\n================================');
  console.log('通过 ' + pass + ' / ' + (pass + fail) + (fail ? '，失败 ' + fail : '，全部通过'));
  if (fail) { console.log('\n失败项：'); fails.forEach(f => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
})();

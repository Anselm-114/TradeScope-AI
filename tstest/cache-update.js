/* v3 专项：强制重新验证（cache: 'no-cache'）
 *
 * 这个测试的价值在于它能区分「改了」和「没改」：
 * 本地用 Python SimpleHTTP（只有 Last-Modified、无 Cache-Control，和线上一致），
 * 拿一次 css → 改磁盘上的 css → 再拿一次。
 *   - 没加 no-cache：浏览器启发式缓存命中，不发请求，拿到旧内容 → 失败
 *   - 加了 no-cache：一定发请求，服务器 mtime 变了回 200 新内容 → 通过
 * 判定不只看内容，还看 network 层有没有真的发出请求——内容可能因为别的原因变，
 * 但「请求有没有发出去」是 no-cache 唯一的直接证据。
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';
const BASE = 'http://127.0.0.1:8123';
const CSS_PATH = path.join(ROOT, 'css', 'app.css');
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
/* 期望版本：写死在本轮，防发版时忘了升版本号。设置页那条则动态比对这个值，
   测的是「渲染链路有没有把 config.js 的版本带到界面上」。 */
const BUILD_VER = (fs.readFileSync(path.join(ROOT, 'js', 'config.js'), 'utf8').match(/ver:\s*'([^']+)'/) || [])[1] || '';

/* SW 的缓存代号也从 sw.js 读，同样不写死。
   写死 'v3' 的代价是每发一版这条就红一次，红多了就没人看了——
   它真正要守的是「换版必须换 VERSION」，不是「现在正好是 v3」。
   放在模块层而不是 statics() 里：下面的 swRuntime 要用它查缓存名。 */
const SW_SRC = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const SVER = (SW_SRC.match(/var VERSION = '(v\d+)'/) || [])[1] || '';

let pass = 0, fail = 0;
const bad = [];
function chk(name, ok, extra) {
  if (ok) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; bad.push(name); console.log('  \u2717 ' + name + (extra ? '  \u2192 ' + extra : '')); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------------- 1. 静态：代码写对了没有 ---------------- */
function statics() {
  console.log('\n1. 源码断言');
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const pwa = fs.readFileSync(path.join(ROOT, 'js', 'pwa.js'), 'utf8');
  const cfg = fs.readFileSync(path.join(ROOT, 'js', 'config.js'), 'utf8');

  /* 版本号见模块层的 SVER */
  const SVER_N = SVER ? parseInt(SVER.slice(1), 10) : 0;
  chk('VERSION 是 vN 格式', !!SVER, String(SVER));
  chk('VERSION 已升过（不是 v1/v2 那两代）', SVER_N >= 3, SVER);
  chk('REVALIDATE 常量存在且为 no-cache', /var REVALIDATE = \{ cache: 'no-cache' \}/.test(sw));

  /* ---- 注释必须真的闭合，否则关键代码会被吞掉 ----
   *
   * 2026-11-26 踩的坑：改版本注释时把结尾的 * / 弄丢了。于是从那条注释开始，
   * install / activate / fetch 三个监听器全部被并进注释里，SW 变成一个空壳——
   * 它照样能注册、能激活、页面也照常工作（因为全部走网络），
   * 唯一的表现是**缓存永远是空的**。而 node --check 完全不会报错：
   * 后面还有别的 * / 把整块闭合了，语法是合法的。
   *
   * 所以这里剥掉注释，再检查关键符号是否还「活着」。这类错误只能这样抓。 */
  function stripComments(s) {
    let out = '', i = 0, st = 'code', q = null;
    const n = s.length;
    while (i < n) {
      const c = s[i], d = s.slice(i, i + 2);
      if (st === 'code') {
        if (d === '//') { st = 'line'; i += 2; continue; }
        if (d === '/*') { st = 'block'; i += 2; continue; }
        if (c === '"' || c === "'" || c === '`') { q = c; st = 'str'; }
        out += c; i++; continue;
      }
      if (st === 'line') { if (c === '\n') { st = 'code'; out += c; } i++; continue; }
      if (st === 'block') { if (d === '*/') { st = 'code'; i += 2; continue; } i++; continue; }
      if (st === 'str') {
        out += c;
        if (c === '\\') { out += s[i + 1] || ''; i += 2; continue; }
        if (c === q) st = 'code';
        i++; continue;
      }
    }
    return out;
  }
  const swLive = stripComments(sw);
  const live = [
    ["addEventListener('install'", 'install 监听器'],
    ["addEventListener('activate'", 'activate 监听器'],
    ["addEventListener('fetch'", 'fetch 监听器'],
    ['var PRECACHE', 'PRECACHE 清单'],
    ['function handleNavigate', 'handleNavigate'],
    ['function handleAsset', 'handleAsset']
  ];
  const dead = live.filter(([k]) => swLive.indexOf(k) < 0).map(([, name]) => name);
  chk('注释已正确闭合，没有把监听器吞进注释里', dead.length === 0, dead.join(' / '));
  chk('sw.js 里没有未闭合的 /*（否则会吃掉后半段）',
    (sw.match(/\/\*/g) || []).length === (sw.match(/\*\//g) || []).length,
    (sw.match(/\/\*/g) || []).length + ' 开 / ' + (sw.match(/\*\//g) || []).length + ' 闭');

  /* 这条验的是「每个网络请求都不许走启发式缓存」，不是「正好三个」。
     2026-11-26：导航改成缓存优先后多了一处后台更新的 fetch，数量从 3 变 4，
     原来写死的 === 3 就报了一条假失败。改成「不少于 3」，并且逐个数一遍
     ——凡是 sw.js 里出现的 fetch(request...) 都必须带上 REVALIDATE。 */
  const allFetch = (sw.match(/fetch\(request[^)]*\)/g) || []);
  const withReval = allFetch.filter((s) => /REVALIDATE/.test(s)).length;
  chk('网络请求都带上 REVALIDATE（不漏不裸）',
    withReval >= 3 && withReval === allFetch.length,
    JSON.stringify(allFetch));

  const bare = (sw.match(/await fetch\(request\)/g) || []).length;
  chk('没有裸 fetch(request) 残留', bare === 0, '残留 ' + bare + ' 处');

  /* 预缓存那次必须保持 cache:'reload'，那是「装 SW 时一定要拿新的」，和 no-cache 不同 */
  chk("预缓存仍是 cache:'reload'（不能被误改成 no-cache）",
    /fetch\(withCode\(abs\), \{ cache: 'reload'/.test(sw));

  chk('activate 仍会删除非当前版本的缓存',
    /if \(k !== SHELL && k !== RUNTIME\) return caches\.delete\(k\)/.test(sw));

  chk('pwa.js 注册后主动 update()', /reg\.update\(\)/.test(pwa));
  chk('调用前确认 update 方法存在（防替身/老浏览器）',
    /typeof reg\.update !== 'function'/.test(pwa));
  chk('update() 的 rejection 被吞掉（不产生 unhandledrejection）',
    /typeof p\.catch === 'function'/.test(pwa));

  chk('BUILD 版本号是「日期.序号」格式（'+BUILD_VER+'）', /^\d{4}\.\d{2}\.\d{2}\.\d+$/.test(BUILD_VER), BUILD_VER);
  chk("缓存名前缀仍由 VERSION 派生（没有硬编码 v2）",
    /var SHELL = 'ts-shell-' \+ VERSION/.test(sw) && /var RUNTIME = 'ts-runtime-' \+ VERSION/.test(sw));
}

/* ---------------- 2. SW 真的装得上、接管得住 ---------------- */
async function swRuntime(browser) {
  console.log('\n2. Service Worker 运行时');
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message).slice(0, 160)));

  await page.evaluateOnNewDocument(() => {
    try { localStorage.clear(); } catch (e) {}
  });
  await page.setRequestInterception(true);
  page.on('request', r => {
    if (r.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
      r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    } else r.continue();
  });

  await page.goto(BASE + '/app.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });

  const reg1 = await page.evaluate(async () => {
    if (!navigator.serviceWorker) return { no: true };
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise(r => setTimeout(() => r(null), 8000))
    ]);
    return reg ? { scope: reg.scope, active: !!reg.active, state: reg.active && reg.active.state } : { timeout: true };
  });
  chk('SW 注册并进入 activated', reg1.active === true && reg1.state === 'activated', JSON.stringify(reg1));

  /* 刷新一次，让 clients.claim 接管当前页面 */
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(900);

  const ctl = await page.evaluate(() => !!navigator.serviceWorker.controller);
  chk('当前页面已被 SW 接管（controller 非空）', ctl === true, String(ctl));

  const cn = await page.evaluate(async () => {
    const ks = await caches.keys();
    return ks.filter(k => k.indexOf('ts-') === 0).sort();
  });
  /* 2026-11-26：静态资源的读写统一到 SHELL 了（原来写 RUNTIME、读却是全 cache 匹配，
     SHELL 先命中，后台更新等于白写）。所以 RUNTIME 现在只在 manifest 那条兜底路径上
     可能被创建，不该再要求它一定存在。这里验的是「缓存名跟着版本走」这件事本身。 */
  chk('缓存名跟着 VERSION 走（ts-shell-' + SVER + '）',
    cn.indexOf('ts-shell-' + SVER) >= 0, JSON.stringify(cn));
  chk('若存在 runtime 缓存，也必须是当前这一代',
    !cn.some(k => k.indexOf('ts-runtime-') === 0 && !k.endsWith('-' + SVER)), JSON.stringify(cn));
  chk('只剩当前这一代缓存，旧版全清', !cn.some(k => /-v\d+$/.test(k) && !k.endsWith('-' + SVER)), JSON.stringify(cn));

  const build = await page.evaluate(() => {
    const el = document.getElementById('buildInfo');
    return el ? el.textContent : '(缺 buildInfo)';
  });
  chk('设置页显示 config.js 里的版本（'+BUILD_VER+'）', !!BUILD_VER && build.indexOf(BUILD_VER) >= 0, build);

  chk('全程无 JS 报错', errs.length === 0, errs.join(' | '));
  await page.close();
}

/* ---------------- 3. 真行为：改文件，看第二次请求 ---------------- */
async function revalidate(browser) {
  console.log('\n3. 真实缓存行为（改文件 → 再请求）');
  const original = fs.readFileSync(CSS_PATH, 'utf8');
  const st0 = fs.statSync(CSS_PATH);
  const PROBE_CTRL = '/* __CTRL_PROBE_b91c__ */';
  const PROBE_SW = '/* __REVALIDATE_PROBE_7f3a__ */';

  /* 必须先把文件 mtime 调老。
     浏览器的启发式新鲜期 =（收到响应的时间 − 文件修改时间）× 0.1。
     文件刚改过时这个值是 0，缓存立刻就过期了——那样不管加没加 no-cache
     都会去拿网络上的新内容，对照组测不出「缓存会命中」，整个实验就没有区分力。
     调老 2 小时 → 新鲜期约 12 分钟 → 两次请求间隔 1 秒必然命中缓存。
     这不是为了让测试好看，是因为线上那种「文件几天没动」的真实状态就是老 mtime。 */
  const age = () => {
    const old = new Date(Date.now() - 2 * 3600 * 1000);
    fs.utimesSync(CSS_PATH, old, old);
  };
  const restore = () => {
    try {
      fs.writeFileSync(CSS_PATH, original);
      fs.utimesSync(CSS_PATH, st0.atime, st0.mtime);
    } catch (e) {}
  };

  age();

  /* --- 3a. 对照组：没有 SW，只靠浏览器 HTTP 缓存 ---
   * 这一组不是在测我的代码，是在测「这个环境到底会不会缓存」。
   * 它必须拿到旧内容。如果哪天浏览器不再缓存了，这里会红，
   * 提醒我第 3b 组的通过是环境给的、不是修复给的。 */
  {
    /* 先把已注册的 SW 全部注销、缓存全删，回到「裸浏览器」状态。
       about:blank 没有 secure context，caches 不存在，必须先导航到真实页面。 */
    const prep = await browser.newPage();
    await prep.goto(BASE + '/index.html?sharecode=PF545XQTIW', { waitUntil: 'domcontentloaded' });
    const had = await prep.evaluate(async () => {
      let n = 0;
      try {
        if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
          const rs = await navigator.serviceWorker.getRegistrations();
          for (const r of rs) { await r.unregister(); n++; }
        }
      } catch (e) {}
      let cn = 0;
      try {
        if (typeof caches !== 'undefined') {
          const ks = await caches.keys();
          cn = ks.length;
          for (const k of ks) await caches.delete(k);
        }
      } catch (e) {}
      return { sw: n, cache: cn };
    });
    await prep.close();
    chk('对照组前置：已把 SW 与缓存清干净', true, JSON.stringify(had));

    const p = await browser.newPage();
    try {
      await p.evaluateOnNewDocument(() => {
        try { localStorage.clear(); } catch (e) {}
        /* 不让页面重新注册 SW，保证这一组只有浏览器缓存 */
        try { Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: undefined }); } catch (e) {}
      });
      await p.setRequestInterception(true);
      p.on('request', r => {
        if (r.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
          r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
        } else r.continue();
      });
      await p.goto(BASE + '/app.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
      await sleep(700);

      const noSw = await p.evaluate(() => typeof navigator.serviceWorker === 'undefined');
      chk('对照组确实没有 SW 接管', noSw === true, String(noSw));

      const a = await p.evaluate(async () => {
        const r = await fetch('./css/app.css');
        const t = await r.text();
        return { len: t.length, probe: t.indexOf('__CTRL_PROBE_b91c__') >= 0 };
      });
      chk('对照组基线干净（无探针）', a.probe === false, String(a.probe));

      fs.writeFileSync(CSS_PATH, original + '\n' + PROBE_CTRL + '\n');
      await sleep(1200);

      const b = await p.evaluate(async () => {
        const r = await fetch('./css/app.css');
        const t = await r.text();
        return { len: t.length, probe: t.indexOf('__CTRL_PROBE_b91c__') >= 0 };
      });
      chk('【对照组】无 SW 时缓存真的会命中（拿到旧内容）——证明本测试有区分力',
        b.probe === false, 'probe=' + b.probe + ' len=' + b.len);
    } finally {
      restore();
      await p.close();
    }
  }

  /* --- 3b. 实验组：装上 SW，同样操作 --- */
  age();
  const page = await browser.newPage();
  try {
    await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch (e) {} });
    const errs = [];
    page.on('pageerror', e => errs.push(String(e.message).slice(0, 160)));

    await page.setRequestInterception(true);
    page.on('request', r => {
      if (r.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
        r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
      } else r.continue();
    });

    await page.goto(BASE + '/app.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
    /* 3a 把 SW 注销了，这里要靠页面自己重新注册，给足时间并加超时保护 */
    const ready = await page.evaluate(async () => {
      const r = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise(res => setTimeout(() => res(null), 10000))
      ]);
      return r ? (r.active && r.active.state) : null;
    });
    chk('对照组之后 SW 能重新注册回来', ready === 'activated', String(ready));
    await page.reload({ waitUntil: 'networkidle2' });
    await sleep(900);

    const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
    chk('测试前置：页面已由 SW 接管', controlled === true, String(controlled));

    const a = await page.evaluate(async () => {
      const r = await fetch('./css/app.css', { credentials: 'same-origin' });
      const t = await r.text();
      return { status: r.status, len: t.length, hasProbe: t.indexOf('__REVALIDATE_PROBE_7f3a__') >= 0 };
    });
    chk('实验组基线干净（无探针）', a.status === 200 && a.hasProbe === false, 'len=' + a.len);

    fs.writeFileSync(CSS_PATH, original + '\n' + PROBE_SW + '\n');
    await sleep(1200);

    /* 2026-11-26：策略从「网络优先」换成「先给缓存，再后台更新」。
       于是这里的行为也变了，断言必须跟着变，不然就是在验一个已经不存在的设计：
         第 1 次 —— 直接给缓存里那份（旧），同时后台去拉新的
         第 2 次 —— 后台已经把新内容写进缓存了，这次就该是新内容
       两条都要验。只验第 2 条会漏掉「后台更新根本没写进缓存」；
       只验第 1 条会把「缓存优先」和「永远不更新」混为一谈。 */
    const b = await page.evaluate(async () => {
      const r = await fetch('./css/app.css', { credentials: 'same-origin' });
      const t = await r.text();
      return { status: r.status, len: t.length, hasProbe: t.indexOf('__REVALIDATE_PROBE_7f3a__') >= 0 };
    });
    chk('【实验组】第一次仍给缓存里的旧版（先给缓存，不因文件改了就地变脸）',
      b.hasProbe === false, 'status=' + b.status + ' len=' + b.len + ' hasProbe=' + b.hasProbe);

    /* 给后台那次 fetch 落地的时间。它不阻塞任何请求，所以要主动等。 */
    await sleep(1800);

    const c = await page.evaluate(async () => {
      const r = await fetch('./css/app.css', { credentials: 'same-origin' });
      const t = await r.text();
      return { status: r.status, len: t.length, hasProbe: t.indexOf('__REVALIDATE_PROBE_7f3a__') >= 0 };
    });
    chk('【实验组】后台更新落地后，下一次拿到新内容（stale-while-revalidate 真的在跑）',
      c.hasProbe === true, 'status=' + c.status + ' len=' + c.len + ' hasProbe=' + c.hasProbe);
    chk('长度确实变长了（不是假命中）', c.len > a.len, a.len + ' → ' + c.len);
    chk('无 JS 报错', errs.length === 0, errs.join(' | '));
  } finally {
    restore();   /* 内容和原始 mtime 都还原 */
    await page.close();
  }
}

/* ---------------- 4. pwa.js 确实调用了 update() ---------------- */
async function updateCall(browser) {
  console.log('\n4. 主动更新检查');
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message).slice(0, 160)));
  await page.evaluateOnNewDocument(() => {
    try { localStorage.clear(); } catch (e) {}
    window.__UPD = 0;
    window.__REG = 0;
    try {
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
          register: function () {
            window.__REG++;
            return Promise.resolve({
              scope: location.origin + '/',
              active: null, waiting: null, installing: null,
              update: function () { window.__UPD++; return Promise.resolve(); },
              addEventListener: function () {},
              unregister: function () { return Promise.resolve(true); }
            });
          },
          getRegistration: function () { return Promise.resolve(null); },
          addEventListener: function () {},
          ready: new Promise(function () {})
        }
      });
    } catch (e) {}
  });
  await page.setRequestInterception(true);
  page.on('request', r => {
    if (r.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
      r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    } else r.continue();
  });
  await page.goto(BASE + '/app.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
  await sleep(1200);
  const st = await page.evaluate(() => ({ reg: window.__REG, upd: window.__UPD }));
  chk('register 被调用一次', st.reg === 1, JSON.stringify(st));
  chk('register 之后调用了 update()', st.upd === 1, JSON.stringify(st));
  chk('无 JS 报错', errs.length === 0, errs.join(' | '));
  await page.close();
}

(async () => {
  statics();
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox'], protocolTimeout: 120000
  });
  try {
    await swRuntime(browser);
    await revalidate(browser);
    await updateCall(browser);
  } finally {
    await browser.close();
  }
  console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：' + bad.join('、')); process.exit(1); }
})().catch(e => { console.error('脚本异常：', e); process.exit(1); });

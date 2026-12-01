/* PWA 强制换新：改了东西、也发布了，装过的那台设备凭什么这次一定看到新的。
 *
 * 起因（2026-11-26）：「开场页面还是没变，我已经关机重启过了。」
 * 关机重启不清磁盘缓存，真正卡住的是两件事：
 *   ① sw.js 的 URL 不带构建号 → 浏览器眼里的「这个 SW」永远是同一个，
 *      更新检查可以被节流拖住；
 *   ② 就算新 SW 接管了，屏幕上已经渲染好的那份 CSS 不会重新解析，
 *      用户要「第二次打开」才看到新的——这就是「重启了还是旧样子」。
 *
 * 怎么模拟「发了一版新的」：**真的改磁盘上的 sw.js**，测完还原并比 md5。
 * 不能用 page.setRequestInterception 伪造响应——SW 的更新检查走的是 Service Worker
 * 自己的上下文，页面的请求拦截根本拦不到它，那样测出来的是假绿（第一版就栽在这里：
 * 服务端「换了版」，SW 拿到的还是旧字节，测试却以为链路坏了）。
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';
const BASE = 'http://127.0.0.1:8123';
const SW_PATH = path.join(ROOT, 'sw.js');
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');

const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
const SW_ORIG = fs.readFileSync(SW_PATH);
const SW_SRC = SW_ORIG.toString('utf8');
const CUR = (SW_SRC.match(/var VERSION = '(v\d+)'/) || [])[1];
const NEXT = 'v' + (parseInt(CUR.slice(1), 10) + 1);

let pass = 0, fail = 0;
const bad = [];
function chk(n, ok, ex) {
  if (ok) { pass++; console.log('  \u2713 ' + n); }
  else { fail++; bad.push(n); console.log('  \u2717 ' + n + (ex ? '  \u2192 ' + ex : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('\n1. 静态：源码层面守住换新链路');
  {
    const pwa = fs.readFileSync(path.join(ROOT, 'js', 'pwa.js'), 'utf8');
    chk('注册 sw 时带了构建号（v=）', /'v=' \+ encodeURIComponent\(ver\)/.test(pwa));
    chk('注册前先记下「原来有没有 controller」', /hadController/.test(pwa));
    chk('controller 换人时会主动 reload', /controllerchange/.test(pwa) && /location\.reload\(\)/.test(pwa));
    chk('reload 有次数上限（防死循环）', /reloadCount >= 2/.test(pwa), '没有上限就是无限刷新');
    chk('首访不刷（那时 controller 本来就是空）', /if \(!hadController\) return;/.test(pwa));
  }

  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 180000
  });
  const errs = [];

  try {
    console.log('\n2. 模拟「装着旧版」的设备，然后发一版新的');
    const ctx = await browser.createBrowserContext();
    let navs = 0;

    const open = async () => {
      const p = await ctx.newPage();
      p.on('framenavigated', (f) => { if (f === p.mainFrame()) navs++; });
      p.on('pageerror', (e) => errs.push(String(e.message).slice(0, 120)));
      await p.setRequestInterception(true);
      p.on('request', (r) => {
        if (r.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
          return r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
        }
        r.continue();
      });
      await p.goto(BASE + '/index.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2', timeout: 60000 });
      return p;
    };

    const cachesNow = (p) => p.evaluate(async () => (await caches.keys()).sort());

    const p1 = await open();
    await sleep(2600);
    const k1 = await cachesNow(p1);
    chk('第一次打开：装的是当前版缓存（' + CUR + '）', k1.indexOf('ts-shell-' + CUR) >= 0, JSON.stringify(k1));
    chk('第一次打开：SW 已经接管页面',
      await p1.evaluate(() => !!navigator.serviceWorker.controller), 'controller 为空');
    const ctrlUrl = await p1.evaluate(() => navigator.serviceWorker.controller.scriptURL);
    chk('controller 的地址带构建号（不是裸 sw.js）', /[?&]v=/.test(ctrlUrl), ctrlUrl);
    await p1.close();

    /* —— 真发版：改磁盘 —— */
    fs.writeFileSync(SW_PATH, SW_SRC.replace("var VERSION = '" + CUR + "'", "var VERSION = '" + NEXT + "'"));
    await sleep(1200);

    const navsBefore = navs;
    const p2 = await open();
    await sleep(8000);

    chk('第二次打开触发了整页重载（不是只换了后台 SW）', navs - navsBefore >= 2,
      '导航次数增量 = ' + (navs - navsBefore));

    const k2 = await cachesNow(p2);
    chk('旧版缓存已被清掉', k2.indexOf('ts-shell-' + CUR) < 0, JSON.stringify(k2));
    chk('新版缓存已建立（' + NEXT + '）', k2.indexOf('ts-shell-' + NEXT) >= 0, JSON.stringify(k2));

    const ctrl2 = await p2.evaluate(() => navigator.serviceWorker.controller && navigator.serviceWorker.controller.scriptURL);
    chk('重载后页面仍归带版本号的 SW 管', !!ctrl2 && /[?&]v=/.test(ctrl2), String(ctrl2));
    chk('全程无 JS 报错', errs.length === 0, errs.join(' | '));

    await p2.close();
    await ctx.close();
  } finally {
    /* 不管上面成没成，磁盘必须还原。改了 sw.js 忘记还原，下一次跑测试会
       读到 v7，然后「换版」变成空操作——那种假绿最难查。 */
    fs.writeFileSync(SW_PATH, SW_ORIG);
    const same = md5(fs.readFileSync(SW_PATH)) === md5(SW_ORIG);
    chk('磁盘上的 sw.js 已还原（md5 一致）', same, 'md5 不一致，请手工检查');
    await browser.close();
  }

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) console.log('失败项：' + bad.join('、'));
  process.exit(fail ? 1 : 0);
})();

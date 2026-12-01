/* 导航到底是「先给缓存」还是「先等网络」——用上游故障来区分
 *
 * 为什么不能靠测时间：本地服务太快，网络优先和缓存优先都只有几十毫秒，
 * 量出来的差值在噪声里。而且线上第一次访问本来就要等 SW 装好，比不出东西。
 *
 * 能一刀切开两者的只有**上游失败时的行为**：
 *   网络优先：fetch 拿到 500 → 走 offlinePage()，用户看到「现在连不上网」
 *   缓存优先：先返回缓存里那份 HTML，后台更新失败就算了 → 用户看到正常页面
 *
 * 所以这里在页面和服务之间插一个代理，可以一键把「所有 text/html 响应」变成 500。
 * 代理和测试跑在同一个进程里，切换用 /__fail?on=1，不经过浏览器（没有 SW 干扰）。
 *
 * 反向对照：把 sw.js 临时改回网络优先，同一套流程必须显示「连不上网」。
 * 只在正向通过、反向也通过的时候，才说明这条断言真的在测策略。
 *
 * 用法：node sw-nav-cache.js [base]     base 默认 http://127.0.0.1:8123
 */
const puppeteer = require('puppeteer-core');
const http = require('http');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const TARGET = process.argv[2] || 'http://127.0.0.1:8123';
const ROOT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';
/* 2026-11-26 改：profile 和代理端口原来都是固定值（.profile-nav / 8199）。
   单独跑必绿、跟着全量跑必红 —— 因为上一个脚本的浏览器进程还没退干净，
   rmSync 删不掉那个目录，于是这次复用了一个「装着上一版 SW」的 profile：
   新 SW 注册了但旧的那个还在处理导航，缓存键对不上，就掉进兜底页。
   这不是产品 bug，是两套测试踩同一块地。现在每次跑用自己的目录和端口。 */
const RUN_ID = process.pid + '-' + Date.now();
/* 这是基名，真正用的是 runOnce 里再拼一层 label+时间戳的目录 —— 见那里的注释。 */
const PROFILE = 'D:/workbuddy/2026-11-24-12-29-42/tstest/.profile-nav-' + RUN_ID;
let PORT = 0;   // 0 = 让系统分配，listen 之后从 server.address() 取真值
const Q = '?sharecode=PF545XQTIW';

let pass = 0;
let fail = 0;
function chk(name, ok, detail) {
  if (ok) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; console.log('  \u2717 ' + name + (detail !== undefined ? '  \u2190 ' + detail : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- 可切换故障 / 可改写 sw.js 的代理 ---------- */
let failHtml = false;
let injectReverse = false;
let reverseHits = 0;   // 改写真的送到浏览器的次数；0 = 注入等于没发生
const proxy = http.createServer((req, res) => {
  if (req.url.indexOf('/__fail') === 0) {
    failHtml = req.url.indexOf('on') >= 0;
    res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
    res.end('fail=' + failHtml);
    return;
  }
  const up = http.request(TARGET + req.url, { method: req.method, headers: req.headers }, (r) => {
    const ct = r.headers['content-type'] || '';
    if (failHtml && ct.indexOf('text/html') >= 0) {
      res.writeHead(500, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end('<h1>simulated upstream failure</h1>');
      r.resume();
      return;
    }

    /* 反向对照：不改磁盘上的 sw.js，而是在响应里换掉。
       原来的做法是写文件再还原 —— 但 sw.js 的地址带 v=BUILD，同一轮里 BUILD 不变，
       浏览器完全可能复用上一次下载的那份，注入等于没发生（全量跑到这一段就红了，
       单跑却是绿的，因为它测的是「文件什么时候被读到」，不是「策略」）。
       在响应体里改，浏览器拿到的一定是改写版，也没有任何东西需要还原。
       改写次数一并计数，为 0 就说明这条对照根本没成立。 */
    if (injectReverse && /\/sw\.js(\?|$)/.test(req.url) && ct.indexOf('javascript') >= 0) {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => {
        const src = Buffer.concat(chunks).toString('utf8');
        const out = src.replace('if (cached) {', 'if (false && cached) {');
        if (out !== src) reverseHits++;
        const buf = Buffer.from(out, 'utf8');
        const h = Object.assign({}, r.headers, {
          'content-length': buf.length,
          'cache-control': 'no-store',
        });
        delete h['content-encoding'];
        delete h['transfer-encoding'];
        res.writeHead(r.statusCode, h);
        res.end(buf);
      });
      return;
    }

    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on('error', () => { try { res.writeHead(502); res.end('proxy error'); } catch (e) {} });
  req.pipe(up);
});

function toggleFail(on) {
  return new Promise((resolve) => {
    http.get('http://127.0.0.1:' + PORT + '/__fail?' + (on ? 'on=1' : 'off=1'), (r) => {
      r.resume(); r.on('end', resolve);
    }).on('error', resolve);
  });
}

/* 走一遍：装 SW → 等预缓存 → 打开上游故障 → 再导航 → 看用户拿到什么 */
async function runOnce(label) {
  /* 每次 runOnce 必须有自己的 profile。
     先是写成模块级常量（每进程一个），结果同一个进程里跑第二遍（反向那次）时，
     删目录的 rmSync 因为上一个 Edge 还没退干净而失败，浏览器就复用了第一次的
     profile —— SW 已经装好、同版本、同 URL，它压根不会再去请求 sw.js，
     注入等于没发生。全量跑时前面堆了二十多个浏览器，Edge 退得更慢，就必红；
     单跑时删得掉，就必绿。这才是「一绿一红」的真身。 */
  const profile = PROFILE + '-' + label.replace(/[^\w]/g, '') + '-' + Date.now();
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  const b = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], userDataDir: profile
  });
  const p = await b.newPage();
  await p.setViewport({ width: 900, height: 700 });

  await p.goto('http://127.0.0.1:' + PORT + '/index.html' + Q, { waitUntil: 'networkidle2', timeout: 30000 });
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true)).catch(() => {});

  /* 等预缓存真的把 index.html 存进去，否则后面的「命中缓存」不成立 */
  const ok = await p.waitForFunction(async () => {
    const ks = await caches.keys();
    for (const k of ks) {
      const c = await caches.open(k);
      const reqs = await c.keys();
      if (reqs.some((r) => /\/index\.html$/.test(r.url))) return true;
    }
    return false;
  }, { timeout: 20000 }).then(() => true).catch(() => false);
  chk(label + ' 预缓存里有 index.html（前提）', ok === true);

  /* 2026-11-26 补：还要等「这一页真的被 SW 接管」。
     只等缓存里出现 index.html 是不够的 —— install 是逐个 put，index.html 是数组
     第一项，它落盘时 install 可能还没跑完，activate / claim 都还没发生。这时候
     切上游故障，新导航根本不经 SW，直接拿 500；页面里那套「连不上网」是别的
     兜底路径出来的，测的就不是 handleNavigate 了。
     真实用户也不会在 SW 装到一半时碰上上游全挂，所以这不是产品缺陷，是测试
     把前提写窄了。等 controller 才是「SW 已经在处理导航」的准确信号。 */
  const ctrl = await p.waitForFunction(() => !!navigator.serviceWorker.controller, { timeout: 15000 })
    .then(() => true).catch(() => false);
  chk(label + ' 这一页已被 SW 接管（前提）', ctrl === true);

  await toggleFail(true);
  await p.goto('http://127.0.0.1:' + PORT + '/index.html' + Q, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  await sleep(500);

  const seen = await p.evaluate(() => ({
    title: document.title,
    text: (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').slice(0, 160)
  }));
  await toggleFail(false);
  await b.close().catch(() => {});
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  return seen;
}

(async () => {
  await new Promise((r) => proxy.listen(PORT, '127.0.0.1', r));
  PORT = proxy.address().port;
  console.log('代理 ' + PORT + ' -> ' + TARGET + '\n');

  console.log('== 一、正向：缓存优先（当前代码）==');
  {
    const r = await runOnce('[正向]');
    const normal = /贸瞰|TradeScope|跨境/.test(r.text);
    const off = /连不上网|检查一下网络/.test(r.text);
    chk('上游 HTML 全 500 时，用户仍拿到正常页面', normal === true, r.text.slice(0, 100));
    chk('没有掉进「现在连不上网」的兜底页', off === false, r.text.slice(0, 100));
  }

  console.log('\n== 二、反向：让 sw.js 走网络优先，同一套流程必须失败 ==');
  /* 只把「先查缓存」这一步去掉，其余保持原样——最小改动，模拟修复前的行为。
     注入点在代理里，不碰磁盘文件：这条对照要验的是「策略」，不是「文件何时被读到」。 */
  injectReverse = true;
  console.log('  （已注入：handleNavigate 不再优先返回缓存）');
  const r2 = await runOnce('[反向]');
  injectReverse = false;

  chk('改写确实送到了浏览器（否则这条对照根本没成立）', reverseHits > 0, '命中 ' + reverseHits + ' 次');
  const off2 = /连不上网|检查一下网络/.test(r2.text);
  chk('注入后必须掉进兜底页（证明这条断言测的是策略本身）', off2 === true, r2.text.slice(0, 120));

  proxy.close();
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}
  console.log('\n\u7ed3\u679c\uff1a' + pass + ' \u901a\u8fc7\uff0c' + fail + ' \u5931\u8d25');
  process.exit(fail === 0 ? 0 : 1);
})();

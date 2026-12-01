/* 独立窗口 vs 浏览器标签页：同一份代码，三种打开方式必须走不同的路径
 *
 * 背景（2026-11-26，两段）：
 *   白天：用户报「从链接打开不黑；从桌面图标和手机打开，先黑屏、再闪、再出界面」。
 *         差别不在页面里，在**打开方式**：标签页贴在已画好的窗口里，没有空窗；
 *         图标要先建独立窗口，系统自己先画一次启动画面，再等 HTML。
 *         于是做了两件事：导航改成缓存优先；独立窗口里网页开屏让位。
 *
 *   晚上：用户说「不行，而且连开场动画都没了，一黑一闪就直接进去」。
 *         才发现白天的第二条判断是错的——「独立窗口 = 系统已经给过启动画面」
 *         只在 iOS 主屏和 Android Chrome 上成立。Windows 的桌面应用窗口**没有**
 *         那一次，只有一帧窗口底色（深色系统下是黑）。把开屏也关掉，换来的是
 *         「黑 → 直接是界面」，比有过渡更突兀。
 *
 * 所以现在验的是三件事，缺一条都会退回到白天那个错误：
 *   1. 标签页：开屏照播
 *   2. 桌面独立窗口：开屏**必须还在**（那帧黑只能靠它接住）
 *   3. iOS / Android 独立窗口：开屏必须让位（那里系统真的会画一次）
 *
 * 怎么模拟独立窗口：CDP 的 emulateMediaFeatures 不支持 display-mode（试过，直接报
 * Unsupported media feature），只能真开一个 app 窗口——`--app=URL`，这时
 * matchMedia('(display-mode: standalone)') 返回 true，和桌面图标启动等价。
 * 平台靠 --user-agent 伪装，脚本就是按 UA + display-mode 挂 class 的。
 *
 * 用法：node standalone-open.js [base]
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
/* base 约定是「纯 origin」，路径和查询串由脚本自己拼（Q 里带 sharecode）。
   曾经直接传了带 ?sharecode= 的完整地址进来，拼出
   https://host/?sharecode=X/app.html?sharecode=Y 这种垃圾 URL，页面根本没加载，
   于是 24 条断言集体报 undefined——是参数错，不是产品坏。这里先规范化再说。 */
const RAW = process.argv[2] || 'http://127.0.0.1:8123';
const BASE = (() => {
  try {
    const u = new URL(RAW);
    const clean = u.origin;
    if (clean !== RAW.replace(/\/+$/, '')) {
      console.log('（提示：base 已规范化为 ' + clean + '，查询串与路径由脚本自己拼）\n');
    }
    return clean;
  } catch (e) {
    return RAW.replace(/\/+$/, '');
  }
})();
const ROOT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';
const Q = '?sharecode=PF545XQTIW';

const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
};

let pass = 0;
let fail = 0;
function chk(name, ok, detail) {
  if (ok) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; console.log('  \u2717 ' + name + (detail !== undefined ? '  \u2190 ' + detail : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const probe = (page) => page.evaluate(() => {
  const s = document.getElementById('splash');
  if (!s) return { none: true };
  const cs = getComputedStyle(s);
  const r = s.getBoundingClientRect();
  return {
    display: cs.display,
    visible: cs.display !== 'none' && r.width > 0 && r.height > 0,
    w: Math.round(r.width),
    standalone: matchMedia('(display-mode: standalone)').matches,
    cls: document.documentElement.className,
  };
});

async function closeQuiet(b) {
  /* app 窗口关的时候 puppeteer 内部会抛 "Right-hand side of 'instanceof' is not
     一个 object"，与本次要验的东西无关，吞掉即可，但要真的把进程收掉。 */
  try { await b.close(); } catch (e) {
    try { b.process().kill(); } catch (e2) {}
  }
}

/* 开一个独立窗口，读开屏状态 */
async function inApp(file, ua) {
  const args = ['--no-sandbox', '--app=' + BASE + '/' + file + Q, '--window-size=900,700'];
  if (ua) args.push('--user-agent=' + ua);
  const b = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args, defaultViewport: null,
  });
  await sleep(1700);
  const p = (await b.pages())[0];
  const r = await probe(p);
  const content = await p.evaluate(() => {
    const t = (document.body ? document.body.innerText : '') || '';
    return { len: t.trim().length };
  });
  await closeQuiet(b);
  return { r, content };
}

(async () => {
  console.log('\n== 一、浏览器标签页：开屏应该照常播 ==');
  {
    const b = await puppeteer.launch({
      executablePath: EDGE, headless: 'new', args: ['--no-sandbox']
    });
    for (const file of ['index.html', 'app.html']) {
      const p = await b.newPage();
      await p.setCacheEnabled(false);
      await p.setViewport({ width: 900, height: 700 });
      await p.goto(BASE + '/' + file + Q, { waitUntil: 'domcontentloaded' });
      await sleep(260);
      const r = await probe(p);
      chk(file + ' 是标签页（display-mode 不是 standalone）', r.standalone === false, String(r.standalone));
      chk(file + ' 标签页里开屏仍然可见', r.visible === true, JSON.stringify(r));
      await p.close();
    }
    await closeQuiet(b);
  }

  console.log('\n== 二、桌面独立窗口：开屏必须还在（那一帧黑只能靠它接住）==');
  for (const file of ['index.html', 'app.html']) {
    const { r, content } = await inApp(file);
    chk(file + ' 确实运行在独立窗口', r.standalone === true, String(r.standalone));
    chk(file + ' 没有被挂上 has-system-splash', !/\bhas-system-splash\b/.test(r.cls), r.cls);
    chk(file + ' 独立窗口里开屏照常渲染', r.visible === true, JSON.stringify({ d: r.display, w: r.w }));
    chk(file + ' 页面内容在开屏底下已经就绪', content.len > 40, JSON.stringify(content));
  }

  console.log('\n== 三、iOS / Android 独立窗口：开屏必须让位（那里系统真的会画一次）==');
  for (const [name, ua] of [['Android', UA.android], ['iPhone', UA.iphone]]) {
    for (const file of ['index.html', 'app.html']) {
      const { r } = await inApp(file, ua);
      chk(`${name} ${file} 被识别为独立窗口`, r.standalone === true, String(r.standalone));
      chk(`${name} ${file} 挂上了 has-system-splash`, /\bhas-system-splash\b/.test(r.cls), r.cls);
      chk(`${name} ${file} 开屏不渲染`, r.display === 'none', r.display);
      chk(`${name} ${file} 开屏不占面积`, r.visible === false, JSON.stringify({ w: r.w }));
    }
  }

  console.log('\n== 四、静态约束（防回退到「一刀切」）==');
  for (const file of ['index.html', 'app.html']) {
    const src = fs.readFileSync(ROOT + '/' + file, 'utf8');
    chk(file + ' head 内联了平台判断（iOS + Android 都要）',
      /iPad\|iPhone\|iPod/.test(src) && /Android/.test(src));
    chk(file + ' head 内联了 has-system-splash 的挂载',
      /classList\.add\('has-system-splash'\)/.test(src));
    /* 必须在 head 里、并且早于外部 CSS，否则首帧已经画出来了。
       注意别用 'css/tokens.css' 找位置——注释里也写了这个词，会匹配到注释上
       （第一版就是这么写错的，报了两条假失败）。 */
    const headEnd = src.indexOf('</head>');
    const pos = src.indexOf("classList.add('has-system-splash')");
    const firstCss = src.indexOf('rel="stylesheet"');
    chk(file + ' 那段脚本在 <head> 内、外部 CSS 之前',
      pos > 0 && pos < headEnd && firstCss > 0 && pos < firstCss,
      JSON.stringify({ pos, headEnd, firstCss }));
  }
  const css = fs.readFileSync(ROOT + '/css/tokens.css', 'utf8');
  chk('tokens.css 有 .has-system-splash 的让位规则',
    /\.has-system-splash\s+\.splash\s*\{[^}]*display:\s*none/.test(css));
  chk('tokens.css 不再用 display-mode 媒体查询一刀切',
    !/@media[^{]*display-mode:\s*standalone/.test(css));
  chk('tokens.css 保留 .is-standalone 兜底（老 iOS 只认这个）',
    /\.is-standalone\s+\.splash\s*\{[^}]*display:\s*none/.test(css));

  console.log('\n\u7ed3\u679c\uff1a' + pass + ' \u901a\u8fc7\uff0c' + fail + ' \u5931\u8d25');
  process.exit(fail === 0 ? 0 : 1);
})();

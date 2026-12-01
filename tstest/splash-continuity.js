/* 决定性验证：把 CSS 请求挂起不响应，看「CSS 还没到」那一刻页面是什么颜色。
 *
 * 这是「一白一黑」里的那个黑能不能被修掉的唯一硬证据。
 * 只读代码是不够的——内联 style 和 <meta color-scheme> 到底在不在首帧生效，
 * 只有把外部 CSS 真的断掉才能看见。
 *
 * 同时验证「交接处无色差」：开屏底色 vs 它消失后露出的那一层，必须同一个值。
 */
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'http://127.0.0.1:8123';
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/preview';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const chk = (name, ok, detail) => {
  if (ok) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
};

/* 用「返回空 CSS」代替「挂起请求」：挂起会让 page.close() 卡死，
   而空 CSS 达到同一个目的——tokens.css / landing.css / app.css 里一条规则都不生效，
   此时页面长什么样，完全由 head 里的内联样式和 <meta> 决定。 */
async function cssHeld(browser, page_, dark) {
  /* 必须用全新上下文：默认上下文里 SW 会把 CSS 从缓存直接还回去，
     请求根本不经过页面这一层，拦截器一次都不会触发（上一版 blanked 恒为 0）。 */
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 900, height: 700 });
  await page.setCacheEnabled(false);
  if (dark) await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await page.setRequestInterception(true);
  let blanked = 0;
  page.on('request', (r) => {
    if (/\.css(\?|$)/.test(r.url())) {
      blanked++;
      r.respond({ status: 200, contentType: 'text/css; charset=utf-8', body: '/* blanked by test */' }).catch(() => {});
      return;
    }
    r.continue().catch(() => {});
  });
  await page.goto(BASE + '/' + page_ + '?sharecode=PF545XQTIW', { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
  await sleep(500);
  const got = await page.evaluate(() => {
    const cs = (el) => el ? getComputedStyle(el).backgroundColor : null;
    return {
      html: cs(document.documentElement),
      body: cs(document.body),
      /* 判断「外部 CSS 一条规则都没生效」：空的 stylesheet 对象仍然存在，
         所以不能看 href，要看它里面到底有没有规则。 */
      extRules: Array.from(document.styleSheets)
        .filter((s) => s.href && /\.css/.test(s.href))
        .reduce((n, s) => { try { return n + s.cssRules.length; } catch (e) { return n; } }, 0),
      inlineCount: Array.from(document.styleSheets).filter((s) => !s.href).length,
      metaScheme: (document.querySelector('meta[name="color-scheme"]') || {}).content || null,
      splashBg: (function () {
        var s = document.querySelector('#splash');
        return s ? getComputedStyle(s).backgroundColor : null;
      })()
    };
  }).catch((e) => ({ err: String(e.message).slice(0, 100) }));
  await page.screenshot({ path: OUT + '/cssheld-' + page_.replace('.html', '') + (dark ? '-dark' : '-light') + '.png' }).catch(() => {});
  await page.close().catch(() => {});
  await ctx.close().catch(() => {});
  return { got, held: blanked };
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox', '--disable-gpu'], protocolTimeout: 120000
  });

  const CASES = [
    { page: 'index.html', want: 'rgb(255, 255, 255)', label: '落地页' },
    /* 工作台的目标色看 body 而不是 html：html 由 tokens.css 统一压成白色，
       body.app-body 是 #f7f9fc 且 min-height:100vh，撑满视口盖住 html。
       所以「用户看见的那一层」是 body。 */
    { page: 'app.html', want: 'rgb(247, 249, 252)', label: '工作台' }
  ];

  for (const dark of [false, true]) {
    console.log('\n' + (dark ? '【深色系统】' : '【浅色系统】') + ' 外部 CSS 被清空时');
    for (const c of CASES) {
      const { got, held } = await cssHeld(browser, c.page, dark);
      const tag = c.label;
      if (got.err) { chk(tag + ' 能读到样式', false, got.err); continue; }
      chk(tag + '：外部 CSS 确实一条规则都没生效（前提成立）', got.extRules === 0,
        JSON.stringify({ extRules: got.extRules, blanked: held }));
      chk(tag + '：此时 body 已是目标色 ' + c.want, got.body === c.want, got.body);
      chk(tag + '：有 <meta color-scheme=light>', got.metaScheme === 'light', String(got.metaScheme));
      chk(tag + '：内联样式表已生效', got.inlineCount >= 1, String(got.inlineCount));
    }
  }

  await browser.close();

  console.log('\n=== 交接处色差（CSS 正常加载）===');
  for (const c of CASES) {
    const b2 = await puppeteer.launch({
      executablePath: EDGE, headless: 'new',
      args: ['--no-sandbox', '--disable-gpu'], protocolTimeout: 120000
    });
    const p = await b2.newPage();
    await p.setViewport({ width: 900, height: 700 });
    await p.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await p.goto(BASE + '/' + c.page + '?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
    await sleep(400);
    const v = await p.evaluate(() => {
      const s = document.querySelector('#splash');
      return {
        splash: getComputedStyle(s).backgroundColor,
        body: getComputedStyle(document.body).backgroundColor,
        html: getComputedStyle(document.documentElement).backgroundColor,
        manifest: null
      };
    });
    chk(c.label + '：开屏底色 = 露出层底色', v.splash === v.body, v.splash + ' vs ' + v.body);
    console.log('     ' + c.label + ' splash=' + v.splash + ' body=' + v.body + ' html=' + v.html);
    await p.close();
    await b2.close();
  }

  /* manifest 的 background_color 必须等于 app.html 的底色（start_url 指向它） */
  const man = await (await fetch(BASE + '/manifest.json?sharecode=PF545XQTIW')).json().catch(() => null);
  if (man) {
    const hex = man.background_color.toLowerCase();
    const rgb = 'rgb(' + parseInt(hex.slice(1, 3), 16) + ', ' + parseInt(hex.slice(3, 5), 16) + ', ' + parseInt(hex.slice(5, 7), 16) + ')';
    chk('manifest.background_color 对齐工作台底色', rgb === 'rgb(247, 249, 252)', hex + ' → ' + rgb);
  } else {
    chk('读到 manifest', false);
  }

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();

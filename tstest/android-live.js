/* 线上验收：安卓各家打开时的安装引导，是否真的分流 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ENTRY = 'https://tradescope-ai.app.workbuddy.host/?sharecode=PF545XQTIW';

const UAS = [
  ['Chrome', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', '右上角「⋮」'],
  ['华为', 'Mozilla/5.0 (Linux; Android 12; ELS-AN00) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.88 HuaweiBrowser/14.0.1.302 Mobile Safari/537.36', '右下角那四个点'],
  ['小米', 'Mozilla/5.0 (Linux; U; Android 13; zh-cn; 2211133C) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/103.0.5060.129 Mobile Safari/537.36 XiaoMi/MiuiBrowser/17.3.5', '工具箱'],
  ['vivo', 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; V2219A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 Mobile Safari/537.36 VivoBrowser/14.6.5.0', '三横线'],
  ['微信', 'Mozilla/5.0 (Linux; Android 13; PGT-AN10) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/107.0.5304.141 Mobile Safari/537.36 MicroMessenger/8.0.47.2560 WeChat/arm64', '微信里装不了'],
];

let pass = 0, fail = 0;
const fails = [];
function chk(n, c, e) { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; fails.push(n + ' [' + e + ']'); console.log('  ✗ ' + n + '  ' + e); } }

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox'], protocolTimeout: 180000 });

  for (const [name, ua, expect] of UAS) {
    console.log('\n--- ' + name + ' ---');
    const page = await browser.newPage();
    const errs = [];
    const bad = [];
    page.on('pageerror', e => errs.push(String(e.message).slice(0, 100)));
    page.on('response', r => { if (r.status() >= 400) bad.push(r.status() + ' ' + new URL(r.url()).pathname); });
    await page.evaluateOnNewDocument(() => {
      try { localStorage.clear(); } catch (e) {}
      const orig = Window.prototype.addEventListener;
      Window.prototype.addEventListener = function (type, fn, opts) {
        if (type === 'beforeinstallprompt') return;
        return orig.call(this, type, fn, opts);
      };
    });
    await page.setUserAgent(ua);
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await page.goto(ENTRY, { waitUntil: 'networkidle2', timeout: 60000 });
    await new Promise(r => setTimeout(r, 1800));

    const st = await page.evaluate(() => {
      const bar = document.getElementById('installBar');
      const btn = document.getElementById('installBtn');
      const hint = document.getElementById('installHint');
      if (!bar) return null;
      return { hidden: bar.hidden, btn: btn ? btn.textContent.trim() : '',
        hint: hint ? (hint.textContent || '').replace(/\s+/g, ' ').trim() : '' };
    });
    chk(name + '：安装条显示', st && st.hidden === false, JSON.stringify(st));
    chk(name + '：文案含「' + expect + '」', !!st && st.hint.indexOf(expect) >= 0, st ? st.hint.slice(0, 70) : '');
    chk(name + '：无 4xx', bad.length === 0, bad.join(' | '));
    chk(name + '：无 JS 报错', errs.length === 0, errs.join(' | '));
    if (name === '华为') console.log('  实际文案:', st.hint);
    await page.close();
  }

  await browser.close();
  console.log('\n================');
  console.log('通过 ' + pass + ' / ' + (pass + fail) + (fail ? '，失败 ' + fail : '，全部通过'));
  if (fail) fails.forEach(f => console.log('  - ' + f));
  process.exit(fail ? 1 : 0);
})();

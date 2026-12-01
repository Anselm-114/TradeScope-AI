const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';

const UAS = [
  ['Chrome 安卓（有 GMS）', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'],
  ['华为浏览器', 'Mozilla/5.0 (Linux; Android 12; ELS-AN00) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.88 HuaweiBrowser/14.0.1.302 Mobile Safari/537.36'],
  ['荣耀浏览器', 'Mozilla/5.0 (Linux; Android 13; FNE-AN00) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/111.0.0.0 HonorBrowser/7.0.2.302 Mobile Safari/537.36'],
  ['小米浏览器', 'Mozilla/5.0 (Linux; U; Android 13; zh-cn; 2211133C) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/103.0.5060.129 Mobile Safari/537.36 XiaoMi/MiuiBrowser/17.3.5'],
  ['OPPO 浏览器', 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; PGT-AN10) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/104.0.5106.80 Mobile Safari/537.36 HeyTapBrowser/40.8.3.1'],
  ['vivo 浏览器', 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; V2219A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 Mobile Safari/537.36 VivoBrowser/14.6.5.0'],
  ['夸克', 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; 22021211RC) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/111.0.0.0 Mobile Safari/537.36 Quark/6.9.0.360'],
  ['UC', 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; V2219A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 UCBrowser/15.5.9.1350 Mobile Safari/537.36'],
  ['三星浏览器', 'Mozilla/5.0 (Linux; Android 13; SM-S9180) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36'],
  ['安卓 Edge', 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0'],
  ['未知国产浏览器', 'Mozilla/5.0 (Linux; U; Android 12; zh-CN; XYZ) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/90.0.4430.0 Mobile Safari/537.36 SomeBrowser/1.0'],
  ['微信安卓', 'Mozilla/5.0 (Linux; Android 13; PGT-AN10) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/107.0.5304.141 Mobile Safari/537.36 MicroMessenger/8.0.47.2560 WeChat/arm64'],
];

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox'], protocolTimeout: 180000 });
  const seen = new Set();
  for (const [name, ua] of UAS) {
    const page = await browser.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(String(e.message).slice(0, 100)));
    await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch (e) {} });
    await page.setUserAgent(ua);
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle2', timeout: 45000 });
    await new Promise(r => setTimeout(r, 1400));
    const st = await page.evaluate(() => {
      const bar = document.getElementById('installBar');
      const btn = document.getElementById('installBtn');
      const hint = document.getElementById('installHint');
      if (!bar) return null;
      const r = bar.getBoundingClientRect();
      return { hidden: bar.hidden, btn: btn ? btn.textContent.trim() : '',
        hint: hint ? (hint.textContent || '').replace(/\s+/g, ' ').trim() : '',
        overflow: r.right > window.innerWidth + 1 || r.left < -1 };
    });
    console.log('\n--- ' + name + ' ---');
    console.log('  条:', st.hidden === false ? '显示' : '隐藏', '| 按钮:', st.btn, st.overflow ? '| ⚠ 溢出' : '');
    console.log('  提示:', st.hint.slice(0, 120) + (st.hint.length > 120 ? '…' : ''));
    if (errs.length) console.log('  ⚠ JS 报错:', errs.join(' | '));
    seen.add(st.hint);
    await page.close();
  }
  console.log('\n不同的提示文案种数:', seen.size, '/', UAS.length);
  await browser.close();
})();

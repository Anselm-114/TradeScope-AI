const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';

const UAS = {
  'Chrome 安卓（有 GMS）': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  '华为浏览器 EMUI': 'Mozilla/5.0 (Linux; Android 12; ELS-AN00) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.88 HuaweiBrowser/14.0.1.302 Mobile Safari/537.36',
  '小米浏览器 MIUI': 'Mozilla/5.0 (Linux; U; Android 13; zh-cn; 2211133C) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/103.0.5060.129 Mobile Safari/537.36 XiaoMi/MiuiBrowser/17.3.5',
  'OPPO 浏览器': 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; PGT-AN10) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/104.0.5106.80 Mobile Safari/537.36 HeyTapBrowser/40.8.3.1',
  'vivo 浏览器': 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; V2219A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 Mobile Safari/537.36 VivoBrowser/14.6.5.0',
  '夸克浏览器': 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; 22021211RC) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/111.0.0.0 Mobile Safari/537.36 Quark/6.9.0.360',
  '微信安卓': 'Mozilla/5.0 (Linux; Android 13; PGT-AN10 Build/TP1A.220905.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/107.0.5304.141 Mobile Safari/537.36 XWEB/1160065 MMWEBSDK/20231202 MicroMessenger/8.0.47.2560(0x28002F30) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64',
  '三星浏览器': 'Mozilla/5.0 (Linux; Android 13; SM-S9180) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36',
};

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox'], protocolTimeout: 120000 });

  for (const [name, ua] of Object.entries(UAS)) {
    const ctx = await browser.createBrowserContext();
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(String(e.message).slice(0, 100)));
    /* 模拟真实手机：拦掉 beforeinstallprompt，看手动引导是否给对 */
    await p.evaluateOnNewDocument(() => {
      try { localStorage.clear(); } catch (e) {}
      window.__noBip = true;
    });
    await p.setUserAgent(ua);
    await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await p.goto(BASE + '/index.html', { waitUntil: 'networkidle2', timeout: 45000 });
    await new Promise(r => setTimeout(r, 1500));

    const st = await p.evaluate(() => {
      const bar = document.getElementById('installBar');
      const btn = document.getElementById('installBtn');
      const hint = document.getElementById('installHint');
      if (!bar) return { exists: false };
      const r = bar.getBoundingClientRect();
      return {
        exists: true, hidden: bar.hidden,
        btnText: btn ? btn.textContent.trim() : '',
        hintLen: hint ? (hint.innerHTML || '').length : 0,
        w: Math.round(r.width), right: Math.round(r.right),
        overflow: r.right > window.innerWidth + 1 || r.left < -1,
      };
    });
    console.log('\n--- ' + name + ' ---');
    console.log('  安装条:', st.hidden === false ? '显示' : (st.hidden === true ? '隐藏' : '不存在'));
    console.log('  按钮文字:', st.btnText, '| 说明长度:', st.hintLen, '| 宽', st.w, st.overflow ? '⚠ 溢出' : '');
    if (errs.length) console.log('  JS 报错:', errs.join(' | '));
    await ctx.close();
  }
  await browser.close();
})();

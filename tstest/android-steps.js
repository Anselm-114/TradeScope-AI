/* 国产浏览器不发 beforeinstallprompt，用户看到的是手动引导。
   把事件注册吞掉，才能测到真实用户会看到的那句话。 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';

const UAS = [
  ['Chrome（有 GMS）', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', 'chrome'],
  ['华为浏览器', 'Mozilla/5.0 (Linux; Android 12; ELS-AN00) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.88 HuaweiBrowser/14.0.1.302 Mobile Safari/537.36', 'huawei'],
  ['荣耀浏览器', 'Mozilla/5.0 (Linux; Android 13; FNE-AN00) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/111.0.0.0 HonorBrowser/7.0.2.302 Mobile Safari/537.36', 'honor'],
  ['小米浏览器', 'Mozilla/5.0 (Linux; U; Android 13; zh-cn; 2211133C) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/103.0.5060.129 Mobile Safari/537.36 XiaoMi/MiuiBrowser/17.3.5', 'xiaomi'],
  ['OPPO 浏览器', 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; PGT-AN10) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/104.0.5106.80 Mobile Safari/537.36 HeyTapBrowser/40.8.3.1', 'oppo'],
  ['vivo 浏览器', 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; V2219A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 Mobile Safari/537.36 VivoBrowser/14.6.5.0', 'vivo'],
  ['夸克', 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; 22021211RC) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/111.0.0.0 Mobile Safari/537.36 Quark/6.9.0.360', 'quark'],
  ['UC', 'Mozilla/5.0 (Linux; U; Android 13; zh-CN; V2219A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 UCBrowser/15.5.9.1350 Mobile Safari/537.36', 'uc'],
  ['三星浏览器', 'Mozilla/5.0 (Linux; Android 13; SM-S9180) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36', 'samsung'],
  ['安卓 Edge', 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0', 'edge'],
  ['未知国产浏览器', 'Mozilla/5.0 (Linux; U; Android 12; zh-CN; XYZ) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/90.0.4430.0 Mobile Safari/537.36 SomeBrowser/1.0', ''],
];

/* 每个品牌的文案里必须出现的关键词，用来确认给对了那一条 */
const EXPECT = {
  chrome: '右上角', huawei: '右下角', honor: '右下角', xiaomi: '工具箱',
  oppo: '底部工具栏', vivo: '三横线', quark: '工具箱', uc: '收藏',
  samsung: '添加页面到', edge: '添加到手机', '': '叫法不同',
};
const FORBID = {  /* 不该出现别家的词，避免串台 */
  huawei: '工具箱', xiaomi: '「添加至」', quark: '收藏列表', uc: '工具箱',
};

let pass = 0, fail = 0;
function chk(n, c, e) { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (e ? '  ' + e : '')); } }

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox'], protocolTimeout: 180000 });

  const hints = new Map();
  for (const [name, ua, brand] of UAS) {
    const page = await browser.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(String(e.message).slice(0, 100)));
    await page.evaluateOnNewDocument(() => {
      try { localStorage.clear(); } catch (e) {}
      /* 吞掉安装事件 = 模拟国产浏览器 */
      const orig = Window.prototype.addEventListener;
      Window.prototype.addEventListener = function (type, fn, opts) {
        if (type === 'beforeinstallprompt') return;
        return orig.call(this, type, fn, opts);
      };
    });
    await page.setUserAgent(ua);
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle2', timeout: 45000 });
    await new Promise(r => setTimeout(r, 1500));

    const st = await page.evaluate(() => {
      const bar = document.getElementById('installBar');
      const btn = document.getElementById('installBtn');
      const hint = document.getElementById('installHint');
      const r = bar.getBoundingClientRect();
      return { hidden: bar.hidden, btn: btn.textContent.trim(),
        hint: (hint.textContent || '').replace(/\s+/g, ' ').trim(),
        right: Math.round(r.right), vw: window.innerWidth };
    });

    console.log('\n--- ' + name + ' ---');
    chk(name + '：安装条出现', st.hidden === false);
    chk(name + '：按钮是「怎么装」', st.btn === '怎么装', st.btn);
    chk(name + '：文案含「' + EXPECT[brand] + '」', st.hint.indexOf(EXPECT[brand]) >= 0, st.hint.slice(0, 60));
    if (FORBID[brand]) chk(name + '：没串到别家', st.hint.indexOf(FORBID[brand]) < 0, '出现了「' + FORBID[brand] + '」');
    chk(name + '：说明不溢出', st.right <= st.vw + 1, st.right + ' > ' + st.vw);
    chk(name + '：无 JS 报错', errs.length === 0, errs.join(' | '));
    hints.set(brand || name, st.hint);
    if (brand === '') console.log('  实际文案:', st.hint.slice(0, 150));
    await page.close();
  }

  console.log('\n--- 文案唯一性 ---');
  const uniq = new Set(hints.values());
  chk('11 种浏览器给出 11 种不同文案', uniq.size === 11, '实际 ' + uniq.size + ' 种');

  console.log('\n================');
  console.log('通过 ' + pass + ' / ' + (pass + fail) + (fail ? '，失败 ' + fail : '，全部通过'));
  await browser.close();
  process.exit(fail ? 1 : 0);
})();

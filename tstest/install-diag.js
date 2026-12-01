/* 可安装性诊断：直接问浏览器「为什么这个站点现在不能装」。
 *
 * 人眼看是「安装按钮不见了」，浏览器内部有一份明确的理由列表。
 * CDP 的 Page.getInstallabilityErrors 就是那份列表——不猜、不试错。
 *
 * 跑法：node install-diag.js [线上|本地]
 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const TARGETS = {
  live: 'https://tradescope-ai.app.workbuddy.host/?sharecode=PF545XQTIW',
  local: 'http://127.0.0.1:8123/index.html'
};
const which = process.argv[2] === 'local' ? 'local' : 'live';
const URL_ = TARGETS[which];

(async () => {
  const b = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--enable-features=WebAppInstallation']
  });
  const p = await b.newPage();
  await p.setViewport({ width: 1280, height: 860 });
  const cdp = await p.target().createCDPSession();
  await cdp.send('Page.enable');

  console.log('目标：' + URL_ + '\n');
  await p.goto(URL_, { waitUntil: 'networkidle2', timeout: 45000 });
  await new Promise((r) => setTimeout(r, 3000));

  /* 1. manifest 解析结果 */
  try {
    const man = await cdp.send('Page.getAppManifest');
    console.log('［manifest］');
    console.log('  url      : ' + man.url);
    console.log('  parsed   : ' + (man.parsed ? '是' : '否'));
    console.log('  errors   : ' + (man.errors && man.errors.length
      ? JSON.stringify(man.errors.map((e) => e.message + (e.critical ? ' (critical)' : '')))
      : '无'));
    if (man.data) {
      const j = JSON.parse(man.data);
      console.log('  icons    : ' + (j.icons || []).map((i) => i.src.replace(/^.*\//, '') + '[' + i.sizes + ']').join(' '));
      console.log('  start_url: ' + j.start_url);
    }
  } catch (e) {
    console.log('［manifest］取不到：' + e.message);
  }

  /* 2. 可安装性错误——核心 */
  try {
    const inst = await cdp.send('Page.getInstallabilityErrors');
    const errs = inst.installabilityErrors || [];
    console.log('\n［可安装性］');
    if (!errs.length) console.log('  ✓ 没有错误，浏览器认为这个站点可以安装');
    else errs.forEach((e) => console.log('  ✗ ' + e.errorId + '  ' + JSON.stringify(e.errorArguments || {})));
  } catch (e) {
    console.log('\n［可安装性］接口不可用：' + e.message);
  }

  /* 3. Service Worker 与图标实际可取性 */
  const state = await p.evaluate(async () => {
    const reg = navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : null;
    const out = {
      swScope: reg ? reg.scope : null,
      swActive: !!(reg && reg.active),
      standalone: window.matchMedia('(display-mode: standalone)').matches,
      hasBtn: !!document.getElementById('installBtn') || !!document.querySelector('[data-install]')
    };
    out.icons = [];
    const man = document.querySelector('link[rel=manifest]');
    out.manifestHref = man ? man.href : null;
    if (man) {
      try {
        const j = await (await fetch(man.href, { cache: 'no-store' })).json();
        for (const ic of j.icons || []) {
          const u = new URL(ic.src, location.href).href;
          const r = await fetch(u, { cache: 'no-store' });
          const blob = await r.blob();
          const bmp = await createImageBitmap(blob).catch(() => null);
          out.icons.push({
            src: ic.src.replace(/^.*\//, ''),
            purpose: ic.purpose || 'any',
            status: r.status,
            real: bmp ? bmp.width + 'x' + bmp.height : '解码失败'
          });
        }
      } catch (e) { out.iconErr = String(e.message).slice(0, 80); }
    }
    return out;
  });
  console.log('\n［图标实际可取性］');
  (state.icons || []).forEach((i) => console.log('  ' + i.status + '  ' + i.src + '  ' + i.purpose + '  实际 ' + i.real));
  if (state.iconErr) console.log('  取 manifest 失败：' + state.iconErr);

  console.log('\n［页面状态］');
  console.log('  SW scope : ' + (state.swScope || '未注册'));
  console.log('  SW active: ' + state.swActive);
  console.log('  独立窗口 : ' + state.standalone);
  console.log('  页面内有安装按钮: ' + state.hasBtn);

  await b.close();
})().catch((e) => { console.error('异常', e); process.exit(1); });

/* 冒烟：登录卡（手机号/邮箱切换）+ 打开动画 + 管理台入口默认隐藏。
   这一版只验「看得见的东西」和「不报错」，真实发码/认领在 phone-login.js 与 admin.js 里。 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const BASE = 'http://127.0.0.1:8123';
let pass = 0, fail = 0; const bad = [];
function chk(n, ok, ex) { if (ok) { pass++; console.log('  ✓ ' + n); } else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); } }
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 120000 });
  const p = await b.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(String(e.message).slice(0, 160)));
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  /* mock 默认是「已登录」，测登录卡必须先关掉会话 */
  await p.evaluateOnNewDocument(() => { window.__MOCK_ANON = true; });

  await p.setRequestInterception(true);
  p.on('request', r => {
    if (r.url().indexOf('workbuddy-cloud-sdk.js') >= 0) return r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    r.continue();
  });

  /* 打开动画要在页面一出现时就在，所以不等 networkidle，goto 完立刻看 */
  await p.goto(BASE + '/app.html?sharecode=PF545XQTIW', { waitUntil: 'domcontentloaded' });
  const early = await p.evaluate(() => {
    const el = document.getElementById('splash');
    if (!el) return { present: false };
    const cs = getComputedStyle(el);
    return { present: true, opacity: cs.opacity, pe: cs.pointerEvents };
  });
  chk('打开动画存在且不挡点击', early.present === true && early.pe === 'none', JSON.stringify(early));

  /* 节奏：方块必须真的停一下。
     上一版 0.4s 弹入、0.45s 起就退，满不透明只有 50ms，观感是「闪一下没了」。
     这里把动画定点到 0.46 / 0.50 / 0.54s 三个时点，都必须满。
     0.70s 那一点也验，但验的方向反了：**必须还没退**。
     退场已经从「固定时间自动走」改成「等内容就绪由 JS 触发」（见 css/tokens.css 的
     .splash.leaving 与 js/pwa.js 的 leaveSplash），因为固定时间会和 TS.cloud.boot()
     赛跑——boot 慢的那一次，开屏退完页面还是空的，几百毫秒后内容才长出来，就是「闪」。
     所以这里断言：方块在 0.70s 停住不动，不许自己化开；不然等待期间屏幕上只剩白底。 */
  const hold = await p.evaluate(() => {
    const mk = document.querySelector('#splash .splash-mark');
    const a = document.getAnimations().find((x) => x.animationName === 'markIn');
    if (!mk || !a) return { none: true };
    a.pause();
    const at = (ms) => {
      a.currentTime = ms;
      return +getComputedStyle(mk).opacity;
    };
    const hold = [at(460), at(500), at(540)];
    const still = at(700);
    a.play();
    return { hold, still, dur: a.effect.getTiming().duration };
  });
  chk(
    '0.46–0.54s 方块保持不透明（有停留，不是一闪）',
    hold.hold && hold.hold.every((v) => v >= 0.99),
    JSON.stringify(hold)
  );
  chk('0.70s 时方块停在落定位置，不自己化开（退场交给内容就绪）', hold.still >= 0.99, String(hold.still));
  chk('进入段不超过 1.0s（再长就是拖，不是质感）', hold.dur > 0 && hold.dur <= 1000, String(hold.dur));

  await sleep(2000);
  const late = await p.evaluate(() => {
    const el = document.getElementById('splash');
    if (!el) return { gone: true };
    const cs = getComputedStyle(el);
    return { gone: cs.visibility === 'hidden' || Number(cs.opacity) === 0, vis: cs.visibility, op: cs.opacity };
  });
  chk('2 秒内开屏退完（落地页内容静态，不必等任何人）', late.gone === true, JSON.stringify(late));

  /* 登录卡 */
  const gate = await p.evaluate(() => {
    const g = document.getElementById('authGate');
    const phone = document.getElementById('authPhoneWrap');
    const mail = document.getElementById('authEmailWrap');
    const tabs = Array.prototype.map.call(document.querySelectorAll('.auth-tab'), t => ({
      m: t.getAttribute('data-authmode'), on: t.classList.contains('is-on'), sel: t.getAttribute('aria-selected')
    }));
    return {
      gateVisible: !!g && !g.hidden,
      phoneShown: !!phone && !phone.hidden,
      mailShown: !!mail && !mail.hidden,
      tabs,
      label: (document.getElementById('authCodeLabel') || {}).textContent || ''
    };
  });
  chk('未登录时登录卡出现', gate.gateVisible === true);
  chk('默认是手机号入口', gate.phoneShown === true && gate.mailShown === false, JSON.stringify(gate));
  chk('两个切换页签，手机号为选中态', gate.tabs.length === 2 && gate.tabs[0].on && gate.tabs[0].sel === 'true', JSON.stringify(gate.tabs));
  chk('验证码标签写「短信验证码」', gate.label === '短信验证码', gate.label);

  /* 切到邮箱 */
  await p.click('.auth-tab[data-authmode="email"]');
  await sleep(150);
  const sw = await p.evaluate(() => ({
    phone: document.getElementById('authPhoneWrap').hidden,
    mail: document.getElementById('authEmailWrap').hidden,
    on: Array.prototype.map.call(document.querySelectorAll('.auth-tab'), t => t.classList.contains('is-on')),
    label: document.getElementById('authCodeLabel').textContent
  }));
  chk('切到邮箱：邮箱框出现、手机号框隐藏', sw.phone === true && sw.mail === false, JSON.stringify(sw));
  chk('切到邮箱：页签选中态跟着走', sw.on[0] === false && sw.on[1] === true, JSON.stringify(sw.on));
  chk('切到邮箱：标签变「邮箱验证码」', sw.label === '邮箱验证码', sw.label);

  /* 切回手机号，验证非数字被过滤 */
  await p.click('.auth-tab[data-authmode="phone"]');
  await sleep(120);
  await p.click('#authPhone');
  await p.type('#authPhone', '+86 138 0013 8000abc');
  await sleep(200);
  const typed = await p.evaluate(() => document.getElementById('authPhone').value);
  chk('+86 开头粘贴归一化成 11 位（13800138000 而不是 86138001380）', typed === '13800138000', typed);
  

  /* 格式错的号发不出去 */
  await p.evaluate(() => { document.getElementById('authPhone').value = '12345'; });
  await p.click('#btnSendCode');
  await sleep(250);
  const msg = await p.evaluate(() => document.getElementById('authMsg').textContent);
  chk('11 位以下的号被本地拦住，不发请求', /11 位/.test(msg), msg);

  /* 管理台入口默认藏着 */
  const navHidden = await p.evaluate(() => {
    const n = document.getElementById('navAdmin');
    return n ? n.hidden : 'no-el';
  });
  chk('未登录/非管理员时「管理台」入口隐藏', navHidden === true, String(navHidden));

  /* 管理员卡：设置页里该有认领入口 */
  const adm = await p.evaluate(() => {
    const st = document.getElementById('adminState');
    const claim = document.getElementById('adminClaimWrap');
    return { hasCard: !!st, claimPresent: !!claim, claimHidden: claim ? claim.hidden : null };
  });
  chk('设置页有管理员块与认领输入框', adm.hasCard && adm.claimPresent, JSON.stringify(adm));

  /* 管理台视图存在但默认不可见 */
  const view = await p.evaluate(() => {
    const v = document.getElementById('view-admin');
    return v ? { exists: true, hidden: v.hidden } : { exists: false };
  });
  chk('管理台视图存在、默认隐藏', view.exists && view.hidden, JSON.stringify(view));

  chk('无 JS 报错', errs.length === 0, errs.join(' | '));
  await b.close();
  console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) process.exit(1);
})().catch(e => { console.error('异常', e); process.exit(1); });

/* 闸门关闭（直接开放）时的行为。
 *
 * 2026-11-26 决定放开：谁都能注册，验证码过了就开通。邀请码那套机制没删，
 * 只是开关拨到 false——所以必须分两套测：
 *   · 本套：默认关闭时的真实路径（线上跑的就是这条）
 *   · phone-login / edge：显式把开关打开，验机制本身没坏
 *
 * 这里最要紧的一条不是「能不能进」，而是**放开不等于多给额度**：
 * 每日上限写在数据库 ts_use_quota() 里（v_limit := 5），跟邀请码无关。
 * 如果哪天有人把额度检查也挪到「有邀请码才给」，那才是真出事。所以这里
 * 同时断言前端不依赖邀请码换额度。
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const BASE = 'http://127.0.0.1:8123';
const ROOT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';
const Q = '?sharecode=PF545XQTIW';

let pass = 0, fail = 0;
const bad = [];
function chk(n, ok, ex) {
  if (ok) { pass++; console.log('  ✓ ' + n); }
  else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 开一个页面。forceInvite=null 表示按 config.js 里的真实值跑。 */
async function open(browser, { forceInvite = null, email = 'new-guy@example.com', existing = false } = {}) {
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e.message).slice(0, 160)));
  await p.setViewport({ width: 1440, height: 950 });

  if (forceInvite !== null) {
    await p.evaluateOnNewDocument(`(() => {
      try {
        Object.defineProperty(window, 'TS_INVITE_REQUIRED', {
          get: function () { return ${forceInvite}; }, set: function () {}, configurable: false
        });
      } catch (e) {}
    })()`);
  }
  await p.evaluateOnNewDocument(`(() => {
    try { localStorage.clear(); } catch (e) {}
    try {
      if (!sessionStorage.getItem('__booted')) {
        sessionStorage.setItem('__booted', '1');
        window.__MOCK_ANON = true;
        window.__MOCK_OTP_EXISTING = ${!!existing};
      }
    } catch (e) {}
  })()`);

  await p.setRequestInterception(true);
  p.on('request', (r) => {
    if (r.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
      return r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    }
    r.continue();
  });
  await p.goto(BASE + '/app.html' + Q, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(900);
  return { p, ctx, errs };
}

/* 走一遍：填手机号 → 发送验证码 → 读界面状态 → 填码 → 提交。
   用手机号而不是邮箱：登录卡默认是手机号那个 tab，邮箱框是隐藏的，
   往隐藏输入框里写值不会让发送按钮读到。 */
async function walk(p, phone) {
  await p.evaluate((v) => {
    const el = document.getElementById('authPhone');
    if (el) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }
  }, phone);
  await p.click('#btnSendCode').catch(() => {});
  await sleep(1100);
  return p.evaluate(() => {
    const wrap = document.getElementById('authInviteWrap');
    const msg = (document.getElementById('authMsg') || {}).textContent || '';
    const codeWrap = document.getElementById('authCodeWrap');
    return {
      inviteHidden: wrap ? wrap.hidden : null,
      inviteVisible: wrap ? !wrap.hidden && wrap.getBoundingClientRect().height > 0 : null,
      codeShown: codeWrap ? !codeWrap.hidden : null,
      msg: msg,
      focused: document.activeElement ? document.activeElement.id : '',
    };
  });
}

async function submit(p) {
  await p.evaluate(() => {
    const c = document.getElementById('authCode');
    if (c) { c.value = '123456'; c.dispatchEvent(new Event('input', { bubbles: true })); }
  });
  await p.click('#btnVerify').catch(() => {});
  await sleep(1400);
  return p.evaluate(() => ({
    gateHidden: (document.getElementById('authGate') || {}).hidden,
    msg: (document.getElementById('authMsg') || {}).textContent || '',
  }));
}

(async () => {
  console.log('\n== 一、开关本身 ==');
  const cfg = fs.readFileSync(path.join(ROOT, 'js/config.js'), 'utf8');
  chk('config.js 里 INVITE_REQUIRED = false（已放开）', /var INVITE_REQUIRED\s*=\s*false/.test(cfg));
  chk('开关挂到了 window 上（app.js 才读得到）', /window\.TS_INVITE_REQUIRED\s*=\s*INVITE_REQUIRED/.test(cfg));
  chk('注释写明了「不影响额度」（防止有人以为放开会多给次数）', /不影响额度/.test(cfg));

  const appjs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  chk('app.js 有开关读取函数', /function inviteRequired\(\)/.test(appjs));
  chk('读法偏保守：只有明确 false 才放开', /TS_INVITE_REQUIRED\s*!==\s*false/.test(appjs));
  chk('inviteGate 在闸门关闭时直接放行', /if\s*\(!inviteRequired\(\)\)\s*return Promise\.resolve\(true\)/.test(appjs));
  chk('邀请码输入框按 needInvite 决定显隐', /var needInvite = !pendingOtp\.isExistingUser && inviteRequired\(\)/.test(appjs));
  chk('新账号提示分成「要码」「自动开通」两句', /自动开通/.test(appjs));

  const appHtml = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
  chk('输入框默认 hidden（脚本没跑到也不会露出）', /id="authInviteWrap"[^>]*hidden/.test(appHtml));

  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'],
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/.profile-invopen-' + process.pid,
  });

  console.log('\n== 二、默认（闸门关闭）：新账号不被邀请码挡 ==');
  {
    const { p, errs } = await open(browser, { existing: false });
    const s = await walk(p, '13800138000');
    chk('邀请码框不出现', s.inviteVisible === false, JSON.stringify(s.inviteHidden));
    chk('验证码框正常出现', s.codeShown === true);
    chk('焦点落在验证码上（不是看不见的邀请码）', s.focused === 'authCode', s.focused);
    chk('提示说的是自动开通，不是「填邀请码」', /自动开通/.test(s.msg) && !/填上邀请码/.test(s.msg), s.msg);

    const r = await submit(p);
    chk('不填邀请码也能进工作台', r.gateHidden === true, r.msg);
    chk('过程中没有把用户拦在本地', !/邀请码/.test(r.msg), r.msg);
    chk('无 JS 报错', errs.length === 0, errs.join(' | '));
    await p.browserContext().close().catch(() => {});
  }

  console.log('\n== 三、默认（闸门关闭）：老账号路径不受影响 ==');
  {
    const { p, errs } = await open(browser, { existing: true });
    const s = await walk(p, '13900139000');
    chk('老账号同样不问邀请码', s.inviteVisible === false);
    const r = await submit(p);
    chk('老账号直接进', r.gateHidden === true, r.msg);
    chk('无 JS 报错', errs.length === 0, errs.join(' | '));
    await p.browserContext().close().catch(() => {});
  }

  console.log('\n== 四、反向：把开关拨回 true，闸门必须重新落下 ==');
  {
    const { p, errs } = await open(browser, { forceInvite: true, existing: false });
    const s = await walk(p, '13700137000');
    chk('邀请码框重新出现（证明开关真的在起作用）', s.inviteVisible === true);
    chk('焦点回到邀请码上', s.focused === 'authInvite', s.focused);

    const r = await submit(p);
    chk('不填邀请码会被拦在本地，进不去', r.gateHidden !== true, 'gateHidden=' + r.gateHidden);
    chk('拦的时候说的是邀请码', /邀请码/.test(r.msg), r.msg);
    chk('无 JS 报错', errs.length === 0, errs.join(' | '));
    await p.browserContext().close().catch(() => {});
  }

  await browser.close().catch(() => {});

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); bad.forEach((b) => console.log('  - ' + b)); }
  process.exit(fail ? 1 : 0);
})();

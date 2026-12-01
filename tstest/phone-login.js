/* 手机号验证码登录专项（2026.11.25.2 之后）。
 *
 * 用 mock 云层跑完整流程，验的是「页面把什么发给了云服务」以及「每一步界面对不对」，
 * 不是「短信有没有真发出去」——后者只能由真机 + 真号验证，我不会假装它通过了。
 *
 * 关键断言：
 *   · 发码时传的是 { phone } 而不是 { email }（手机上最容易写反的一处）
 *   · 打码后的号出现在提示里，完整号不出现（旁边有人看着屏幕）
 *   · 新用户必填邀请码、老用户不问（isExistingUser 分叉）
 *   · 验证码错给的文案不是一句「失败」
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const BASE = 'http://127.0.0.1:8123';
let pass = 0, fail = 0; const bad = [];
function chk(n, ok, ex) { if (ok) { pass++; console.log('  ✓ ' + n); } else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); } }
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function boot(browser, opt) {
  opt = opt || {};
  /* 每组一个独立上下文：上一组注册的 Service Worker 会立刻接管下一组的新页面，
     结果 SDK 从 SW 缓存里拿，setRequestInterception 根本看不到那次请求——
     表现就是「同一段代码，上一组绿、下一组红」。 */
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(String(e.message).slice(0, 160)));
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  /* 用字符串注入而不是函数 + 参数：这个 puppeteer 版本不把第二个参数带进页面，
     函数里拿到的 existing 永远是 undefined，结果「老用户」那一组会静默跑成新用户——
     断言红了还以为是产品有问题。拼字符串最稳。 */
  await p.evaluateOnNewDocument(`(() => {
    try { localStorage.clear(); } catch (e) {}
    /* 这一套验的是「闸门打开」时的分支：新用户必须填邀请码、老用户不问。
       2026-11-26 起闸门默认关了（线上谁都能注册），但机制还在、没坏，
       所以这里显式打开来测。setter 写空函数，把 config.js 里那句
       window.TS_INVITE_REQUIRED=false 的赋值拦下来，读到的永远是 true。
       默认关闭时的行为由 invite-open.js 守——两条路分开测，互不掩盖。 */
    try {
      Object.defineProperty(window, 'TS_INVITE_REQUIRED', {
        get: function () { return true; }, set: function () {}, configurable: false
      });
    } catch (e) {}
    try {
      if (!sessionStorage.getItem('__booted')) {
        sessionStorage.setItem('__booted', '1');
        window.__MOCK_ANON = true;
        window.__MOCK_OTP_EXISTING = ${!!opt.existing};
      }
    } catch (e) {}
  })()`);

  await p.setRequestInterception(true);
  p.on('request', r => {
    if (r.url().indexOf('workbuddy-cloud-sdk.js') >= 0) return r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    r.continue();
  });
  await p.goto(BASE + '/app.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
  await sleep(900);
  p._errs = errs;
  p._ctx = ctx;
  return p;
}

async function fillPhone(p, v) {
  await p.click('#authPhone');
  await p.evaluate((x) => { document.getElementById('authPhone').value = ''; }, v);
  await p.type('#authPhone', v);
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 150000 });

  /* ---------- 1. 新用户：发码 → 邀请码 → 登录 ---------- */
  console.log('\n1. 手机号新用户：发码 → 填邀请码 → 登录');
  {
    const p = await boot(browser, { existing: false });
    await fillPhone(p, '13800138000');
    await p.click('#btnSendCode');
    await sleep(900);

    const sent = await p.evaluate(() => ({
      last: window.__MOCK_LAST_OTP || null,
      codeShown: !document.getElementById('authCodeWrap').hidden,
      inviteShown: !document.getElementById('authInviteWrap').hidden,
      msg: document.getElementById('authMsg').textContent,
      sendDisabled: document.getElementById('btnSendCode').disabled
    }));
    chk('发码参数是 { phone }，不是 { email }', sent.last && sent.last.phone === '13800138000' && !sent.last.email, JSON.stringify(sent.last));
    chk('发完之后出现验证码输入框', sent.codeShown === true);
    chk('新号码要邀请码', sent.inviteShown === true);
    chk('提示里是打码号，完整号不出现', /138\*\*\*\*8000/.test(sent.msg) && sent.msg.indexOf('13800138000') < 0, sent.msg);
    chk('发码按钮进入冷却（不可连点）', sent.sendDisabled === true);

    /* 不填邀请码直接登录：必须被拦在本地 */
    await p.evaluate(() => { document.getElementById('authCode').value = '123456'; });
    await p.click('#btnVerify');
    await sleep(400);
    const noInvite = await p.evaluate(() => ({
      msg: document.getElementById('authMsg').textContent,
      stillGated: !document.getElementById('authGate').hidden,
      lastVerify: window.__MOCK_LAST_VERIFY || null
    }));
    chk('没填邀请码不发验证请求', noInvite.lastVerify === null, JSON.stringify(noInvite.lastVerify));
    chk('没填邀请码有明确提示', /邀请码/.test(noInvite.msg), noInvite.msg);

    /* 填码 + 验证码 */
    await p.evaluate(() => { document.getElementById('authInvite').value = 'MOCK-INVITE'; });
    await p.click('#btnVerify');
    await sleep(900);
    const ok = await p.evaluate(() => ({
      gated: !document.getElementById('authGate').hidden,
      acct: (document.getElementById('acctMail') || {}).textContent || '',
      lastVerify: window.__MOCK_LAST_VERIFY || null,
      stored: (function () { try { return localStorage.getItem('ts.who.u-test-001'); } catch (e) { return null; } })()
    }));
    chk('登录成功，登录卡消失', ok.gated === false);
    chk('验证请求带的是 phone', ok.lastVerify && ok.lastVerify.phone === '13800138000' && !ok.lastVerify.email, JSON.stringify(ok.lastVerify));
    chk('右上角显示打码号', /138\*\*\*\*8000/.test(ok.acct), ok.acct);
    chk('本机记住了是谁（刷新后还能显示）', ok.stored === '13800138000', String(ok.stored));

    /* 刷新后是否还登录，取决于 SDK 把 session 存进了 localStorage——
       mock 不模拟这一层（它的 session 只在内存里），所以这里不测刷新，
       测了也只是在测 mock。真实 SDK 的持久化在线上验收里看。 */
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p._ctx.close();
  }

  /* ---------- 2. 老用户：不问邀请码 ---------- */
  console.log('\n2. 老账号发码后不该被邀请码挡第二次');
  {
    const p = await boot(browser, { existing: true });
    await fillPhone(p, '13900139000');
    await p.click('#btnSendCode');
    await sleep(900);
    const s = await p.evaluate(() => ({
      invite: document.getElementById('authInviteWrap').hidden,
      msg: document.getElementById('authMsg').textContent
    }));
    chk('老账号不显示邀请码', s.invite === true, JSON.stringify(s));
    chk('提示不再提「还没有注册」', s.msg.indexOf('还没有注册') < 0, s.msg);

    await p.evaluate(() => { document.getElementById('authCode').value = '123456'; });
    await p.click('#btnVerify');
    await sleep(900);
    chk('老账号不填邀请码就能进', await p.evaluate(() => document.getElementById('authGate').hidden) === true);
    await p._ctx.close();
  }

  /* ---------- 3. 验证码错误 ---------- */
  console.log('\n3. 验证码错了要说清楚，不能只说「失败」');
  {
    const p = await boot(browser, { existing: true });
    await fillPhone(p, '13900139001');
    await p.click('#btnSendCode');
    await sleep(800);
    await p.evaluate(() => { document.getElementById('authCode').value = '999999'; });
    await p.click('#btnVerify');
    await sleep(700);
    const s = await p.evaluate(() => ({
      msg: document.getElementById('authMsg').textContent,
      cls: document.getElementById('authMsg').className,
      gated: !document.getElementById('authGate').hidden
    }));
    chk('还停在登录卡', s.gated === true);
    chk('错误提示不是空话', /码|验证码/.test(s.msg) && s.msg.length > 6, s.msg);
    chk('错误态有 err 样式', /err/.test(s.cls), s.cls);
    await p._ctx.close();
  }

  /* ---------- 4. 邮箱入口仍然可用 ---------- */
  console.log('\n4. 老账号的邮箱入口没被改坏');
  {
    const p = await boot(browser, { existing: true });
    await p.click('.auth-tab[data-authmode="email"]');
    await sleep(200);
    await p.click('#authEmail');
    await p.type('#authEmail', 'xin69534@gmail.com');
    await p.click('#btnSendCode');
    await sleep(900);
    const s = await p.evaluate(() => ({
      last: window.__MOCK_LAST_OTP || null,
      msg: document.getElementById('authMsg').textContent,
      codeShown: !document.getElementById('authCodeWrap').hidden
    }));
    chk('邮箱入口发的是 { email }', s.last && s.last.email === 'xin69534@gmail.com' && !s.last.phone, JSON.stringify(s.last));
    chk('邮箱提示不提短信、不提骚扰拦截', s.msg.indexOf('短信') < 0 && s.msg.indexOf('骚扰') < 0, s.msg);
    chk('邮箱路径也能出验证码框', s.codeShown === true);
    await p._ctx.close();
  }

  /* ---------- 5. 输入校验：本地拦住，不发请求 ---------- */
  console.log('\n5. 格式不对不发请求');
  for (const badPhone of ['12345', '23800138000', '1380013800', '']) {
    const p = await boot(browser, { existing: true });
    await p.evaluate((v) => { document.getElementById('authPhone').value = v; }, badPhone);
    await p.click('#btnSendCode');
    await sleep(350);
    const s = await p.evaluate(() => ({
      last: window.__MOCK_LAST_OTP || null,
      msg: document.getElementById('authMsg').textContent
    }));
    chk('「' + (badPhone || '空') + '」被本地拦住', s.last === null && s.msg.length > 0, JSON.stringify(s));
    await p._ctx.close();
  }

  await browser.close();
  console.log('\n' + (fail === 0 ? '全部通过' : '有失败') + '：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：' + bad.join('、')); process.exit(1); }
})().catch(e => { console.error('异常', e); process.exit(1); });

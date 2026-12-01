/* 账号合并 + 管理员名单专项（2026.11.25.4）。
 *
 * 边界先说清楚：这个脚本测的是「界面把什么发出去、回来之后显示什么」。
 * 「绑了两个账号之后，A 到底能不能看到 B 的记录」不在这一层测——
 * 那是数据库 RLS 的事，mock 里假装能做只会测到 mock 自己。
 * 那部分在库里用 ts_family_ids_of() 直接验过（见 README 的「账号合并」一节）。
 *
 * 重点断言：
 *   · 三种状态（独立 / 主账号 / 成员）各自该出现哪些按钮
 *   · 码的六种失败原因文案不一样，不能一律「失败」
 *   · 锚点行和管理员自己那一行没有「移除」按钮（UI 层），
 *     接口层拒绝另由 admin.js 覆盖
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const BASE = 'http://127.0.0.1:8123';

let pass = 0, fail = 0; const bad = [];
function chk(n, ok, ex) {
  if (ok) { pass++; console.log('  ✓ ' + n); }
  else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function boot(browser, opt) {
  opt = opt || {};
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e.message).slice(0, 160)));
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await p.evaluateOnNewDocument(`(() => {
    try { localStorage.clear(); } catch (e) {}
    try {
      if (!sessionStorage.getItem('__booted')) {
        sessionStorage.setItem('__booted', '1');
        window.__MOCK_MERGE = ${JSON.stringify(opt.members || [])};
        window.__MOCK_MERGE_ROLE = ${JSON.stringify(opt.role || '')};
        window.__MOCK_MERGE_START_FAIL = ${!!opt.startFail};
        window.__MOCK_ADMIN = ${!!opt.admin};
      }
    } catch (e) {}
  })()`);
  await p.setRequestInterception(true);
  p.on('request', (r) => {
    if (r.url().indexOf('workbuddy-cloud-sdk.js') >= 0)
      return r.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    r.continue();
  });
  await p.goto(BASE + '/app.html?sharecode=PF545XQTIW', { waitUntil: 'networkidle2' });
  await sleep(900);
  p._errs = errs;
  p._ctx = ctx;
  return p;
}

function lastToast(p) {
  return p.evaluate(() => {
    const list = document.querySelectorAll('#toastHost .toast');
    return list.length ? list[list.length - 1].textContent : '';
  });
}

async function clearToasts(p) {
  await p.evaluate(() => {
    const h = document.getElementById('toastHost');
    if (h) h.innerHTML = '';
  });
}

async function toSettings(p) {
  await p.evaluate(() => { location.hash = 'method'; });
  await sleep(800);
}

async function mergeUI(p) {
  return p.evaluate(() => {
    const g = (id) => document.getElementById(id);
    return {
      state: (g('mergeState') || {}).textContent || '',
      startHidden: g('mergeStartWrap') ? g('mergeStartWrap').hidden : null,
      claimHidden: g('mergeClaimWrap') ? g('mergeClaimWrap').hidden : null,
      leaveHidden: g('mergeLeaveWrap') ? g('mergeLeaveWrap').hidden : null,
      members: (g('mergeMembers') || {}).textContent || ''
    };
  });
}

async function typeCode(p, v) {
  await p.evaluate((x) => { document.getElementById('mergeCode').value = x; }, v);
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });

  /* ---------- 1. 独立账号（还没合并过） ---------- */
  console.log('\n1. 独立账号');
  {
    const p = await boot(browser, {});
    await toSettings(p);
    const s = await mergeUI(p);
    chk('说明里点明「只有这一个账号」', /只有这一个账号/.test(s.state), s.state);
    chk('能生成绑定码', s.startHidden === false);
    chk('能填别人的码', s.claimHidden === false);
    chk('没有「解除合并」按钮', s.leaveHidden === true);
    chk('没有合并成员表（只有自己不算合并）', s.members.trim() === '', s.members);

    await p.evaluate(() => document.getElementById('btnMergeStart').click());
    await sleep(600);
    const g = await p.evaluate(() => ({
      hidden: document.getElementById('mergeCodeBox').hidden,
      code: (document.getElementById('mergeCodeOut') || {}).textContent || ''
    }));
    chk('点生成后出现绑定码', g.hidden === false, JSON.stringify(g));
    chk('绑定码是 8 位大写字母数字', /^[A-Z0-9]{8}$/.test(g.code.trim()), g.code);
    chk('生成过程没有报错', p._errs.length === 0, p._errs.join(' | '));
    await p._ctx.close();
  }

  /* ---------- 2. 六种失败原因各有各的话 ---------- */
  console.log('\n2. 码的错误文案');
  {
    const p = await boot(browser, {});
    await toSettings(p);
    const cases = [
      ['ABC', /8 位/, '不足 8 位当场拦下'],
      ['SELFCODE', /你自己的码/, '填自己的码'],
      ['USEDCODE', /用过了/, '用过的码'],
      ['PASTCODE', /过期/, '过期的码'],
      ['MNEMBERS', /名下还有别的账号/, '对方名下还有人'],
      ['ZZZZ9999', /没这个码/, '不存在的码']
    ];
    for (const [code, re, label] of cases) {
      await clearToasts(p);
      await typeCode(p, code);
      await p.evaluate(() => document.getElementById('btnMergeClaim').click());
      await sleep(450);
      const t = await lastToast(p);
      chk(label + '：' + re.source.replace(/\\/g, ''), re.test(t), t);
    }
    await p._ctx.close();
  }

  /* ---------- 3. 绑定成功 ---------- */
  console.log('\n3. 绑定成功');
  {
    const p = await boot(browser, {});
    await toSettings(p);
    await clearToasts(p);
    await typeCode(p, 'ABCD2345');
    await p.evaluate(() => document.getElementById('btnMergeClaim').click());
    await sleep(800);
    const t = await lastToast(p);
    chk('成功的提示是「合到一起」而不是泛泛的「成功」', /合到一起/.test(t), t);
    const left = await p.evaluate(() => document.getElementById('mergeCode').value);
    chk('成功后输入框清空，不会误留着码', left === '', left);
    chk('没有报错', p._errs.length === 0, p._errs.join(' | '));
    await p._ctx.close();
  }

  /* ---------- 4. 已经是成员 ---------- */
  console.log('\n4. 已经是别人家的成员');
  {
    const p = await boot(browser, {
      role: 'member',
      members: [
        { owner_id: 'me', name: '13800138000', records: 3, self: true },
        { owner_id: 'other', name: 'xin69534@gmail.com', records: 5, self: false }
      ]
    });
    await toSettings(p);
    const s = await mergeUI(p);
    chk('说明是「已经并到另一个账号下面」', /已经并到/.test(s.state), s.state);
    chk('不能再生成码（该去主账号那边操作）', s.startHidden === true);
    chk('不能再填别的码', s.claimHidden === true);
    chk('能看到「解除合并」', s.leaveHidden === false);

    const rows = await p.evaluate(() =>
      Array.prototype.map.call(document.querySelectorAll('#mergeMembers tr'), (tr) => tr.textContent.replace(/\s+/g, ' ').trim())
    );
    chk('成员表列出两个账号', rows.length === 3, JSON.stringify(rows)); /* 表头 + 2 行 */
    chk('自己那行标了「当前登录」', rows.some((r) => /当前登录/.test(r)), JSON.stringify(rows));
    chk('手机号打码显示（不露完整号）', rows.some((r) => /138\*\*\*\*8000/.test(r)) && !rows.some((r) => /13800138000/.test(r)), JSON.stringify(rows));

    /* 解除要二次确认，不能一点就没 */
    await p.evaluate(() => document.getElementById('btnMergeLeave').click());
    await sleep(400);
    const modal = await p.evaluate(() => ({
      open: !document.getElementById('modalHost').hidden,
      title: document.getElementById('modalTitle').textContent,
      body: document.getElementById('modalBody').textContent
    }));
    chk('解除前弹确认框', modal.open === true, JSON.stringify(modal));
    chk('确认框说清「记录不会消失」', /不会消失/.test(modal.body), modal.body);
    await p._ctx.close();
  }

  /* ---------- 5. 主账号视角 ---------- */
  console.log('\n5. 主账号视角');
  {
    const p = await boot(browser, {
      role: 'root',
      members: [
        { owner_id: 'me', name: 'xin69534@gmail.com', records: 5, self: true },
        { owner_id: 'other', name: '13800138000', records: 3, self: false }
      ]
    });
    await toSettings(p);
    const s = await mergeUI(p);
    chk('说明里点出「主账号」', /主账号/.test(s.state), s.state);
    chk('说清有几个账号共用', /1 个账号/.test(s.state), s.state);
    chk('还能继续拉人（生成码可见）', s.startHidden === false);
    chk('不能再把自己并到别处', s.claimHidden === true);
    chk('能解除（等于解散）', s.leaveHidden === false);
    await p._ctx.close();
  }

  /* ---------- 6. 生成码被拒时不能静默 ---------- */
  console.log('\n6. 生成码失败');
  {
    const p = await boot(browser, { startFail: true });
    await toSettings(p);
    await clearToasts(p);
    await p.evaluate(() => document.getElementById('btnMergeStart').click());
    await sleep(500);
    const t = await lastToast(p);
    chk('已在合并里时生成码会说明原因', /已经在某个合并里|先解除/.test(t), t);
    const btnOff = await p.evaluate(() => document.getElementById('btnMergeStart').disabled);
    chk('失败后按钮恢复可点（否则用户卡死）', btnOff === false);
    await p._ctx.close();
  }

  /* ---------- 7. 管理台的管理员名单 ---------- */
  console.log('\n7. 管理台：管理员名单');
  {
    const p = await boot(browser, { admin: true });
    await p.evaluate(() => { location.hash = 'admin'; });
    await sleep(1100);
    const t = await p.evaluate(() => ({
      card: !!document.getElementById('adminAdmins'),
      text: (document.getElementById('adminAdmins') || {}).textContent || '',
      rows: Array.prototype.map.call(
        document.querySelectorAll('#adminAdmins tr'),
        (tr) => ({ text: tr.textContent.replace(/\s+/g, ' ').trim(), del: !!tr.querySelector('[data-deladmin]') })
      )
    }));
    chk('管理台有「管理员」卡片', t.card === true);
    chk('名单有表头 + 3 行', t.rows.length === 4, JSON.stringify(t.rows));
    const anchorRow = t.rows.find((r) => /锚点/.test(r.text)) || {};
    chk('锚点那行标了「（锚点）」', !!anchorRow.text, JSON.stringify(anchorRow));
    chk('锚点那行没有「移除」按钮', anchorRow.del === false);
    const selfRow = t.rows.find((r) => /（你）/.test(r.text)) || {};
    chk('自己那行标了「（你）」且没有移除按钮', !!selfRow.text && selfRow.del === false, JSON.stringify(selfRow));
    const otherRow = t.rows.find((r) => /2876174392@qq\.com/.test(r.text)) || {};
    chk('别人的那行有「移除」按钮', otherRow.del === true, JSON.stringify(otherRow));

    /* 加管理员：找不到人要说清楚「对方得先登录用过一次」 */
    await p.evaluate(() => {
      document.getElementById('adminNewAdmin').value = 'nobody@nowhere.com';
      document.getElementById('btnAdminGrant').click();
    });
    await sleep(600);
    const msg1 = await p.evaluate(() => document.getElementById('adminAdminMsg').textContent);
    chk('加不存在的账号时提示「对方得先登录过一次」', /登录过一次/.test(msg1), msg1);

    await p.evaluate(() => {
      document.getElementById('adminNewAdmin').value = '2876174392@qq.com';
      document.getElementById('btnAdminGrant').click();
    });
    await sleep(600);
    const msg2 = await p.evaluate(() => document.getElementById('adminAdminMsg').textContent);
    chk('加成功能给明确回执', /已加为管理员/.test(msg2), msg2);

    /* 重发一次性码：要二次确认，并把新码显示出来 */
    await p.evaluate(() => document.getElementById('btnAdminRotate').click());
    await sleep(400);
    const m2 = await p.evaluate(() => !document.getElementById('modalHost').hidden);
    chk('重发前弹确认框', m2 === true);
    await p.evaluate(() => document.getElementById('modalOk').click());
    await sleep(600);
    const msg3 = await p.evaluate(() => document.getElementById('adminAdminMsg').textContent);
    chk('重发后显示新码并说明「平时无效」', /TSADM-MOCKROTATED/.test(msg3) && /平时无效/.test(msg3), msg3);

    chk('管理台没有报错', p._errs.length === 0, p._errs.join(' | '));
    await p._ctx.close();
  }

  /* ---------- 8. 非管理员看不到这些 ---------- */
  console.log('\n8. 非管理员');
  {
    const p = await boot(browser, { admin: false });
    await p.evaluate(() => { location.hash = 'admin'; });
    await sleep(900);
    const t = await p.evaluate(() => ({
      navHidden: document.getElementById('navAdmin').hidden,
      notAdmin: /不是管理员/.test((document.getElementById('adminState') || {}).textContent || '')
    }));
    chk('非管理员看不到管理台入口', t.navHidden === true);
    chk('设置页明说不是管理员', t.notAdmin === true);
    await p._ctx.close();
  }

  await browser.close();
  console.log('\n' + (fail ? '有失败项：' + bad.join('；') : '全部通过') + '：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();

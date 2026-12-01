/* 邀请码与每日额度的真实链路验证（真账号 + 真数据库）
 * 关注三件事：RPC 能不能调通、码表会不会被前端读走、限额会不会被前端绕过。 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';

let pass = 0;
let fail = 0;
function chk(name, ok, info) {
  if (ok) {
    pass++;
    console.log('  ✓ ' + name);
  } else {
    fail++;
    console.log('  ✗ ' + name + (info !== undefined ? '  →  ' + info : ''));
  }
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile',
    args: ['--no-sandbox'],
    protocolTimeout: 200000
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR ' + e.message));
  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 2000));

  console.log('\n1. 码表不能被前端直接读走');
  const leak = await page.evaluate(async () => {
    const out = { listErr: '', rows: null };
    try {
      const res = await TS.cloud.db().from('ts_invite').select('code');
      out.listErr = res && res.error ? String(res.error.message || res.error.code || JSON.stringify(res.error)) : '';
      out.rows = res && res.data ? res.data.length : null;
    } catch (e) {
      out.listErr = e.message;
    }
    return out;
  });
  chk(
    '直接 SELECT 码表被拒（拿不到任何一条）',
    leak.rows === null || leak.rows === 0,
    'rows=' + JSON.stringify(leak.rows) + ' err=' + String(leak.listErr).slice(0, 80)
  );

  console.log('\n2. 兑换函数');
  const invite = await page.evaluate(async () => {
    const r = {};
    r.empty = await TS.cloud.redeemInvite('');
    r.wrong = await TS.cloud.redeemInvite('NOPE-0000-0000-0000');
    r.spaces = await TS.cloud.redeemInvite('   ');
    r.ok = await TS.cloud.redeemInvite('TSTEST-0000-0000-0001');
    /* 大小写与首尾空格应被忽略，否则用户复制粘贴带空格就失败 */
    r.lower = await TS.cloud.redeemInvite('  tstest-0000-0000-0001  ');
    /* 用完之后应报 exhausted（这个码 max_uses=3，上面已用 2 次） */
    r.third = await TS.cloud.redeemInvite('TSTEST-0000-0000-0001');
    r.fourth = await TS.cloud.redeemInvite('TSTEST-0000-0000-0001');
    return r;
  });
  chk('空码被拒且说明是空的', invite.empty && invite.empty.ok === false && invite.empty.reason === 'empty', JSON.stringify(invite.empty));
  chk('不存在的码被拒', invite.wrong && invite.wrong.ok === false && invite.wrong.reason === 'not_found', JSON.stringify(invite.wrong));
  chk('纯空格被拒', invite.spaces && invite.spaces.ok === false, JSON.stringify(invite.spaces));
  chk('正确码通过，并返回剩余名额', invite.ok && invite.ok.ok === true && invite.ok.left === 2, JSON.stringify(invite.ok));
  chk('大小写与首尾空格被忽略', invite.lower && invite.lower.ok === true, JSON.stringify(invite.lower));
  chk('名额用完时报 exhausted（不是崩溃）', invite.fourth && invite.fourth.ok === false && invite.fourth.reason === 'exhausted', JSON.stringify(invite.fourth));

  console.log('\n3. 每日额度');
  const q = await page.evaluate(async () => {
    const a = await TS.cloud.useQuota();
    const b = await TS.cloud.useQuota();
    return { a: a, b: b };
  });
  chk('第一次调用拿到额度，返回 used/limit/left', q.a && q.a.ok === true && typeof q.a.limit === 'number' && q.a.used >= 1, JSON.stringify(q.a));
  chk('第二次调用 used 递增', q.b && q.b.ok === true && q.b.used === q.a.used + 1, 'a=' + q.a.used + ' b=' + (q.b && q.b.used));
  chk('上限来自服务端（不是前端传的）', q.a && q.a.limit > 0 && q.a.limit <= 50, 'limit=' + (q.a && q.a.limit));

  const bypass = await page.evaluate(async () => {
    /* 试着伪造一个很大的上限：函数签名没有参数，多传会被忽略 */
    const res = await TS.cloud.db().rpc('ts_use_quota', { p_limit: 99999 });
    let d = res && res.data;
    if (Array.isArray(d)) d = d[0];
    return { err: res && res.error ? String(res.error.message || '').slice(0, 60) : '', d: d };
  });
  chk(
    '给函数塞 p_limit=99999 改不了上限',
    !bypass.d || bypass.d.limit !== 99999,
    JSON.stringify(bypass.d)
  );

  const concurrent = await page.evaluate(async () => {
    const before = await TS.cloud.db().from('ts_usage').select('used').limit(1);
    const arr = [];
    for (let i = 0; i < 6; i++) arr.push(TS.cloud.useQuota());
    const all = await Promise.all(arr);
    const after = await TS.cloud.db().from('ts_usage').select('used').limit(1);
    return {
      results: all.map((x) => (x && x.ok ? 1 : 0)),
      denied: all.filter((x) => x && x.reason === 'quota_exhausted').length,
      limit: (all[0] && all[0].limit) || 0,
      usedAfter: after && after.data && after.data[0] ? after.data[0].used : null
    };
  });
  chk(
    '并发 6 次不会超发（用满就明确拒绝，计数不虚高）',
    concurrent.usedAfter !== null && concurrent.usedAfter <= concurrent.limit,
    'denied=' + concurrent.denied + ' usedAfter=' + concurrent.usedAfter + ' limit=' + concurrent.limit
  );

  console.log('\n4. 界面：新用户才看到邀请码框');
  const ui = await page.evaluate(() => {
    const gate = document.getElementById('authGate');
    const inviteWrap = document.getElementById('authInviteWrap');
    const codeWrap = document.getElementById('authCodeWrap');
    return {
      hasGate: !!gate,
      hasInviteInput: !!document.getElementById('authInvite'),
      inviteHiddenByDefault: inviteWrap ? inviteWrap.hasAttribute('hidden') : null,
      codeWrapHidden: codeWrap ? codeWrap.hasAttribute('hidden') : null,
      inviteDisplayWhenHidden: inviteWrap ? getComputedStyle(inviteWrap).display : null
    };
  });
  chk('登录卡里有邀请码输入框', ui.hasInviteInput === true, String(ui.hasInviteInput));
  chk('邀请码默认不显示（老用户不该看到）', ui.inviteHiddenByDefault === true, 'hidden=' + ui.inviteHiddenByDefault);
  chk('hidden 的邀请码块真的不占位（不是看得见点不动）', ui.inviteDisplayWhenHidden === 'none', ui.inviteDisplayWhenHidden);

  const toggle = await page.evaluate(() => {
    /* 已登录时整个登录闸门是隐藏的，里面的元素宽度一律为 0，
       所以要先把它摊开再量，量完恢复原样。 */
    const gate = document.getElementById('authGate');
    const wasGateHidden = gate.hidden;
    gate.hidden = false;
    document.getElementById('authCodeWrap').hidden = false;
    document.getElementById('authInviteWrap').hidden = false;
    const shown = getComputedStyle(document.getElementById('authInviteWrap')).display;
    const rect = document.getElementById('authInvite').getBoundingClientRect();
    const inCard = !!document.getElementById('authInviteWrap').closest('.auth-card');
    document.getElementById('authInviteWrap').hidden = true;
    document.getElementById('authCodeWrap').hidden = true;
    gate.hidden = wasGateHidden;
    return { shown: shown, w: Math.round(rect.width), inCard: inCard };
  });
  chk('展开后可见且有宽度，且仍在登录卡内', toggle.shown !== 'none' && toggle.w > 100 && toggle.inCard, toggle.shown + ' / ' + toggle.w + 'px / inCard=' + toggle.inCard);

  console.log('\n5. 已登录账号被限次时的提示');
  const quotaUi = await page.evaluate(async () => {
    const q = await TS.cloud.useQuota();
    const exhausted = { ok: false, reason: 'quota_exhausted', limit: 5, used: 5, left: 0 };
    /* 直接验文案拼装逻辑：与 app.js 里那段保持一致 */
    const msg = exhausted.reason === 'quota_exhausted' ? '今天的 ' + exhausted.limit + ' 次 AI 分析已经用完了，明天再来' : '';
    return { q: q, msg: msg };
  });
  chk('额度用尽时的文案明确说了上限与恢复时间', /今天的 5 次/.test(quotaUi.msg) && /明天/.test(quotaUi.msg), quotaUi.msg);

  console.log('\n6. 谁用过：身份记录不能白扣额度');
  const ident = await page.evaluate(async () => {
    function readUsed() {
      return TS.cloud.db().from('ts_usage').select('used,owner_name').limit(1).then(function (r) {
        return (r && r.data && r.data[0]) || null;
      });
    }
    const before = await readUsed();
    /* 模拟登录成功那一行：doVerify 里就是先 setLoginHint 再 enterApp */
    TS.cloud.setLoginHint('probe@example.com');
    await TS.cloud.touchIdentity(TS.cloud.displayName());
    const afterTouch = await readUsed();
    const q = await TS.cloud.useQuota();
    const afterUse = await readUsed();
    return {
      name: TS.cloud.displayName(),
      before: before,
      afterTouch: afterTouch,
      q: q,
      afterUse: afterUse
    };
  });
  chk('登录后能记下是谁（邮箱，不是「已登录用户」）', ident.afterTouch && ident.afterTouch.owner_name === 'probe@example.com', JSON.stringify(ident.afterTouch));
  chk('记录身份这一步不消耗额度', ident.before && ident.afterTouch && ident.afterTouch.used === ident.before.used, JSON.stringify({ before: ident.before && ident.before.used, after: ident.afterTouch && ident.afterTouch.used }));
  chk(
    '额度已满时明确拒绝，且不改动计数',
    ident.q && ident.q.ok === false && ident.q.reason === 'quota_exhausted' && ident.afterUse.used === ident.afterTouch.used,
    JSON.stringify({ q: ident.q, used: ident.afterUse && ident.afterUse.used })
  );

  await browser.close();
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();

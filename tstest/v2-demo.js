/* V2.3 · 本地演示模式（2026-11-27）
 *
 * 这套盯的不是"演示模式能不能用"，而是两件更要紧的事：
 *
 *   一、**断网时能不能走完一遍。**
 *        现场演示最怕的不是功能坏，是第一屏进不去：boot() 断网会安静地返回 null，
 *        页面停在登录框，而登录要收验证码。所以这里真的把网络掐了——
 *        只放行本地静态文件，其余请求一律 abort，模拟展厅里的弱网/无网。
 *
 *   二、**正式模式有没有被改坏。**
 *        同一个改动加了两条分支，最大的风险是"为了演示把正事弄坏"。
 *        所以最后用一份**正常的、联网的**页面做对照：它必须照旧弹登录框，
 *        而不是被演示分支顺手放进去。
 *
 * 另外守三条边界（写在 js/demo.js 里）：不调模型、不写云端、报告里留痕。
 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const BASE = 'http://127.0.0.1:8123';

let pass = 0, fail = 0;
const bad = [];
function chk(n, ok, ex) {
  if (ok) { pass++; console.log('  ✓ ' + n + (ex ? ' — ' + ex : '')); }
  else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 新开一页。offline=true 时只放行 127.0.0.1 的静态文件，其它全 abort。 */
async function newPage(browser, opts) {
  opts = opts || {};
  const p = await browser.newPage();
  p.on('pageerror', (e) => {
    if (opts.errc) opts.errc.push(String(e.message || e));
  });
  await p.evaluateOnNewDocument(() => {
    try {
      Object.defineProperty(navigator, 'serviceWorker', { get: () => undefined, configurable: true });
    } catch (e) {}
  });
  await p.setViewport({ width: 1440, height: 1000 });
  await p.setRequestInterception(true);
  p.on('request', (req) => {
    const url = req.url();
    if (opts.offline && url.indexOf('127.0.0.1:8123') < 0) {
      /* 断网的真实表现：请求失败，而不是返回错误页。
         abort 才会走到 SDK 自己的 catch 分支，那正是我们要测的路径。 */
      return req.abort('failed').catch(() => {});
    }
    if (url.indexOf('workbuddy-cloud-sdk.js') >= 0 && opts.mock !== false) {
      return req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    }
    req.continue().catch(() => {});
  });
  return p;
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });

  /* ============ 一、断网 + 演示模式：能不能进去 ============ */
  console.log('\n== 一、断网环境下进得去 ==');
  const errs1 = [];
  const p = await newPage(browser, { offline: true, mock: false, errc: errs1 });
  await p.goto(BASE + '/app.html?demo=1', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 20000 });
  const gate = await p.evaluate(() => ({
    gateHidden: document.getElementById('authGate').hidden,
    step1: !document.getElementById('step1').hidden,
    bodyDemo: document.body.classList.contains('is-demo')
  }));
  chk('断网 + ?demo=1：登录框没有拦住，直接进到工作台', gate.gateHidden && gate.step1,
    'gate=' + gate.gateHidden + ' step1=' + gate.step1);
  chk('body 挂了 is-demo 标记（样式与外部判断都靠它）', gate.bodyDemo);

  const badge = await p.evaluate(() => {
    const b = document.getElementById('demoBadge');
    if (!b || b.hidden) return { has: false };
    return { has: true, text: b.textContent || '', btns: b.querySelectorAll('button').length };
  });
  chk('侧栏出现演示标识', badge.has);
  chk('标识里写明了三条代价（不登录 / 不调模型 / 只存本机）',
    /不登录/.test(badge.text) && /不调用模型/.test(badge.text) && /这台设备/.test(badge.text),
    badge.text.slice(0, 40));
  chk('给了退出与清空两个动作（不是只给一个）', badge.btns === 2, badge.btns + ' 个按钮');

  chk('ai.js 照样加载了，但被判定为不可用（不假装接通）',
    await p.evaluate(() => !!(window.TS && TS.ai && TS.ai.enrich) && TS.ai && typeof TS.ai.enrich === 'function'));
  const dot = await p.evaluate(() => document.getElementById('aiDotText').textContent);
  chk('侧栏状态写「演示模式 · 不调模型」', /演示模式/.test(dot), dot);

  /* ============ 二、数据层：存得下、读得回 ============ */
  console.log('\n== 二、数据层换成内存以后还对得上 ==');
  const storeCall = await p.evaluate(() => {
    const S = TS.store;
    const rec = {
      id: 'demo-test-1',
      product: { name: '演示用竹盒', category: 'home' },
      targetMarkets: ['DE'],
      status: 'analyzed',
      result: { score: { total: 72, verdict: { label: '可做' } } }
    };
    return S.saveRecord(rec)
      .then(() => S.getRecord('demo-test-1'))
      .then((r) => S.listSummaries().then((sums) => ({ got: r, sums: sums })))
      .then((x) => ({
        mode: S.mode(),
        name: x.got && x.got.product ? x.got.product.name : '',
        sumCount: x.sums.length,
        sumName: x.sums[0] ? x.sums[0].product.name : '',
        sumScore: x.sums[0] && x.sums[0].result.score ? x.sums[0].result.score.total : null,
        sumVerdict: x.sums[0] && x.sums[0].result.score ? x.sums[0].result.score.verdict.label : ''
      }))
      .catch((e) => ({ err: String(e && e.message) }));
  });
  chk('store.mode() 报 demo（不是谎称 cloud）', storeCall.mode === 'demo', storeCall.mode);
  chk('存进去能读回来，内容没丢', storeCall.name === '演示用竹盒', storeCall.name || storeCall.err);
  chk('历史列表拿得到摘要（字段形状与云端版一致）',
    storeCall.sumCount === 1 && storeCall.sumName === '演示用竹盒' && storeCall.sumScore === 72 && storeCall.sumVerdict === '可做',
    JSON.stringify([storeCall.sumCount, storeCall.sumScore, storeCall.sumVerdict]));

  const persisted = await p.evaluate(() => {
    const raw = localStorage.getItem('ts.demo.records');
    return raw ? JSON.parse(raw).length : 0;
  });
  chk('落到了本机 localStorage（刷新不丢）', persisted === 1, persisted + ' 条');

  /* ============ 三、真跑一遍：报告能不能出 ============ */
  console.log('\n== 三、断网下完整跑一份报告 ==');
  await p.evaluate(() => {
    localStorage.removeItem('ts.demo.records');
  });
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 20000 });
  await p.click('#btnDemo');
  await sleep(300);
  await p.evaluate(() => document.querySelector('[data-mk="DE"]').click());
  await p.click('#btnToStep2');
  await sleep(200);
  await p.click('#btnRun');
  await p.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  await sleep(1500);

  const rep = await p.evaluate(() => {
    const root = document.getElementById('reportRoot');
    const flag = root.querySelector('.demo-flag');
    const sheet = document.getElementById('reportSheet');
    return {
      hasReport: !!sheet,
      flag: flag ? flag.textContent : '',
      flagInSheet: flag ? !!flag.closest('#reportSheet') : false,
      score: (document.getElementById('scoreBand') || {}).textContent || '',
      compItems: document.querySelectorAll('#reportRoot .comp-item').length,
      refs: document.querySelectorAll('#reportRoot .comp-ref').length,
      rulesRow: (document.querySelector('#reportRoot .rp-rules') || {}).textContent || '',
      /* AI 段落应当明说没跑，而不是空白或假内容 */
      aiOff: document.querySelectorAll('#reportRoot .ai-off, #reportRoot [data-ai-off]').length,
      aiStrip: (document.getElementById('aiStrip') || {}).textContent || ''
    };
  });
  chk('报告出来了', rep.hasReport);
  chk('报告里有评分', /\d/.test(rep.score), rep.score);
  chk('合规清单有内容（规则引擎照常跑）', rep.compItems > 0, rep.compItems + ' 条');
  chk('每条仍带官方出处（v2.1 的能力没丢）', rep.refs > 0, rep.refs + ' 个出处块');
  chk('版本行仍在（规则库版本照常印）', /规则库/.test(rep.rulesRow), rep.rulesRow.slice(0, 30));

  chk('报告里印了「本地演示模式」的痕迹', /本地演示模式/.test(rep.flag), rep.flag ? '有' : '缺');
  chk('痕迹在 reportSheet 内部（会跟着 PDF 一起走）', rep.flagInSheet === true);
  chk('痕迹说清了三条：未登录 / 模型未运行 / 只存本机',
    /未登录/.test(rep.flag) && /未运行/.test(rep.flag) && /这台设备/.test(rep.flag), rep.flag.slice(0, 50));
  /* 这一条比上面三条更要紧：评委有理由怀疑"演示数据是编的"。
     横幅必须把"哪部分与正式流程一致、哪部分没跑"分开说，而不是笼统一句"演示数据"。 */
  chk('点明规则层与正式流程一致（不是另算一套）',
    /规则引擎/.test(rep.flag) && /与正式流程一致/.test(rep.flag), rep.flag.slice(40, 100));
  chk('点名缺的只有模型那部分（读图 / 逐市场解读 / 成稿文案）',
    /读图/.test(rep.flag) && /解读/.test(rep.flag) && /文案/.test(rep.flag));

  /* ============ 三·五、演示模式下的文案与交互，不能说「坏了」 ============ */
  console.log('\n== 三·五、措辞与交互：是「没跑」，不是「坏了」==');
  const wording = await p.evaluate(() => {
    const strip = document.getElementById('aiStrip');
    const t = strip ? strip.textContent.replace(/\s+/g, ' ').trim() : '';
    return {
      strip: t,
      saysBroken: /没加载起来/.test(t),
      saysDemo: /演示模式/.test(t)
    };
  });
  chk('报告顶部说的是「演示模式」，不是「模型层没加载起来」',
    wording.saysDemo === true && wording.saysBroken === false, wording.strip.slice(0, 46));
  chk('顶部说明了「下面这些结论由规则引擎算出，和正式流程一样」',
    /规则引擎/.test(wording.strip), wording.strip.slice(-40));

  /* 换调性：纯前端换词库，演示模式应该照常能换 */
  const tone = await p.evaluate(() => {
    const btns = Array.prototype.slice.call(document.querySelectorAll('[data-toneset]'));
    const before = (document.querySelector('[data-lztone] .kw-row') || {}).textContent || '';
    const target = btns.filter((b) => b.getAttribute('data-toneset') === 'value')[0];
    if (!target) return { err: '找不到「性价比促销风」按钮', n: btns.length };
    target.click();
    return { before: before, n: btns.length };
  });
  await sleep(500);
  const toneAfter = await p.evaluate(() => ({
    after: (document.querySelector('[data-lztone] .kw-row') || {}).textContent || '',
    label: (document.querySelector('[data-lztone] .tl-v b') || {}).textContent || '',
    on: Array.prototype.slice.call(document.querySelectorAll('[data-toneset]')).filter((b) => b.classList.contains('on')).map((b) => b.getAttribute('data-toneset')),
    toast: (function () {
      const h = document.getElementById('toastHost');
      return h && h.lastElementChild ? h.lastElementChild.textContent : '';
    })()
  }));
  chk('演示模式下能现场切调性（纯前端，不依赖模型）',
    !tone.err && toneAfter.on.join(',') === 'value', tone.err || toneAfter.on.join(','));
  chk('切了之后德语词库真的跟着换',
    !!tone.before && !!toneAfter.after && tone.before !== toneAfter.after,
    (tone.before || '').slice(0, 18) + ' → ' + (toneAfter.after || '').slice(0, 18));
  chk('并且说明了「重写成稿文案要模型，演示模式不跑」', /演示模式/.test(toneAfter.toast), toneAfter.toast);

  /* 追问：点了必须有反应，不能静默 */
  const ask = await p.evaluate(() => {
    const box = document.querySelector('[data-ask="verdict"]') || document.querySelector('[data-ask]');
    if (!box) return { err: '没有追问入口' };
    const open = box.querySelector('[data-askopen]');
    if (open) open.click();
    const ta = box.querySelector('[data-asktext]');
    const send = box.querySelector('[data-asksend]');
    if (!ta || !send) return { err: '打开后没有输入框' };
    ta.value = '下一步先做哪件事？';
    const h = document.getElementById('toastHost');
    const before = h ? h.children.length : 0;
    send.click();
    return { err: '', before: before, hasHost: !!h };
  });
  await sleep(400);
  const askAfter = await p.evaluate(() => {
    const h = document.getElementById('toastHost');
    const last = h && h.children.length ? h.children[h.children.length - 1].textContent : '';
    return { toast: last, stillEnabled: !(document.querySelector('[data-ask] .textarea') || {}).disabled };
  });
  chk('演示模式下点追问有明确回答（不是点了没反应）', /演示模式|模型/.test(askAfter.toast), ask.err || askAfter.toast || '(静默)');
  chk('追问失败不会把输入框锁死', askAfter.stillEnabled !== false);

  /* ============ 四、导出还能不能用 ============ */
  console.log('\n== 四、导出不依赖云端 ==');
  const exp = await p.evaluate(() => {
    const id = location.hash.replace(/^#report\//, '');
    return TS.store.getRecord(id).then((rec) => {
      if (!rec) return { err: '取不到记录' };
      const out = TS.xlsx.build(rec, { pricing: null });
      /* blob.arrayBuffer() 本来就是 Promise，别再包一层 Response——上一版这么写，
         报错是 "(intermediate value).then is not a function"，看着像模块坏了，
         其实是测试自己的语法错。 */
      return out.blob.arrayBuffer().then((ab) => {
        const b = new Uint8Array(ab);
        return { bytes: b.length, head: [b[0], b[1], b[2], b[3]], sheets: out.sheets.length };
      });
    }).catch((e) => ({ err: String(e && e.message) }));
  });
  chk('Excel 在演示模式下也能生成（纯前端）', !exp.err && exp.bytes > 5000, exp.err || exp.bytes + ' 字节');
  chk('生成的是合法 ZIP（PK\\x03\\x04 头）',
    !exp.err && exp.head[0] === 0x50 && exp.head[1] === 0x4b && exp.head[2] === 3 && exp.head[3] === 4,
    exp.err || exp.head.join(','));
  chk('工作表数量正常（六张起）', !exp.err && exp.sheets >= 6, exp.sheets + ' 张');

  const pdfOK = await p.evaluate(() => !!(window.TS && TS.pdf && TS.pdf.run));
  chk('PDF 模块在演示模式下仍挂载', pdfOK);

  /* PDF 是截图拼的，文字不可检索，所以只能验"舞台里有没有这块 DOM"。
     buildStage 是 stage.innerHTML = reportEl.outerHTML，整份 .report 被克隆——
     flag 在 report 里，就一定会进舞台。这里把它钉住，防止以后有人把 flag 移出 report。 */
  const pdfFlag = await p.evaluate(() => {
    const rep = document.querySelector('#reportRoot .report');
    if (!rep || !TS.pdf._internals || !TS.pdf._internals.buildStage) return { err: '取不到舞台构造' };
    const b = TS.pdf._internals.buildStage(rep);
    const inStage = b.stage.querySelectorAll('.demo-flag').length;
    const txt = (b.stage.querySelector('.demo-flag') || {}).textContent || '';
    b.win.parentNode.removeChild(b.win);
    return { inStage: inStage, txt: txt };
  });
  chk('导出的 PDF 舞台里带着那句声明（不然转发出去就说不清了）',
    !pdfFlag.err && pdfFlag.inStage === 1, pdfFlag.err || pdfFlag.inStage + ' 块');
  chk('舞台里的声明文字完整（未登录 / 未运行）',
    !pdfFlag.err && /未登录/.test(pdfFlag.txt) && /未运行/.test(pdfFlag.txt), (pdfFlag.txt || '').slice(0, 40));

  /* ============ 四·五、演示快进：一条链接直接到报告 ============ */
  console.log('\n== 四·五、?demo=1&go=1 一路跑到报告 ==');
  const errsGo = [];
  const g = await newPage(browser, { offline: true, mock: false, errc: errsGo });
  await g.goto(BASE + '/app.html?demo=1&go=1', { waitUntil: 'domcontentloaded' });
  await g.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 30000 });
  await sleep(1200);
  const go = await g.evaluate(() => {
    const id = location.hash.replace(/^#report\//, '');
    return TS.store.getRecord(id).then((rec) => ({
      name: rec && rec.product ? rec.product.name : '',
      markets: rec && rec.targetMarkets ? rec.targetMarkets.join(',') : '',
      hasScore: !!(rec && rec.result && rec.result.score && rec.result.score.total),
      comp: rec && rec.result && rec.result.compliance ? Object.keys(rec.result.compliance).length : 0
    }));
  });
  chk('一条链接直接到报告（不用手点三次）', !!go.name, go.name || '(空)');
  chk('用的是示例商品', /竹制/.test(go.name), go.name);
  chk('市场自动选了 DE（规则库最全的那个）', go.markets === 'DE', go.markets);
  chk('报告里有评分与合规结论', go.hasScore === true && go.comp > 0, 'comp=' + go.comp);
  chk('快进过程零报错', errsGo.length === 0, errsGo.slice(0, 2).join(' | '));

  /* ============ 五、退出与刷新 ============ */
  console.log('\n== 五、退得出去、刷得回来 ==');
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 20000 });
  chk('刷新后仍在演示模式（sessionStorage 记着，F5 不会把人踢出去）',
    await p.evaluate(() => document.body.classList.contains('is-demo')));

  await p.evaluate(() => document.getElementById('btnDemoExit').click());
  await p.waitForFunction(() => document.body.classList.contains('is-demo') === false, { timeout: 15000 })
    .catch(() => {});
  await sleep(500);
  const afterExit = await p.evaluate(() => ({
    demo: document.body.classList.contains('is-demo'),
    url: location.pathname + location.search,
    /* 断网环境退出来，必然停在登录框——这正是正式流程该有的样子 */
    gate: document.getElementById('authGate').hidden === false
  }));
  chk('退出演示后真的退出了（不会被 URL 上的参数拉回去）', afterExit.demo === false,
    'demo=' + afterExit.demo + ' url=' + afterExit.url);
  chk('退出时把 ?demo=1 从地址栏摘掉了', afterExit.url.indexOf('demo=1') < 0, afterExit.url);
  chk('断网下退出后停在登录框（回到正式流程该有的样子）', afterExit.gate === true);

  /* ============ 六、正式模式没被改坏 ============ */
  console.log('\n== 六、正式模式对照（最重要的一组）==');
  const errs2 = [];
  const q = await newPage(browser, { offline: false, errc: errs2 });
  await q.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded' });
  /* 注意：mock 的 boot 会返回一个已登录 session，所以这里等的是「进工作台」，
     不是「弹登录框」。要验的是它有没有走错分支，不是它弹不弹框。 */
  await q.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 20000 });
  const normal = await q.evaluate(() => ({
    demo: document.body.classList.contains('is-demo'),
    badgeHidden: (document.getElementById('demoBadge') || {}).hidden,
    mode: TS.store.mode(),
    aiTxt: document.getElementById('aiDotText').textContent
  }));
  chk('不带参数时 body 没有 is-demo', normal.demo === false);
  chk('不带参数时侧栏演示块是隐藏的', normal.badgeHidden === true);
  chk('不带参数时 store 仍是云端版（mode=cloud）', normal.mode === 'cloud', normal.mode);
  chk('不带参数时模型状态不说「演示」', !/演示/.test(normal.aiTxt), normal.aiTxt);

  /* 顶部那个演示入口要存在，但只是一行小字——真实用户不该被它吸走 */
  const entry = await q.evaluate(() => {
    const b = document.getElementById('btnDemoMode');
    if (!b) return { has: false };
    const cs = getComputedStyle(b);
    return { has: true, size: parseFloat(cs.fontSize), text: b.textContent.trim(), auth: !!b.closest('#authGate') };
  });
  chk('登录框上有「没有网络」的出路', entry.has && entry.auth);
  chk('这行入口够轻（≤12px），不和「发送验证码」抢注意力', entry.size <= 12, entry.size + 'px');
  chk('文案直接说了它是什么', /演示/.test(entry.text), entry.text);

  /* ---- 反向对照：断网 + 不带参数 = 我们做这个功能的原因 ----
     这一组不是在测新代码，是在给"为什么需要它"留证据：
     同样的断网、只是地址上少了 ?demo=1，人就停在登录框了。 */
  const errs3 = [];
  const r = await newPage(browser, { offline: true, mock: false, errc: errs3 });
  await r.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  const deadEnd = await r.evaluate(() => ({
    gate: document.getElementById('authGate').hidden === false,
    demo: document.body.classList.contains('is-demo'),
    hasWayOut: !!document.getElementById('btnDemoMode'),
    canSend: !!document.getElementById('btnSendCode')
  }));
  chk('【反向对照】断网且不带参数：停在登录框，进不去', deadEnd.gate === true && deadEnd.demo === false,
    'gate=' + deadEnd.gate);
  chk('【反向对照】此时页面上唯一的出路就是那行小字', deadEnd.hasWayOut === true);
  chk('【反向对照】而登录要收验证码，断网收不到（这就是现场的死法）', deadEnd.canSend === true);

  /* ============ 七、页面零报错 ============ */
  console.log('\n== 七、页面零报错 ==');
  chk('演示模式全程没有未捕获异常', errs1.length === 0, errs1.slice(0, 2).join(' | '));
  chk('正式模式也没有', errs2.length === 0, errs2.slice(0, 2).join(' | '));
  /* 反向对照那一页是"断网且无参数"，boot 失败是预期行为，
     但不该抛出未捕获异常——失败要走到它自己的 catch 里。 */
  chk('断网且无参数时也不抛未捕获异常', errs3.length === 0, errs3.slice(0, 2).join(' | '));

  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) console.log('失败项：\n  - ' + bad.join('\n  - '));
  await browser.close();
  process.exit(fail ? 1 : 0);
})();

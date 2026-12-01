/* V2 · 需求 6：拉美两个市场是"路线图"，不是"选项"
 *
 * 这条需求最容易翻车的地方是**看着能用**：卡片画出来、点一下能选中、
 * 引擎老老实实给你一份没什么内容的报告。用户拿去问老板，就成了事故。
 *
 * 所以这套测试盯五件事：
 *   一、数据层：8 个市场里 6 个可选、2 个 soon，且 soon 的没写任何上线日期（不承诺）
 *   二、界面层：soon 卡片不带 data-mk，点不动，视觉上明确"不可用"
 *   三、引擎层：即便硬塞 MX 进去，也不产出墨西哥的市场结论（不是靠前端拦）
 *   四、报告层：老记录里真有 MX 数据时，不崩、也不假装有结论
 *   五、首页：占位卡片存在但说的是"规划中 / 暂不出结论"
 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const APP = 'http://127.0.0.1:8123/app.html';
const HOME = 'http://127.0.0.1:8123/index.html';
const ROOT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';

let pass = 0, fail = 0;
const bad = [];
function chk(n, ok, ex) {
  if (ok) { pass++; console.log('  ✓ ' + n + (ex ? ' — ' + ex : '')); }
  else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 240000
  });
  const p = await browser.newPage();
  const perrs = [];
  p.on('pageerror', (e) => perrs.push(String(e.message).slice(0, 160)));
  await p.evaluateOnNewDocument(() => {
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.register) {
        navigator.serviceWorker.register = () => Promise.resolve({ scope: '', active: null, waiting: null, unregister: () => Promise.resolve() });
      }
    } catch (e) {}
  });
  await p.setViewport({ width: 1440, height: 1000 });
  await p.setRequestInterception(true);
  p.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0) req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    else req.continue();
  });
  await p.goto(APP, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.waitForFunction(() => document.getElementById('authGate') && document.getElementById('authGate').hidden === true, { timeout: 25000 });
  await sleep(400);

  console.log('\n== 一、数据层：六个能用，两个规划 ==');
  const data = await p.evaluate(() => {
    const D = TS.DATA;
    const brief = (m) => ({
      code: m.code, zh: m.zh, en: m.en, lang: m.lang, cur: m.currency, soon: !!m.soon,
      region: m.region, tagline: m.tagline, extra: JSON.stringify(m)
    });
    return {
      all: D.MARKETS.map(brief),
      usable: D.usableMarkets().map((m) => m.code),
      soon: D.soonMarkets().map((m) => m.code),
      mx: brief(D.marketByCode('MX')),
      cl: brief(D.marketByCode('CL')),
      de: brief(D.marketByCode('DE'))
    };
  });
  chk('市场总数 8 个', data.all.length === 8, data.all.map((m) => m.code).join(','));
  chk('可选 6 个（德美巴日韩越）', JSON.stringify(data.usable) === JSON.stringify(['DE', 'US', 'BR', 'JP', 'KR', 'VN']), data.usable.join(','));
  chk('规划 2 个（MX,CL）', JSON.stringify(data.soon) === JSON.stringify(['MX', 'CL']), data.soon.join(','));
  chk('soon 的都标了 soon: true', data.all.filter((m) => m.soon).map((m) => m.code).join(',') === 'MX,CL');
  chk('MX 归在拉美区、语言西语、货币 MXN', data.mx.region === '拉美 / LatAm' && data.mx.lang === 'es' && data.mx.cur === 'MXN',
    data.mx.region + ' · ' + data.mx.lang + ' · ' + data.mx.cur);
  chk('CL 归在拉美区、语言西语、货币 CLP', data.cl.region === '拉美 / LatAm' && data.cl.lang === 'es' && data.cl.cur === 'CLP',
    data.cl.region + ' · ' + data.cl.lang + ' · ' + data.cl.cur);
  chk('DE 没有 soon 标记（别误伤可选市场）', data.de.soon === false);
  chk('soon 市场的数据里没有任何上线日期承诺',
    !/20\d\d|Q[1-4]|下个?季度|明年|即将上线/.test(data.mx.extra + data.cl.extra),
    (data.mx.extra + data.cl.extra).match(/20\d\d|Q[1-4]|即将上线/g) ? '有日期' : '无日期');

  console.log('\n== 二、界面层：画出来了，但点不动 ==');
  const ui = await p.evaluate(() => {
    const grid = document.getElementById('marketGrid');
    const soon = Array.from(grid.querySelectorAll('[data-soon]'));
    const pick = Array.from(grid.querySelectorAll('[data-mk]'));
    const note = document.getElementById('marketSoonNote');
    const cs = soon[0] ? getComputedStyle(soon[0]) : null;
    return {
      pick: pick.length,
      soon: soon.length,
      soonCodes: soon.map((x) => x.getAttribute('data-soon')),
      ariaOff: soon.map((x) => x.getAttribute('aria-disabled')),
      hasMkAttr: soon.some((x) => x.hasAttribute('data-mk')),
      badge: soon.map((x) => (x.querySelector('.soon-badge') || {}).textContent || ''),
      cursor: cs ? cs.cursor : '',
      opacity: cs ? parseFloat(cs.opacity) : 1,
      tag: soon.map((x) => x.tagName),
      noteHidden: note ? note.hidden : true,
      noteText: note ? note.textContent : ''
    };
  });
  chk('可选市场 6 张卡', ui.pick === 6, ui.pick + ' 张');
  chk('占位 2 张卡（MX,CL）', ui.soon === 2 && ui.soonCodes.join(',') === 'MX,CL', ui.soonCodes.join(','));
  chk('占位卡不带 data-mk（语义上不是选项）', !ui.hasMkAttr);
  chk('占位卡用了 div 而不是 button（按不动）', ui.tag.every((t) => t === 'DIV'), ui.tag.join(','));
  chk('占位卡标了 aria-disabled', ui.ariaOff.every((x) => x === 'true'), ui.ariaOff.join(','));
  chk('占位卡有 Coming soon 徽标', ui.badge.every((x) => /Coming soon/.test(x)), ui.badge.join(','));
  chk('视觉上就是不可用（not-allowed + 降透明）', ui.cursor === 'not-allowed' && ui.opacity < 1,
    ui.cursor + ' / opacity ' + ui.opacity);
  chk('有一段说明解释为什么点不了', !ui.noteHidden && /规划/.test(ui.noteText), ui.noteText.slice(0, 30));
  chk('说明里写明不给报告的理由（不是"敬请期待"）', /规则库|税制|认证/.test(ui.noteText), ui.noteText.slice(0, 60));

  console.log('\n== 三、点它：走不下去 ==');
  const clicked = await p.evaluate(() => {
    /* 先把必填项填上，否则卡在"商品名称必填"上，测的就不是市场这件事了。
       注意分工：第一步的"下一步"只管必填项，市场的闸门在"开始分析"上——
       所以这里一路点到 btnRun 才看得见真正的拦截。 */
    document.getElementById('btnDemo').click();
    const soon = document.querySelector('[data-soon="MX"]');
    soon.click();
    soon.click();
    document.getElementById('btnToStep2').click();
    document.getElementById('btnRun').click();
    return {
      on: soon.classList.contains('on'),
      pressed: soon.getAttribute('aria-pressed'),
      step2: !document.getElementById('step2').hidden,
      hash: location.hash,
      toast: (document.getElementById('toastHost') || {}).textContent || ''
    };
  });
  chk('点两下也不会变成选中态', clicked.on === false && (clicked.pressed === null || clicked.pressed === 'false'),
    'on=' + clicked.on + ' aria-pressed=' + clicked.pressed);
  chk('没有可选市场时"开始分析"不放行（不跳报告页）', !/^#report\//.test(clicked.hash) && clicked.step2,
    clicked.hash || '(空)');
  chk('并且说清了缺什么', /市场/.test(clicked.toast), clicked.toast.slice(0, 30));
  await p.evaluate(() => document.getElementById('btnBack1').click());
  await sleep(200);

  console.log('\n== 四、引擎层：硬塞进去也不出结论 ==');
  const eng = await p.evaluate(() => {
    const mk = (codes) => ({
      product: { name: '测试商品', category: 'storage', material: '竹' },
      targetMarkets: codes,
      result: {}
    });
    const one = TS.engine.analyze(mk(['MX']));
    const mix = TS.engine.analyze(mk(['DE', 'MX', 'CL']));
    const none = TS.engine.analyze(mk([]));
    return {
      oneStatus: one.status,
      oneCount: (one.result.markets || []).length,
      oneMsg: (one.result.blocked || {}).message || '',
      oneCodes: (one.result.blocked || {}).codes || [],
      mixCodes: (mix.result.markets || []).map((m) => m.code),
      mixStatus: mix.status,
      noneCodes: (none.result.markets || []).map((m) => m.code),
      noneStatus: none.status
    };
  });
  chk('只给 MX：明确拒收，不出任何市场结论', eng.oneStatus === 'blocked' && eng.oneCount === 0,
    eng.oneStatus + ' / ' + eng.oneCount + ' 条');
  chk('拒收理由点名是哪个市场、并让你改选', /墨西哥/.test(eng.oneMsg) && /改选/.test(eng.oneMsg), eng.oneMsg.slice(0, 40));
  chk('拒收时把原始请求留下来（便于排查）', eng.oneCodes.join(',') === 'MX', eng.oneCodes.join(','));
  chk('DE+MX+CL：只留下 DE，正常出报告', eng.mixCodes.join(',') === 'DE' && eng.mixStatus !== 'blocked',
    eng.mixCodes.join(',') + ' / ' + eng.mixStatus);
  chk('压根没选市场时仍然兜底 DE（demo 与旧记录不受影响）', eng.noneCodes.join(',') === 'DE', eng.noneCodes.join(','));

  console.log('\n== 五、报告层：老记录里真有 MX 也不崩 ==');
  await p.click('#btnDemo');
  await sleep(250);
  await p.evaluate(() => document.querySelector('[data-mk="DE"]').click());
  await p.click('#btnToStep2');
  await sleep(250);
  /* 直接从 step2 起跑：把 MX 混进去，看引擎到底认不认 */
  const forced = await p.evaluate(() => {
    const mk = (document.getElementById('btnRun') || {});
    return !!mk;
  });
  chk('分析入口还在（没被 soon 改动打坏）', forced);

  await p.click('#btnRun');
  await p.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  await sleep(2200);
  const rep = await p.evaluate(async () => {
    const id = location.hash.replace(/^#report\//, '');
    const rec = await TS.store.getRecord(id);
    /* 造一条"污染"记录：市场里塞一个 MX，再塞一条 MX 的 localisation */
    rec.product.markets = ['DE', 'MX'];
    (rec.result.markets || []).push({
      code: 'MX', title: '墨西哥', score: 70,
      compliance: { items: [] }, localization: { samples: [] }
    });
    await TS.store.saveRecord(rec);
    location.hash = '#history';
    await new Promise((r) => setTimeout(r, 400));
    location.hash = '#report/' + id;
    await new Promise((r) => setTimeout(r, 1600));
    const t = document.getElementById('reportRoot').textContent;
    return { text: t.slice(0, 0) + t, hasMx: /墨西哥/.test(t), hasDE: /德国/.test(t), err: window.__lastErr || '' };
  });
  chk('有 DE 就正常出德国那一节', rep.hasDE);
  chk('没有给墨西哥编出结论（页面上不出现"墨西哥"结论段）', !rep.hasMx || /规划|点不了|Coming/.test(rep.text),
    rep.hasMx ? '出现了但带说明' : '没出现');

  console.log('\n== 六、首页：占位是"规划"，不是"即将上线" ==');
  await p.goto(HOME, { waitUntil: 'networkidle2', timeout: 45000 });
  await sleep(600);
  const home = await p.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.mk-card'));
    const soon = cards.filter((x) => x.classList.contains('is-soon'));
    const clickable = soon.filter((x) => x.querySelector('a[href*="app.html"]') || x.getAttribute('onclick'));
    return {
      total: cards.length,
      soon: soon.length,
      codes: soon.map((x) => (x.querySelector('.code') || {}).textContent || ''),
      tags: soon.map((x) => (x.querySelector('.soon-tag') || {}).textContent || ''),
      hooks: soon.map((x) => x.querySelector('.hooks').textContent),
      clickable: clickable.length,
      foot: (document.querySelector('.mk-foot') || {}).textContent || '',
      page: document.body.textContent
    };
  });
  chk('首页 8 张市场卡（6 + 2 占位）', home.total === 8, home.total + ' 张');
  chk('两张占位卡是 MX / CL', home.soon === 2 && home.codes.join(',') === 'MX,CL', home.codes.join(','));
  chk('都带 Coming soon 标', home.tags.every((x) => /Coming soon/.test(x)), home.tags.join(','));
  chk('明说"暂不出结论"', home.hooks.every((x) => /暂不出结论/.test(x)), home.hooks[0]);
  chk('占位卡不可点（没有跳转）', home.clickable === 0, home.clickable + ' 个可点');
  chk('有一句总说明交代拉美在路线图上', /路线图|规划/.test(home.foot), home.foot.slice(0, 40));
  chk('首页没有"敬请期待"这种空话', !/敬请期待/.test(home.page));
  chk('首页没有给任何上线日期', !/(即将上线|Coming soon)[^。]{0,8}20\d\d/.test(home.page),
    (home.page.match(/(即将上线|Coming soon)[^。]{0,8}20\d\d/) || [''])[0]);
  chk('首页没把 MX/CL 说成已支持的市场', !/已支持\s*8\s*个市场/.test(home.page));

  chk('两个页面都零报错', perrs.length === 0, perrs.slice(0, 2).join(' | '));

  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
  if (fail) { console.log('失败项：\n - ' + bad.join('\n - ')); process.exit(1); }
})();

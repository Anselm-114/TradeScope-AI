/* V2 · 需求 5：每一节结果下面的追问闭环
 *
 * 这里最容易被做成假功能：一个输入框、一句"正在思考…"、返回一段万能话术。
 * 所以这套测试盯的是四件硬事：
 *   一、上下文真的按"这一节"切开了（问合规时，请求里不该出现定价与文案）
 *   二、问过的话跟着记录落库，离开再回来还在（不是页面内存里的假记忆）
 *   三、每份报告 12 个问题的上限真的拦得住
 *   四、模型挂了的时候，说清楚"这一问没答上来"，而不是把错误吞掉
 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const APP = 'http://127.0.0.1:8123/app.html';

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

  console.log('\n== 一、每一节都有入口 ==');
  await p.click('#btnDemo');
  await sleep(250);
  await p.evaluate(() => document.querySelector('[data-mk="DE"]').click());
  await p.click('#btnToStep2');
  await sleep(250);
  await p.click('#btnRun');
  await p.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  await sleep(2000);

  const boxes = await p.evaluate(() => ({
    scopes: Array.from(document.querySelectorAll('[data-ask]')).map((x) => x.getAttribute('data-ask')),
    collapsed: Array.from(document.querySelectorAll('[data-ask] .ask-panel')).every((x) => x.hidden),
    bars: document.querySelectorAll('.ask-bar').length,
    note: (document.querySelector('.ask-note') || {}).textContent || ''
  }));
  const want = ['product', 'market:DE', 'l10n:DE', 'compliance', 'pricing', 'verdict'];
  chk('六个模块各有一个追问入口', boxes.scopes.length === want.length, boxes.scopes.join(','));
  chk('入口挂在这六节上，不多不少', want.every((s) => boxes.scopes.indexOf(s) >= 0), boxes.scopes.join(','));
  chk('默认全部收起（不占版面）', boxes.collapsed && boxes.bars === 6, boxes.bars + ' 个按钮');
  chk('写明上限与"不占每日分析次数"', /12/.test(boxes.note) && /不占每日分析次数/.test(boxes.note), boxes.note.slice(0, 40));

  console.log('\n== 二、问一次：上下文、回答、落库 ==');
  await p.evaluate(() => document.querySelector('[data-ask="compliance"] [data-askopen]').click());
  await sleep(200);
  const opened = await p.evaluate(() => {
    const box = document.querySelector('[data-ask="compliance"]');
    return {
      open: !box.querySelector('.ask-panel').hidden,
      aria: box.querySelector('[data-askopen]').getAttribute('aria-expanded'),
      hint: box.querySelector('.ask-log').textContent.slice(0, 20)
    };
  });
  chk('点开就展开', opened.open && opened.aria === 'true');
  chk('没问过时给一句说明，不是空白', /还没有问过/.test(opened.hint), opened.hint);

  await p.evaluate(() => {
    const box = document.querySelector('[data-ask="compliance"]');
    box.querySelector('[data-asktext]').value = '这几项我该先办哪一个？';
    box.querySelector('[data-asksend]').click();
  });
  await sleep(1600);

  const after = await p.evaluate(async () => {
    const id = location.hash.replace(/^#report\//, '');
    const rec = await TS.store.getRecord(id);
    const box = document.querySelector('[data-ask="compliance"]');
    return {
      prompt: window.__MOCK_LAST_PROMPT || '',
      msgs: Array.from(box.querySelectorAll('.qa')).map((x) => x.className),
      userText: (box.querySelector('.qa-u .qa-t') || {}).textContent || '',
      ansText: (box.querySelector('.qa-a .qa-t') || {}).textContent || '',
      count: box.querySelector('[data-askcount]').textContent,
      stored: ((rec.result.qa || {}).compliance || []).map((m) => m.r).join(''),
      otherBoxes: Array.from(document.querySelectorAll('[data-ask]')).filter((b) => b !== box).every((b) => !b.querySelector('.qa'))
    };
  });
  chk('提问立刻上屏（不等模型）', /先办哪一个/.test(after.userText));
  chk('模型回的是人话，不是 JSON', after.ansText.length > 20 && after.ansText.indexOf('{"') < 0, after.ansText.slice(0, 40));
  chk('一问一答两条都落在记录里', after.stored === 'ua', after.stored);
  chk('计数显示已问 1 个', /已问 1 个/.test(after.count), after.count);
  chk('没有串到别的模块去', after.otherBoxes);

  console.log('\n== 三、上下文只给这一节 ==');
  chk('请求里带上了这一节的标题「合规预检」', /合规预检/.test(after.prompt));
  chk('请求里带上了这一节的义务清单', /EU 通用产品安全条例 GPSR/.test(after.prompt));
  chk('请求里带上了官方链接（让它是去指路，不是背书）', /eur-lex\.europa\.eu/.test(after.prompt));
  chk('请求里没有夹带定价那一节', after.prompt.indexOf('建议最低零售价') < 0);
  chk('请求里没有夹带市场场景那一节', after.prompt.indexOf('消费场景') < 0 && after.prompt.indexOf('竞争结构') < 0);
  chk('护栏：不许复述条款号', /不要复述法规条款号/.test(after.prompt));
  chk('护栏：不许编数字', /不要写任何市场规模/.test(after.prompt));
  chk('护栏：给长度上限', /不超过 300 字/.test(after.prompt));

  console.log('\n== 四、离开再回来，记录还在 ==');
  const id = await p.evaluate(() => location.hash.replace(/^#report\//, ''));
  await p.evaluate(() => { location.hash = '#history'; });
  await sleep(500);
  await p.evaluate((x) => { location.hash = '#report/' + x; }, id);
  await sleep(1500);
  const back = await p.evaluate(() => {
    const box = document.querySelector('[data-ask="compliance"]');
    box.querySelector('[data-askopen]').click();
    return {
      n: box.querySelectorAll('.qa').length,
      count: box.querySelector('[data-askcount]').textContent,
      text: box.querySelector('.ask-log').textContent.slice(0, 40)
    };
  });
  chk('切走再回来，那一问还在', back.n === 2, back.n + ' 条');
  chk('计数也还在', /已问 1 个/.test(back.count), back.count);
  chk('不是页面内存里的假记忆（从记录重画）', /先办哪一个/.test(back.text), back.text);

  console.log('\n== 五、12 个问题的上限 ==');
  await p.evaluate(async (x) => {
    const rec = await TS.store.getRecord(x);
    rec.result.qa = rec.result.qa || {};
    rec.result.qa.pricing = Array.from({ length: 12 }, (_, i) => ({ r: 'u', t: '问' + i, at: 'x' }));
    await TS.store.saveRecord(rec);
  }, id);
  await p.evaluate(() => { location.hash = '#history'; });
  await sleep(400);
  await p.evaluate((x) => { location.hash = '#report/' + x; }, id);
  await sleep(1400);
  await p.evaluate(() => {
    const box = document.querySelector('[data-ask="pricing"]');
    box.querySelector('[data-askopen]').click();
    box.querySelector('[data-asktext]').value = '再问一个';
    box.querySelector('[data-asksend]').click();
  });
  await sleep(900);
  const capped = await p.evaluate(async () => {
    const box = document.querySelector('[data-ask="pricing"]');
    const id2 = location.hash.replace(/^#report\//, '');
    const rec = await TS.store.getRecord(id2);
    return {
      n: box.querySelectorAll('.qa').length,
      toast: (document.getElementById('toastHost') || {}).textContent || '',
      stored: (rec.result.qa.pricing || []).length
    };
  });
  chk('问满 12 个之后，第 13 个没发出去', capped.n === 12 && capped.stored === 12, capped.n + ' 条');
  chk('并且说清了为什么', /问满 12/.test(capped.toast), capped.toast.slice(0, 40));

  console.log('\n== 六、模型挂了要说实话 ==');
  /* 上限是"每份报告合计 12 个"，第五节刚好把总数打满 12。
     不清掉的话，这一问会被上限拦在门口，测的就成了上限而不是失败处理。 */
  await p.evaluate(async (x) => {
    const rec = await TS.store.getRecord(x);
    delete (rec.result.qa || {}).pricing;
    await TS.store.saveRecord(rec);
  }, id);
  await p.evaluate(() => { location.hash = '#history'; });
  await sleep(400);
  await p.evaluate((x) => { location.hash = '#report/' + x; }, id);
  await sleep(1400);
  const preroll = await p.evaluate(() => {
    const box = document.querySelector('[data-ask="verdict"]');
    box.querySelector('[data-askopen]').click();
    return box.querySelectorAll('.qa').length;
  });
  chk('清场后这一节是空的（下面的失败才是唯一变量）', preroll === 0, preroll + ' 条');

  await p.evaluate(() => {
    const box = document.querySelector('[data-ask="verdict"]');
    window.__origAsk = TS.ai.ask;
    TS.ai.ask = () => Promise.reject({ error: { code: 'gateway_unavailable' } });
    box.querySelector('[data-asktext]').value = '下一步先做哪件事？';
    box.querySelector('[data-asksend]').click();
  });
  await sleep(700);
  const failed = await p.evaluate(() => {
    const box = document.querySelector('[data-ask="verdict"]');
    const e = box.querySelector('.qa-e');
    TS.ai.ask = window.__origAsk;
    return { has: !!e, text: e ? e.textContent : '', inputs: box.querySelector('[data-asktext]').disabled };
  });
  chk('失败时把原因写在对话里，不是只弹个 toast', failed.has, failed.text.slice(0, 40));
  chk('说的是"没答上来"，没有假装答了', /没答上来/.test(failed.text), failed.text.slice(0, 30));
  chk('失败不会把输入框锁死', failed.inputs === false);
  chk('页面零报错', perrs.length === 0, perrs.slice(0, 2).join(' | '));

  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
  if (fail) { console.log('失败项：\n - ' + bad.join('\n - ')); process.exit(1); }
})();

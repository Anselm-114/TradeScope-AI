/* V2 · 需求 4：文案的品牌调性
 *
 * 要证明的不是"界面上有三个按钮"，而是：
 *   选中的调性**真的进了发给模型的请求**（含必用词与禁词），
 *   没选的时候**不会偷偷塞一个默认调性进去**，
 *   以及在报告里能看见"这一版是按哪一档写的、命中几个词"。
 * 只测按钮亮不亮，等于什么都没测。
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

global.window = { TS: {} };
require('D:/workbuddy/2026-11-24-12-29-42/tradescope-ai/js/data.js');
const D = global.window.TS.DATA;

(async () => {
  console.log('\n== 一、词库本身 ==');
  chk('三档：极简高端 / 性价比促销 / 极客科技', D.TONES.map((t) => t.id).join(',') === 'premium,value,geek',
    D.TONES.map((t) => t.zh).join(' / '));
  const LANGS = ['en', 'de', 'pt', 'es', 'ja', 'ko', 'vi'];
  const incomplete = [];
  D.TONES.forEach((t) => {
    if (!t.zh || !t.en || !t.oneLine || !t.guide || !t.titleOrder) incomplete.push(t.id + ' 缺说明字段');
    LANGS.forEach((l) => {
      if ((t.lex[l] || []).length < 3) incomplete.push(t.id + '/' + l + ' 必用词不足 3 个');
      if ((t.avoid[l] || []).length < 1) incomplete.push(t.id + '/' + l + ' 没有禁词');
      const both = (t.lex[l] || []).filter((w) => (t.avoid[l] || []).indexOf(w) >= 0);
      if (both.length) incomplete.push(t.id + '/' + l + ' 同一个词既要求又禁止：' + both.join(','));
    });
  });
  chk('7 种语言 × 3 档的词库齐全，且没有"既要求又禁止"', incomplete.length === 0, incomplete.slice(0, 3).join(' | '));
  chk('每档都说清了词序', D.TONES.every((t) => t.titleOrder.length > 4), D.TONES.map((t) => t.titleOrder).join(' | '));

  console.log('\n== 二、调性真的进了请求吗 ==');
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

  const initial = await p.evaluate(() => ({
    n: document.querySelectorAll('#toneOpts [data-tone]').length,
    on: document.querySelectorAll('#toneOpts .tone-opt.on').length,
    onId: (document.querySelector('#toneOpts .tone-opt.on') || {}).getAttribute ? document.querySelector('#toneOpts .tone-opt.on').getAttribute('data-tone') : '',
    aria: Array.from(document.querySelectorAll('#toneOpts [data-tone]')).map((b) => b.getAttribute('aria-checked')),
    note: document.getElementById('toneNote').textContent.slice(0, 30)
  }));
  chk('输入页有三个调性选项', initial.n === 3, initial.n + ' 个');
  chk('默认选中一个（不多选、不空选）', initial.on === 1, '选中 ' + initial.on + ' 个：' + initial.onId);
  chk('默认是极简高端风', initial.onId === 'premium', initial.onId);
  chk('aria-checked 与视觉状态一致', initial.aria.filter((x) => x === 'true').length === 1, initial.aria.join(','));

  console.log('\n== 三、选「极客科技风」走一遍，看请求里有什么 ==');
  await p.click('#btnDemo');
  await sleep(250);
  await p.evaluate(() => document.querySelector('[data-mk="DE"]').click());
  await p.click('#btnToStep2');
  await sleep(250);
  await p.evaluate(() => document.querySelector('[data-tone="geek"]').click());
  await sleep(150);
  await p.click('#btnRun');
  await p.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  await sleep(2500);

  const geek = await p.evaluate(() => ({ prompt: window.__MOCK_LAST_PROMPT || '' }));
  chk('请求里写了「极客科技风」', /极客科技风/.test(geek.prompt));
  chk('请求里带了德语必用词（Traglast / Spezifikation）', /Traglast|Spezifikation/.test(geek.prompt));
  chk('请求里带了禁词清单（Militärqualität）', /Militärqualität/.test(geek.prompt));
  chk('请求里给了词序', /标题词序建议：品类 → 关键参数/.test(geek.prompt));
  chk('请求里写死了"调性不改事实"这条约束', /调性只改措辞，不改事实/.test(geek.prompt));
  chk('没有把「不许编数字」的护栏挤掉', /不许出现任何认证或合规宣称/.test(geek.prompt));

  console.log('\n== 四、报告里看得见调性，也看得见它换了 ==');
  const shown = await p.evaluate(() => ({
    lz: (document.querySelector('.lz-tone') || {}).textContent || '',
    words: Array.from(document.querySelectorAll('.lz-tone .kw')).map((x) => x.textContent),
    ai: (document.querySelector('#aiLz-DE .ai-tone') || {}).textContent || '',
    sw: document.querySelectorAll('[data-tonesw="DE"] [data-toneset]').length,
    swOn: (document.querySelector('[data-tonesw="DE"] .ts-opt.on') || {}).textContent || ''
  }));
  chk('报告里写着当前调性', /极客科技风/.test(shown.lz), shown.lz.slice(0, 40));
  chk('报告里列出了这一档的目标语言词库', shown.words.length >= 3, shown.words.join(','));
  chk('模型文案块标了调性与命中情况', /极客科技风/.test(shown.ai), shown.ai.slice(0, 50));
  chk('文案那一节有三个可点的调性按钮', shown.sw === 3, shown.sw + ' 个');
  chk('按钮状态与记录一致', shown.swOn === '极客科技风', shown.swOn);

  console.log('\n== 五、在报告里换成「极简高端风」，会重写 ==');
  await p.evaluate(() => document.querySelector('[data-tonesw="DE"] [data-toneset="premium"]').click());
  await sleep(2000);
  const re = await p.evaluate(async () => {
    const id = location.hash.replace(/^#report\//, '');
    const rec = await TS.store.getRecord(id);
    return {
      prompt: window.__MOCK_LAST_PROMPT || '',
      tone: rec.product.tone,
      ai: (document.querySelector('#aiLz-DE .ai-tone') || {}).textContent || '',
      lz: (document.querySelector('.lz-tone') || {}).textContent || '',
      saved: !!(rec.result.ai && rec.result.ai.markets.DE && rec.result.ai.markets.DE.toneId)
    };
  });
  chk('重写时请求换成了极简高端风', /极简高端风/.test(re.prompt) && /Massivholz/.test(re.prompt));
  chk('记录里的 tone 已经改成 premium', re.tone === 'premium', String(re.tone));
  chk('报告那行调性跟着换了', /极简高端风/.test(re.lz), re.lz.slice(0, 30));
  chk('模型块里的调性也换了', /极简高端风/.test(re.ai), re.ai.slice(0, 40));
  chk('调性证据（toneId）落库了', re.saved);

  console.log('\n== 六、没选调性时，不许偷偷塞一个 ==');
  const none = await p.evaluate(async () => {
    window.__MOCK_LAST_PROMPT = '';
    await TS.ai.reLocalize({ product: { name: '竹盒', category: 'home' }, targetMarkets: ['DE'], result: {} }, 'DE');
    return window.__MOCK_LAST_PROMPT || '';
  });
  chk('旧记录（无 tone）请求里没有【品牌调性】这一段', none.indexOf('【品牌调性】') < 0);
  chk('但仍然写了完整文案（降级不失效）', /可直接粘贴到电商后台的商品文案/.test(none));

  console.log('\n== 七、调性命中检测 ==');
  const hits = await p.evaluate(() => {
    const tone = TS.ai.toneOf({ tone: 'premium' }, TS.DATA.marketByCode('DE'));
    return {
      has: TS.ai.toneHits({ title: 'Massivholz Regal', description: 'handgefertigt und zurückhaltend', bullets: [] }, tone).n,
      none: TS.ai.toneHits({ title: 'Regal', description: 'günstig', bullets: [] }, tone).n,
      pt: TS.ai.toneOf({ tone: 'value' }, TS.DATA.marketByCode('BR')).lex.join(',')
    };
  });
  chk('文案里出现必用词时能数出来', hits.has >= 2, hits.has + ' 个');
  chk('没有必用词时是 0（不硬凑）', hits.none === 0, hits.none);
  chk('巴西市场取的是葡语词库，不是英语', /kit econômico|preço por unidade/.test(hits.pt), hits.pt);
  chk('页面零报错', perrs.length === 0, perrs.slice(0, 2).join(' | '));

  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
  if (fail) { console.log('失败项：\n - ' + bad.join('\n - ')); process.exit(1); }
})();

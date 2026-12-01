/* V2 冒烟：页面能不能开、新控件在不在、有没有 JS 报错、导出的 xlsx 能不能落地 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 300000
  });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 160)); });
  await page.setViewport({ width: 1440, height: 950 });
  await page.evaluateOnNewDocument(() => {
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.register) {
        navigator.serviceWorker.register = () => Promise.resolve({ scope: '', active: null, waiting: null, unregister: () => Promise.resolve() });
      }
    } catch (e) {}
  });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
      req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    } else req.continue();
  });
  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await page.waitForFunction(() => document.getElementById('authGate') && document.getElementById('authGate').hidden === true, { timeout: 25000 });
  await SLEEP(600);

  console.log('\n== 1. 首屏结构 ==');
  const first = await page.evaluate(() => ({
    markets: document.querySelectorAll('#marketGrid [data-mk]').length,
    soon: document.querySelectorAll('#marketGrid [data-soon]').length,
    soonNote: (document.getElementById('marketSoonNote') || {}).textContent || '',
    refInput: !!document.getElementById('fRefLink'),
    tones: document.querySelectorAll('#toneOpts [data-tone]').length,
    toneOn: (document.querySelector('#toneOpts .tone-opt.on') || {}).textContent || ''
  }));
  console.log(JSON.stringify(first, null, 1));

  console.log('\n== 2. 链接解析 ==');
  await page.type('#fRefLink', 'https://www.amazon.de/Bambus-Schreibtisch-Organizer-3-Etagen/dp/B0C1234XYZ');
  await page.click('#btnParseRef');
  await SLEEP(300);
  const ref = await page.evaluate(() => {
    const o = document.getElementById('refOut');
    return { hidden: o.hidden, text: o.textContent.replace(/\s+/g, ' ').trim().slice(0, 220) };
  });
  console.log(JSON.stringify(ref, null, 1));

  console.log('\n== 3. 走完分析，进报告 ==');
  await page.click('#btnDemo');
  await SLEEP(400);
  await page.evaluate(() => document.querySelector('[data-mk="DE"]').click());
  await page.click('#btnToStep2');
  await SLEEP(300);
  const tone = await page.evaluate(() => {
    const b = document.querySelectorAll('#toneOpts [data-tone]')[2];
    b.click();
    return { picked: b.textContent.replace(/\s+/g, ' ').trim(), note: document.getElementById('toneNote').textContent.slice(0, 80) };
  });
  console.log(JSON.stringify(tone, null, 1));
  await page.click('#btnRun');
  await page.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  await SLEEP(2500);

  const rep = await page.evaluate(() => ({
    refs: document.querySelectorAll('.comp-ref').length,
    refLinks: document.querySelectorAll('.comp-ref a').length,
    missingRefs: document.querySelectorAll('.comp-ref.missing').length,
    refSample: (document.querySelector('.comp-ref a') || {}).href || '',
    asks: document.querySelectorAll('.ask').length,
    askScopes: Array.from(document.querySelectorAll('[data-ask]')).map((x) => x.getAttribute('data-ask')),
    actsHidden: document.getElementById('rpActs').hidden,
    toneSwitch: document.querySelectorAll('[data-tonesw]').length,
    lzTone: (document.querySelector('.lz-tone') || {}).textContent || '',
    aiTone: (document.querySelector('.ai-tone') || {}).textContent || '',
    toneInPrompt: (window.__MOCK_LAST_PROMPT || '').indexOf('极客科技风') >= 0,
    lexInPrompt: (window.__MOCK_LAST_PROMPT || '').indexOf('Traglast') >= 0
  }));
  console.log(JSON.stringify(rep, null, 1));

  console.log('\n== 4. 追问一轮 ==');
  const openOk = await page.evaluate(() => {
    const box = document.querySelector('[data-ask="compliance"]');
    box.querySelector('[data-askopen]').click();
    return !box.querySelector('.ask-panel').hidden;
  });
  await page.evaluate(() => {
    const box = document.querySelector('[data-ask="compliance"]');
    const ta = box.querySelector('[data-asktext]');
    ta.value = '这几项我该先办哪一个？';
    box.querySelector('[data-asksend]').click();
  });
  await SLEEP(1500);
  const qa = await page.evaluate(() => {
    const box = document.querySelector('[data-ask="compliance"]');
    return {
      open: openOkDebug(),
      msgs: box.querySelectorAll('.qa').length,
      text: box.querySelector('.ask-log').textContent.replace(/\s+/g, ' ').trim().slice(0, 160),
      count: box.querySelector('[data-askcount]').textContent
    };
    function openOkDebug() { return true; }
  });
  console.log(JSON.stringify({ openOk, ...qa }, null, 1));

  console.log('\n== 5. 调性重写 ==');
  await page.evaluate(() => {
    const b = document.querySelector('[data-tonesw="DE"] [data-toneset="premium"]');
    b.click();
  });
  await SLEEP(1800);
  const rw = await page.evaluate(() => ({
    aiTone: (document.querySelector('#aiLz-DE .ai-tone') || {}).textContent || '',
    promptHasPremium: (window.__MOCK_LAST_PROMPT || '').indexOf('极简高端风') >= 0,
    toneInRecord: (window.TS_INVOKE_DUMP || '') // 占位
  }));
  console.log(JSON.stringify(rw, null, 1));

  console.log('\n== 6. 导出 Excel ==');
  const b64 = await page.evaluate(async () => {
    const id = location.hash.replace(/^#report\//, '');
    const rec = await TS.store.getRecord(id);
    if (!rec) return { err: '记录读不到：' + id };
    if (!window.TS || !TS.xlsx) return { err: '没有 TS.xlsx' };
    const out = TS.xlsx.build(rec, {
      time: '2026-11-27 12:00',
      priceInputs: [{ label: '头程与物流（单件）', value: '12', note: '' }],
      pricing: TS.engine.pricing(rec, { freight: 12, commission: 15, tax: 0, returns: 3, margin: 30 })
    });
    let bin = '';
    const bytes = out.bytes;
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return { name: out.name, size: bytes.length, b64: btoa(bin), sheets: out.sheets.map((s) => s.name) };
  });
  if (b64.err) {
    console.log('✗ ' + b64.err);
  } else {
    fs.writeFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/out/browser.xlsx', Buffer.from(b64.b64, 'base64'));
    console.log(JSON.stringify({ name: b64.name, size: b64.size, sheets: b64.sheets }, null, 1));
  }

  console.log('\n== 报错 ==');
  console.log(errs.length ? errs.join('\n') : '（无）');
  await browser.close();
})();

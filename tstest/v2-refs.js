/* V2 · 需求 2：合规结论必须带官方出处
 *
 * 这套测三件事，缺一件都不算过：
 *   一、数据层：58 条义务，一条都不能没有官方链接（这是"强制"的落点）
 *   二、界面层：报告里真的把它印出来了，而且是明文 URL（PDF 是位图，点不动）
 *   三、反向：把校验器喂给一份被改坏的数据，它必须报错
 *      —— 不做第三条，前两条只是"恰好今天是好的"
 */
const fs = require('fs');
const path = require('path');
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

/* ---------- 数据层：用一个可以喂脏数据的校验器 ---------- */
function validateRules(rules) {
  const errs = [];
  const seen = {};
  rules.forEach((r) => {
    const tag = r.market + '|' + r.title;
    if (seen[tag]) errs.push('重复条目：' + tag);
    seen[tag] = 1;
    if (!r.ref) return errs.push('缺 ref：' + tag);
    if (!r.ref.org || String(r.ref.org).length < 2) errs.push('缺发布机关：' + tag);
    if (!/^https:\/\/[^\s]+$/.test(r.ref.url || '')) errs.push('链接不是 https 或含空格：' + tag);
    if (['ok', 'bot-blocked', 'portal'].indexOf(r.ref.check) < 0) errs.push('核验状态非法：' + tag + ' / ' + r.ref.check);
    if (/\?/.test(r.ref.url || '')) errs.push('链接带查询串（官方页面一般不需要，容易失效）：' + tag);
  });
  return errs;
}

global.window = { TS: {} };
require('D:/workbuddy/2026-11-24-12-29-42/tradescope-ai/js/data.js');
const D = global.window.TS.DATA;

(async () => {
  console.log('\n== 一、数据层 ==');
  chk('58 条合规义务都在', D.RULES.length === 58, D.RULES.length + ' 条');
  const errs = validateRules(D.RULES);
  chk('每条都有官方链接、机关名、合法核验状态', errs.length === 0, errs.slice(0, 4).join(' | '));
  chk('data.js 自己也没报缺失', D.refMissing().length === 0, D.refMissing().join(' | '));
  chk('核验日期存在且是 2026-11-27', D.REF_ASOF === '2026-11-27', D.REF_ASOF);

  const distinct = {};
  D.RULES.forEach((r) => { distinct[r.ref.url] = 1; });
  chk('不是所有条目都指向同一张首页（至少 20 个不同地址）',
    Object.keys(distinct).length >= 20, Object.keys(distinct).length + ' 个不同 URL');

  const checks = {};
  D.RULES.forEach((r) => { checks[r.ref.check] = (checks[r.ref.check] || 0) + 1; });
  chk('「打不开」的站点被单独标出来，没有混进 ok', (checks['bot-blocked'] || 0) > 0 && (checks['portal'] || 0) > 0,
    'ok ' + (checks.ok || 0) + ' / bot-blocked ' + (checks['bot-blocked'] || 0) + ' / portal ' + (checks.portal || 0));

  console.log('\n== 二、反向：把数据改坏，校验器必须报出来 ==');
  const broken = JSON.parse(JSON.stringify(D.RULES));
  broken[0].ref = null;
  broken[1].ref.url = 'http://example.com/x';
  broken[2].ref.check = 'probably-fine';
  broken[3].ref.org = '';
  const berrs = validateRules(broken);
  chk('缺 ref 被抓到', berrs.some((e) => /缺 ref/.test(e)));
  chk('非 https 被抓到', berrs.some((e) => /https/.test(e)));
  chk('非法核验状态被抓到', berrs.some((e) => /核验状态非法/.test(e)));
  chk('空机关名被抓到', berrs.some((e) => /缺发布机关/.test(e)));
  chk('一共报出 4 类问题', berrs.length >= 4, berrs.length + ' 条');

  console.log('\n== 三、界面层：报告里真的印出来了吗 ==');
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
  await p.click('#btnDemo');
  await sleep(300);
  await p.evaluate(() => document.querySelector('[data-mk="DE"]').click());
  await p.click('#btnToStep2');
  await sleep(250);
  await p.click('#btnRun');
  await p.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  await sleep(1800);

  const ui = await p.evaluate(() => {
    const items = document.querySelectorAll('.comp-item').length;
    const refs = document.querySelectorAll('.comp-ref').length;
    const links = document.querySelectorAll('.comp-ref a');
    const urls = Array.from(document.querySelectorAll('.comp-ref .ref-url')).map((x) => x.textContent.trim());
    const hrefs = Array.from(links).map((a) => a.getAttribute('href'));
    return {
      items, refs,
      links: links.length,
      missing: document.querySelectorAll('.comp-ref.missing').length,
      allHttps: hrefs.every((h) => /^https:\/\//.test(h)),
      urlsPrinted: urls.length === hrefs.length && urls.every((u) => /^https:\/\//.test(u)),
      relOk: Array.from(links).every((a) => a.getAttribute('rel') === 'noopener noreferrer'),
      targetOk: Array.from(links).every((a) => a.getAttribute('target') === '_blank'),
      sample: hrefs[0] || '',
      orgSample: (links[0] && links[0].textContent) || ''
    };
  });
  chk('每条合规义务恰好一个出处块', ui.refs === ui.items, ui.refs + ' / ' + ui.items + ' 条义务');
  chk('每块都有可点的链接', ui.links === ui.items, ui.links + ' 个链接');
  chk('没有一条落在「未附出处」', ui.missing === 0, ui.missing + ' 条缺失');
  chk('链接都是 https', ui.allHttps);
  chk('URL 明文印出来（PDF 是位图，点不动，必须看得见）', ui.urlsPrinted);
  chk('外链带 noopener noreferrer', ui.relOk);
  chk('新窗口打开', ui.targetOk);
  chk('第一条是 GPSR 的 EUR-Lex 原文', /eur-lex\.europa\.eu/.test(ui.sample), ui.sample);
  chk('出处写的是机关名，不是「点击查看」', ui.orgSample.length > 4, ui.orgSample);
  chk('页面零报错', perrs.length === 0, perrs.slice(0, 2).join(' | '));

  console.log('\n== 四、导出 PDF 时出处不能被藏掉 ==');
  const inPdf = await p.evaluate(() => {
    const I = TS.pdf._internals;
    const rep = document.querySelector('#reportRoot .report');
    const win = document.createElement('div');
    win.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + I.PAGE_W + 'px;overflow:hidden';
    const stage = document.createElement('div');
    stage.className = 'app-body pdf-a4';
    stage.style.cssText = 'width:' + I.PAGE_W + 'px';
    stage.innerHTML = rep.outerHTML;
    win.appendChild(stage);
    document.body.appendChild(win);
    const shown = Array.from(stage.querySelectorAll('.comp-ref')).filter((e) => getComputedStyle(e).display !== 'none').length;
    const asks = Array.from(stage.querySelectorAll('.ask')).filter((e) => getComputedStyle(e).display !== 'none').length;
    win.remove();
    return { shown, asks };
  });
  chk('导出舞台上出处块仍然可见', inPdf.shown > 0, inPdf.shown + ' 块');
  chk('追问面板不进 PDF', inPdf.asks === 0, inPdf.asks + ' 块可见');

  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
  if (fail) { console.log('失败项：\n - ' + bad.join('\n - ')); process.exit(1); }
})();

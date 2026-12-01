/* 第六轮：空态与坏数据。新账号首屏、删除最后一条、缺 result 的记录 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');

let pass = 0,
  fail = 0;
const fails = [];
function chk(n, ok, x) {
  if (ok) {
    pass++;
    console.log('  OK   ' + n + (x ? ' — ' + x : ''));
  } else {
    fail++;
    fails.push(n + (x ? ' — ' + x : ''));
    console.log(' FAIL  ' + n + (x ? ' — ' + x : ''));
  }
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.evaluateOnNewDocument(() => {
    window.__MOCK_ANON = false;
  });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0)
      req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    else if (req.url().indexOf('favicon') >= 0) req.respond({ status: 204 });
    else req.continue();
  });
  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 15000 });

  /* 空库 → 历史空态 */
  await page.evaluate(() => {
    location.hash = 'history';
  });
  await page.waitForFunction(() => document.getElementById('view-history').hidden === false);
  await page.waitForFunction(() => /还没有记录/.test(document.getElementById('histRoot').textContent), { timeout: 10000 });
  chk('空库时历史显示引导空态', true);
  chk('空态里有「开始第一次分析」按钮', await page.evaluate(() => !!document.getElementById('emptyNew')));
  chk('侧栏计数为 0', (await page.evaluate(() => document.getElementById('navCount').textContent)) === '0');

  /* 空库 → 对比页提示不足两条 */
  await page.evaluate(() => {
    location.hash = 'compare';
  });
  await page.waitForFunction(() => /至少需要两条记录/.test(document.getElementById('cmpRoot').textContent), { timeout: 10000 });
  chk('空库时对比页给出明确提示', true);

  /* 直接打开不存在的记录 */
  await page.evaluate(() => {
    location.hash = 'report/rec_not_exist_123';
  });
  await new Promise((r) => setTimeout(r, 1200));
  chk(
    '不存在的记录会退回历史并提示',
    await page.evaluate(() => location.hash === '#history' && /不存在|已删除/.test(document.body.innerText))
  );

  /* 只有商品信息、没有 result 的坏记录 */
  await page.evaluate(async () => {
    await TS.store.saveRecord({
      id: 'rec_bad_' + Date.now(),
      createdAt: new Date().toISOString(),
      product: { name: '半成品记录', category: 'home', imageIds: [] },
      targetMarkets: ['DE'],
      status: 'draft'
    });
  });
  await page.evaluate(async () => {
    const rows = await TS.store.listSummaries();
    location.hash = 'report/' + rows[0].id;
  });
  await new Promise((r) => setTimeout(r, 1200));
  chk(
    '缺 result 的记录不白屏，给出重新分析入口',
    await page.evaluate(
      () =>
        /不完整/.test(document.getElementById('reportRoot').textContent) &&
        !!document.getElementById('badRecNew')
    )
  );
  chk('坏记录不产生 JS 报错', errors.length === 0, errors.slice(0, 2).join(' | '));

  /* 删掉那条坏记录 */
  await page.evaluate(async () => {
    const rows = await TS.store.listSummaries();
    await TS.store.deleteRecord(rows[0].id);
    location.hash = 'history';
  });
  await page.waitForFunction(() => /还没有记录|没找到/.test(document.getElementById('histRoot').textContent), { timeout: 10000 });
  chk('删掉最后一条后回到空态', true);

  chk('全程无 JS 报错', errors.length === 0, errors.slice(0, 2).join(' | '));

  await browser.close();
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) fails.forEach((f) => console.log('  - ' + f));
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('中断：', e.message);
  process.exit(2);
});

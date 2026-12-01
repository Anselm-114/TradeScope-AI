/* 截图核对：反馈面板 + 汇总块，桌面与手机各一张 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const APP = 'http://127.0.0.1:8123/app.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });
  const p = await browser.newPage();
  await p.evaluateOnNewDocument(() => {
    try { Object.defineProperty(navigator, 'serviceWorker', { get: () => undefined, configurable: true }); } catch (e) {}
  });
  await p.setViewport({ width: 1440, height: 1100 });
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

  /* 展开第一个条目的面板 */
  await p.evaluate(() => {
    const it = document.querySelector('#reportRoot .comp-item');
    it.querySelector('[data-fbopen]').click();
    const panel = document.querySelector('.fb-panel:not([hidden])');
    panel.querySelectorAll('.fb-opt input')[2].checked = true;
    panel.querySelector('[data-fbnote]').value = '清关时被要求提供 EU 责任人信息，这里没提这一项';
    it.scrollIntoView({ block: 'center' });
  });
  await sleep(300);
  const box = await p.evaluate(() => {
    const it = document.querySelector('#reportRoot .comp-item');
    const r = it.getBoundingClientRect();
    return { x: Math.max(0, r.x + scrollX - 12), y: Math.max(0, r.y + scrollY - 10), w: Math.min(1200, r.width + 40), h: Math.min(900, r.height + 30) };
  });
  await p.screenshot({ path: 'out/fb-panel.png', clip: { x: box.x, y: box.y, width: box.w, height: box.h } });

  /* 提交，看标签 + 汇总块 */
  await p.evaluate(() => {
    const panel = document.querySelector('.fb-panel:not([hidden])');
    panel.querySelector('[data-fbsend]').click();
  });
  await sleep(600);
  const box2 = await p.evaluate(() => {
    const el = document.querySelector('#reportRoot .fb-sum');
    el.scrollIntoView({ block: 'center' });
    return null;
  });
  await sleep(300);
  const r2 = await p.evaluate(() => {
    const el = document.querySelector('#reportRoot .fb-sum');
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, r.x + scrollX - 12), y: Math.max(0, r.y + scrollY - 10), w: Math.min(1200, r.width + 40), h: Math.min(700, r.height + 30) };
  });
  await p.screenshot({ path: 'out/fb-sum.png', clip: { x: r2.x, y: r2.y, width: r2.w, height: r2.h } });

  /* 已反馈条目的样子 */
  const r3 = await p.evaluate(() => {
    const w = document.querySelector('[data-fbwrap]');
    const it = w.closest('.comp-item');
    it.scrollIntoView({ block: 'center' });
    const r = it.getBoundingClientRect();
    return { x: Math.max(0, r.x + scrollX - 12), y: Math.max(0, r.y + scrollY - 10), w: Math.min(1200, r.width + 40), h: Math.min(600, r.height + 24) };
  });
  await sleep(250);
  await p.screenshot({ path: 'out/fb-badge.png', clip: { x: r3.x, y: r3.y, width: r3.w, height: r3.h } });

  /* 手机 */
  await p.setViewport({ width: 390, height: 900, deviceScaleFactor: 2 });
  await sleep(500);
  await p.evaluate(() => {
    const it = document.querySelector('#reportRoot .comp-item');
    it.querySelector('[data-fbopen]').click();
    it.scrollIntoView({ block: 'start' });
    window.scrollBy(0, -70);
  });
  await sleep(400);
  await p.screenshot({ path: 'out/fb-mobile.png' });

  await browser.close();
  console.log('done');
})();

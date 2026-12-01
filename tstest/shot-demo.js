/* 演示模式的截图取证：看断网下报告到底长什么样。 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });
  const p = await b.newPage();
  p.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await p.evaluateOnNewDocument(() => {
    try { Object.defineProperty(navigator, 'serviceWorker', { get: () => undefined, configurable: true }); } catch (e) {}
  });
  await p.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await p.setRequestInterception(true);
  p.on('request', (r) => {
    const u = r.url();
    if (u.indexOf('127.0.0.1:8123') < 0) return r.abort('failed').catch(() => {});
    r.continue().catch(() => {});
  });

  await p.goto(BASE + '/app.html?demo=1', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 20000 });
  await p.evaluate(() => localStorage.removeItem('ts.demo.records'));
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 20000 });

  await p.click('#btnDemo');
  await sleep(350);
  await p.evaluate(() => document.querySelector('[data-mk="DE"]').click());
  await p.click('#btnToStep2');
  await sleep(250);
  await p.click('#btnRun');
  await p.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  await sleep(1800);

  // 报告头（含演示横幅）
  const head = await p.evaluate(() => {
    const el = document.querySelector('#reportRoot .rp-head');
    const r = el.getBoundingClientRect();
    return { x: 0, y: Math.max(0, r.y + scrollY - 90), width: 1440, height: 420 };
  });
  await p.screenshot({ path: 'out/demo-head.png', clip: head });

  // 侧栏标识
  const badge = await p.evaluate(() => {
    const el = document.getElementById('demoBadge');
    const r = el.getBoundingClientRect();
    return { x: Math.max(0, r.x - 8), y: Math.max(0, r.y + scrollY - 8), width: r.width + 16, height: r.height + 16 };
  });
  await p.screenshot({ path: 'out/demo-badge.png', clip: badge });

  // 一处 AI 段落：市场解读
  const secs = await p.evaluate(() => {
    const out = [];
    ['secMarket', 'secLocalization'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) { out.push({ id: id, found: false }); return; }
      const r = el.getBoundingClientRect();
      out.push({
        id: id,
        found: true,
        title: (el.querySelector('h3, .rp-h') || {}).textContent || '',
        text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 260),
        height: Math.round(r.height),
        y: Math.max(0, r.y + scrollY),
        width: 1440
      });
    });
    return out;
  });
  for (const s of secs) {
    if (!s.found) { console.log(s.id, '不存在'); continue; }
    console.log('[' + s.id + '] 标题:', s.title, '| 高度', s.height);
    console.log('   文本:', s.text.slice(0, 200));
    await p.screenshot({ path: 'out/demo-' + s.id + '.png', clip: { x: 0, y: s.y, width: 1440, height: Math.min(620, s.height) } });
  }
  const aiBox = { found: secs.some((s) => s.found), title: secs.map((s) => s.title).join(' / ') };

  // 页面里所有"未运行 / 未接通"的措辞
  const texts = await p.evaluate(() => {
    const out = [];
    document.querySelectorAll('#reportRoot *').forEach((el) => {
      if (el.children.length) return;
      const t = (el.textContent || '').trim();
      if (t && /未运行|未接通|没跑|不调用模型|演示/.test(t)) out.push(t.slice(0, 80));
    });
    return out;
  });
  console.log('AI 段落标题：', aiBox.found ? aiBox.title : '(没找到)');
  console.log('相关措辞：', JSON.stringify(texts, null, 1));
  await b.close();
})();

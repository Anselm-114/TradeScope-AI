/* 一次性诊断：线上报告页两个导出按钮为什么判定为不可见 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 120000 });
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 1000 });
  await p.goto('https://tradescope-ai.app.workbuddy.host/app.html?demo=1&go=1&sharecode=PF545XQTIW', { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#reportSheet', { timeout: 90000 });
  const r = await p.evaluate(() => {
    const out = {};
    ['btnExcel', 'btnPdf'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) { out[id] = 'null'; return; }
      const cs = getComputedStyle(el);
      const rc = el.getBoundingClientRect();
      out[id] = {
        hidden: el.hidden, disp: cs.display, vis: cs.visibility, op: cs.opacity,
        w: Math.round(rc.width), h: Math.round(rc.height),
        parent: el.parentElement.className, parentHidden: el.parentElement.hidden,
        grand: el.parentElement.parentElement.className, grandHidden: el.parentElement.parentElement.hidden
      };
    });
    const acts = document.querySelector('.rp-acts');
    out.acts = acts ? { hidden: acts.hidden, cls: acts.className, h: Math.round(acts.getBoundingClientRect().height) } : 'null';
    out.step = ['step1', 'step2', 'step3'].map((i) => i + '=' + document.getElementById(i).hidden).join(' ');
    return out;
  });
  console.log(JSON.stringify(r, null, 1));
  await b.close();
})();

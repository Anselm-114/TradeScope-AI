const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

(async () => {
  const b = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile',
    args: ['--no-sandbox'],
    protocolTimeout: 200000
  });
  const p = await b.newPage();
  p.on('pageerror', (e) => console.log('PAGEERROR ' + e.message));
  await p.setViewport({ width: 1440, height: 1100 });
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 2600));

  const id = await p.evaluate(async () => {
    const rec = {
      id: 'rec_tldr_demo',
      createdAt: new Date().toISOString(),
      product: {
        name: '竹制三层桌面收纳盒',
        category: 'home',
        material: '竹',
        brand: '',
        color: '原木色',
        dimensions: { l: '30', w: '18', h: '22', unit: 'cm' },
        weight: { value: '0.9', unit: 'kg' },
        cost: { value: '18.5', currency: 'CNY' },
        subcategory: '',
        description: '三层可叠放，客厅与办公桌都能用，解决桌面小物散乱的问题。包装内含一个主体与两颗固定螺丝。',
        imageIds: []
      },
      targetMarkets: ['DE', 'US'],
      status: 'analyzed'
    };
    TS.engine.analyze(rec);
    await TS.store.saveRecord(rec);
    return rec.id;
  });

  await p.evaluate((x) => {
    location.hash = 'report/' + x;
  }, id);
  await new Promise((r) => setTimeout(r, 1600));
  await p.evaluate(() => window.scrollTo(0, 0));
  await new Promise((r) => setTimeout(r, 400));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/s7-report-tldr.png' });

  const info = await p.evaluate(() => {
    const t = document.querySelector('.rp-tldr');
    return {
      exists: !!t,
      text: t ? t.textContent.replace(/\s+/g, ' ').trim().slice(0, 240) : '',
      btn: !!(t && t.querySelector('[data-scroll]'))
    };
  });
  console.log(JSON.stringify(info, null, 1));

  // 点一下「去逐项确认」，确认能滚到第四节
  if (info.btn) {
    await p.evaluate(() => document.querySelector('.rp-tldr [data-scroll]').click());
    await new Promise((r) => setTimeout(r, 1200));
    const sc = await p.evaluate(() => {
      const el = document.getElementById('secCompliance');
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), hash: location.hash };
    });
    console.log('跳转后：' + JSON.stringify(sc));
    await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/s8-report-jump.png' });
  }

  await p.setViewport({ width: 375, height: 780, isMobile: true });
  await p.evaluate(() => window.scrollTo(0, 0));
  await new Promise((r) => setTimeout(r, 700));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/s9-report-m375.png' });
  const ov = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  console.log('手机溢出：' + JSON.stringify(ov));

  await p.evaluate(async () => {
    await TS.store.deleteRecord('rec_tldr_demo');
  });
  await b.close();
})();

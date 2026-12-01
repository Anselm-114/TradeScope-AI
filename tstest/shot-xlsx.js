const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const [html, out] = process.argv.slice(2);
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });
  const p = await b.newPage();
  // 先给一个很宽的视口量出表格自然宽度，再按自然宽度截图，
  // 否则 table-layout:fixed 会把宽表挤扁，看着像"文字竖排"（那是预览的锅，不是文件的）
  await p.setViewport({ width: 3000, height: 900, deviceScaleFactor: 2 });
  await p.goto('file:///' + html.replace(/\\/g, '/'), { waitUntil: 'load' });
  const m = await p.evaluate(() => {
    const t = document.querySelector('table');
    return { w: Math.ceil(t.getBoundingClientRect().width) + 40, h: Math.ceil(document.body.scrollHeight) + 30 };
  });
  await p.setViewport({ width: m.w, height: Math.min(m.h, 2400), deviceScaleFactor: 2 });
  await p.screenshot({ path: out });
  await b.close();
  console.log('ok ' + out + ' ' + m.w + 'x' + m.h);
})();

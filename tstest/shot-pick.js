const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 200000 });
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 1100 });
  await p.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2400));
  await p.evaluate(() => { location.hash = 'new'; });
  await new Promise((r) => setTimeout(r, 700));
  await p.evaluate(() => {
    document.getElementById('fName').value = '竹制三层桌面收纳盒';
    const sel = document.getElementById('fCat');
    sel.value = 'home';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('fName').dispatchEvent(new Event('input', { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 400));
  await p.evaluate(() => document.getElementById('btnToStep2').click());
  await new Promise((r) => setTimeout(r, 1000));
  const info = await p.evaluate(() => {
    const list = Array.from(document.querySelectorAll('#marketGrid [data-mk]'));
    const step2 = document.getElementById('step2');
    return {
      step2Visible: !step2.hidden,
      n: list.length,
      codes: list.map((x) => x.getAttribute('data-mk')),
      krText: (list[4] ? list[4].textContent.replace(/\s+/g, ' ').trim() : ''),
      vnText: (list[5] ? list[5].textContent.replace(/\s+/g, ' ').trim() : '')
    };
  });
  console.log(JSON.stringify(info, null, 1));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/f2b-marketpick.png' });

  await p.setViewport({ width: 375, height: 800, isMobile: true });
  await new Promise((r) => setTimeout(r, 700));
  const ov = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  console.log('手机溢出：' + JSON.stringify(ov));
  await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/f5b-market-m375.png', fullPage: true });
  await b.close();
})();

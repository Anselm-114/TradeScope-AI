/* 验证：巴西 gov.br 链接旁是否出现「境外站点 · 国内打开约需 20—40 秒」
   步骤照抄 v2-demo.js，只把市场从 DE 换成 BR */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 900 });
  await p.goto(BASE + '/app.html?demo=1', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 20000 });
  await p.click('#btnDemo');
  await sleep(400);
  await p.evaluate(() => document.querySelector('[data-mk="BR"]').click());
  await p.click('#btnToStep2');
  await sleep(250);
  await p.click('#btnRun');
  await p.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 30000 });
  await sleep(1800);

  const res = await p.evaluate(() => {
    const out = [];
    document.querySelectorAll('#reportRoot .comp-ref').forEach((el) => {
      const a = el.querySelector('a');
      const f = el.querySelector('.ref-flag');
      if (a) out.push({ url: a.href, org: a.textContent.trim(), flag: f ? f.textContent.trim() : '' });
    });
    return out;
  });

  const br = res.filter((f) => /gov\.br/.test(f.url));
  const other = res.filter((f) => !/gov\.br/.test(f.url));
  console.log('出处块总数:', res.length);
  br.forEach((f) => console.log(`  [巴西] ${f.flag || '（无标记）'}  ${f.org}`));
  other.slice(0, 4).forEach((f) => console.log(`  [其他] ${f.flag || '（无标记）'}  ${f.org}`));
  console.log('\n巴西带提示:', br.filter((f) => f.flag.includes('20—40')).length, '/', br.length);
  console.log('非巴西误标:', other.filter((f) => f.flag.includes('20—40')).length, '(应为 0)');
  const ok = br.length > 0 && br.every((f) => f.flag.includes('20—40')) && other.every((f) => !f.flag.includes('20—40'));
  console.log(ok ? '\n结果：通过' : '\n结果：不通过');
  await b.close();
  process.exit(ok ? 0 : 1);
})();

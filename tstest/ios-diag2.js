const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ORIGIN = 'https://tradescope-ai.app.workbuddy.host';
const CODE = 'PF545XQTIW';

async function probe(browser, url, label) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const bad = [];
  page.on('response', r => { if (r.status() >= 400) bad.push(r.status() + ' ' + new URL(r.url()).pathname); });
  let err = '';
  try {
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 45000 });
  } catch (e) { err = e.message.slice(0, 90); }
  await new Promise(r => setTimeout(r, 2500));
  let info = { title: '-', text: '-', hasGate: '-', hasReload: '-' };
  try {
    info = await page.evaluate(() => ({
      title: document.title,
      text: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 260),
      hasGate: !!document.getElementById('authGate'),
      hasReload: !!Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('重试'))
    }));
  } catch (e) { info.text = 'evaluate 失败: ' + e.message.slice(0, 60); }
  const ck = await page.cookies().catch(() => []);
  console.log('\n--- ' + label + ' ---');
  console.log('  URL      :', url);
  console.log('  标题     :', info.title);
  console.log('  首屏文字 :', info.text);
  console.log('  有应用外壳:', info.hasGate, '| 有"重试"按钮:', info.hasReload);
  console.log('  4xx/5xx  :', bad.length ? bad.join(' | ') : '（无）');
  console.log('  cookie   :', ck.length ? ck.map(c => c.name).join(',') : '（无）');
  if (err) console.log('  goto 异常:', err);
  await ctx.close();
  return { info, bad, ck };
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox'], protocolTimeout: 200000
  });

  await probe(browser, ORIGIN + '/app.html', 'A. 无 code、无 cookie —— 模拟主屏图标指向无码地址');
  await probe(browser, ORIGIN + '/app.html?sharecode=' + CODE, 'B. 带 code、无 cookie —— 正常安装路径');
  await probe(browser, ORIGIN + '/app.html?sharecode=WRONGCODE', 'C. 错码、无 cookie');
  await probe(browser, ORIGIN + '/', 'D. 根路径无 code');

  /* E. 缓存了旧 403 页面的情况：先带码访问建立 SW 缓存，再删 cookie 走无码 */
  console.log('\n=== E. 已装过（有 SW 缓存）之后 cookie 失效，主屏指向无码地址 ===');
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  await p.goto(ORIGIN + '/app.html?sharecode=' + CODE, { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 4000));
  const before = await p.evaluate(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    return { active: !!(r && r.active), ctrl: !!navigator.serviceWorker.controller };
  });
  console.log('  SW 激活:', before.active, '| 已接管:', before.ctrl);

  const cdp = await ctx.createCDPSession ? null : null;
  /* 直接清掉__wb_rsc */
  const all = await p.cookies();
  for (const c of all) {
    await ctx.deleteCookie ? await ctx.deleteCookie(c) : null;
  }
  if (ctx.deleteCookie) { for (const c of all) { try { await ctx.deleteCookie(c.name, c.domain, c.path); } catch(e){} } }
  const after = await p.cookies();
  console.log('  清 cookie 后剩余:', after.length ? after.map(c=>c.name).join(',') : '（无）');

  await p.goto(ORIGIN + '/app.html', { waitUntil: 'networkidle2', timeout: 45000 }).catch(e => console.log('  goto:', e.message.slice(0,60)));
  await new Promise(r => setTimeout(r, 2000));
  const off = await p.evaluate(() => ({
    title: document.title,
    text: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 300),
    hasGate: !!document.getElementById('authGate')
  })).catch(e => ({ text: 'evaluate 失败' }));
  console.log('  结果标题:', off.title);
  console.log('  结果文字:', off.text);
  console.log('  是否应用真正打开:', off.hasGate);
  await ctx.close();

  await browser.close();
})();

const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ORIGIN = 'https://tradescope-ai.app.workbuddy.host';
const CODE = 'PF545XQTIW';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile-iosdiag',
    args: ['--no-sandbox'], protocolTimeout: 200000
  });
  const page = await browser.newPage();
  const bad = [];
  page.on('response', r => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url()); });
  page.on('requestfailed', r => bad.push('FAIL ' + r.failure().errorText + ' ' + r.url()));

  console.log('=== 1) 带 code 打开 workbench（模拟 iOS 主屏 start_url）===');
  await page.goto(ORIGIN + '/app.html?sharecode=' + CODE, { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 5000));

  const swInfo = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return { has: !!reg, active: !!(reg && reg.active), scope: reg && reg.scope,
             controller: !!navigator.serviceWorker.controller };
  });
  console.log('SW:', JSON.stringify(swInfo));

  const cacheInfo = await page.evaluate(async () => {
    const names = await caches.keys();
    const out = {};
    for (const n of names) {
      const c = await caches.open(n);
      const keys = await c.keys();
      out[n] = { count: keys.length, urls: keys.map(k => new URL(k.url).pathname + (new URL(k.url).search || '')) };
    }
    return out;
  });
  console.log('\n=== 2) Cache Storage 实际内容 ===');
  for (const [name, v] of Object.entries(cacheInfo)) {
    console.log(' [' + name + '] 条目数 =' + v.count);
    v.urls.forEach(u => console.log('     ' + u));
  }
  if (!Object.keys(cacheInfo).length) console.log('  （一个缓存桶都没有）');

  console.log('\n=== 3) 非 2xx / 失败请求 ===');
  console.log(bad.length ? bad.join('\n') : '（没有）');

  console.log('\n=== 4) cookie 状态 ===');
  const cookies = await page.cookies();
  cookies.forEach(c => console.log('  ' + c.name + '  path=' + c.path + '  sameSite=' + (c.sameSite||'-') +
    '  httpOnly=' + c.httpOnly + '  expires=' + (c.expires > 0 ? new Date(c.expires*1000).toISOString() : 'session')));

  await page.close();

  /* --- 5) 模拟「主屏图标指向不带 code 的地址」：清 cookie 后直连 --- */
  console.log('\n=== 5) 清空 cookie 后访问 app.html（无 code）—— 模拟装到无码地址 ===');
  const ctx = await browser.createIncognitoBrowserContext();
  const p2 = await ctx.newPage();
  const bad2 = [];
  p2.on('response', r => { if (r.status() >= 400) bad2.push(r.status() + ' ' + r.url()); });
  await p2.goto(ORIGIN + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 }).catch(e => console.log('  goto 异常:', e.message.slice(0,80)));
  await new Promise(r => setTimeout(r, 2000));
  const body2 = await p2.evaluate(() => ({
    title: document.title,
    text: (document.body.innerText || '').slice(0, 200).replace(/\s+/g, ' ')
  }));
  console.log('  标题:', body2.title);
  console.log('  首屏文字:', body2.text);
  console.log('  失败请求:', bad2.length ? bad2.join(' | ') : '（没有）');
  await ctx.close();

  await browser.close();
})();

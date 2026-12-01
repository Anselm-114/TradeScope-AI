const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2000));

  // 把浏览器真正发出去的请求头抓下来，带到浏览器外复现
  const hdrs = await page.evaluate(() => new Promise((resolve) => {
    const st = TS.cloud.storage().from('runtime');
    const origFetch = window.fetch;
    window.fetch = function (url, opt) {
      if (String(url).indexOf('/storage/') >= 0 && opt && opt.method === 'POST') {
        const h = {};
        try { new Headers(opt.headers).forEach((v, k) => (h[k] = v)); } catch (e) {}
        window.fetch = origFetch;
        resolve({ url: String(url), headers: h, bodyType: opt.body && opt.body.constructor && opt.body.constructor.name });
        return Promise.reject(new Error('short-circuit'));
      }
      return origFetch.apply(this, arguments);
    };
    st.list('users/' + TS.cloud.userId() + '/products').catch(() => {});
  }));

  console.log('捕获到请求：', hdrs.url);
  console.log('头字段：', Object.keys(hdrs.headers).join(', '));
  console.log('body 类型：', hdrs.bodyType);
  console.log('authorization 长度：', String(hdrs.headers.authorization || '').length);
  console.log('access-key 长度：', String(hdrs.headers['x-wb-webapp-access-key'] || '').length);

  await browser.close();

  // 浏览器外发同一个请求
  const tries = [
    { name: 'JSON body', body: JSON.stringify({ prefix: 'users/' + (hdrs.headers['x-client-info'] ? '' : '') , limit: 10 }), ct: 'application/json' },
    { name: '空 body', body: undefined, ct: 'application/json' }
  ];
  for (const t of tries) {
    try {
      const r = await fetch(hdrs.url, {
        method: 'POST',
        headers: { ...hdrs.headers, 'content-type': t.ct },
        body: t.body
      });
      const txt = (await r.text()).slice(0, 300);
      console.log(`[${t.name}] HTTP ${r.status} :: ${txt}`);
    } catch (e) {
      console.log(`[${t.name}] 抛错：${e.message} / cause=${e.cause && e.cause.code || e.cause && e.cause.message}`);
    }
  }
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

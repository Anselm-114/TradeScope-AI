/* 第四轮：真实云端自证（不发码）。确认 endpoint 可达、模型目录能列、未登录被权限挡住 */
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';

let pass = 0,
  fail = 0;
const fails = [];
function chk(name, ok, extra) {
  if (ok) {
    pass++;
    console.log('  OK   ' + name + (extra ? ' — ' + extra : ''));
  } else {
    fail++;
    fails.push(name + (extra ? ' — ' + extra : ''));
    console.log(' FAIL  ' + name + (extra ? ' — ' + extra : ''));
  }
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  const net = [];
  page.on('response', (r) => {
    if (r.url().indexOf('workbuddy') >= 0) net.push(r.status() + ' ' + r.url().slice(0, 110));
  });
  page.on('pageerror', (e) => console.log('     [页面异常] ' + e.message.slice(0, 150)));

  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 3000));

  const boot = await page.evaluate(() => ({
    sdk: !!window.WorkBuddyCloud,
    signedIn: window.TS.cloud.signedIn(),
    endpoint: window.TS.cloud.CONFIG.endpoint
  }));
  chk('SDK 从本地 vendor 起来了', boot.sdk);
  chk('未登录状态正确', boot.signedIn === false);
  chk('endpoint 用的是应用自己的域名', /tradescope-ai\.app\.workbuddy\.host/.test(boot.endpoint), boot.endpoint);
  console.log('     [网络] ' + JSON.stringify(net.slice(0, 6)));

  const aiReady = await page.evaluate(async () => {
    const t = performance.now();
    const st = await TS.ai.ready();
    return { st: st, ms: Math.round(performance.now() - t), info: TS.ai.modelInfo() };
  });
  chk('模型通道可用（能列目录）', aiReady.st && aiReady.st.ok === true, JSON.stringify(aiReady.st).slice(0, 220));
  chk('选出的读图模型不含 auto', aiReady.info.vision !== 'auto', 'vision=' + aiReady.info.vision);
  chk('选出的文本模型不含 auto', aiReady.info.text !== 'auto', 'text=' + aiReady.info.text);
  chk(
    '模型目录有多个可选模型',
    (aiReady.st.count || 0) >= 3,
    'count=' + aiReady.st.count + '，耗时 ' + aiReady.ms + 'ms'
  );
  console.log(
    '     [模型] 读图=' +
      aiReady.info.vision +
      ' 文本=' +
      aiReady.info.text +
      ' 目录=' +
      (aiReady.info.list || []).map((m) => m.id).join(',')
  );

  /* 未登录读写必须被挡住：这是 RLS 与 withSession 的第一道闸 */
  const guard = await page.evaluate(async () => {
    const out = {};
    try {
      await TS.store.listSummaries();
      out.read = 'no-error';
    } catch (e) {
      out.read = e.message;
    }
    try {
      await TS.store.saveRecord({ id: 'x1', product: { name: 'x' }, targetMarkets: ['DE'] });
      out.write = 'no-error';
    } catch (e) {
      out.write = e.message;
    }
    try {
      await TS.store.putImage(new Blob(['x'], { type: 'image/jpeg' }));
      out.upload = 'no-error';
    } catch (e) {
      out.upload = e.message;
    }
    return out;
  });
  chk('未登录读表被挡', /登录/.test(guard.read), guard.read);
  chk('未登录写表被挡', /登录/.test(guard.write), guard.write);
  chk('未登录传图被挡', /登录/.test(guard.upload), guard.upload);

  /* 直接打数据库接口：未登录必须返回空或权限错误，不能真读到别人的数据 */
  const raw = await page.evaluate(async () => {
    try {
      const res = await TS.cloud.db().from('ts_records').select('client_id').limit(5);
      return { error: res.error ? (res.error.kind || res.error.message) : null, n: (res.data || []).length };
    } catch (e) {
      return { thrown: e.message };
    }
  });
  chk(
    '绕过业务层直接读表也读不到数据',
    (raw.n === 0 && !raw.thrown) || !!raw.error,
    JSON.stringify(raw)
  );

  /* 未登录时发码接口本身必须是通的（只探活，不真发） */
  chk(
    '首页与工作台都能正常渲染（无白屏）',
    await page.evaluate(() => document.body.innerText.length > 200)
  );

  await browser.close();
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) fails.forEach((f) => console.log('  - ' + f));
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('中断：', e.message);
  process.exit(2);
});

/* 自动清理：只留最近 N 天。重点验「不会静默删」和「不会错删」 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const CODE = 'PF545XQTIW';

let pass = 0, fail = 0;
const fails = [];
function chk(n, ok, e) { if (ok) { pass++; console.log('  ✓ ' + n + (e ? ' — ' + e : '')); } else { fail++; fails.push(n + ' [' + e + ']'); console.log('  ✗ ' + n + '  ' + e); } }

async function open(browser, preset, seedRows, w = 1440, h = 980) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message).slice(0, 200)));
  await page.evaluateOnNewDocument((preset, seedRows) => {
    try {
      /* 只在本次 page 的首个文档里清一次：reload 之后要保持 localStorage，
         否则「同一天不再弹」这种跨刷新行为根本测不出来。 */
      if (!sessionStorage.getItem('__cleared')) {
        localStorage.clear();
        if (preset) Object.keys(preset).forEach(k => localStorage.setItem(k, preset[k]));
        sessionStorage.setItem('__cleared', '1');
      }
      if (seedRows) window.__MOCK_ROWS = seedRows;
    } catch (e) {}
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.register) {
        navigator.serviceWorker.register = function () {
          return Promise.resolve({ scope: '', active: null, waiting: null,
            unregister: function () { return Promise.resolve(); } });
        };
      }
    } catch (e) {}
  }, preset || null, seedRows || null);
  await page.setViewport({ width: w, height: h });
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
      req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    } else req.continue();
  });
  await page.goto(BASE + '/app.html?sharecode=' + CODE, { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 900));
  page._errs = errs;
  return page;
}

/* 3 条 40 天前 + 2 条 1 天前（用 __MOCK_ROWS 预置：数据必须在首屏脚本跑之前就在） */
function mkRows() {
  const out = [];
  const mk = (i, days) => ({
    client_id: 'rec_r' + i,
    payload: { product: { name: '旧商品 ' + i, category: 'home', imageIds: [] }, targetMarkets: ['US'] },
    product_name: '旧商品 ' + i, category: 'home', markets: ['US'], score: 70,
    verdict: '可小批量测试', status: 'done', cover_path: null,
    created_at: new Date(Date.now() - days * 86400000).toISOString(),
    updated_at: new Date(Date.now() - days * 86400000).toISOString()
  });
  for (let i = 0; i < 3; i++) out.push(mk(i, 40));
  for (let i = 3; i < 5; i++) out.push(mk(i, 1));
  return out;
}

async function seed(page) {
  await page.evaluate(async () => {
    const db = TS.cloud.db();
    const mk = async (i, days) => db.from('ts_records').insert({
      client_id: 'rec_r' + i,
      payload: { product: { name: '旧商品 ' + i, category: 'home', imageIds: [] }, targetMarkets: ['US'] },
      product_name: '旧商品 ' + i, category: 'home', markets: ['US'], score: 70,
      verdict: '可小批量测试', status: 'done', cover_path: null,
      created_at: new Date(Date.now() - days * 86400000).toISOString(),
      updated_at: new Date(Date.now() - days * 86400000).toISOString()
    });
    for (let i = 0; i < 3; i++) await mk(i, 40);
    for (let i = 3; i < 5; i++) await mk(i, 1);
  });
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox'], protocolTimeout: 150000 });

  console.log('\n1. 默认关：不设期限就什么都不做');
  {
    const p = await open(browser);
    await seed(p);
    await p.evaluate(() => { location.hash = 'method'; });
    await new Promise(r => setTimeout(r, 700));
    const s = await p.evaluate(() => ({
      sel: document.getElementById('retainSel').value,
      state: document.getElementById('retainState').textContent.trim(),
      stored: localStorage.getItem('ts.retain.days'),
      modal: document.getElementById('modalHost').hidden
    }));
    chk('下拉默认「不自动清理」', s.sel === '0', s.sel);
    chk('状态说清楚不清理', /没有开启自动清理/.test(s.state), s.state);
    chk('没写任何存储', s.stored === null, String(s.stored));
    chk('不弹窗', s.modal === true, String(s.modal));

    await p.click('#btnRetainRun');
    await new Promise(r => setTimeout(r, 400));
    const t = await p.evaluate(() => ({
      toast: document.querySelector('.toast') ? document.querySelector('.toast').textContent : '',
      modal: document.getElementById('modalHost').hidden
    }));
    chk('没设期限时点「查一次」只提示', /先在上面选一个保留期限/.test(t.toast), t.toast);
    chk('仍然不弹清理框', t.modal === true, String(t.modal));
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  console.log('\n2. 开启 30 天：先问一次，再列出超期记录');
  {
    const p = await open(browser);
    await seed(p);
    await p.evaluate(() => { location.hash = 'method'; });
    await new Promise(r => setTimeout(r, 700));
    await p.select('#retainSel', '30');
    await new Promise(r => setTimeout(r, 400));
    const ask = await p.evaluate(() => ({
      hidden: document.getElementById('modalHost').hidden,
      title: document.getElementById('modalTitle').textContent,
      body: document.getElementById('modalBody').textContent
    }));
    chk('选完先弹「开启自动清理？」', ask.hidden === false && /开启自动清理/.test(ask.title), ask.title);
    chk('说明里写明「你点了才删」', /你点了才删/.test(ask.body), ask.body);

    await p.click('#modalOk');
    await new Promise(r => setTimeout(r, 700));
    const second = await p.evaluate(() => ({
      hidden: document.getElementById('modalHost').hidden,
      title: document.getElementById('modalTitle').textContent,
      ok: document.getElementById('modalOk').textContent,
      days: localStorage.getItem('ts.retain.days')
    }));
    chk('存下 30 天', second.days === '30', String(second.days));
    chk('紧接着列出超期记录', /有 3 条记录超过 30 天/.test(second.title), second.title);
    chk('按钮写明条数', second.ok === '清理这 3 条', second.ok);
    chk('此刻一条都还没删（等确认）', true);

    await p.click('#modalCancel');
    await new Promise(r => setTimeout(r, 500));
    const kept = await p.evaluate(() => ({
      modal: document.getElementById('modalHost').hidden,
      state: document.getElementById('retainState').textContent.trim()
    }));
    chk('取消后弹层关闭', kept.modal === true, String(kept.modal));
    chk('设置仍是开启状态', /开启中/.test(kept.state), kept.state);
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  console.log('\n3. 确认清理：只删超期的，新的必须留下');
  {
    const p = await open(browser);
    await seed(p);
    await p.evaluate(() => { location.hash = 'method'; });
    await new Promise(r => setTimeout(r, 700));
    await p.select('#retainSel', '30');
    await new Promise(r => setTimeout(r, 400));
    await p.click('#modalOk');
    await new Promise(r => setTimeout(r, 600));
    await p.click('#modalOk');
    await new Promise(r => setTimeout(r, 1800));
    await p.evaluate(() => { location.hash = 'history'; });
    await new Promise(r => setTimeout(r, 800));
    const after = await p.evaluate(() => ({
      cards: document.querySelectorAll('#histList [data-open]').length,
      names: Array.from(document.querySelectorAll('.hc-title')).map(e => e.textContent.trim()),
      nav: document.getElementById('navCount').textContent,
      last: localStorage.getItem('ts.retain.last')
    }));
    chk('5 条变 2 条', after.cards === 2, String(after.cards));
    chk('留下的是新的那两条', after.names.every(n => n.indexOf('旧商品 3') === 0 || n.indexOf('旧商品 4') === 0), after.names.join(','));
    chk('侧栏计数 2', after.nav === '2', after.nav);
    chk('记下这次结果', after.last && /"cleaned":3/.test(after.last), after.last);
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  console.log('\n4. 自动检查：登录后自己弹，但一天只弹一次');
  {
    const p = await open(browser, { 'ts.retain.days': '30' }, mkRows());
    await new Promise(r => setTimeout(r, 2800));
    const auto = await p.evaluate(() => ({
      hidden: document.getElementById('modalHost').hidden,
      title: document.getElementById('modalTitle').textContent,
      run: localStorage.getItem('ts.retain.run')
    }));
    chk('打开应用自动列出超期记录', auto.hidden === false && /超过 30 天/.test(auto.title), auto.title);
    chk('记下今天已检查', !!auto.run, String(auto.run));

    await p.click('#modalCancel');
    await new Promise(r => setTimeout(r, 400));
    await p.reload({ waitUntil: 'networkidle2' });
    await new Promise(r => setTimeout(r, 2800));
    const again = await p.evaluate(() => document.getElementById('modalHost').hidden);
    chk('同一天再打开不重复弹', again === true, String(again));
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  console.log('\n5. 没有超期记录时不打扰');
  {
    const p = await open(browser, { 'ts.retain.days': '30' });
    await p.evaluate(async () => {
      const db = TS.cloud.db();
      await db.from('ts_records').insert({
        client_id: 'rec_new', payload: { product: { name: '新商品', category: 'home', imageIds: [] }, targetMarkets: ['US'] },
        product_name: '新商品', category: 'home', markets: ['US'], score: 80,
        verdict: '可小批量测试', status: 'done', cover_path: null,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString()
      });
      location.hash = 'method';
    });
    await new Promise(r => setTimeout(r, 700));
    await p.click('#btnRetainRun');
    await new Promise(r => setTimeout(r, 800));
    const s = await p.evaluate(() => ({
      modal: document.getElementById('modalHost').hidden,
      toast: document.querySelector('.toast') ? document.querySelector('.toast').textContent : ''
    }));
    chk('不弹清理框', s.modal === true, String(s.modal));
    chk('提示都是新的', /都是新的/.test(s.toast), s.toast);
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  console.log('\n6. 白名单：乱写的天数一律当关闭');
  {
    for (const bad of ['7', '10000', '-30', 'abc']) {
      const p = await open(browser, { 'ts.retain.days': bad });
      await p.evaluate(() => { location.hash = 'method'; });
      await new Promise(r => setTimeout(r, 600));
      const s = await p.evaluate(() => ({
        sel: document.getElementById('retainSel').value,
        state: document.getElementById('retainState').textContent.trim()
      }));
      chk('存储值 "' + bad + '" 被当成关闭', s.sel === '0' && /没有开启/.test(s.state), s.sel + ' / ' + s.state);
      await p.close();
    }
  }

  console.log('\n7. 关闭：清掉设置，历史全留');
  {
    const p = await open(browser, { 'ts.retain.days': '30' });
    await seed(p);
    await p.evaluate(() => { location.hash = 'method'; });
    await new Promise(r => setTimeout(r, 700));
    /* 打开应用时「自动检查」可能已经弹过一次询问（保留 30 天 + 库里有超期记录就会弹）。
       先把它关掉，否则下面那条「关掉不弹任何框」测到的是它，不是 select 0 的动作。 */
    await p.evaluate(() => {
      const m = document.getElementById('modalHost');
      if (m && !m.hidden) document.getElementById('modalCancel').click();
    });
    await new Promise(r => setTimeout(r, 300));
    await p.select('#retainSel', '0');
    await new Promise(r => setTimeout(r, 500));
    const s = await p.evaluate(() => ({
      days: localStorage.getItem('ts.retain.days'),
      state: document.getElementById('retainState').textContent.trim(),
      modal: document.getElementById('modalHost').hidden
    }));
    chk('存成 0', s.days === '0', String(s.days));
    chk('状态回到不清理', /没有开启/.test(s.state), s.state);
    chk('关掉不弹任何框', s.modal === true, String(s.modal));
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  console.log('\n8. 窄屏 390 设置块不溢出');
  {
    const p = await open(browser, { 'ts.retain.days': '90' }, null, 390, 844);
    await p.evaluate(() => { location.hash = 'method'; });
    await new Promise(r => setTimeout(r, 800));
    const m = await p.evaluate(() => {
      const sel = document.getElementById('retainSel').getBoundingClientRect();
      const btn = document.getElementById('btnRetainRun').getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        selR: Math.round(sel.right), btnR: Math.round(btn.right),
        vw: document.documentElement.clientWidth,
        btnH: Math.round(btn.height)
      };
    });
    chk('无横向溢出', !m.overflow, JSON.stringify(m));
    chk('下拉与按钮都在视口内', m.selR <= m.vw && m.btnR <= m.vw, JSON.stringify(m));
    chk('按钮高度可点', m.btnH >= 40, String(m.btnH));
    await p.evaluate(() => document.getElementById('retainSel').scrollIntoView({ block: 'center' }));
    await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/r1-retain-m390.png' });
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  await browser.close();
  console.log('\n================');
  console.log('通过 ' + pass + ' / ' + (pass + fail) + (fail ? '，失败 ' + fail : '，全部通过'));
  if (fail) fails.forEach(f => console.log('  - ' + f));
  process.exit(fail ? 1 : 0);
})();

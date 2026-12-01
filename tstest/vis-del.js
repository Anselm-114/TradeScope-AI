/* 视觉 + 行为：历史批量删除 / 清空全部 / 版本行 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const CODE = 'PF545XQTIW';

let pass = 0, fail = 0;
const fails = [];
function chk(n, ok, e) { if (ok) { pass++; console.log('  ✓ ' + n + (e ? ' — ' + e : '')); } else { fail++; fails.push(n + ' [' + e + ']'); console.log('  ✗ ' + n + '  ' + e); } }

async function open(browser, w = 1440, h = 980) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(String(e.message).slice(0, 200)));
  await page.evaluateOnNewDocument(() => {
    try { localStorage.clear(); } catch (e) {}
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.register) {
        navigator.serviceWorker.register = function () {
          return Promise.resolve({ scope: '', active: null, waiting: null,
            unregister: function () { return Promise.resolve(); } });
        };
      }
    } catch (e) {}
  });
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

async function seed(page, n) {
  await page.evaluate(async (n) => {
    const db = TS.cloud.db();
    for (let i = 0; i < n; i++) {
      await db.from('ts_records').insert({
        client_id: 'rec_vis' + i,
        payload: { product: { name: '测试商品 ' + i, category: 'home', imageIds: [] }, targetMarkets: ['US'] },
        product_name: '测试商品 ' + i,
        category: 'home',
        markets: ['US'],
        score: 60 + i,
        verdict: '可小批量测试',
        status: 'done',
        cover_path: null,
        created_at: new Date(Date.now() - i * 86400000).toISOString(),
        updated_at: new Date().toISOString()
      });
    }
  }, n);
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox'], protocolTimeout: 150000 });

  console.log('\n1. 版本行（设置页底部）');
  {
    const p = await open(browser);
    await p.evaluate(() => { location.hash = 'method'; });
    await new Promise(r => setTimeout(r, 700));
    const t = await p.evaluate(() => {
      const el = document.getElementById('buildInfo');
      el.scrollIntoView({ block: 'center' });
      return el ? el.textContent.trim() : null;
    });
    console.log('  文案:', t);
    chk('版本行存在且带版本号', t && /版本\s*2026\./.test(t), t);
    chk('带构建时间', t && /构建于\s*2026-/.test(t), t);
    await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/d1-build.png' });
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  console.log('\n2. 历史页：管理态与勾选');
  {
    const p = await open(browser);
    await seed(p, 4);
    await p.evaluate(() => { location.hash = 'history'; });
    await new Promise(r => setTimeout(r, 800));
    const before = await p.evaluate(() => ({
      cards: document.querySelectorAll('#histList [data-open]').length,
      manageText: document.getElementById('histManage').textContent.trim(),
      bulk: !!document.getElementById('histBulk'),
      checkVisible: getComputedStyle(document.querySelector('.hc-check')).display
    }));
    chk('列表有 4 条', before.cards === 4, String(before.cards));
    chk('默认不在管理态', before.manageText === '管理' && !before.bulk, before.manageText);
    chk('默认看不见勾选框', before.checkVisible === 'none', before.checkVisible);

    await p.click('#histManage');
    await new Promise(r => setTimeout(r, 500));
    const on = await p.evaluate(() => ({
      manageText: document.getElementById('histManage').textContent.trim(),
      pressed: document.getElementById('histManage').getAttribute('aria-pressed'),
      bulk: !!document.getElementById('histBulk'),
      checkVisible: getComputedStyle(document.querySelector('.hc-check')).display,
      delDisabled: document.getElementById('histDelSel').disabled
    }));
    chk('按钮变「完成」', on.manageText === '完成', on.manageText);
    chk('aria-pressed=true', on.pressed === 'true', on.pressed);
    chk('出现批量条', on.bulk, String(on.bulk));
    chk('勾选框显示', on.checkVisible !== 'none', on.checkVisible);
    chk('未选时删除按钮禁用', on.delDisabled === true, String(on.delDisabled));

    const cards = await p.$$('#histList [data-open]');
    await cards[0].click();
    await cards[2].click();
    await new Promise(r => setTimeout(r, 400));
    const sel = await p.evaluate(() => ({
      count: document.getElementById('hbCount').textContent,
      selCards: document.querySelectorAll('#histList .is-sel').length,
      delDisabled: document.getElementById('histDelSel').disabled,
      hash: location.hash
    }));
    chk('计数 2', sel.count === '2', sel.count);
    chk('两张卡显示选中', sel.selCards === 2, String(sel.selCards));
    chk('删除按钮可用', sel.delDisabled === false, String(sel.delDisabled));
    chk('管理态点卡片不跳转', sel.hash === '#history', sel.hash);
    await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/d2-manage.png' });

    await p.click('#histSelAll');
    await new Promise(r => setTimeout(r, 300));
    const allOn = await p.evaluate(() => ({
      count: document.getElementById('hbCount').textContent,
      text: document.getElementById('histSelAll').textContent.trim()
    }));
    chk('全选 = 4', allOn.count === '4', allOn.count);
    chk('全选按钮变「取消全选」', allOn.text === '取消全选', allOn.text);
    await p.click('#histSelAll');
    await new Promise(r => setTimeout(r, 300));
    const allOff = await p.evaluate(() => document.getElementById('hbCount').textContent);
    chk('再点一次取消全选', allOff === '0', allOff);

    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  console.log('\n3. 删除选中：真删、计数、退出管理态');
  {
    const p = await open(browser);
    await seed(p, 3);
    await p.evaluate(() => { location.hash = 'history'; });
    await new Promise(r => setTimeout(r, 800));
    await p.click('#histManage');
    await new Promise(r => setTimeout(r, 400));
    const cards = await p.$$('#histList [data-open]');
    await cards[0].click();
    await cards[1].click();
    await new Promise(r => setTimeout(r, 300));
    await p.click('#histDelSel');
    await new Promise(r => setTimeout(r, 400));
    const dlg = await p.evaluate(() => ({
      hidden: document.getElementById('modalHost').hidden,
      title: document.getElementById('modalTitle').textContent,
      okText: document.getElementById('modalOk').textContent,
      focused: document.activeElement && document.activeElement.id
    }));
    chk('弹出确认框', dlg.hidden === false, String(dlg.hidden));
    chk('标题含条数', /删除 2 条/.test(dlg.title), dlg.title);
    chk('焦点在取消上', dlg.focused === 'modalCancel', dlg.focused);

    await p.click('#modalCancel');
    await new Promise(r => setTimeout(r, 300));
    const afterCancel = await p.evaluate(() => document.querySelectorAll('#histList [data-open]').length);
    chk('取消后一条没少', afterCancel === 3, String(afterCancel));

    await p.click('#histDelSel');
    await new Promise(r => setTimeout(r, 300));
    await p.click('#modalOk');
    await new Promise(r => setTimeout(r, 1200));
    const after = await p.evaluate(() => ({
      cards: document.querySelectorAll('#histList [data-open]').length,
      manageText: document.getElementById('histManage').textContent.trim(),
      navCount: document.getElementById('navCount').textContent,
      toast: document.querySelector('.toast') ? document.querySelector('.toast').textContent : ''
    }));
    chk('剩 1 条', after.cards === 1, String(after.cards));
    chk('自动退出管理态', after.manageText === '管理', after.manageText);
    chk('侧栏计数同步', after.navCount === '1', after.navCount);
    chk('提示已删除 2 条', /已删除 2 条/.test(after.toast), after.toast);
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  console.log('\n4. 清空全部：两次确认');
  {
    const p = await open(browser);
    await seed(p, 4);
    await p.evaluate(() => { location.hash = 'history'; });
    await new Promise(r => setTimeout(r, 800));
    await p.click('#btnWipe');
    await new Promise(r => setTimeout(r, 400));
    const first = await p.evaluate(() => ({
      title: document.getElementById('modalTitle').textContent,
      ok: document.getElementById('modalOk').textContent
    }));
    chk('第一次确认出现', /清空全部 4 条/.test(first.title), first.title);
    chk('第一次按钮是「继续」', first.ok === '继续', first.ok);

    await p.click('#modalOk');
    await new Promise(r => setTimeout(r, 400));
    const second = await p.evaluate(() => ({
      hidden: document.getElementById('modalHost').hidden,
      title: document.getElementById('modalTitle').textContent,
      ok: document.getElementById('modalOk').textContent,
      left: document.querySelectorAll('#histList [data-open]').length
    }));
    chk('第二次确认出现', second.hidden === false, String(second.hidden));
    chk('第二次标题含「最后确认」', /最后确认/.test(second.title), second.title);
    chk('第二次按钮是「确认全部删除」', second.ok === '确认全部删除', second.ok);
    chk('第二次确认前一条没删', second.left === 4, String(second.left));

    await p.click('#modalCancel');
    await new Promise(r => setTimeout(r, 400));
    const cancelled = await p.evaluate(() => document.querySelectorAll('#histList [data-open]').length);
    chk('第二次取消：一条没删', cancelled === 4, String(cancelled));

    await p.click('#btnWipe');
    await new Promise(r => setTimeout(r, 400));
    await p.click('#modalOk');
    await new Promise(r => setTimeout(r, 400));
    await p.click('#modalOk');
    await new Promise(r => setTimeout(r, 1800));
    const wiped = await p.evaluate(() => ({
      empty: !!document.querySelector('.empty'),
      navCount: document.getElementById('navCount').textContent,
      toast: document.querySelector('.toast') ? document.querySelector('.toast').textContent : '',
      manageDisabled: document.getElementById('histManage').disabled
    }));
    chk('列表空了', wiped.empty, String(wiped.empty));
    chk('计数归零', wiped.navCount === '0', wiped.navCount);
    chk('提示已删除 4 条', /已删除 4 条/.test(wiped.toast), wiped.toast);
    chk('空列表时管理按钮禁用', wiped.manageDisabled === true, String(wiped.manageDisabled));
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  console.log('\n5. 设置页入口：去历史页 / 清空全部');
  {
    const p = await open(browser);
    await seed(p, 2);
    await p.evaluate(() => { location.hash = 'method'; });
    await new Promise(r => setTimeout(r, 700));
    const box = await p.evaluate(() => {
      const b = document.getElementById('btnGoHistory');
      b.scrollIntoView({ block: 'center' });
      const r = b.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/d3-settings.png' });
    await p.mouse.click(box.x, box.y);
    await new Promise(r => setTimeout(r, 800));
    const h = await p.evaluate(() => ({ hash: location.hash, cards: document.querySelectorAll('#histList [data-open]').length }));
    chk('跳到历史页且读到记录', h.hash === '#history' && h.cards === 2, h.hash + ' / ' + h.cards);

    await p.evaluate(() => { location.hash = 'method'; });
    await new Promise(r => setTimeout(r, 700));
    await p.evaluate(() => document.getElementById('btnWipeInSettings').scrollIntoView({ block: 'center' }));
    await p.click('#btnWipeInSettings');
    await new Promise(r => setTimeout(r, 400));
    const t = await p.evaluate(() => document.getElementById('modalTitle').textContent);
    chk('设置页清空也走两次确认', /清空全部 2 条/.test(t), t);
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  console.log('\n6. 窄屏 390×844 与管理条布局');
  {
    const p = await open(browser, 390, 844);
    await seed(p, 3);
    await p.evaluate(() => { location.hash = 'history'; });
    await new Promise(r => setTimeout(r, 800));
    await p.click('#histManage');
    await new Promise(r => setTimeout(r, 400));
    const cards = await p.$$('#histList [data-open]');
    await cards[0].click();
    await new Promise(r => setTimeout(r, 300));
    const m = await p.evaluate(() => {
      const b = document.getElementById('histBulk');
      const r = b.getBoundingClientRect();
      const w = document.documentElement.clientWidth;
      const btn = document.getElementById('histDelSel').getBoundingClientRect();
      return {
        overflowX: document.documentElement.scrollWidth > w + 1,
        bulkW: Math.round(r.width), vw: w,
        btnH: Math.round(btn.height),
        inView: r.bottom <= window.innerHeight + 1 && r.top >= 0
      };
    });
    chk('没有横向溢出', !m.overflowX, JSON.stringify(m));
    chk('批量条宽度不超视口', m.bulkW <= m.vw, m.bulkW + '/' + m.vw);
    chk('删除按钮可点高度 >= 34', m.btnH >= 34, String(m.btnH));
    chk('批量条在视口内', m.inView, JSON.stringify(m));
    await p.screenshot({ path: 'D:/workbuddy/2026-11-24-12-29-42/tstest/d4-m390.png' });
    chk('无 JS 报错', p._errs.length === 0, p._errs.join(' | '));
    await p.close();
  }

  await browser.close();
  console.log('\n================');
  console.log('通过 ' + pass + ' / ' + (pass + fail) + (fail ? '，失败 ' + fail : '，全部通过'));
  if (fail) fails.forEach(f => console.log('  - ' + f));
  process.exit(fail ? 1 : 0);
})();

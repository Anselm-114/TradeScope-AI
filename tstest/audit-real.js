/* 登录态下的响应式审计
 *
 * 为什么单独写一份：原来的 audit.js 跑的是「未登录」页面，手机档看到的其实是
 * 登录遮罩背后的布局——遮罩一盖，横向溢出、按钮藏不住这些毛病全都测不出来。
 * 这份在真实登录态下逐视图、逐宽度量。
 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const APP = 'http://127.0.0.1:8123/app.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0,
  fail = 0;
const fails = [];
function chk(n, ok, x) {
  if (ok) {
    pass++;
    console.log('  OK   ' + n + (x ? ' — ' + x : ''));
  } else {
    fail++;
    fails.push(n);
    console.log(' FAIL  ' + n + (x ? ' — ' + x : ''));
  }
}

const WIDTHS = [
  { w: 1440, h: 950, name: '桌面' },
  { w: 820, h: 1100, name: '平板' },
  { w: 375, h: 780, name: '手机' },
  { w: 320, h: 700, name: '小手机' }
];
const VIEWS = ['new', 'history', 'compare', 'method'];

const measure = (page) =>
  page.evaluate(() => {
    const de = document.documentElement;
    const bad = [];
    if (de.scrollWidth > de.clientWidth + 1) {
      document.querySelectorAll('body *').forEach((el) => {
        const r = el.getBoundingClientRect();
        /* 侧栏在窄屏是横向滚动的容器，里面超宽是设计的一部分，不算页面溢出 */
        if (el.closest('.rail')) return;
        if (r.width > 0 && r.right > de.clientWidth + 2 && bad.length < 6) {
          bad.push(
            el.tagName + '.' + (el.className || '').toString().slice(0, 24) + ' "' + (el.textContent || '').trim().slice(0, 12) + '"' +
            ' right=' + Math.round(r.right) + ' w=' + Math.round(r.width) +
            ' in=' + (el.closest('.topbar') ? 'topbar' : el.closest('.step-actions') ? 'step-actions' : el.closest('.rp-actions') ? 'rp-actions' : el.closest('.view') ? el.closest('.view').id : '?')
          );
        }
      });
    }
    const leaks = [];
    document.querySelectorAll('[hidden]').forEach((el) => {
      if (getComputedStyle(el).display !== 'none') leaks.push(el.id || el.className || el.tagName);
    });
    const dup = [];
    const seen = {};
    document.querySelectorAll('[id]').forEach((el) => {
      if (seen[el.id]) dup.push(el.id);
      seen[el.id] = 1;
    });
    const nameless = Array.from(document.querySelectorAll('button')).filter((b) => {
      const t = (b.textContent || '').trim();
      return !t && !b.getAttribute('aria-label') && !b.getAttribute('title');
    }).length;
    const clipped = Array.from(document.querySelectorAll('button')).filter((b) => b.scrollWidth > b.clientWidth + 2 && !b.closest('.rail')).length;
    return {
      sw: de.scrollWidth,
      cw: de.clientWidth,
      bad,
      leaks,
      dup: [...new Set(dup)],
      nameless,
      clipped
    };
  });

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile',
    args: ['--no-sandbox'],
    protocolTimeout: 300000
  });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 140)));

  await page.goto(APP, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(2500);
  const uid = await page.evaluate(() => TS.cloud.userId());
  chk('真实登录态', !!uid, uid);

  for (const vw of WIDTHS) {
    await page.setViewport({ width: vw.w, height: vw.h, isMobile: vw.w <= 420 });
    await sleep(400);
    for (const v of VIEWS) {
      await page.evaluate((name) => {
        location.hash = name;
      }, v);
      await sleep(900);
      const m = await measure(page);
      chk(
        `[${vw.name} ${vw.w}px / ${v}] 无横向溢出`,
        m.sw <= m.cw + 1,
        m.sw + ' vs ' + m.cw + (m.bad.length ? ' → ' + m.bad.join(' ; ') : '')
      );
      if (v === 'new') {
        chk(`[${vw.name}] 没有该藏的按钮漏出来`, m.leaks.length === 0, m.leaks.join(','));
        chk(`[${vw.name}] 按钮文字没被压成竖排`, m.clipped === 0, m.clipped + ' 个');
        chk(`[${vw.name}] 无重复 id`, m.dup.length === 0, m.dup.join(','));
        chk(`[${vw.name}] 无空名按钮`, m.nameless === 0);
      }
    }
  }

  /* 报告页 + 历史卡片：这两块内容最宽，最容易撑破 */
  const recId = await page.evaluate(async () => {
    const rec = {
      id: 'rec_layout_test',
      createdAt: new Date().toISOString(),
      product: { name: '窄屏布局测试·竹制收纳盒', category: 'home', material: '竹', imageIds: [] },
      targetMarkets: ['DE', 'US'],
      status: 'analyzed'
    };
    TS.engine.analyze(rec);
    await TS.store.saveRecord(rec);
    return rec.id;
  });
  for (const vw of WIDTHS) {
    await page.setViewport({ width: vw.w, height: vw.h, isMobile: vw.w <= 420 });
    await page.evaluate((id) => {
      location.hash = 'report/' + id;
    }, recId);
    await sleep(1200);
    const m = await measure(page);
    chk(`[${vw.name} ${vw.w}px / 报告] 无横向溢出`, m.sw <= m.cw + 1, m.sw + ' vs ' + m.cw + (m.bad.length ? ' → ' + m.bad.join(' ; ') : ''));
    chk(`[${vw.name} / 报告] 导出按钮只在报告页出现`, m.leaks.length === 0, m.leaks.join(','));
  }

  /* 迁移横幅出现时的窄屏（之前就是这里溢出的） */
  await page.setViewport({ width: 375, height: 780, isMobile: true });
  await page.evaluate(() => {
    location.hash = 'new';
  });
  await sleep(700);
  await page.evaluate(() => {
    document.getElementById('migTitle').textContent = '有 1 条旧记录没搬过来';
    document.getElementById('migText').textContent =
      '原因：服务端拒绝了这次写入：这条数据不属于当前账号，或登录已经过期。刷新后重新登录再试。记录还在这台设备的浏览器里，点「重试」可以再搬一次；已经搬过去的不重复。详情在「方法与边界」。';
    document.getElementById('btnMigRetry').hidden = false;
    document.getElementById('btnMigClose').hidden = false;
    document.getElementById('migBanner').hidden = false;
  });
  await sleep(500);
  const mb = await measure(page);
  chk('[手机 / 迁移横幅] 长文案不撑破页面', mb.sw <= mb.cw + 1, mb.sw + ' vs ' + mb.cw + (mb.bad.length ? ' → ' + mb.bad.join(' ; ') : ''));

  chk('全程无 JS 报错', errs.length === 0, [...new Set(errs)].slice(0, 2).join(' | '));

  await page.evaluate(async () => {
    await TS.store.deleteRecord('rec_layout_test');
  });
  await browser.close();
  console.log('\n' + (fail ? 'FAIL ' + fail + ' / 共 ' + (pass + fail) : '全过 ' + pass + ' 项'));
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('崩：' + e.message);
  process.exit(1);
});

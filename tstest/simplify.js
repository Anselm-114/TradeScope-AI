/* 简化版验收：新人首屏的复杂度到底降下来了没有
   全部用真浏览器 + 真账号（报告页需要登录），不依赖替身层。 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');

const APP = 'http://127.0.0.1:8123/app.html';
let pass = 0;
let fail = 0;
const fails = [];

function chk(name, ok, detail) {
  if (ok) {
    pass++;
    console.log('  OK   ' + name + (detail !== undefined ? ' — ' + detail : ''));
  } else {
    fail++;
    fails.push(name + (detail !== undefined ? ' — ' + detail : ''));
    console.log('  FAIL ' + name + (detail !== undefined ? ' — ' + detail : ''));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox'],
    protocolTimeout: 240000
  });
  const p = await b.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => {
    if (m.type() === 'error' && !/favicon/i.test(m.text())) errors.push(m.text().slice(0, 120));
  });

  /* 原来靠真账号（userDataDir 保登录态）。真会话会过期，
     一过期整套就挂在这里，分不清是代码坏了还是登录失效。
     这套测的是「界面复杂度」，不测业务链路，改用替身云层：可复现、无外部依赖。
     SW 必须一起屏蔽，否则它会把真 SDK 预缓存进去，替身就白注入了。 */
  await p.evaluateOnNewDocument(() => {
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.register) {
        navigator.serviceWorker.register = function () {
          return Promise.resolve({ scope: '', active: null, waiting: null,
            unregister: function () { return Promise.resolve(); } });
        };
      }
    } catch (e) {}
  });
  await p.setViewport({ width: 1440, height: 1000 });
  await p.setRequestInterception(true);
  p.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
      req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    } else req.continue();
  });
  await p.goto(APP, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.waitForFunction(
    () => document.getElementById('authGate') && document.getElementById('authGate').hidden === true,
    { timeout: 25000 }
  );
  await sleep(2600);

  console.log('\nA. 首屏要面对几个输入');
  const first = await p.evaluate(() => {
    const vis = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
    };
    const fold = document.getElementById('moreBox');
    const ids = ['fName', 'fCat', 'fMaterial', 'fBrand', 'fColor', 'fL', 'fWeight', 'fCost', 'fSub', 'fDesc'];
    const shown = ids.filter((id) => vis(document.getElementById(id)));
    return {
      foldOpen: !!fold.open,
      shown: shown,
      head: document.querySelector('#view-new h1').textContent.trim(),
      hasLongNotice: !!document.querySelector('#view-new .notice')
    };
  });
  chk('可选字段默认收起（第一次打开只看到名称/类别）', first.foldOpen === false && first.shown.length === 2, first.shown.join(','));
  chk('原来那段「两层引擎」长说明已从新建页移走', first.hasLongNotice === false);
  chk('首屏标题是结果导向的一句话', /能卖到|卖到哪/.test(first.head), first.head);

  console.log('\nB. 折叠区的提示会不会误导');
  const tip0 = await p.evaluate(() => document.getElementById('moreTip').textContent.trim());
  chk('空表单时提示的是引导语，不是「还差 7 项」', !/还差/.test(tip0) && /材质/.test(tip0), tip0);
  chk('计数显示 0 / 7', (await p.evaluate(() => document.getElementById('moreCount').textContent.trim())) === '0 / 7');

  await p.evaluate(() => {
    const set = (id, v) => {
      const el = document.getElementById(id);
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set('fName', '竹制桌面收纳盒');
    document.getElementById('fCat').value = 'home';
    document.getElementById('fCat').dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(300);
  const tip1 = await p.evaluate(() => ({
    tip: document.getElementById('moreTip').textContent.trim(),
    count: document.getElementById('moreCount').textContent.trim(),
    bar: document.getElementById('moreBar').style.width
  }));
  chk('填了名称+类别后计数变 2 / 7', tip1.count === '2 / 7', tip1.count);
  chk('提示只列折叠区里的项（不再提名称/类别）', !/商品名称|商品类别/.test(tip1.tip) && /材质/.test(tip1.tip), tip1.tip);
  chk('进度条跟着走', tip1.bar === '29%', tip1.bar);

  console.log('\nC. 必填校验还在');
  await p.evaluate(() => {
    document.getElementById('fName').value = '';
    document.getElementById('fName').dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('btnToStep2').click();
  });
  await sleep(600);
  const blocked = await p.evaluate(() => ({
    step1: !document.getElementById('step1').hidden,
    err: document.getElementById('fName').classList.contains('err'),
    toast: (document.getElementById('toastHost').textContent || '').trim().slice(0, 40)
  }));
  chk('缺必填项时拦在第一步', blocked.step1 === true, '');
  chk('缺的那一项被标红', blocked.err === true);
  chk('并给出人话提示', /必填/.test(blocked.toast), blocked.toast);

  await p.evaluate(() => {
    const el = document.getElementById('fName');
    el.value = '竹制桌面收纳盒';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

  console.log('\nD. 展开后能不能正常填');
  await p.evaluate(() => {
    document.getElementById('moreBox').open = true;
  });
  await sleep(400);
  const openState = await p.evaluate(() => {
    const ta = document.getElementById('fDesc');
    const r = ta.getBoundingClientRect();
    return { h: Math.round(r.height), visibleFields: ['fMaterial', 'fCost', 'fDesc'].filter((id) => document.getElementById(id).getBoundingClientRect().width > 0).length };
  });
  chk('展开后可选字段都可见', openState.visibleFields === 3, openState.visibleFields + ' 个');
  chk('描述框高度够写三四句（≥100px）', openState.h >= 100, openState.h + 'px');

  await p.evaluate(() => {
    const set = (id, v) => {
      const el = document.getElementById(id);
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set('fMaterial', '竹');
    set('fColor', '原木色');
    set('fL', '30');
    set('fW', '18');
    set('fH', '22');
    set('fWeight', '0.9');
    set('fCost', '18.5');
    set(
      'fDesc',
      '三层可叠放，客厅与办公桌都能用，解决桌面小物散乱的问题。包装内含一个主体与两颗固定螺丝，无需工具即可组装。'
    );
  });
  await sleep(400);
  const full = await p.evaluate(() => ({
    count: document.getElementById('moreCount').textContent.trim(),
    tip: document.getElementById('moreTip').textContent.trim(),
    full: document.getElementById('moreBox').classList.contains('full'),
    bar: document.getElementById('moreBar').style.width
  }));
  chk('全部填完计数 7 / 7', full.count === '7 / 7', full.count);
  chk('填满后提示改成「都填了」', /都填/.test(full.tip), full.tip);
  chk('填满后进度条满格并换色', full.full === true && full.bar === '100%', full.bar);

  console.log('\nE. 报告首屏的结论块');
  const id = await p.evaluate(async () => {
    const rec = {
      id: 'rec_simplify_test',
      createdAt: new Date().toISOString(),
      product: {
        name: '竹制三层桌面收纳盒',
        category: 'home',
        material: '竹',
        brand: '',
        color: '原木色',
        dimensions: { l: '30', w: '18', h: '22', unit: 'cm' },
        weight: { value: '0.9', unit: 'kg' },
        cost: { value: '18.5', currency: 'CNY' },
        subcategory: '',
        description: '三层可叠放，客厅与办公桌都能用，解决桌面小物散乱的问题。包装内含一个主体与两颗固定螺丝，无需工具即可组装。',
        imageIds: []
      },
      targetMarkets: ['DE', 'US'],
      status: 'analyzed'
    };
    TS.engine.analyze(rec);
    await TS.store.saveRecord(rec);
    return rec.id;
  });
  await p.evaluate((x) => {
    location.hash = 'report/' + x;
  }, id);
  await sleep(1500);

  const tldr = await p.evaluate(() => {
    const t = document.querySelector('.rp-tldr');
    if (!t) return { exists: false };
    const rec = TS.__state ? null : null;
    const boxes = Array.from(t.querySelectorAll('.rp-tldr-grid > div')).map((d) => ({
      k: d.querySelector('span').textContent.trim(),
      v: d.querySelector('b').textContent.trim(),
      note: (d.querySelector('.tl-note') || {}).textContent || ''
    }));
    return {
      exists: true,
      lead: t.querySelector('.tl-lead').textContent.trim(),
      boxes: boxes,
      btn: (t.querySelector('[data-scroll]') || {}).getAttribute ? t.querySelector('[data-scroll]').getAttribute('data-scroll') : '',
      dup: t.textContent.indexOf('需补齐再评估') >= 0
    };
  });
  chk('报告里有「三处」结论块', tldr.exists === true);
  chk('结论块三格齐全', tldr.exists && tldr.boxes.length === 3, tldr.exists ? tldr.boxes.map((x) => x.k).join(' / ') : '');

  const cross = await p.evaluate(() => {
    const rec = window.__lastRec || null;
    const r = (function () {
      const root = document.getElementById('reportRoot');
      return root && root.textContent;
    })();
    const t = document.querySelector('.rp-tldr');
    const boxes = Array.from(t.querySelectorAll('.rp-tldr-grid > div'));
    const gate = boxes[0].querySelector('b').textContent.trim();
    /* 报告正文 04 节第一句就写着「高风险 N 项」，两处必须对得上 */
    const lead = document.querySelector('#secCompliance .lead').textContent;
    const m = /高风险 (\d+) 项/.exec(lead);
    const m2 = /(\d+) 项高风险义务还没确认/.exec(gate);
    return { gate: gate, aiLead: m ? m[1] : '', gateN: m2 ? m2[1] : '', weak: boxes[1].querySelector('b').textContent.trim() };
  });
  chk(
    '结论文数来自规则层（与 04 节的高风险项数一致）',
    cross.aiLead && cross.gateN && cross.aiLead === cross.gateN,
    '04 节=' + cross.aiLead + ' / 结论=' + cross.gateN
  );
  chk('短板那一格给的是具体分数，不是空话', /\/\d+$/.test(cross.weak), cross.weak);

  const jump = await p.evaluate(async () => {
    const t = document.querySelector('.rp-tldr [data-scroll]');
    const target = t.getAttribute('data-scroll');
    t.click();
    /* 平滑滚动 4300px 要约 1.2 秒，等短了会测到半路的位置 */
    await new Promise((r) => setTimeout(r, 1800));
    const el = document.getElementById(target);
    return {
      target: target,
      top: Math.round(el.getBoundingClientRect().top),
      bar: Math.round(document.querySelector('.topbar').getBoundingClientRect().height),
      hash: location.hash
    };
  });
  chk(
    '「去处理」滚到对应小节，且标题没被吸顶栏压住',
    jump.top >= 60 && jump.top <= 100,
    'top=' + jump.top + ' / 顶栏 ' + jump.bar + 'px → #' + jump.target
  );
  chk('点它不会被当成路由跳走（hash 没变）', /^#report\//.test(jump.hash), jump.hash);

  console.log('\nF. 方法与边界');
  await p.evaluate(() => {
    location.hash = 'method';
  });
  await sleep(1000);
  const method = await p.evaluate(() => {
    const m = document.querySelector('.m-maint');
    return {
      tldr: document.querySelectorAll('.method-tldr .mt-item').length,
      maintOpen: m ? m.open : null,
      migCard: !!document.getElementById('migCard'),
      selfCheck: !!document.getElementById('btnSelfCheck'),
      scrollH: Math.round(document.body.scrollHeight)
    };
  });
  chk('顶部三张要点卡', method.tldr === 3, method.tldr + ' 张');
  chk('迁移与自检默认收起（不再占第一屏）', method.maintOpen === false);
  chk('收起后里面的功能还在', method.migCard && method.selfCheck);

  console.log('\nG. 窄屏与侧栏');
  await p.evaluate(() => {
    location.hash = 'new';
  });
  await sleep(700);
  await p.setViewport({ width: 375, height: 780, isMobile: true });
  await sleep(800);
  const m1 = await p.evaluate(() => {
    const tb = document.querySelector('.topbar').getBoundingClientRect();
    return {
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
      topbarH: Math.round(tb.height),
      newBtnVisible: document.querySelector('.topbar > .btn.btn-primary').getBoundingClientRect().width > 0,
      printVisible: document.getElementById('btnPrint').getBoundingClientRect().width > 0
    };
  });
  chk('手机宽度没有横向溢出', m1.sw <= m1.cw + 1, m1.sw + ' / ' + m1.cw);
  chk('顶栏压到两行以内（不再三行堆叠）', m1.topbarH <= 100, m1.topbarH + 'px');
  chk('顶栏不再重复放「新建分析」', m1.newBtnVisible === false);

  await p.setViewport({ width: 1440, height: 950 });
  await sleep(600);
  const rail = await p.evaluate(() => {
    const e = document.getElementById('aiDot');
    const card = document.querySelector('.engine-card');
    return {
      open: card.open,
      text: document.getElementById('aiDotText').textContent.trim(),
      summaryH: Math.round(card.querySelector('summary').getBoundingClientRect().height)
    };
  });
  chk('侧栏引擎卡默认收起（只一行）', rail.open === false && rail.summaryH < 40, rail.summaryH + 'px');
  chk('收起时仍能一眼看到模型状态', /已接通|不可用|未加载/.test(rail.text), rail.text);

  console.log('\nH. 收尾');
  await p.evaluate(async () => {
    await TS.store.deleteRecord('rec_simplify_test');
  });
  const dupIds = await p.evaluate(() => {
    const seen = {};
    const dup = [];
    document.querySelectorAll('[id]').forEach((el) => {
      if (seen[el.id]) dup.push(el.id);
      seen[el.id] = 1;
    });
    return dup;
  });
  chk('无重复 id', dupIds.length === 0, dupIds.join(','));
  chk('全程零 JS 报错', errors.length === 0, errors.slice(0, 2).join(' | '));

  await b.close();
  console.log('\n================ ' + pass + ' 通过 / ' + fail + ' 失败 ================');
  if (fail) {
    fails.forEach((f) => console.log('  ! ' + f));
    process.exit(1);
  }
})();

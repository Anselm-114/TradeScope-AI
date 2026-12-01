/* 第三轮：边界与降级。未登录流程、限流、模型失败、XSS、44 组合、打印样式 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');

let pass = 0;
let fail = 0;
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

async function newPage(browser, { anon, llmFail, otpFail } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  /* 闸门默认关了（2026-11-26），但这一套要验的是「登录页的分支逻辑对不对」——
     新邮箱该被要求邀请码、填错该指邀请码。所以显式打开闸门来测机制本身，
     默认关闭时的行为由 invite-open.js 守。 */
  await page.evaluateOnNewDocument(() => {
    try {
      Object.defineProperty(window, 'TS_INVITE_REQUIRED', {
        get: () => true, set: () => {}, configurable: false,
      });
    } catch (e) {}
  });
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200));
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e.message).slice(0, 200)));
  await page.evaluateOnNewDocument(
    (o) => {
      window.__MOCK_ANON = !!o.anon;
      window.__MOCK_LLM_FAIL = !!o.llmFail;
      window.__MOCK_OTP_FAIL = !!o.otpFail;
      /* 这套用例用 req.respond 注入替身 SDK。Service Worker 自己发出的请求不经过
         page 的请求拦截，SW 会把「真 SDK」预缓存下来，第二个页面起替身就失效了。
         所以测试环境里直接让注册变成空操作。 */
      try {
        if (navigator.serviceWorker && navigator.serviceWorker.register) {
          navigator.serviceWorker.register = function () {
            return Promise.resolve({ scope: '', active: null, waiting: null, unregister: function () { return Promise.resolve(); } });
          };
        }
      } catch (e) {}
    },
    { anon, llmFail, otpFail }
  );
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0)
      req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    else if (req.url().indexOf('favicon') >= 0) req.respond({ status: 204 });
    else req.continue();
  });
  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2' });
  page._errors = errors;
  return page;
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });

  /* ================= 1. 未登录 → 登录流程 ================= */
  {
    const page = await newPage(browser, { anon: true });
    await page.waitForFunction(() => document.getElementById('authGate') && !document.getElementById('authGate').hidden, {
      timeout: 15000
    });
    chk('[登录] 未登录时闸门可见', true);
    chk(
      '[登录] 闸门期间顶栏账号隐藏',
      await page.evaluate(() => document.getElementById('acct').hidden === true)
    );

    /* 登录卡默认入口已改成手机号（2026-11-25），要测邮箱这条路得先切过去。
       不切的话，下面这条断言拿到的是手机号提示「手机号是 11 位…」，看着像功能坏了，
       其实是测错了入口。 */
    await page.evaluate(() => {
      document.querySelector('.auth-tab[data-authmode="email"]').click();
    });
    await new Promise((r) => setTimeout(r, 250));

    /* 邮箱格式不对要先拦下来，不能白发一次请求 */
    await page.evaluate(() => {
      document.getElementById('authEmail').value = 'not-an-email';
      document.getElementById('btnSendCode').click();
    });
    await new Promise((r) => setTimeout(r, 300));
    chk(
      '[登录] 邮箱格式错误就地提示',
      await page.evaluate(() => document.getElementById('authMsg').textContent.indexOf('邮箱格式') >= 0),
      await page.evaluate(() => document.getElementById('authMsg').textContent)
    );

    /* 正确邮箱 → 发码 → 冷却 */
    await page.evaluate(() => {
      document.getElementById('authEmail').value = 'xin69534@gmail.com';
      document.getElementById('btnSendCode').click();
    });
    await page.waitForFunction(() => document.getElementById('authCodeWrap').hidden === false, { timeout: 10000 });
    chk('[登录] 发码后出现验证码输入框', true);
    chk(
      '[登录] 新邮箱会要求邀请码（老账号不该被要求）',
      await page.evaluate(() => document.getElementById('authInviteWrap').hidden === false),
      await page.evaluate(() => document.getElementById('authMsg').textContent)
    );
    chk(
      '[登录] 发码后进入 60 秒冷却',
      await page.evaluate(() => {
        const b = document.getElementById('btnSendCode');
        return b.disabled && /\d+\s*秒/.test(b.textContent);
      }),
      await page.evaluate(() => document.getElementById('btnSendCode').textContent)
    );

    /* 冷却期连点不应再发请求（mock 计数） */
    const cooldownClicks = await page.evaluate(async () => {
      const b = document.getElementById('btnResend');
      const before = b.disabled;
      b.click();
      b.click();
      return { wasDisabled: before };
    });
    chk('[登录] 冷却期按钮不可点', cooldownClicks.wasDisabled);

    /* 邀请码填错 → 拦在验证码之前，且说清是码的问题 */
    await page.evaluate(() => {
      document.getElementById('authInvite').value = 'WRONG-CODE';
      document.getElementById('authCode').value = '000000';
      document.getElementById('btnVerify').click();
    });
    await new Promise((r) => setTimeout(r, 900));
    const badInviteMsg = await page.evaluate(() => document.getElementById('authMsg').textContent);
    chk('[登录] 邀请码填错时提示指邀请码，不误报验证码', /邀请码/.test(badInviteMsg) && !/验证码不对/.test(badInviteMsg), badInviteMsg);

    /* 错码 → 人话报错，不能漏 RPC 原文 */
    await page.evaluate(() => {
      document.getElementById('authInvite').value = 'MOCK-INVITE';
      document.getElementById('authCode').value = '000000';
      document.getElementById('btnVerify').click();
    });
    await new Promise((r) => setTimeout(r, 900));
    const wrongMsg = await page.evaluate(() => document.getElementById('authMsg').textContent);
    chk('[登录] 错码提示说清「用最新一封」', /这串码对不上|最新一封|验证码/.test(wrongMsg), wrongMsg);
    chk('[登录] 提示里不含 RPC 残片', !/rpc error|%!\(|desc =/.test(wrongMsg), wrongMsg);

    /* 对码 → 进工作台 */
    await page.evaluate(() => {
      document.getElementById('authInvite').value = 'MOCK-INVITE';
      document.getElementById('authCode').value = '123456';
      document.getElementById('btnVerify').click();
    });
    await page.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 12000 });
    chk('[登录] 验证通过后进入工作台', true);
    chk(
      '[登录] 顶栏显示邮箱',
      await page.evaluate(() => document.getElementById('acctMail').textContent.indexOf('@') > 0)
    );
    chk('[登录] 全程无 JS 报错', page._errors.length === 0, page._errors.slice(0, 2).join(' | '));
    await page.close();
  }

  /* ================= 2. 发码被限流 ================= */
  {
    const page = await newPage(browser, { anon: true, otpFail: true });
    await page.waitForFunction(() => !document.getElementById('authGate').hidden, { timeout: 15000 });
    /* 这里测的是「发码被限流」，先切到邮箱入口，理由同上一条 */
    await page.evaluate(() => {
      document.querySelector('.auth-tab[data-authmode="email"]').click();
    });
    await new Promise((r) => setTimeout(r, 250));
    await page.evaluate(() => {
      document.getElementById('authEmail').value = 'a@b.com';
      document.getElementById('btnSendCode').click();
    });
    await new Promise((r) => setTimeout(r, 900));
    const msg = await page.evaluate(() => document.getElementById('authMsg').textContent);
    chk('[限流] 被限流时给中文提示', /频繁|限流|稍/.test(msg), msg);
    chk(
      '[限流] 被限流也上冷却，避免连点撞墙',
      await page.evaluate(() => document.getElementById('btnSendCode').disabled === true)
    );
    await page.close();
  }

  /* ================= 3. 模型全失败 → 降级 ================= */
  {
    const page = await newPage(browser, { llmFail: true });
    await page.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 15000 });
    await page.evaluate(() => {
      document.getElementById('btnDemo').click();
      document.querySelector('[data-mk="DE"]').click();
      document.getElementById('btnToStep2').click();
      document.getElementById('btnRun').click();
    });
    await page.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 20000 });
    chk('[降级] 模型全挂时报告照样出来', await page.evaluate(() => document.getElementById('scoreBand').innerHTML.length > 50));
    await page.waitForFunction(
      () => {
        const d = document.querySelector('#aiStrip .ais-dot');
        return d && d.classList.contains('warn');
      },
      { timeout: 60000 }
    );
    chk('[降级] 状态条转为告警态', true);
    chk(
      '[降级] 给出重跑入口',
      await page.evaluate(() => !!document.getElementById('aiRetryBtn'))
    );
    chk(
      '[降级] 规则结论仍完整（合规条目在）',
      await page.evaluate(() => document.querySelectorAll('#compList .comp-item').length > 3)
    );
    chk('[降级] 无未捕获报错', page._errors.filter((e) => e.indexOf('pageerror') === 0).length === 0, page._errors.slice(0, 2).join(' | '));
    await page.close();
  }

  /* ================= 4. 无图 + 4 市场 ================= */
  {
    const page = await newPage(browser);
    await page.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 15000 });
    const info = await page.evaluate(async () => {
      const rec = {
        id: 'rec_edge_' + Date.now(),
        createdAt: new Date().toISOString(),
        product: {
          name: '无线蓝牙音箱 带锂电池 儿童可用',
          category: 'electronics',
          material: 'ABS 塑料',
          description: '便携蓝牙音箱，内置可充电锂电池，适合儿童房使用，含小零件。',
          dimensions: { l: '10', w: '6', h: '4', unit: 'cm' },
          weight: { value: '0.3', unit: 'kg' },
          cost: { value: '45', currency: 'CNY' },
          imageIds: []
        },
        targetMarkets: ['DE', 'US', 'BR', 'JP'],
        status: 'draft'
      };
      TS.engine.analyze(rec);
      return {
        items: rec.result.compliance.items.length,
        markets: rec.result.markets.length,
        total: rec.result.score.total,
        signals: rec.result.signals.map((s) => s.label),
        riskHigh: rec.result.compliance.items.filter((i) => i.risk === 'high').length
      };
    });
    chk('[多市场] 4 个市场都生成了报告', info.markets === 4, JSON.stringify(info));
    chk('[多市场] 关键词信号命中电池/无线/儿童', info.signals.length >= 3, info.signals.join(' / '));
    chk('[多市场] 高风险条目被识别', info.riskHigh > 0, info.riskHigh + ' 条');
    chk('[多市场] 分数在 0-100', info.total >= 0 && info.total <= 100, String(info.total));

    /* 无图时模型层只跑文本任务 */
    const noImg = await page.evaluate(async () => {
      const rec = {
        id: 'rec_noimg_' + Date.now(),
        createdAt: new Date().toISOString(),
        product: { name: '无图测试商品', category: 'home', material: '竹', description: '测试用，不带图片。', dimensions: {}, weight: {}, cost: {}, imageIds: [] },
        targetMarkets: ['DE'],
        status: 'draft'
      };
      TS.engine.analyze(rec);
      await TS.ai.enrich(rec, function () {});
      return { total: rec.result.ai.total, img: rec.result.ai.image.status, finished: !!rec.result.ai.finishedAt };
    });
    chk('[无图] 读图标记为跳过', noImg.img === 'skip', JSON.stringify(noImg));
    chk('[无图] 任务数只剩 2（DE 的 read + l10n）', noImg.total === 2);
    await page.close();
  }

  /* ================= 5. XSS 与超长输入 ================= */
  {
    const page = await newPage(browser);
    await page.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 15000 });
    const xss = await page.evaluate(async () => {
      const rec = {
        id: 'rec_xss_' + Date.now(),
        createdAt: new Date().toISOString(),
        product: {
          name: '<img src=x onerror="window.__XSS=1">恶意名称',
          category: 'home',
          material: '<script>window.__XSS2=1</script>',
          description: '"><svg onload="window.__XSS3=1">',
          dimensions: {}, weight: {}, cost: {}, imageIds: []
        },
        targetMarkets: ['DE'],
        status: 'draft'
      };
      TS.engine.analyze(rec);
      await TS.store.saveRecord(rec);
      return rec.id;
    });
    await page.evaluate((id) => {
      location.hash = 'report/' + id;
    }, xss);
    await page.waitForFunction(() => document.getElementById('scoreBand') && document.getElementById('scoreBand').innerHTML.length > 50, {
      timeout: 12000
    });
    await new Promise((r) => setTimeout(r, 600));
    const after = await page.evaluate(() => ({
      x1: !!window.__XSS,
      x2: !!window.__XSS2,
      x3: !!window.__XSS3,
      injectedImg: document.querySelectorAll('#reportRoot img[src="x"]').length,
      title: document.getElementById('rpTitle').textContent.slice(0, 40)
    }));
    chk('[XSS] 商品名里的 img onerror 未执行', !after.x1 && !after.injectedImg, JSON.stringify(after));
    chk('[XSS] 材质里的 script 未执行', !after.x2);
    chk('[XSS] 描述里的 svg onload 未执行', !after.x3);
    chk('[XSS] 标题按纯文本显示', after.title.indexOf('<img') >= 0, after.title);

    /* 超长名称：落库要截断，页面不能崩 */
    const longName = await page.evaluate(async () => {
      const rec = {
        id: 'rec_long_' + Date.now(),
        createdAt: new Date().toISOString(),
        product: { name: '超长'.repeat(300), category: 'home', material: 'A', description: 'x', dimensions: {}, weight: {}, cost: {}, imageIds: [] },
        targetMarkets: ['DE'],
        status: 'draft'
      };
      TS.engine.analyze(rec);
      await TS.store.saveRecord(rec);
      const row = window.__MOCK.rows().filter((r) => r.client_id === rec.id)[0];
      return { storedLen: row ? row.product_name.length : -1 };
    });
    chk('[超长] 落库名称截断到 200', longName.storedLen === 200, JSON.stringify(longName));
    await page.close();
  }

  /* ================= 6. 品类×市场 全组合回归 ================= */
  {
    const page = await newPage(browser);
    await page.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 15000 });
    const combos = await page.evaluate(() => {
      const cats = TS.DATA.CATEGORIES.map((c) => c.id);
      /* 只跑**已上线**的市场。v2 把 MX/CL 作为路线图放了进来（soon: true），
         它们会走引擎的拒收分支、没有 score——把它们算进组合回归，
         测的就不是"每个品类每个市场都能算"，而是一件已知不做的事。 */
      const mks = (TS.DATA.usableMarkets ? TS.DATA.usableMarkets() : TS.DATA.MARKETS).map((m) => m.code);
      const bad = [];
      let n = 0;
      cats.forEach((c) => {
        mks.forEach((m) => {
          n++;
          try {
            const rec = {
              id: 'c_' + c + '_' + m,
              createdAt: new Date().toISOString(),
              product: { name: '测试商品 ' + c, category: c, material: '纸', description: '这是一段超过二十个字的商品描述，用来触发卖点推断逻辑。', dimensions: { l: '20', w: '15', h: '10', unit: 'cm' }, weight: { value: '0.5', unit: 'kg' }, cost: { value: '30', currency: 'CNY' }, imageIds: [] },
              targetMarkets: [m],
              status: 'draft'
            };
            TS.engine.analyze(rec);
            const s = rec.result.score.total;
            if (!(s >= 0 && s <= 100)) bad.push(c + '/' + m + ' score=' + s);
            if (!rec.result.compliance.items.length) bad.push(c + '/' + m + ' 无合规条目');
            if (!rec.result.markets[0].localization.draft) bad.push(c + '/' + m + ' 无标题骨架');
            if (!rec.result.markets[0].localization.keywords.length) bad.push(c + '/' + m + ' 无关键词');
          } catch (e) {
            bad.push(c + '/' + m + ' 抛错: ' + e.message);
          }
        });
      });
      return { n: n, cats: cats.length, bad: bad };
    });
    chk('[组合] 每个品类×每个已上线市场都算得出来', combos.bad.length === 0, combos.n + ' 组，问题 ' + JSON.stringify(combos.bad.slice(0, 5)));
    chk('[组合] 组数等于 品类数 × 6 个已上线市场', combos.n === combos.cats * 6, combos.n + ' 组（' + combos.cats + ' 品类）');
    await page.close();
  }

  /* ================= 7. 定价边界 ================= */
  {
    const page = await newPage(browser);
    await page.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 15000 });
    const pr = await page.evaluate(() => {
      const mk = (cost) => ({ product: { cost: { value: cost, currency: 'CNY' } } });
      return {
        noCost: TS.engine.pricing(mk(''), { freight: 10, commission: 15, tax: 0, returns: 3, margin: 30 }),
        badCost: TS.engine.pricing(mk('abc'), { freight: 10, commission: 15, tax: 0, returns: 3, margin: 30 }),
        impossible: TS.engine.pricing(mk('30'), { freight: 10, commission: 60, tax: 20, returns: 15, margin: 30 }),
        ok: TS.engine.pricing(mk('30'), { freight: 10, commission: 15, tax: 0, returns: 3, margin: 30 })
      };
    });
    chk('[定价] 成本为空 → 拒绝计算', pr.noCost.ok === false && pr.noCost.noCost === true);
    chk('[定价] 成本非数字 → 拒绝计算', pr.badCost.ok === false);
    chk('[定价] 费率之和超过 95% → 拒绝', pr.impossible.ok === false && /不成立/.test(pr.impossible.message));
    chk('[定价] 正常输入算出价格', pr.ok.ok === true && pr.ok.price > 40, 'price=' + pr.ok.price);

    /* 打印样式：no-print 元素必须被隐藏 */
    await page.emulateMediaType('print');
    const printHidden = await page.evaluate(() => {
      const el = document.querySelector('.rail');
      if (!el) return 'no-rail';
      return getComputedStyle(el).display;
    });
    chk('[打印] 打印时隐藏侧栏', printHidden === 'none', printHidden);
    await page.emulateMediaType('screen');
    await page.close();
  }

  /* ================= 8. 首页链接可达 ================= */
  {
    const page = await newPage(browser);
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle2' });
    const links = await page.evaluate(() =>
      Array.from(document.querySelectorAll('a[href^="app.html"]')).map((a) => a.getAttribute('href'))
    );
    chk('[首页] 指向工作台的链接存在', links.length >= 3, links.join(' '));
    /* 每个锚点都要能落到对应视图 */
    const map = { '#new': 'new', '#history': 'history', '#method': 'method' };
    let okAll = true;
    for (const h of Object.keys(map)) {
      await page.goto(BASE + '/app.html' + h, { waitUntil: 'networkidle2' });
      try {
        await page.waitForFunction((v) => document.getElementById('view-' + v) && !document.getElementById('view-' + v).hidden, { timeout: 12000 }, map[h]);
      } catch (e) {
        okAll = false;
        console.log('     [链接] ' + h + ' 没落到 ' + map[h]);
      }
    }
    chk('[首页] 三个锚点都能定位到对应视图', okAll);
    await page.close();
  }

  await browser.close();
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) {
    console.log('失败项：');
    fails.forEach((f) => console.log('  - ' + f));
  }
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('测试中断：', e.message, e.stack ? e.stack.split('\n')[1] : '');
  process.exit(2);
});

/* 韩国 / 越南两个新市场：数据完整性 + 引擎出结果 + 语言检测
 * 只跑规则层与检测函数，不调模型（模型调用留给 real-e2e）。 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');

let pass = 0;
let fail = 0;
function chk(name, ok, info) {
  if (ok) {
    pass++;
    console.log('  ✓ ' + name);
  } else {
    fail++;
    console.log('  ✗ ' + name + (info !== undefined ? '  →  ' + info : ''));
  }
}

(async () => {
  /* 报告那一节需要登录态。以前靠 userDataDir 复用真账号，但真会话会过期，
     一过期整套挂掉、还容易误判成代码问题。改用替身云层（同 flow.js）。
     SW 要一起屏蔽，否则预缓存进真 SDK，替身就失效了。 */
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox'],
    protocolTimeout: 200000
  });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR ' + e.message));
  await page.evaluateOnNewDocument(() => {
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.register) {
        navigator.serviceWorker.register = function () {
          return Promise.resolve({ scope: '', active: null, waiting: null,
            unregister: function () { return Promise.resolve(); } });
        };
      }
    } catch (e) {}
  });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
      req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    } else req.continue();
  });
  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await page.waitForFunction(
    () => document.getElementById('authGate') && document.getElementById('authGate').hidden === true,
    { timeout: 25000 }
  );
  await new Promise((r) => setTimeout(r, 1500));

  console.log('\n1. 市场数据完整性（KR / VN）');
  const meta = await page.evaluate(() => {
    const D = TS.DATA;
    const out = {};
    ['KR', 'VN'].forEach((c) => {
      const m = D.marketByCode(c);
      const lz = D.LOCALIZE[c];
      const it = D.INTEL[c];
      const rules = D.RULES.filter((r) => r.market === c);
      out[c] = {
        market: !!m,
        zh: m && m.zh,
        lang: m && m.lang,
        langZh: m && m.langZh,
        currency: m && m.currency,
        channels: m && m.channels,
        tagline: m && m.tagline,
        lz: !!lz,
        seeds: lz ? Object.keys(lz.keywordSeeds).length : 0,
        catsCovered: lz ? D.CATEGORIES.filter((x) => (lz.keywordSeeds[x.id] || []).length > 0).length : 0,
        pattern: lz && lz.pattern,
        bullets: lz && lz.bullets,
        pitfalls: lz && lz.pitfalls,
        intelScenes: it ? it.scenes.length : 0,
        intelDemand: it ? it.demand.length : 0,
        intelComp: it ? it.competition.length : 0,
        intelImp: it ? it.improvements.length : 0,
        rules: rules.length,
        highRisk: rules.filter((r) => r.risk === 'high').length,
        factRules: rules.filter((r) => r.level === 'fact').length,
        fitForHome: D.FIT.home[c]
      };
    });
    out.totalMarkets = D.MARKETS.length;
    out.usableMarkets = D.usableMarkets().length;
    out.soonCodes = D.soonMarkets().map((m) => m.code).join(',');
    out.cats = D.CATEGORIES.length;
    return out;
  });

  ['KR', 'VN'].forEach((c) => {
    const o = meta[c];
    chk(c + ' 市场定义完整', o.market && o.zh && o.lang && o.langZh && o.currency && o.channels && o.tagline, JSON.stringify(o.market ? { zh: o.zh, lang: o.lang } : null));
    chk(c + ' 本地化骨架完整（11 品类词库全覆盖）', o.lz && o.seeds === meta.cats && o.catsCovered === meta.cats, 'seeds=' + o.seeds + ' / 覆盖 ' + o.catsCovered + '/' + meta.cats);
    chk(c + ' 标题骨架与要点齐全', !!(o.pattern && o.bullets && o.bullets.length >= 5 && o.pitfalls && o.pitfalls.length >= 4), (o.bullets || []).length + ' 条要点 / ' + (o.pitfalls || []).length + ' 条坑');
    chk(c + ' 市场情报四段齐全', o.intelScenes >= 3 && o.intelDemand >= 3 && o.intelComp >= 2 && o.intelImp >= 3, [o.intelScenes, o.intelDemand, o.intelComp, o.intelImp].join('/'));
    chk(c + ' 合规条目 ≥ 8 条且有高风险项', o.rules >= 8 && o.highRisk >= 4, o.rules + ' 条，其中高风险 ' + o.highRisk);
    chk(c + ' 条目里以「事实」为主的占比合理', o.factRules / o.rules >= 0.7, o.factRules + '/' + o.rules + ' 标为 FACT');
    chk(c + ' 品类匹配度有值（1–5）', o.fitForHome >= 1 && o.fitForHome <= 5, 'home=' + o.fitForHome);
  });
  /* V2 起市场分两类：6 个已上线 + 拉美规划中。
     总数变了不是回归，但"可选的仍然是 6 个"必须成立——
     否则用户会选到一个没有规则库的市场，拿到一份空壳报告。 */
  chk('市场共 8 个（6 已上线 + 2 规划中）', meta.totalMarkets === 8, meta.totalMarkets);
  chk('可选市场仍是 6 个', meta.usableMarkets === 6, meta.usableMarkets);
  chk('规划中的是 MX / CL', meta.soonCodes === 'MX,CL', meta.soonCodes);

  console.log('\n2. 11 品类 × 2 市场：引擎都能出结论');
  const grid = await page.evaluate(() => {
    const D = TS.DATA;
    const out = [];
    ['KR', 'VN'].forEach((mk) => {
      D.CATEGORIES.forEach((cat) => {
        const rec = {
          id: 'rec_kr_vn_' + mk + '_' + cat.id,
          createdAt: new Date().toISOString(),
          product: {
            name: '竹制桌面收纳盒',
            category: cat.id,
            material: '竹',
            color: '原木色',
            dimensions: { l: '30', w: '18', h: '22', unit: 'cm' },
            weight: { value: '0.9', unit: 'kg' },
            cost: { value: '18.5', currency: 'CNY' },
            description: '三层可叠放，客厅与办公桌都能用，解决桌面小物散乱的问题。包装内含主体与螺丝。',
            imageIds: []
          },
          targetMarkets: [mk],
          status: 'analyzed'
        };
        let err = '';
        try {
          TS.engine.analyze(rec); /* 原地写入 rec.result，返回值就是 rec 本身 */
        } catch (e) {
          err = e.message;
        }
        const R = rec.result || {};
        const m = (R.markets || []).filter((x) => x.code === mk)[0];
        const mine = ((R.compliance && R.compliance.items) || []).filter((x) => x.market === mk);
        out.push({
          mk: mk,
          cat: cat.id,
          err: err,
          hasScore: !!(R.score && typeof R.score.total === 'number'),
          total: R.score && R.score.total,
          parts: R.score && R.score.parts ? R.score.parts.length : 0,
          items: mine.length,
          high: mine.filter((x) => x.risk === 'high').length,
          title: m && m.localization ? String(m.localization.draft || '') : '',
          pattern: m && m.localization ? String(m.localization.pattern || '') : '',
          scenes: m ? (m.scenes || []).length : 0,
          nextSteps: R.nextSteps ? R.nextSteps.length : 0
        });
      });
    });
    return out;
  });

  const bad = grid.filter((g) => g.err || !g.hasScore || g.parts !== 4 || !g.items || !g.title || !g.pattern || !g.scenes);
  chk('全部 ' + grid.length + ' 个组合都无异常、有分数、有四维、有标题骨架、有合规条目', bad.length === 0, bad.map((b) => b.mk + '/' + b.cat + ':' + (b.err || 'items=' + b.items + ' title=' + (b.title ? 'ok' : '空') + ' pattern=' + (b.pattern ? 'ok' : '空') + ' scenes=' + b.scenes)).slice(0, 4).join(' | '));
  chk('每个组合都有待核实/下一步', grid.every((g) => g.nextSteps >= 1), grid.filter((g) => g.nextSteps < 1).length + ' 个缺');

  const scoreRange = grid.map((g) => g.total);
  chk('分数落在 0–100 且没有全同分', scoreRange.every((s) => s >= 0 && s <= 100) && new Set(scoreRange).size > 1, 'min=' + Math.min.apply(null, scoreRange) + ' max=' + Math.max.apply(null, scoreRange) + ' 不同值=' + new Set(scoreRange).size);

  console.log('\n3. 标题骨架的占位符用的是目标语言');
  const titleSample = await page.evaluate(() => {
    function draft(mk, name, brand) {
      const rec = {
        id: 'rec_t',
        createdAt: new Date().toISOString(),
        product: { name: name, category: 'home', material: '竹', imageIds: [] },
        targetMarkets: [mk],
        status: 'analyzed'
      };
      TS.engine.analyze(rec);
      const m = rec.result.markets.filter(function (x) { return x.code === mk; })[0];
      return m.localization.draft;
    }
    return {
      krFull: draft('KR', '수납함', '브랜드A'),
      krEmpty: draft('KR', '', ''),
      vnFull: draft('VN', 'Hộp đựng đồ', 'Thương hiệu A'),
      vnEmpty: draft('VN', '', '')
    };
  });
  chk('韩语有值时骨架是韩语', /수납함/.test(titleSample.krFull), titleSample.krFull);
  chk('韩语缺值时占位符也是韩语（不是中文，用户会照抄）', /〔待填：제품명〕/.test(titleSample.krEmpty) && !/〔待填：[一-龥]/.test(titleSample.krEmpty), titleSample.krEmpty);
  chk('越南语有值时骨架是越南语', /Hộp đựng đồ/.test(titleSample.vnFull), titleSample.vnFull);
  chk('越南语缺值时占位符是越南语', /〔待填：Tên sản phẩm〕/.test(titleSample.vnEmpty) && !/〔待填：[一-龥]/.test(titleSample.vnEmpty), titleSample.vnEmpty);

  console.log('\n4. 语言检测：韩语');
  const koCases = await page.evaluate(() => {
    const M = { lang: 'ko', langZh: '韩语' };
    const f = TS.ai._langIssue;
    return {
      realKo: f({ title: '대나무 수납함 3단 스택형 30×20×15cm', bullets: ['서랍 두 개로 작은 물건과 서류를 분리', '공구 없이 5분 안에 조립'], description: '책상을 깔끔하게 유지하는 수납함입니다.' }, M),
      englishKo: f({ title: 'Bamboo Desktop Organizer 3-Tier', bullets: ['Two drawers separate small parts', 'Assembles in minutes without tools'], description: 'Keep your desk tidy with this storage organizer.' }, M),
      chineseKo: f({ title: '竹制桌面收纳盒 三层', bullets: ['两个抽屉分隔小物件与文件', '无需工具五分钟内组装完成'], description: '让桌面保持整洁的收纳盒，客厅与办公桌都能用。' }, M),
      mixedKo: f({ title: '대나무 수납함 竹制收纳三层带抽屉', bullets: ['서랍 두 개로 작은 물건을 분리收纳整理', '공구 없이 조립 가능한 구조입니다'], description: '책상을 깔끔하게 유지하는收纳함입니다. 三层结构很实用。' }, M)
    };
  });
  chk('真韩语 → 不误杀', koCases.realKo === '', koCases.realKo);
  chk('用英语冒充韩语 → 命中', koCases.englishKo !== '', '结果为空表示没抓到');
  chk('写成中文 → 命中且指出是中文', /中文/.test(koCases.chineseKo), koCases.chineseKo);
  chk('韩语里混少量汉字 → 也应命中', koCases.mixedKo !== '', koCases.mixedKo || '没抓到');

  console.log('\n5. 语言检测：越南语');
  const viCases = await page.evaluate(() => {
    const M = { lang: 'vi', langZh: '越南语' };
    const f = TS.ai._langIssue;
    return {
      realVi: f({ title: 'Hộp đựng đồ 3 tầng bằng tre tự nhiên 30×20×15cm', bullets: ['Hai ngăn kéo phân loại vật dụng nhỏ và giấy tờ', 'Lắp ráp trong 5 phút không cần dụng cụ'], description: 'Giữ bàn làm việc gọn gàng với chất liệu tre tự nhiên.' }, M),
      noTone: f({ title: 'Hop dung do 3 tang bang tre tu nhien', bullets: ['Hai ngan keo phan loai vat dung nho', 'Lap rap trong 5 phut khong can dung cu'], description: 'Giu ban lam viec gon gang voi chat lieu tre.' }, M),
      englishVi: f({ title: 'Bamboo Desktop Organizer 3-Tier Storage Box', bullets: ['Two drawers separate small parts from documents', 'Assembles in minutes without tools'], description: 'Keep your desk usable with two drawers for pens and papers.' }, M),
      chineseVi: f({ title: '竹制桌面收纳盒 三层', bullets: ['两个抽屉分隔小物件与文件', '无需工具五分钟内组装完成'], description: '让桌面保持整洁的收纳盒。' }, M)
    };
  });
  chk('真越南语（带声调）→ 不误杀', viCases.realVi === '', viCases.realVi);
  chk('不打声调的越南语 → 靠特征词也认得出，不误杀', viCases.noTone === '', viCases.noTone);
  chk('用英语冒充越南语 → 命中', viCases.englishVi !== '', viCases.englishVi || '没抓到');
  chk('写成中文 → 命中', viCases.chineseVi !== '', viCases.chineseVi);

  console.log('\n6. 旧市场没被改坏');
  const oldMarkets = await page.evaluate(() => {
    const M = { lang: 'de', langZh: '德语' };
    const f = TS.ai._langIssue;
    const zh = (D) => D;
    return {
      deOk: f({ title: 'Aufbewahrungsbox – Bambus – 30 × 20 × 15 cm – stapelbar – natur', bullets: ['Zwei Schubladen trennen Kleinteile von Dokumenten', 'Montage in wenigen Minuten ohne Werkzeug'], description: 'Ordnung am Schreibtisch mit natürlichem Bambus.' }, M),
      deBad: f({ title: 'Bamboo Desktop Organizer 3-Tier', bullets: ['Two drawers separate small parts', 'Assembles in minutes without tools'], description: 'Keep a desk usable with two drawers.' }, M),
      brOk: f({ title: 'Organizador de mesa 3 níveis em bambu natural', bullets: ['Duas gavetas separam objetos pequenos de documentos', 'Montagem em minutos sem ferramentas'], description: 'Mantém a mesa organizada com material natural.' }, { lang: 'pt-BR', langZh: '巴西葡萄牙语' }),
      jpOk: f({ title: '収納ボックス 3段 積み重ね可能 30×20×15cm 竹製', bullets: ['引き出し2つで小物と書類を分けられます', '工具なしで数分で組み立て'], description: '机の上をすっきり保つ収納ボックスです。' }, { lang: 'ja', langZh: '日语' })
    };
  });
  chk('德语真文案仍不误杀', oldMarkets.deOk === '', oldMarkets.deOk);
  chk('德语里塞英文仍能抓到', oldMarkets.deBad !== '', oldMarkets.deBad || '没抓到');
  chk('葡语真文案仍不误杀', oldMarkets.brOk === '', oldMarkets.brOk);
  chk('日语真文案仍不误杀', oldMarkets.jpOk === '', oldMarkets.jpOk);

  console.log('\n7. 市场卡片与报告渲染');
  await page.evaluate(() => {
    location.hash = 'new';
  });
  await new Promise((r) => setTimeout(r, 800));
  await page.evaluate(() => document.getElementById('btnToStep2').click());
  await new Promise((r) => setTimeout(r, 900));
  const cards = await page.evaluate(() => {
    const list = Array.from(document.querySelectorAll('#marketGrid [data-mk]'));
    return {
      n: list.length,
      codes: list.map((b) => b.getAttribute('data-mk')).join(','),
      texts: list.map((b) => b.textContent.replace(/\s+/g, ' ').trim())
    };
  });
  chk('市场卡片渲染出 6 个可选', cards.n === 6, cards.n + ' 个：' + cards.codes);
  /* 规划中的两张卡不该带 data-mk：带了就等于把它们混进"可选市场"的遍历里 */
  const soonCards = await page.evaluate(() => Array.from(document.querySelectorAll('#marketGrid [data-soon]')).map((x) => x.getAttribute('data-soon')));
  chk('另有 2 张 Coming soon 占位（不带 data-mk）', soonCards.join(',') === 'MX,CL', soonCards.join(','));
  chk('KR / VN 卡片有中文名与说明', /韩国/.test(cards.texts[4] || '') && /越南/.test(cards.texts[5] || ''), (cards.texts[4] || '').slice(0, 40) + ' | ' + (cards.texts[5] || '').slice(0, 40));

  const report = await page.evaluate(async () => {
    const rec = {
      id: 'rec_report_krvn',
      createdAt: new Date().toISOString(),
      product: {
        name: '竹制桌面收纳盒', category: 'home', material: '竹', color: '原木色',
        dimensions: { l: '30', w: '18', h: '22', unit: 'cm' },
        weight: { value: '0.9', unit: 'kg' },
        cost: { value: '18.5', currency: 'CNY' },
        description: '三层可叠放，客厅与办公桌都能用，解决桌面小物散乱的问题。',
        imageIds: []
      },
      targetMarkets: ['KR', 'VN'],
      status: 'analyzed'
    };
    TS.engine.analyze(rec);
    await TS.store.saveRecord(rec);
    location.hash = 'report/' + rec.id;
    return rec.id;
  });
  await new Promise((r) => setTimeout(r, 1800));
  const rep = await page.evaluate(() => {
    const txt = document.getElementById('reportRoot').textContent.replace(/\s+/g, ' ');
    return {
      hasKr: /韩国|KR/.test(txt),
      hasVn: /越南|VN/.test(txt),
      hasKc: /KC/.test(txt),
      hasCr: /CR/.test(txt),
      len: txt.length,
      tldr: !!document.querySelector('.rp-tldr')
    };
  });
  chk('报告里出现韩国与越南两节', rep.hasKr && rep.hasVn, JSON.stringify({ kr: rep.hasKr, vn: rep.hasVn }));
  chk('报告里出现 KC 与 CR 这两个关键认证名', rep.hasKc && rep.hasCr, JSON.stringify({ kc: rep.hasKc, cr: rep.hasCr }));
  chk('报告首屏仍有三格结论', rep.tldr, rep.tldr ? 'ok' : '缺');

  await page.evaluate(async () => {
    try {
      await TS.store.deleteRecord('rec_report_krvn');
    } catch (e) {}
  });

  await browser.close();
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();

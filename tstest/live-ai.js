/* 第五轮：真模型跑一次（无图、单市场），验证 ai-v1 的真实输出与三条护栏 */
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  page.on('pageerror', (e) => console.log('[异常] ' + e.message.slice(0, 160)));

  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 1500));

  console.log('开始真实模型调用（预期 30-90 秒）…');
  const t0 = Date.now();
  const out = await page.evaluate(async () => {
    const rec = {
      id: 'probe_' + Date.now(),
      createdAt: new Date().toISOString(),
      product: {
        name: 'Bamboo Desktop Organizer 3-Tier',
        category: 'home',
        material: 'bamboo',
        color: 'natural',
        description:
          '三层竹制桌面收纳，可放 A4 文件、笔与小物件。免工具组装，层板可拆。表面清漆处理。包装内含 1 个主体、4 个侧板、螺丝包与说明卡。',
        dimensions: { l: '32', w: '24', h: '28', unit: 'cm' },
        weight: { value: '1.2', unit: 'kg' },
        cost: { value: '26', currency: 'CNY' },
        imageIds: []
      },
      targetMarkets: ['DE'],
      status: 'draft'
    };
    TS.engine.analyze(rec);
    const steps = [];
    await TS.ai.enrich(rec, (k, s) => steps.push(k + ':' + s));
    return { ai: rec.result.ai, steps: steps, errs: TS.ai.lastErrors() };
  });
  const ms = Date.now() - t0;

  const ai = out.ai;
  const de = ai.markets && ai.markets.DE;
  console.log('\n耗时 ' + Math.round(ms / 1000) + ' 秒，任务 ' + ai.done + '/' + ai.total + '，失败 ' + ai.failed);
  console.log('模型：' + ai.model);
  console.log('\n--- 市场解读（DE）---');
  if (de && de.read) {
    console.log('场景：' + (de.read.scenes || []).map((s) => s.t).join(' / '));
    console.log('需求：' + (de.read.demand || []).map((s) => s.t).join(' / '));
    console.log('竞争：' + (de.read.competition || []).map((s) => s.t).join(' / '));
    console.log('unknowns：' + (de.read.unknowns || []).join(' | '));
    console.log('statHits：' + JSON.stringify(de.read.statHits || []));
  } else {
    console.log('无结果，err=' + (de && de.err));
  }
  console.log('\n--- 德语文案 ---');
  if (de && de.l10n) {
    console.log('标题：' + de.l10n.title);
    console.log('卖点：' + (de.l10n.bullets || []).join(' | '));
    console.log('描述：' + (de.l10n.description || '').slice(0, 180));
    console.log('关键词：' + (de.l10n.keywords || []).join(', '));
    console.log('statHits：' + JSON.stringify(de.l10n.statHits || []));
  } else {
    console.log('无结果');
  }
  console.log('\n步骤时间线：' + out.steps.join(' → '));
  if (out.errs && out.errs.length) console.log('原始错误：' + JSON.stringify(out.errs));

  /* 自动判定 */
  let fail = 0;
  const ck = (n, ok, x) => {
    if (!ok) fail++;
    console.log((ok ? '  OK   ' : ' FAIL  ') + n + (x ? ' — ' + x : ''));
  };
  ck('任务全部成功', ai.failed === 0, ai.done + '/' + ai.total);
  ck('读完有收尾时间', !!ai.finishedAt);
  ck('DE 市场解读非空', !!(de && de.read && (de.read.scenes || []).length >= 1));
  ck('DE 文案标题非空', !!(de && de.l10n && de.l10n.title));
  ck('德语标题不含汉字', !/[\u4e00-\u9fff]/.test((de && de.l10n && de.l10n.title) || 'x'));
  ck(
    '德语文案正文不含成串汉字',
    ((de && de.l10n && (de.l10n.bullets || []).join(' ') + (de.l10n.description || '')) || '').replace(/〔待填：[^〕]*〕/g, '')
      .match(/[\u4e00-\u9fff]/g) === null
  );
  ck(
    '解读里没有法规条款号',
    !/EN\s?\d|CE|FDA|LFGB|REACH|CPSIA|§\s?\d/.test(JSON.stringify(de && de.read ? de.read : {})),
    '（有则需人工看）'
  );
  ck('解读里无未核实的数字断言', ((de && de.read && de.read.statHits) || []).length === 0);

  await browser.close();
  console.log('\n' + (fail ? '有 ' + fail + ' 项没过' : '真模型输出符合预期'));
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('中断：', e.message);
  process.exit(2);
});

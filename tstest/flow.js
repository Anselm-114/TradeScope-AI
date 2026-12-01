/* 第二轮：替身云层跑完整业务链路，逐条断言 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
fs.writeFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/pixel.png', PNG);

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

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });

  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e.message).slice(0, 300)));

  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
      req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    } else req.continue();
  });

  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2' });
  await page.waitForFunction(() => document.getElementById('authGate') && document.getElementById('authGate').hidden === true, {
    timeout: 15000
  });
  chk('已登录时闸门关闭', true);
  chk(
    '顶栏显示账号',
    await page.evaluate(() => {
      const a = document.getElementById('acct');
      return a && !a.hidden && document.getElementById('acctMail').textContent.trim().length > 0;
    })
  );
  chk(
    '侧栏模型层状态为已接通',
    await page.evaluate(() => document.getElementById('aiDotText').textContent.indexOf('已接通') >= 0),
    await page.evaluate(() => document.getElementById('aiDotText').textContent)
  );

  /* ---------- 上传一张图 ---------- */
  const input = await page.$('#fileInput');
  await input.uploadFile('D:/workbuddy/2026-11-24-12-29-42/tstest/pixel.png');
  await page.waitForFunction(() => document.querySelectorAll('#thumbs .thumb').length === 1, { timeout: 10000 });
  chk('上传后出现缩略图', true);

  /* ---------- 填表 ---------- */
  await page.click('#btnDemo');
  await new Promise((r) => setTimeout(r, 300));
  chk('示例商品已填入', (await page.evaluate(() => document.getElementById('fName').value)) === '竹制桌面收纳盒');

  await page.evaluate(() => {
    document.querySelector('[data-mk="DE"]').click();
    document.querySelector('[data-mk="US"]').click();
  });
  chk('市场按钮 aria-pressed 同步', await page.evaluate(() => document.querySelector('[data-mk="DE"]').getAttribute('aria-pressed') === 'true'));

  await page.click('#btnToStep2');
  await new Promise((r) => setTimeout(r, 200));
  chk('进入第 2 步', await page.evaluate(() => document.getElementById('step2').hidden === false));

  /* ---------- 跑分析 ---------- */
  await page.click('#btnRun');
  await page.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 20000 });
  chk('分析完成并跳到报告', true);

  await page.waitForFunction(() => document.getElementById('scoreBand') && document.getElementById('scoreBand').innerHTML.length > 50, {
    timeout: 15000
  });
  const secs = await page.evaluate(() => document.querySelectorAll('#reportRoot .rp-sec').length);
  chk('报告段落数 = 7（6 段正文 + 免责）', secs === 7, '实际 ' + secs);

  /* ---------- 等模型跑完 ---------- */
  await page.waitForFunction(
    () => {
      const d = document.querySelector('#aiStrip .ais-dot');
      return d && (d.classList.contains('ok') || d.classList.contains('warn'));
    },
    { timeout: 60000 }
  );
  const stripTxt = await page.evaluate(() => document.querySelector('#aiStrip').textContent.replace(/\s+/g, ' ').trim());
  chk('模型状态条进入结束态', /完成|结束/.test(stripTxt), stripTxt.slice(0, 90));

  const aiInfo = await page.evaluate(async () => {
    const id = location.hash.split('/')[1];
    const rec = await TS.store.getRecord(id);
    return {
      total: rec.result.ai.total,
      done: rec.result.ai.done,
      failed: rec.result.ai.failed,
      finished: !!rec.result.ai.finishedAt,
      imgStatus: rec.result.ai.image.status,
      hasRead: !!(rec.result.ai.markets.DE && rec.result.ai.markets.DE.read),
      hasL10n: !!(rec.result.ai.markets.DE && rec.result.ai.markets.DE.l10n),
      title: rec.result.ai.markets.DE.l10n && rec.result.ai.markets.DE.l10n.title,
      titleUS: rec.result.ai.markets.US.l10n && rec.result.ai.markets.US.l10n.title
    };
  });
  chk('模型任务数 = 5（1 读图 + 2×2）', aiInfo.total === 5, JSON.stringify({ t: aiInfo.total, d: aiInfo.done, f: aiInfo.failed }));
  chk('全部成功', aiInfo.failed === 0 && aiInfo.done === 5);
  chk('写入了收尾时间', aiInfo.finished);
  chk('读图成功', aiInfo.imgStatus === 'ok');
  chk('DE 市场解读存在', aiInfo.hasRead);
  chk('DE 文案存在', aiInfo.hasL10n);
  chk('德语标题无汉字', !/[\u4e00-\u9fff]/.test(aiInfo.title || ''), aiInfo.title);
  chk('英语标题已生成', /\w{6,}/.test(aiInfo.titleUS || ''), aiInfo.titleUS);
  chk('读图区块已渲染', await page.evaluate(() => document.getElementById('aiRecog').textContent.indexOf('模型视觉识别') >= 0));
  chk('市场解读区块已渲染', await page.evaluate(() => document.getElementById('aiMk-DE').textContent.length > 100));

  /* ---------- 数字断言检测 ---------- */
  const stat = await page.evaluate(() => ({
    a: TS.ai.scanStats('市场规模增长 20%'),
    b: TS.ai.scanStats('这个品类需求稳定，没有具体数字'),
    c: TS.ai.scanStats('revenue reached 1.5 billion dollars')
  }));
  chk('数字断言能抓到百分比', stat.a.length > 0, JSON.stringify(stat.a));
  chk('无数字时不误报', stat.b.length === 0, JSON.stringify(stat.b));
  chk('能抓英文量级', stat.c.length > 0, JSON.stringify(stat.c));

  /* ---------- 合规勾选与评分 ---------- */
  const before = await page.evaluate(() => {
    const b = document.querySelector('#scoreBand .val b');
    return b ? Number(b.textContent) : -1;
  });
  await page.evaluate(() => {
    const t = document.querySelector('#compList .tick');
    if (t) t.click();
  });
  await new Promise((r) => setTimeout(r, 400));
  const after = await page.evaluate(() => Number(document.querySelector('#scoreBand .val b').textContent));
  chk('勾选合规项后分数上升', after > before, before + ' → ' + after);
  chk(
    '勾选状态写入 aria-pressed',
    await page.evaluate(() => document.querySelector('#compList .tick').getAttribute('aria-pressed') === 'true')
  );

  /* ---------- 定价 ---------- */
  const p0 = await page.evaluate(() => {
    document.getElementById('pFreight').value = '12';
    document.getElementById('pFreight').dispatchEvent(new Event('input'));
    return document.querySelector('#priceOut .big') ? document.querySelector('#priceOut .big').textContent : '';
  });
  chk('定价算出建议价', /CNY\s*\d/.test(p0), p0);
  const p1 = await page.evaluate(() => {
    document.getElementById('pComm').value = '30';
    document.getElementById('pComm').dispatchEvent(new Event('input'));
    return document.querySelector('#priceOut .big').textContent;
  });
  chk('改佣金后价格变化', p1 !== p0, p0 + ' → ' + p1);

  /* 切视图再回来，输入不能丢 */
  await page.evaluate(() => {
    location.hash = 'history';
  });
  await page.waitForFunction(() => document.getElementById('view-history').hidden === false, { timeout: 8000 });
  await new Promise((r) => setTimeout(r, 600));
  await page.evaluate(() => {
    location.hash = 'report/' + document.querySelector('[data-open]').getAttribute('data-open');
  });
  await page.waitForFunction(() => document.getElementById('pFreight') && document.getElementById('pFreight').value === '12', {
    timeout: 10000
  });
  chk('切视图后定价输入保留', true, 'pFreight=' + (await page.evaluate(() => document.getElementById('pFreight').value)));

  /* ---------- 「上次没跑完」必须可恢复 ---------- */
  await page.evaluate(async () => {
    const id = location.hash.split('/')[1];
    const rec = await TS.store.getRecord(id);
    rec.result.ai.finishedAt = '';
    delete rec.result.ai.interrupted;
    await TS.store.saveRecord(rec);
  });
  await page.evaluate(() => {
    location.hash = 'new';
  });
  await new Promise((r) => setTimeout(r, 300));
  const rid = await page.evaluate(() => {
    return window.__lastReportId || '';
  });
  void rid;
  await page.evaluate(async () => {
    const rows = await TS.store.listSummaries();
    location.hash = 'report/' + rows[0].id;
  });
  await page.waitForFunction(
    () => {
      const t = document.getElementById('aiStrip').textContent;
      return t.indexOf('没跑完') >= 0;
    },
    { timeout: 12000 }
  );
  chk('中断状态显示「没跑完」', true);
  chk(
    '中断状态给出重跑按钮',
    await page.evaluate(() => !!document.getElementById('aiRetryBtn'))
  );
  /* 点重跑 → 确认 → 跑完 */
  await page.evaluate(() => document.getElementById('aiRetryBtn').click());
  await page.waitForFunction(() => document.getElementById('modalHost').hidden === false, { timeout: 5000 });
  await page.evaluate(() => document.getElementById('modalOk').click());
  await page.waitForFunction(
    () => {
      const d = document.querySelector('#aiStrip .ais-dot');
      return d && d.classList.contains('ok');
    },
    { timeout: 60000 }
  );
  chk('重跑后恢复为全部成功', true);

  /* ---------- 历史 / 对比 ---------- */
  /* 后续步骤用脚本点击：只验证逻辑，不再重复验证"能不能点" */
  async function safeClick(sel) {
    await page.evaluate((s) => {
      const el = document.querySelector(s);
      if (el) el.click();
    }, sel);
    await new Promise((r) => setTimeout(r, 250));
  }

  await page.evaluate(() => {
    location.hash = 'new';
  });
  await new Promise((r) => setTimeout(r, 500));
  const diag = await page.evaluate(() => {
    const b = document.getElementById('btnDemo');
    const r = b.getBoundingClientRect();
    return {
      hash: location.hash,
      viewHidden: document.getElementById('view-new').hidden,
      step1Hidden: document.getElementById('step1').hidden,
      modalHidden: document.getElementById('modalHost').hidden,
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
    };
  });
  console.log('     [诊断] ' + JSON.stringify(diag));
  await safeClick('#btnDemo');
  chk('回到新建页后能填示例', (await page.evaluate(() => document.getElementById('fName').value)) === '竹制桌面收纳盒');
  await page.evaluate(() => {
    document.getElementById('fCat').value = 'textile';
    document.getElementById('fCat').dispatchEvent(new Event('change'));
    document.getElementById('fName').value = '棉质收纳袋';
    document.querySelector('[data-mk="JP"]').click();
  });
  await safeClick('#btnToStep2');
  await safeClick('#btnRun');
  await page.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 20000 });

  await page.evaluate(() => {
    location.hash = 'history';
  });
  await page.waitForFunction(() => document.querySelectorAll('[data-open]').length >= 2, { timeout: 15000 });
  chk('历史列表两条记录', true, (await page.evaluate(() => document.querySelectorAll('[data-open]').length)) + ' 条');
  chk('侧栏计数已更新', Number(await page.evaluate(() => document.getElementById('navCount').textContent)) >= 2);

  await page.evaluate(() => {
    location.hash = 'compare';
  });
  await page.waitForFunction(() => document.querySelectorAll('[data-pick]').length >= 2, { timeout: 15000 });
  await page.evaluate(() => {
    const c = document.querySelectorAll('[data-pick]');
    c[0].click();
    c[1].click();
  });
  await page.waitForFunction(() => document.querySelectorAll('.cmp-table tbody tr').length > 5, { timeout: 8000 });
  const rows = await page.evaluate(() => document.querySelectorAll('.cmp-table tbody tr').length);
  chk('对比表行数 ≥ 10', rows >= 10, rows + ' 行');

  /* ---------- 搜索 ---------- */
  await page.evaluate(() => {
    location.hash = 'history';
  });
  await page.waitForFunction(() => document.getElementById('view-history').hidden === false);
  await new Promise((r) => setTimeout(r, 400));
  await page.evaluate(() => {
    const s = document.getElementById('histSearch');
    s.value = '棉';
    s.dispatchEvent(new Event('input'));
  });
  await new Promise((r) => setTimeout(r, 900));
  const filtered = await page.evaluate(() => document.querySelectorAll('[data-open]').length);
  chk('搜索能过滤', filtered === 1, '命中 ' + filtered);

  /* ---------- 导出 ---------- */
  const exp = await page.evaluate(async () => {
    const d = await TS.store.exportAll();
    return { schema: d.schema, n: d.records.length, hasPayload: !!d.records[0].result };
  });
  chk('导出含完整记录', exp.schema === 'tradescope.export/v1' && exp.n >= 2 && exp.hasPayload, JSON.stringify(exp));

  /* ---------- 并发写（原来会撞唯一约束） ---------- */
  const concurrent = await page.evaluate(async () => {
    const rows = await TS.store.listSummaries();
    const rec = await TS.store.getRecord(rows[0].id);
    try {
      await Promise.all([TS.store.saveRecord(rec), TS.store.saveRecord(rec), TS.store.saveRecord(rec)]);
      return 'ok';
    } catch (e) {
      return 'error: ' + e.message;
    }
  });
  chk('同一条记录三次并发保存不报错', concurrent === 'ok', concurrent);

  /* ---------- 删除 ---------- */
  const del = await page.evaluate(async () => {
    const rows = await TS.store.listSummaries();
    const before = rows.length;
    const ok = await TS.store.deleteRecord(rows[0].id);
    const after = (await TS.store.listSummaries()).length;
    return { ok: ok, before: before, after: after };
  });
  chk('删除记录生效', del.ok && del.after === del.before - 1, JSON.stringify(del));

  chk('全程零 JS 报错', errors.length === 0, errors.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) {
    console.log('失败项：');
    fails.forEach((f) => console.log('  - ' + f));
  }
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('测试中断：', e.message);
  process.exit(2);
});

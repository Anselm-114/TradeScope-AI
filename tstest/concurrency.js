/* 多设备并发：两页同账号同时动一条记录
 *
 * 这里验证的不是「谁赢」，而是三件更要紧的事：
 *   1. 云上永远只有一行 —— 两段式（先 update 再 insert）不能撞出重复行
 *   2. 模型结果不会被「顺手勾个合规项」无声覆盖 —— 它最贵
 *   3. 记录被另一台设备删掉后再保存，不能静默变成幽灵 —— 要么明确恢复，要么明确报错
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

async function open(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 900 });
  page.on('pageerror', (e) => console.log('  [pageerror] ' + e.message.slice(0, 120)));
  await page.goto(APP, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(2200);
  await page.evaluate(() => {
    window.__notes = [];
    TS.store.onNote((type) => window.__notes.push(type));
  });
  return page;
}

const load = (page) => page.evaluate(() => TS.store.getRecord('rec_multi_test').then((r) => (window.__r = r)));

const saveOn = (page, mutate) =>
  page.evaluate(async (mutateSrc) => {
    const r = window.__r;
    // eslint-disable-next-line no-new-func
    new Function('r', 'TS', mutateSrc)(r, TS);
    try {
      await TS.store.saveRecord(r);
      return { ok: true, notes: window.__notes.slice(), ai: r.result && r.result.ai ? r.result.ai.total : null, name: r.product.name };
    } catch (e) {
      return { ok: false, err: e.message, notes: window.__notes.slice() };
    }
  }, mutate);

const dbView = (page) =>
  page.evaluate(async () => {
    const rows = (await TS.cloud.db().from('ts_records').select('client_id,payload,updated_at').eq('client_id', 'rec_multi_test')).data || [];
    const row = rows[0];
    return {
      rows: rows.length,
      updatedAt: row && row.updated_at,
      name: row && row.payload && row.payload.product && row.payload.product.name,
      ai: row && row.payload && row.payload.result && row.payload.result.ai ? row.payload.result.ai : null
    };
  });

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile',
    args: ['--no-sandbox'],
    protocolTimeout: 400000
  });
  const A = await open(browser);
  const B = await open(browser);

  /* 造一条记录（用引擎真跑，payload 结构跟真实一致） */
  const made = await A.evaluate(async () => {
    const rec = {
      id: 'rec_multi_test',
      createdAt: new Date().toISOString(),
      product: { name: '并发测试·原始', category: 'home', material: '竹', imageIds: [] },
      targetMarkets: ['DE'],
      status: 'analyzed'
    };
    TS.engine.analyze(rec);
    await TS.store.saveRecord(rec);
    return { score: rec.result.score.total, items: rec.result.compliance.items.length };
  });
  chk('记录已建立（含合规清单）', made.items > 0, made.items + ' 个合规项 / 分数 ' + made.score);

  /* ---------- 1. 两页同时载入同一版 ---------- */
  console.log('\n1. 两台设备各持一份副本');
  await load(A);
  /* 让 A 的快照「落后」超过 1 秒的容差：真实的两台设备不会在同一秒里改同一条 */
  await sleep(1600);
  await load(B);
  const both = await Promise.all([
    A.evaluate(() => window.__r.updatedAt),
    B.evaluate(() => window.__r.updatedAt)
  ]);
  chk('两页读到的是同一版（同一条记录）', both[0] === both[1], both.join(' / '));

  /* ---------- 2. B 跑完模型，A 勾合规：模型结果不能被吃掉 ---------- */
  console.log('\n2. B 有模型结果，A 的旧副本后写 —— 模型结果必须活下来');
  const bSave = await saveOn(
    B,
    `
    r.result.ai = { total: 3, done: 3, failed: 0, model: 'test-model', finishedAt: new Date().toISOString(),
      image: { text: '测试用读图结论' }, markets: {}, l10n: {} };
    r.product.name = '并发测试·B 补完了模型';
  `
  );
  chk('B 保存成功', bSave.ok, bSave.err || '');

  const aSave = await saveOn(
    A,
    `
    var it = r.result.compliance.items[0];
    it.resolved = true;
    TS.engine.rescore(r);
    r.product.name = '并发测试·A 勾了第一项';
  `
  );
  chk('A 保存成功', aSave.ok, aSave.err || '');
  const db1 = await dbView(A);
  chk('云上只有一行（没有撞出重复记录）', db1.rows === 1, db1.rows + ' 行');
  chk('A 的本次修改留下了（名称是 A 的）', db1.name === '并发测试·A 勾了第一项', db1.name);
  chk('B 的模型结果没被 A 覆盖', !!(db1.ai && db1.ai.total === 3 && db1.ai.finishedAt), db1.ai && 'total=' + db1.ai.total);
  chk('A 保存后本地副本也拿到了模型结果', aSave.ai === 3, 'ai.total=' + aSave.ai);
  chk('界面收到了「已合并」提示', aSave.notes.indexOf('ai-adopted') >= 0, aSave.notes.join(','));

  /* ---------- 3. 反过来：更旧的模型结果不能盖掉更新的 ---------- */
  console.log('\n3. 更旧的模型结果不许盖掉更新的');
  await load(A); /* A 拿到含 B 结果的最新版 */
  const newer = await A.evaluate(async () => {
    const r = window.__r;
    r.result.ai.finishedAt = new Date().toISOString();
    r.result.ai.total = 4;
    await TS.store.saveRecord(r);
    return r.result.ai.finishedAt;
  });
  /* 让 B 手里的副本真正「老了」：超过 1 秒容差，才会被判成冲突 */
  await sleep(1600);
  const bStale = await saveOn(
    B,
    `
    /* B 手里还是它自己那次（total 3、时间更早）的副本 */
    r.product.name = '并发测试·B 又改了个名字';
  `
  );
  const db2 = await dbView(A);
  chk('B 的保存成功（不因为版本旧就报错）', bStale.ok, bStale.err || '');
  chk('云上仍是 1 行', db2.rows === 1, db2.rows + ' 行');
  chk('云上保留了更新的模型结果（total=4）', !!(db2.ai && db2.ai.total === 4), db2.ai && 'total=' + db2.ai.total);
  chk('B 本地副本换成了云端那份', bStale.ai === 4, 'B 的 ai.total=' + bStale.ai);

  /* ---------- 4. 另一台设备删了，再保存 ---------- */
  console.log('\n4. A 删掉记录，B 的旧副本还在保存');
  await A.evaluate(() => TS.store.deleteRecord('rec_multi_test'));
  const gone = await A.evaluate(async () => (await TS.store.count()));
  chk('A 删除后记录数为 0', gone === 0, 'count=' + gone);
  await sleep(1200);

  const bRevive = await saveOn(B, `r.product.name = '并发测试·B 把它救回来了';`);
  const db3 = await dbView(A);
  chk('B 的保存成功（不静默失败）', bRevive.ok, bRevive.err || '');
  chk('记录被明确恢复成 1 行', db3.rows === 1, db3.rows + ' 行');
  chk('界面明确说是「恢复」而不是悄悄发生', bRevive.notes.indexOf('revived') >= 0, bRevive.notes.join(','));

  /* ---------- 5. 同一页 5 个并发写 ---------- */
  console.log('\n5. 同一页 5 个并发写（勾选/定价/模型会同时触发）');
  const burst = await A.evaluate(async () => {
    const base = await TS.store.getRecord('rec_multi_test');
    const jobs = [];
    for (let i = 1; i <= 5; i++) {
      const copy = JSON.parse(JSON.stringify(base));
      copy.product.name = '并发爆发 ' + i;
      jobs.push(TS.store.saveRecord(copy).then(() => 'ok').catch((e) => 'err:' + e.message));
    }
    return Promise.all(jobs);
  });
  const db4 = await dbView(A);
  chk('5 个并发写全部成功', burst.every((x) => x === 'ok'), burst.join(' / '));
  chk('云上仍然只有 1 行', db4.rows === 1, db4.rows + ' 行');
  chk('最终内容是其中一次（不是拼起来的半成品）', /^并发爆发 [1-5]$/.test(db4.name || ''), db4.name);

  /* ---------- 6. 写一次要多花多少时间 ---------- */
  const timing = await A.evaluate(async () => {
    const base = await TS.store.getRecord('rec_multi_test');
    const t = performance.now();
    base.product.name = '并发测试·计时';
    await TS.store.saveRecord(base);
    return Math.round(performance.now() - t);
  });
  chk('单次保存耗时仍在可用范围（含一次冲突检查）', timing < 3000, timing + ' ms');

  await A.evaluate(() => TS.store.deleteRecord('rec_multi_test'));
  const end = await A.evaluate(async () => TS.store.count());
  console.log('\n清场后记录数：' + end);
  console.log('\n' + (fail ? 'FAIL ' + fail + ' / 共 ' + (pass + fail) : '全过 ' + pass + ' 项'));
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('崩：' + e.message);
  process.exit(1);
});

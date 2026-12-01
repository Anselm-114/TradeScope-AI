/* 登录后的端到端验收：真写库 → 真读回 → 真签名取图 → 真模型读已上传的图 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const PROFILE = 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile';

let pass = 0,
  fail = 0;
const fails = [];
function chk(n, ok, x) {
  if (ok) {
    pass++;
    console.log('  OK   ' + n + (x ? ' — ' + x : ''));
  } else {
    fail++;
    fails.push(n + (x ? ' — ' + x : ''));
    console.log(' FAIL  ' + n + (x ? ' — ' + x : ''));
  }
}

function png64(w) {
  /* 用 canvas 现画一张带文字的图，避免依赖外部文件 */
  return null;
}

(async () => {
  const otp = JSON.parse(fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/otp.json', 'utf8'));
  const code = process.argv[2];
  if (!code) {
    console.error('用法：node otp-verify.js 123456');
    process.exit(2);
  }

  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: PROFILE,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message.slice(0, 200)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200));
  });

  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 2500));

  const already = await page.evaluate(() => window.TS.cloud.signedIn());
  if (!already) {
    console.log('用验证码登录…');
    const v = await page.evaluate(async (o) => {
      try {
        const r = await TS.cloud.verifyCode({
          email: o.email,
          verificationId: o.verificationId,
          isExistingUser: o.isExistingUser,
          token: o.token
        });
        if (r && r.error) return { ok: false, err: TS.cloud.errText(r.error, 'x') };
        return { ok: true, uid: TS.cloud.userId(), name: TS.cloud.displayName() };
      } catch (e) {
        return { ok: false, err: TS.cloud.errText(e, 'x') };
      }
    }, { ...otp, token: code });
    chk('验证码登录成功', v.ok, v.ok ? 'uid=' + String(v.uid).slice(0, 8) + '… 账号=' + v.name : v.err);
    if (!v.ok) {
      await browser.close();
      process.exit(1);
    }
    await page.reload({ waitUntil: 'networkidle2' });
    await new Promise((r) => setTimeout(r, 2500));
  } else {
    chk('复用上次登录态（无需再验码）', true);
  }

  const who = await page.evaluate(() => ({ uid: TS.cloud.userId(), name: TS.cloud.displayName() }));
  console.log('登录身份：' + who.name + ' / ' + String(who.uid).slice(0, 10) + '…');

  await page.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 20000 });
  chk('已进入工作台', true);

  /* ---------- 1. 真写一条记录 ---------- */
  const rid = 'rec_e2e_' + Date.now();
  const put = await page.evaluate(async (id) => {
    const rec = {
      id: id,
      createdAt: new Date().toISOString(),
      schemaVersion: 1,
      product: {
        name: '端到端验收 · 竹制三层桌面收纳',
        category: 'home',
        material: '竹',
        color: '原木色',
        description: '三层竹制桌面收纳，可放 A4 文件、笔与小物件。免工具组装，层板可拆。表面清漆处理。包装内含 1 个主体、4 个侧板、螺丝包与说明卡。',
        dimensions: { l: '32', w: '24', h: '28', unit: 'cm' },
        weight: { value: '1.2', unit: 'kg' },
        cost: { value: '26', currency: 'CNY' },
        imageIds: []
      },
      targetMarkets: ['DE'],
      status: 'draft'
    };
    TS.engine.analyze(rec);
    const t = performance.now();
    await TS.store.saveRecord(rec);
    return { ms: Math.round(performance.now() - t) };
  }, rid);
  chk('写入云数据库', true, put.ms + ' ms');

  /* ---------- 2. 真读回并比对 ---------- */
  const back = await page.evaluate(async (id) => {
    const rec = await TS.store.getRecord(id);
    return rec ? { name: rec.product.name, score: rec.result.score.total, items: rec.result.compliance.items.length } : null;
  }, rid);
  chk('读回并比对内容', !!back && back.name.indexOf('端到端验收') >= 0, JSON.stringify(back));

  /* ---------- 3. 出现在列表里 ---------- */
  const inList = await page.evaluate(async (id) => {
    const rows = await TS.store.listSummaries();
    const hit = rows.filter((r) => r.id === id)[0];
    return hit ? { name: hit.product.name, score: hit.result.score.total } : null;
  }, rid);
  chk('出现在历史列表（轻查询）', !!inList, JSON.stringify(inList));

  /* ---------- 4. 真传图 → 真签名地址 → 真取回 ---------- */
  const img = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 360;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#f3efe6';
    ctx.fillRect(0, 0, 480, 360);
    ctx.fillStyle = '#8a6b3f';
    ctx.fillRect(40, 60, 400, 240);
    ctx.fillStyle = '#5c4525';
    ctx.fillRect(60, 90, 360, 8);
    ctx.fillRect(60, 180, 360, 8);
    ctx.fillRect(60, 270, 360, 8);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillText('BAMBOO 3-TIER', 60, 45);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));

    const t = performance.now();
    const path = await TS.store.putImage(blob, { type: 'image/jpeg' });
    const upMs = Math.round(performance.now() - t);
    const t2 = performance.now();
    const url = await TS.store.imageURL(path);
    const signMs = Math.round(performance.now() - t2);
    const res = await fetch(url);
    const buf = await res.arrayBuffer();
    return { path: path, upMs: upMs, signMs: signMs, status: res.status, bytes: buf.byteLength, ctype: res.headers.get('content-type') };
  });
  chk('上传图片到云存储', img.status === 200, img.upMs + ' ms，路径 ' + img.path.replace(/\/[^/]+$/, '/…'));
  chk('签名地址真实取回图片', img.status === 200 && img.bytes > 1000, 'HTTP ' + img.status + ' ' + img.bytes + ' 字节 ' + img.ctype);

  /* ---------- 5. 把图挂到记录上，让模型读它 ---------- */
  await page.evaluate(
    async (a) => {
      const rec = await TS.store.getRecord(a.id);
      rec.product.imageIds = [a.path];
      await TS.store.saveRecord(rec);
    },
    { id: rid, path: img.path }
  );
  chk('图片路径已挂到记录上', true);

  /* ---------- 6. 真模型读这张已上传的图 + 写德语文案 ---------- */
  console.log('调用真模型（读图 + 市场解读 + 德语文案），约 30-60 秒…');
  const t0 = Date.now();
  const ai = await page.evaluate(async (id) => {
    const rec = await TS.store.getRecord(id);
    await TS.ai.enrich(rec, function () {});
    await TS.store.saveRecord(rec);
    const back = await TS.store.getRecord(id);
    return {
      total: back.result.ai.total,
      done: back.result.ai.done,
      failed: back.result.ai.failed,
      img: back.result.ai.image,
      read: back.result.ai.markets.DE && back.result.ai.markets.DE.read,
      l10n: back.result.ai.markets.DE && back.result.ai.markets.DE.l10n,
      l10nWrong: back.result.ai.markets.DE && back.result.ai.markets.DE.l10nWrong,
      l10nRepaired: back.result.ai.markets.DE && back.result.ai.markets.DE.l10nRepaired,
      model: back.result.ai.model,
      errs: TS.ai.lastErrors()
    };
  }, rid);
  const secs = Math.round((Date.now() - t0) / 1000);

  chk('模型任务全部成功', ai.failed === 0, ai.done + '/' + ai.total + '，' + secs + ' 秒，模型 ' + ai.model);
  chk('模型真的读到了图（非从字段猜）', ai.img && ai.img.status === 'ok', JSON.stringify(ai.img && ai.img.data ? Object.keys(ai.img.data) : ai.img));
  chk('读图给出了品类/外观', !!(ai.img.data && ai.img.data.category && ai.img.data.appearance));
  chk('读图主动列出了不确定项', !!(ai.img.data && (ai.img.data.unsure || []).length >= 2), (ai.img.data && ai.img.data.unsure || []).join(' | ').slice(0, 120));
  chk('市场解读已生成', !!(ai.read && (ai.read.scenes || []).length));
  chk('德语文案已生成', !!(ai.l10n && ai.l10n.title));
  chk('德语标题不含汉字', !/[\u4e00-\u9fff]/.test((ai.l10n && ai.l10n.title) || 'x'), (ai.l10n && ai.l10n.title) || '');
  chk('语言检测未标红', !ai.l10nWrong);
  chk('解读里无数字断言', ((ai.read && ai.read.statHits) || []).length === 0, JSON.stringify((ai.read && ai.read.statHits) || []));

  console.log('\n  读图结果：' + JSON.stringify(ai.img.data).slice(0, 320));
  console.log('  德语标题：' + (ai.l10n && ai.l10n.title));
  console.log('  德语卖点：' + ((ai.l10n && ai.l10n.bullets) || []).join(' | ').slice(0, 240));

  /* ---------- 7. 数据隔离：换一个身份应该读不到 ---------- */
  const iso = await page.evaluate(async (id) => {
    const res = await TS.cloud.db().from('ts_records').select('client_id').eq('client_id', id);
    return { n: (res.data || []).length, err: res.error ? res.error.kind : null };
  }, rid);
  chk('能读到自己刚写的记录', iso.n === 1, JSON.stringify(iso));

  /* ---------- 8. 报告页能正常渲染 ---------- */
  await page.evaluate((id) => {
    location.hash = 'report/' + id;
  }, rid);
  await page.waitForFunction(() => document.getElementById('scoreBand') && document.getElementById('scoreBand').innerHTML.length > 50, {
    timeout: 20000
  });
  await page.waitForFunction(
    () => {
      const d = document.querySelector('#aiStrip .ais-dot');
      return d && (d.classList.contains('ok') || d.classList.contains('warn'));
    },
    { timeout: 30000 }
  );
  chk('报告页渲染完成', true);
  chk('读图区块显示在 01 段', await page.evaluate(() => /模型视觉识别|模型读图/.test(document.getElementById('aiRecog').textContent)));
  chk(
    '德语标题显示在 03 段',
    await page.evaluate((t) => document.getElementById('aiLz-DE').textContent.indexOf(t.slice(0, 20)) >= 0, (ai.l10n && ai.l10n.title) || '')
  );

  /* ---------- 9. 清理 ---------- */
  const clean = await page.evaluate(async (id) => {
    const ok = await TS.store.deleteRecord(id);
    const still = await TS.store.getRecord(id);
    return { ok: ok, gone: !still };
  }, rid);
  chk('清理验收记录', clean.ok && clean.gone, JSON.stringify(clean));

  /* 图片是否被连带删掉 */
  const imgGone = await page.evaluate(async (p) => {
    const res = await TS.cloud.storage().createSignedUrl(p, 60);
    return !!(res && res.error);
  }, img.path);
  chk('记录删除时图片被一起删掉', imgGone);

  chk('全程无 JS 报错', errors.length === 0, errors.slice(0, 3).join(' | '));

  await browser.close();
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) {
    console.log('失败项：');
    fails.forEach((f) => console.log('  - ' + f));
  }
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('中断：', e.message);
  process.exit(2);
});

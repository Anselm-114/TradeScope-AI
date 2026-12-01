/* 旧数据迁移：真浏览器 + 真云端账号，从「替身层跑过」升级成「真的搬过」
 *
 * 场景覆盖：
 *   A. IndexedDB(blob 图) + localStorage(dataURL 图) 混合，4 条记录 3 张图
 *   B. 幂等：再跑一次，0 导入 / 全部跳过，云上不重复、存储不多存
 *   C. 部分失败：中途掐断一次写入 → 失败可见 → 重试只补那一条
 *   D. 旧库版本不是 1（旧代码不在手上，版本号不能写死）
 *   E. 本机没有任何旧数据：不报错、不写标记性垃圾
 *   F. 搬过来的图真能用：签名地址可取、模型能读
 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const APP = 'http://127.0.0.1:8123/app.html';
const NEUTRAL = 'http://127.0.0.1:8123/index.html';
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

/* 在「不带应用脚本的同源页」上造旧数据：这更接近真实情形——旧版本白天写过数据，新版本才第一次打开 */
async function seed(page, spec) {
  return page.evaluate(async (spec) => {
    async function jpeg(color, label) {
      const c = document.createElement('canvas');
      c.width = 320;
      c.height = 240;
      const g = c.getContext('2d');
      g.fillStyle = color;
      g.fillRect(0, 0, 320, 240);
      g.fillStyle = '#fff';
      g.font = 'bold 22px sans-serif';
      g.fillText(label, 16, 124);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < buf.length; i += 8192) s += String.fromCharCode.apply(null, buf.subarray(i, i + 8192));
      return { blob, b64: btoa(s), bytes: buf.length };
    }

    const imgs = {};
    for (const im of spec.images || []) imgs[im.id] = await jpeg(im.color, im.label);

    const db = await new Promise((res, rej) => {
      const req = spec.version ? indexedDB.open('tradescope', spec.version) : indexedDB.open('tradescope');
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('records')) d.createObjectStore('records', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('images')) d.createObjectStore('images', { keyPath: 'id' });
      };
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });

    await new Promise((res, rej) => {
      const tx = db.transaction(['records', 'images'], 'readwrite');
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
      const rs = tx.objectStore('records');
      const is = tx.objectStore('images');
      (spec.records || []).forEach((r) => rs.put(r));
      (spec.images || []).forEach((im) => {
        if (im.store === 'idb') is.put({ id: im.id, blob: imgs[im.id].blob, type: 'image/jpeg' });
      });
    });

    if (spec.lsRecords) localStorage.setItem('ts.records', JSON.stringify(spec.lsRecords));
    const lsImg = {};
    (spec.images || []).forEach((im) => {
      if (im.store === 'ls') lsImg[im.id] = { dataURL: 'data:image/jpeg;base64,' + imgs[im.id].b64 };
    });
    if (Object.keys(lsImg).length) localStorage.setItem('ts.images', JSON.stringify(lsImg));

    /* 清掉迁移标记：模拟「这台设备第一次登录」 */
    Object.keys(localStorage)
      .filter((k) => k.indexOf('ts.migrated') === 0)
      .forEach((k) => localStorage.removeItem(k));

    db.close();
    const out = {};
    Object.keys(imgs).forEach((k) => (out[k] = { b64: imgs[k].b64, bytes: imgs[k].bytes }));
    return out;
  }, spec);
}

async function wipe(page) {
  return page.evaluate(async () => {
    const db = TS.cloud.db();
    const rows = (await db.from('ts_records').select('client_id').limit(500)).data || [];
    for (const r of rows) await db.from('ts_records').delete().eq('client_id', r.client_id).select('client_id');
    const st = TS.cloud.storage();
    const uid = TS.cloud.userId();
    const l = await st.list('users/' + uid, { limit: 100 });
    const names = ((l && l.data && l.data.objects) || []).map((o) => o.name).filter((n) => n.indexOf('users/' + uid + '/') === 0);
    if (names.length) await st.remove(names);
    Object.keys(localStorage)
      .filter((k) => k.indexOf('ts.migrated') === 0)
      .forEach((k) => localStorage.removeItem(k));
    return { rows: rows.length, files: names.length };
  });
}

async function clearLegacy(page) {
  return page.evaluate(async () => {
    await new Promise((res) => {
      const req = indexedDB.deleteDatabase('tradescope');
      req.onsuccess = req.onerror = req.onblocked = () => res();
      setTimeout(res, 1500);
    });
    localStorage.removeItem('ts.records');
    localStorage.removeItem('ts.images');
    Object.keys(localStorage)
      .filter((k) => k.indexOf('ts.migrated') === 0)
      .forEach((k) => localStorage.removeItem(k));
  });
}

async function snap(page) {
  return page.evaluate(async () => {
    const db = TS.cloud.db();
    const rows = (await db.from('ts_records').select('client_id,product_name,cover_path,created_at,updated_at').limit(100)).data || [];
    const st = TS.cloud.storage();
    const uid = TS.cloud.userId();
    const l = await st.list('users/' + uid, { limit: 100 });
    const files = ((l && l.data && l.data.objects) || []).map((o) => o.name).filter((n) => n.indexOf('users/' + uid + '/') === 0);
    const m = window.TS.migration ? TS.migration.state() : {};
    return {
      rows,
      files,
      count: await TS.store.count(),
      stat: m.stat ? JSON.parse(JSON.stringify(m.stat)) : null,
      running: !!m.running,
      marker: localStorage.getItem('ts.migrated.' + uid),
      banner: !document.getElementById('migBanner').hidden,
      bannerText: document.getElementById('migBanner').textContent.replace(/\s+/g, ' ').trim().slice(0, 160),
      jsErr: window.__jsErr || []
    };
  });
}

async function waitMig(page, timeout = 120000) {
  return page
    .waitForFunction(
      () => {
        const m = window.TS && TS.migration && TS.migration.state();
        return m && !m.running && m.stat;
      },
      { timeout }
    )
    .then(() => true)
    .catch(() => false);
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile',
    args: ['--no-sandbox'],
    protocolTimeout: 400000
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 160)));

  await page.goto(APP, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(2500);
  const uid = await page.evaluate(() => TS.cloud.userId());
  chk('真账号已登录', !!uid, uid);
  if (!uid) {
    await browser.close();
    process.exit(1);
  }

  /* ============ 清场 ============ */
  const w = await wipe(page);
  console.log('清场：删 ' + w.rows + ' 条记录 / ' + w.files + ' 个文件');
  await clearLegacy(page);

  /* ============ A. 混合来源的旧数据 ============ */
  console.log('\nA. IndexedDB + localStorage 混合迁移');
  await page.goto(NEUTRAL, { waitUntil: 'domcontentloaded' });
  const old = '2026-10-02T03:04:05.000Z';
  const seeded = await seed(page, {
    version: 1,
    records: [
      {
        id: 'rec_legacy_1',
        createdAt: old,
        updatedAt: old,
        product: { name: '旧版·竹制收纳（两图）', category: 'home', material: '竹', imageIds: ['img_a', 'img_b'] },
        targetMarkets: ['DE', 'US'],
        status: 'analyzed',
        result: { score: { total: 71, verdict: { label: '可小批量测试' } } }
      },
      {
        id: 'rec_legacy_2',
        createdAt: old,
        updatedAt: old,
        product: { name: '旧版·无图记录', category: 'home', imageIds: [] },
        targetMarkets: ['JP'],
        status: 'analyzed',
        result: { score: { total: 48, verdict: { label: '需补齐再评估' } } }
      },
      {
        /* 引用了旧库里不存在的图：必须照常搬文字部分，并如实报「缺图」 */
        id: 'rec_legacy_3',
        createdAt: old,
        updatedAt: old,
        product: { name: '旧版·缺图记录', category: 'textile', imageIds: ['img_missing'] },
        targetMarkets: ['BR'],
        status: 'draft'
      },
      {
        /* 只有 localStorage 通道的记录（旧版本降级时写的） */
        id: 'rec_legacy_4',
        createdAt: old,
        updatedAt: old,
        product: { name: '旧版·localStorage 记录', category: 'electronics', imageIds: ['img_c'] },
        targetMarkets: ['DE'],
        status: 'analyzed',
        result: { score: { total: 66, verdict: { label: '需补齐再评估' } } }
      }
    ],
    lsRecords: [
      {
        id: 'rec_legacy_4',
        createdAt: old,
        updatedAt: old,
        product: { name: '旧版·localStorage 记录', category: 'electronics', imageIds: ['img_c'] },
        targetMarkets: ['DE'],
        status: 'analyzed',
        result: { score: { total: 66, verdict: { label: '需补齐再评估' } } }
      }
    ],
    images: [
      { id: 'img_a', color: '#8a6a44', label: 'A', store: 'idb' },
      { id: 'img_b', color: '#2f6d4f', label: 'B', store: 'idb' },
      { id: 'img_c', color: '#3d4f8a', label: 'C', store: 'ls' }
    ]
  });
  chk('旧数据已造好（4 条记录 / 3 张图）', Object.keys(seeded).length === 3, '图字节 ' + Object.keys(seeded).map((k) => seeded[k].bytes).join(' / '));

  await page.goto(APP, { waitUntil: 'networkidle2', timeout: 60000 });
  const ranA = await waitMig(page);
  const a = await snap(page);
  console.log('  迁移统计：' + JSON.stringify(a.stat));
  chk('登录后自动开始并完成迁移', ranA && !!a.stat);
  chk('4 条全部导入、0 失败', a.stat && a.stat.imported === 4 && a.stat.failed === 0, a.stat && '导入 ' + a.stat.imported + ' / 失败 ' + a.stat.failed);
  chk('3 张图都上传了', a.stat && a.stat.images === 3, a.stat && '上传 ' + a.stat.images + ' 张');
  chk('缺图如实计数（1 张）', a.stat && a.stat.missingImages === 1, a.stat && '缺 ' + a.stat.missingImages + ' 张');
  chk('云上正好 4 条记录', a.count === 4, 'count=' + a.count);
  chk('云存储正好 3 个对象', a.files.length === 3, a.files.length + ' 个');
  chk('迁移标记已写', a.marker === '1', 'marker=' + a.marker);
  chk('成功后不再挂横幅', !a.banner, a.bannerText);

  const detail = await page.evaluate(async () => {
    const one = await TS.store.getRecord('rec_legacy_1');
    const three = await TS.store.getRecord('rec_legacy_3');
    const four = await TS.store.getRecord('rec_legacy_4');
    return {
      one: one && {
        name: one.product.name,
        cat: one.product.category,
        mk: one.targetMarkets,
        imgs: one.product.imageIds,
        createdAt: one.createdAt,
        score: one.result.score.total,
        from: one.migratedFrom
      },
      three: three && { imgs: (three.product.imageIds || []).length, status: three.status },
      four: four && { imgs: (four.product.imageIds || []).length, mk: four.targetMarkets }
    };
  });
  chk('记录内容完整（名称/类别/市场/分数）', !!(detail.one && detail.one.name === '旧版·竹制收纳（两图）' && detail.one.cat === 'home' && detail.one.mk.length === 2 && detail.one.score === 71), JSON.stringify(detail.one));
  chk('两条图片路径都换成了云存储对象', !!(detail.one && detail.one.imgs.length === 2 && detail.one.imgs.every((p) => p.indexOf('users/') === 0)), detail.one && detail.one.imgs.join(' , '));
  chk(
    '原始创建时间保留（不被改成今天）',
    !!(detail.one && Date.parse(detail.one.createdAt) === Date.parse(old)),
    (detail.one && detail.one.createdAt) + ' ⇄ ' + old
  );
  chk('标了 migratedFrom=local，看得出它是搬来的', !!(detail.one && detail.one.from === 'local'));
  chk('缺图记录照样搬过来（文字不丢）', !!(detail.three && detail.three.imgs === 0), JSON.stringify(detail.three));
  chk('localStorage 通道的记录也搬了，图也上了', !!(detail.four && detail.four.imgs === 1), JSON.stringify(detail.four));

  /* 字节级核对：搬上去的图是不是原来那张 */
  const bytes = await page.evaluate(async (id) => {
    const rec = await TS.store.getRecord(id);
    const path = rec.product.imageIds[0];
    const blob = await TS.cloud.storage().download(path).then((r) => r.data);
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 8192) s += String.fromCharCode.apply(null, buf.subarray(i, i + 8192));
    return { b64: btoa(s), size: buf.length };
  }, 'rec_legacy_1');
  chk('搬上去的图与旧图逐字节一致', bytes.b64 === seeded.img_a.b64, bytes.size + ' 字节');

  /* 签名地址 + 模型读图：证明搬过来的图不是「占位」 */
  const usable = await page.evaluate(async (id) => {
    const rec = await TS.store.getRecord(id);
    const url = await TS.store.imageURL(rec.product.imageIds[0], true);
    let http = 0;
    try {
      http = (await fetch(url)).status;
    } catch (e) {
      http = -1;
    }
    const dataUrl = await TS.store.imageForModel(rec.product.imageIds[0]);
    return { url: !!url, http, len: dataUrl.length, head: dataUrl.slice(0, 22) };
  }, 'rec_legacy_1');
  chk('搬过来的图能签发地址并真实取回', usable.url && usable.http === 200, 'HTTP ' + usable.http);
  chk('搬过来的图能被模型层读取（缩到 768px 的 dataURL）', usable.len > 1000 && /^data:image\//.test(usable.head), usable.len + ' 字符 / ' + usable.head);

  /* 方法页里的迁移卡片：数字必须和真实结果对得上 */
  await page.evaluate(() => {
    location.hash = 'method';
  });
  await sleep(1400);
  const cardTxt = await page.evaluate(() => document.getElementById('migCard').textContent.replace(/\s+/g, ' ').trim());
  chk(
    '方法页的迁移卡片数字与真实结果一致',
    /导入 4 条/.test(cardTxt) && /跳过 0 条/.test(cardTxt) && /上传 3 张/.test(cardTxt),
    cardTxt.slice(0, 120)
  );

  /* ============ B. 幂等 ============ */
  console.log('\nB. 再跑一次：不该重复导入');
  const beforeB = await snap(page);
  await page.evaluate(() => {
    const uid = TS.cloud.userId();
    localStorage.removeItem('ts.migrated.' + uid);
  });
  await page.reload({ waitUntil: 'networkidle2' });
  await waitMig(page);
  const b = await snap(page);
  chk('第二轮导入 0 条、跳过 4 条', b.stat && b.stat.imported === 0 && b.stat.skipped === 4, JSON.stringify({ imported: b.stat && b.stat.imported, skipped: b.stat && b.stat.skipped }));
  chk('记录数没变（没有重复行）', b.count === beforeB.count, b.count + ' vs ' + beforeB.count);
  chk('存储对象数没变（没有重复上传）', b.files.length === beforeB.files.length, b.files.length + ' vs ' + beforeB.files.length);

  /* ============ C. 部分失败 + 重试 ============ */
  console.log('\nC. 中途掐断一次写入 → 失败可见 → 重试只补那一条');
  await page.goto(NEUTRAL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    const db = await new Promise((res) => {
      const req = indexedDB.open('tradescope');
      req.onsuccess = () => res(req.result);
    });
    const add = (r) =>
      new Promise((res) => {
        const tx = db.transaction('records', 'readwrite');
        tx.objectStore('records').put(r);
        tx.oncomplete = res;
      });
    const t = '2026-10-03T00:00:00.000Z';
    await add({ id: 'rec_legacy_5', createdAt: t, updatedAt: t, product: { name: '旧版·第五批', category: 'home', imageIds: [] }, targetMarkets: ['US'], status: 'analyzed' });
    await add({ id: 'rec_legacy_6', createdAt: t, updatedAt: t, product: { name: '旧版·第六批（必失败）', category: 'home', imageIds: [] }, targetMarkets: ['US'], status: 'analyzed' });
    db.close();
    const uid = JSON.parse(localStorage.getItem('workbuddy-cloud-session') || '{}');
    Object.keys(localStorage)
      .filter((k) => k.indexOf('ts.migrated') === 0)
      .forEach((k) => localStorage.removeItem(k));
    return !!uid;
  });

  /* 在页面里拦：第 2 个写入请求直接失败。用页面级 fetch 兜底而不是 puppeteer
     请求拦截——后者在跨导航时行为不稳定，测出来的「通过」不可信。 */
  const abortHandle = await page.evaluateOnNewDocument(() => {
    window.__abortArm = 1;
    window.__abortHits = 0;
    const raw = window.fetch;
    window.fetch = function (input, init) {
      try {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        const m = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        const body = String((init && init.body) || '');
        /* 按内容命中：SDK 自己会重试一次，只有让重试也命中，才算真失败 */
        if (window.__abortArm && m === 'POST' && url.indexOf('ts_records') >= 0 && body.indexOf('必失败') >= 0) {
          window.__abortHits++;
          /* 用「服务端拒写」而不是断网：SDK 自带网络重试，断网会被它吃掉 */
          return Promise.resolve(
            new Response(JSON.stringify({ message: 'permission denied for table ts_records', code: '42501' }), {
              status: 403,
              headers: { 'content-type': 'application/json' }
            })
          );
        }
      } catch (e) {}
      return raw.apply(this, arguments);
    };
  });

  await page.goto(APP, { waitUntil: 'networkidle2', timeout: 60000 });
  await waitMig(page);
  const c1 = await snap(page);
  console.log('  第一次：' + JSON.stringify(c1.stat));
  chk('一条成功、一条被掐断', c1.stat && c1.stat.imported === 1 && c1.stat.failed === 1, JSON.stringify({ imported: c1.stat && c1.stat.imported, failed: c1.stat && c1.stat.failed }));
  chk('云上只多了 1 条（5 条）', c1.count === 5, 'count=' + c1.count);
  chk('失败原因写进了统计', !!(c1.stat && c1.stat.lastError), c1.stat && c1.stat.lastError);
  chk('界面挂了警示横幅，并给出重试', c1.banner && /没搬过来/.test(c1.bannerText), c1.bannerText);

  await page.setViewport({ width: 375, height: 780 });
  await sleep(700);
  const narrow = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth
  }));
  chk('手机宽度 + 警示横幅：没有横向溢出', narrow.sw <= narrow.cw + 1, narrow.sw + ' vs ' + narrow.cw);
  await page.setViewport({ width: 1440, height: 950 });

  const hits = await page.evaluate(() => window.__abortHits || 0);
  chk('拒写确实生效（含 SDK 自带的重试）', hits >= 2, '被拒 ' + hits + ' 次');

  /* 刷新：失败提示必须还在，而且不能自己偷偷重跑到把错掩盖掉 */
  console.log('\nC2. 刷新后失败提示仍可见（不自动重跑）');
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(2800);
  const c3 = await snap(page);
  chk('刷新后仍提示上次没搬完', c3.banner && /上次有 1 条/.test(c3.bannerText), c3.bannerText);
  chk('刷新后没有自作主张重跑（记录数没变）', c3.running === false && c3.count === 5, 'count=' + c3.count);

  await page.evaluate(() => {
    window.__abortArm = 0;
  });
  await page.removeScriptToEvaluateOnNewDocument(abortHandle.identifier || abortHandle);

  await page.evaluate(() => document.getElementById('btnMigRetry').click());
  await page.waitForFunction(
    () => {
      const m = TS.migration.state();
      return !m.running && m.stat && m.stat.failed === 0 && m.stat.imported === 1;
    },
    { timeout: 60000 }
  ).catch(() => {});
  const c2 = await snap(page);
  console.log('  重试后：' + JSON.stringify(c2.stat));
  chk('重试只补那一条，已搬的跳过', c2.stat && c2.stat.imported === 1 && c2.stat.skipped === 5, JSON.stringify({ imported: c2.stat && c2.stat.imported, skipped: c2.stat && c2.stat.skipped }));
  chk('云上补齐 6 条', c2.count === 6, 'count=' + c2.count);
  chk('补上后横幅收起', !c2.banner, c2.bannerText);

  /* ============ D. 旧库版本不是 1 ============ */
  console.log('\nD. 旧库版本不是 1（版本号不能写死）');
  await page.goto(NEUTRAL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    await new Promise((res) => {
      const r = indexedDB.deleteDatabase('tradescope');
      r.onsuccess = r.onerror = r.onblocked = () => res();
      setTimeout(res, 1500);
    });
  });
  await seed(page, {
    version: 7,
    records: [
      {
        id: 'rec_v7',
        createdAt: '2026-10-04T00:00:00.000Z',
        updatedAt: '2026-10-04T00:00:00.000Z',
        product: { name: '旧版·第七版库', category: 'home', imageIds: [] },
        targetMarkets: ['DE'],
        status: 'analyzed'
      }
    ],
    images: []
  });
  const ver = await page.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('tradescope');
        r.onsuccess = () => {
          const v = r.result.version;
          r.result.close();
          res(v);
        };
      })
  );
  chk('旧库确实是 7 版', ver === 7, 'version=' + ver);
  await page.goto(APP, { waitUntil: 'networkidle2', timeout: 60000 });
  await waitMig(page);
  const d = await snap(page);
  chk('7 版旧库照样能读出来并迁移', d.stat && d.stat.imported === 1 && d.stat.failed === 0, JSON.stringify(d.stat && { imported: d.stat.imported, failed: d.stat.failed }));
  chk('v7 的记录到了云端', d.count === 7, 'count=' + d.count);

  /* ============ E. 没有任何旧数据 ============ */
  console.log('\nE. 本机没有旧数据：不报错、不折腾');
  await page.evaluate(() => {
    Object.keys(localStorage)
      .filter((k) => k.indexOf('ts.migrated') === 0)
      .forEach((k) => localStorage.removeItem(k));
  });
  await clearLegacy(page);
  await page.reload({ waitUntil: 'networkidle2' });
  await waitMig(page);
  const e = await snap(page);
  chk('空本机：统计为 0 条', e.stat && e.stat.total === 0, JSON.stringify(e.stat));
  chk('空本机：横幅不出现', !e.banner);
  chk('空本机：记录数不受影响', e.count === 7, 'count=' + e.count);
  chk('全程零 JS 报错', errs.length === 0, [...new Set(errs)].slice(0, 2).join(' | '));

  /* ============ 清场 ============ */
  const w2 = await wipe(page);
  await clearLegacy(page);
  console.log('\n清场：删 ' + w2.rows + ' 条记录 / ' + w2.files + ' 个文件');

  console.log('\n' + (fail ? 'FAIL ' + fail + ' / 共 ' + (pass + fail) : '全过 ' + pass + ' 项'));
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('崩：' + e.message);
  process.exit(1);
});

/* 导出 PDF：真的生成文件了吗
 *
 * 这套不看「按钮点了有没有反应」，而是把生成出来的字节捞出来，
 * 逐字节校验 PDF 结构：头、尾、对象表、每页的 xref 偏移是否自洽。
 * xref 偏移错一个字节，阅读器就报「文件已损坏」——这是最容易写错、
 * 又最不容易被肉眼发现的地方，所以单独测。
 *
 * 另外把文件存到磁盘，供人工打开核对版面。
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/pdf-out';

let pass = 0, fail = 0;
const bad = [];
function chk(n, ok, ex) {
  if (ok) { pass++; console.log('  ✓ ' + n + (ex ? ' — ' + ex : '')); }
  else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); }
}

/* ---------- PDF 结构校验 ---------- */
function latin1(buf) { return buf.toString('latin1'); }

function checkPdf(buf) {
  const s = latin1(buf);
  const r = { size: buf.length };

  r.header = s.startsWith('%PDF-1.4');
  r.eof = s.trimEnd().endsWith('%%EOF');

  const startxrefAt = s.lastIndexOf('startxref');
  r.hasStartxref = startxrefAt > 0;
  if (r.hasStartxref) {
    const m = s.slice(startxrefAt).match(/startxref\s+(\d+)/);
    r.xrefOffset = m ? +m[1] : -1;
    r.xrefPointsAtXref = r.xrefOffset >= 0 && s.slice(r.xrefOffset, r.xrefOffset + 4) === 'xref';
  }

  /* 页数：/Type /Pages 那一条里的 /Count */
  const cm = s.match(/\/Type \/Pages[^]*?\/Count (\d+)/) || s.match(/\/Count (\d+)[^]*?\/Type \/Pages/);
  r.count = cm ? +cm[1] : -1;
  const kids = s.match(/\/Kids \[([^\]]*)\]/);
  r.kids = kids ? (kids[1].match(/\d+ 0 R/g) || []).length : -1;
  r.countMatchesKids = r.count > 0 && r.count === r.kids;

  /* xref 表逐条验证：每行 20 字节，偏移处必须真的是「N 0 obj」 */
  const xi = s.indexOf('xref\n0 ');
  r.xref = { rows: 0, good: 0, badRows: [] };
  if (xi >= 0) {
    const head = s.slice(xi).match(/^xref\n0 (\d+)\n/);
    const total = head ? +head[1] : 0;
    let p = xi + head[0].length;
    for (let i = 0; i < total; i++) {
      const row = s.slice(p, p + 20);
      if (row.length < 20) { r.xref.badRows.push(i + ':短行'); break; }
      if (row[10] !== ' ' || row[16] !== ' ') { r.xref.badRows.push(i + ':格式'); p += 20; continue; }
      const off = parseInt(row.slice(0, 10), 10);
      const typ = row[17];
      r.xref.rows++;
      if (i === 0) { r.xref.good++; p += 20; continue; }
      if (typ !== 'n') { r.xref.badRows.push(i + ':类型' + typ); p += 20; continue; }
      const at = s.slice(off, off + 24);
      const want = i + ' 0 obj';
      if (at.startsWith(want)) r.xref.good++;
      else r.xref.badRows.push(i + '@' + off + '=' + JSON.stringify(at.slice(0, 14)));
      p += 20;
    }
  }
  r.xrefIntact = r.xref.rows > 0 && r.xref.badRows.length === 0 && r.xref.good === r.xref.rows;

  /* 每张图都必须是完整 JPEG（FFD8 开头、FFD9 结尾） */
  r.images = [];
  let from = 0;
  for (;;) {
    const at = s.indexOf('/DCTDecode', from);
    if (at < 0) break;
    const st = s.indexOf('stream\n', at);
    const lenM = s.slice(at, st).match(/\/Length (\d+)/);
    if (st < 0 || !lenM) { r.images.push({ ok: false }); break; }
    const len = +lenM[1];
    const b = st + 7;
    const head = buf.slice(b, b + 2);
    const tail = buf.slice(b + len - 2, b + len);
    r.images.push({
      ok: head[0] === 0xff && head[1] === 0xd8 && tail[0] === 0xff && tail[1] === 0xd9,
      bytes: len,
    });
    from = st + 7;
  }
  r.imagesOk = r.images.length > 0 && r.images.every((x) => x.ok);
  r.pageCount = r.images.length;

  return r;
}

/* ---------- 页面环境 ---------- */
async function boot(browser, vp) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 200)); });
  await page.setViewport(vp);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
      req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    } else req.continue();
  });
  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await page.waitForFunction(() => {
    const g = document.getElementById('authGate');
    return g && g.hidden === true;
  }, { timeout: 25000 });
  page._errs = errs;
  return page;
}

async function toReport(page) {
  const input = await page.$('input[type=file]');
  await input.uploadFile('D:/workbuddy/2026-11-24-12-29-42/tstest/pixel.png');
  await page.waitForFunction(() => document.querySelectorAll('#thumbs .thumb').length === 1, { timeout: 20000 });
  await page.click('#btnDemo');
  await new Promise((r) => setTimeout(r, 400));
  await page.evaluate(() => { document.querySelector('[data-mk="DE"]').click(); });
  await page.click('#btnToStep2');
  await new Promise((r) => setTimeout(r, 300));
  await page.click('#btnRun');
  await page.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 30000 });
  await new Promise((r) => setTimeout(r, 1500));
}

/* 把 blob 分块搬出来，避免一次 evaluate 传几 MB 字符串把通道压住 */
async function drainBlob(page) {
  const total = await page.evaluate(() => (window.__pdfBlob ? window.__pdfBlob.size : 0));
  const STEP = 512 * 1024;
  const bufs = [];
  for (let off = 0; off < total; off += STEP) {
    const b64 = await page.evaluate(async (o, n) => {
      const u = new Uint8Array(await window.__pdfBlob.slice(o, o + n).arrayBuffer());
      let s = '';
      const C = 0x8000;
      for (let i = 0; i < u.length; i += C) {
        s += String.fromCharCode.apply(null, u.subarray(i, i + C));
      }
      return btoa(s);
    }, off, Math.min(STEP, total - off));
    bufs.push(Buffer.from(b64, 'base64'));
  }
  return Buffer.concat(bufs);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 600000,
  });

  /* ============ 一、端到端：点按钮 → 拿到真实 PDF ============ */
  console.log('\n== 一、真实报告 → 生成 PDF =================================');
  let pdf = null;
  {
    const page = await boot(browser, { width: 1440, height: 950 });
    await toReport(page);

    /* 拦住下载入口，把 blob 留下；同时不让浏览器真去写磁盘 */
    await page.evaluate(() => {
      window.__pdfBlob = null;
      const orig = URL.createObjectURL.bind(URL);
      URL.createObjectURL = function (b) {
        if (b && b.type === 'application/pdf') window.__pdfBlob = b;
        return orig(b);
      };
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.download && window.__pdfBlob) { window.__pdfDownloaded = this.download; return; }
        return click.apply(this, arguments);
      };
    });

    chk('导出模块已挂到 TS.pdf', await page.evaluate(() => !!(window.TS && TS.pdf && TS.pdf.run)));

    const t0 = Date.now();
    await page.evaluate(() => { TS.pdf.run(); });

    const ok = await page.waitForFunction(() => window.__pdfBlob !== null, { timeout: 120000 })
      .then(() => true).catch(() => false);
    const took = Date.now() - t0;
    chk('生成了 application/pdf', ok, ok ? took + 'ms' : '超时');
    chk('进度层已撤掉', await page.evaluate(() => !document.querySelector('.pdf-busy')));
    chk('舞台已清理，没在 DOM 里留垃圾', await page.evaluate(() => !document.getElementById('pdfWin')));

    const name = await page.evaluate(() => window.__pdfDownloaded || '');
    chk('文件名是 .pdf 且带商品名', /\.pdf$/.test(name) && /预检报告/.test(name), name);

    pdf = await drainBlob(page);
    fs.writeFileSync(path.join(OUT, 'report.pdf'), pdf);
    console.log('    落盘 ' + path.join(OUT, 'report.pdf') + '  ' + Math.round(pdf.length / 1024) + ' KB');

    if (page._errs.length) console.log('    ⚠ 报错：' + page._errs.slice(0, 3).join(' | '));
    chk('页面零报错', page._errs.length === 0, page._errs.slice(0, 2).join(' | '));
    await page.close();
  }

  /* ============ 二、字节级结构校验 ============ */
  console.log('\n== 二、PDF 结构自洽 ========================================');
  if (!pdf || !pdf.length) {
    chk('有文件可校验', false, '上一步没拿到字节');
  } else {
    const r = checkPdf(pdf);
    chk('以 %PDF-1.4 开头', r.header);
    chk('以 %%EOF 结尾', r.eof);
    chk('startxref 指向真正的 xref 表', r.xrefPointsAtXref, '@' + r.xrefOffset);
    chk('/Count 与 /Kids 数量一致', r.countMatchesKids, 'count=' + r.count + ' kids=' + r.kids);
    chk('xref 每条偏移都指向对应对象头', r.xrefIntact,
      r.xref.badRows.length ? r.xref.badRows.slice(0, 3).join('; ') : r.xref.rows + ' 条全对');
    chk('每页的图都是完整 JPEG（FFD8…FFD9）', r.imagesOk,
      r.images.map((x) => x.bytes + 'B').join(' '));
    chk('页数 = /Count', r.pageCount === r.count, r.pageCount + ' / ' + r.count);
    console.log('    共 ' + r.count + ' 页，' + Math.round(pdf.length / 1024) + ' KB，平均每页 ' +
      Math.round(pdf.length / 1024 / Math.max(1, r.count)) + ' KB');
  }

  /* ============ 三、反向：故意写坏 xref，校验器必须能抓到 ============ */
  console.log('\n== 三、反向验证（校验器本身可信吗）========================');
  if (pdf && pdf.length) {
    const broken = Buffer.from(pdf);
    const s = latin1(broken);
    const xi = s.indexOf('xref\n0 ');
    /* 把第 3 条的偏移改错 3 个字节 */
    const rowAt = xi + s.slice(xi).match(/^xref\n0 \d+\n/)[0].length + 20 * 2;
    const orig = broken.slice(rowAt, rowAt + 10).toString();
    const n = parseInt(orig, 10);
    broken.write(String(n + 3).padStart(10, '0'), rowAt, 10);
    const rr = checkPdf(broken);
    chk('改坏一条 xref 偏移后校验器必须报错', rr.xrefIntact === false,
      rr.xref.badRows.slice(0, 2).join('; '));

    const noEof = Buffer.from(pdf.slice(0, pdf.length - 8));
    chk('截掉结尾后必须报错', checkPdf(noEof).eof === false);
  }

  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
  if (fail) { console.log('失败项：\n - ' + bad.join('\n - ')); process.exit(1); }
})();

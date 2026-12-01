/* 线上真实导出：不是本地服务，是部署后的那一份
 *
 * 拿线上的 app.html / js/pdf.js / vendor/modern-screenshot.js 真的生成一份 PDF，
 * 校验字节结构，落盘供人工打开。
 *
 * 说明：登录与外部分析调用用本地 mock 顶掉（否则要真发短信、真跑模型），
 * 但导出链路全程走的是线上那份代码和线上那些资源 —— 那才是要验的东西。
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const HOST = 'https://tradescope-ai.app.workbuddy.host';
const CODE = 'PF545XQTIW';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/pdf-out';

let pass = 0, fail = 0;
const bad = [];
function chk(n, ok, ex) {
  if (ok) { pass++; console.log('  ✓ ' + n + (ex ? ' — ' + ex : '')); }
  else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); }
}

function checkPdf(buf) {
  const s = buf.toString('latin1');
  const r = { size: buf.length };
  r.header = s.startsWith('%PDF-1.4');
  r.eof = s.trimEnd().endsWith('%%EOF');
  const m = s.match(/\/Type \/Pages[^]*?\/Count (\d+)/) || s.match(/\/Count (\d+)[^]*?\/Type \/Pages/);
  r.count = m ? +m[1] : -1;
  const xi = s.indexOf('xref\n0 ');
  r.xref = { rows: 0, good: 0, badRows: [] };
  if (xi >= 0) {
    const head = s.slice(xi).match(/^xref\n0 (\d+)\n/);
    const total = head ? +head[1] : 0;
    let p = xi + head[0].length;
    for (let i = 0; i < total; i++) {
      const row = s.slice(p, p + 20);
      if (row.length < 20) { r.xref.badRows.push(i + ':短行'); break; }
      const off = parseInt(row.slice(0, 10), 10);
      r.xref.rows++;
      if (i === 0) { r.xref.good++; p += 20; continue; }
      if (s.slice(off, off + 24).startsWith(i + ' 0 obj')) r.xref.good++;
      else r.xref.badRows.push(i + '@' + off);
      p += 20;
    }
  }
  r.xrefIntact = r.xref.rows > 0 && r.xref.badRows.length === 0 && r.xref.good === r.xref.rows;
  r.jpegCount = (s.match(/\/DCTDecode/g) || []).length;
  return r;
}

/* 期望的版本号从本地 config.js 读，不写死。
   写死的后果这次就撞上了：上一次发版后这个断言一直是红的，红久了的断言等于没有。 */
const LOCAL_BUILD = (function () {
  const src = fs.readFileSync(path.join(__dirname, '..', 'tradescope-ai', 'js', 'config.js'), 'utf8');
  const m = src.match(/ver:\s*'([^']+)'/);
  return m ? m[1] : '';
})();

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 600000
  });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 200)); });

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
  await page.setViewport({ width: 1440, height: 950 });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0) {
      req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    } else req.continue();
  });

  console.log('\n打开线上：' + HOST + '/app.html');
  await page.goto(HOST + '/app.html?sharecode=' + CODE, { waitUntil: 'networkidle2', timeout: 90000 });
  await page.waitForFunction(() => {
    const g = document.getElementById('authGate');
    return g && g.hidden === true;
  }, { timeout: 40000 });

  const liveVer = await page.evaluate(() => (window.TS_BUILD || {}).ver);
  chk('线上版本与本地 config.js 一致（' + LOCAL_BUILD + '）', liveVer === LOCAL_BUILD, '线上 ' + liveVer);
  chk('线上已挂载 TS.pdf', await page.evaluate(() => !!(window.TS && TS.pdf && TS.pdf.run)));
  /* v2：导出 Excel 与链接解析也要在线上真的存在——这两个是新增文件，
     增量部署时最容易漏传，而漏传的症状是"按钮点了没反应"，不报错。 */
  chk('线上已挂载 TS.xlsx（Excel 导出的字节层实现）',
    await page.evaluate(() => !!(window.TS && TS.xlsx && TS.xlsx.build)));
  chk('线上已挂载 TS.refparse（且 ready 仍为 false）',
    await page.evaluate(() => !!(window.TS && TS.refparse && TS.refparse.parse)) && 
    (await page.evaluate(() => TS.refparse.ready)) === false);

  /* 造一份报告 */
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

  const input = await page.$('input[type=file]');
  await input.uploadFile('D:/workbuddy/2026-11-24-12-29-42/tstest/pixel.png');
  await page.waitForFunction(() => document.querySelectorAll('#thumbs .thumb').length === 1, { timeout: 25000 });
  await page.click('#btnDemo');
  await new Promise((r) => setTimeout(r, 500));
  await page.evaluate(() => { document.querySelector('[data-mk="DE"]').click(); });
  await page.click('#btnToStep2');
  await new Promise((r) => setTimeout(r, 400));
  await page.click('#btnRun');
  await page.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 40000 });
  await new Promise((r) => setTimeout(r, 1800));
  chk('线上能跑出报告', true);

  const t0 = Date.now();
  await page.evaluate(() => { TS.pdf.run(); });
  const ok = await page.waitForFunction(() => window.__pdfBlob !== null, { timeout: 180000 })
    .then(() => true).catch(() => false);
  const took = Date.now() - t0;
  chk('线上生成了 PDF', ok, ok ? took + 'ms' : '超时');

  if (ok) {
    const total = await page.evaluate(() => window.__pdfBlob.size);
    const STEP = 512 * 1024;
    const bufs = [];
    for (let off = 0; off < total; off += STEP) {
      const b64 = await page.evaluate(async (o, n) => {
        const u = new Uint8Array(await window.__pdfBlob.slice(o, o + n).arrayBuffer());
        let s = '';
        for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
        return btoa(s);
      }, off, Math.min(STEP, total - off));
      bufs.push(Buffer.from(b64, 'base64'));
    }
    const buf = Buffer.concat(bufs);
    const file = path.join(OUT, 'live-report.pdf');
    fs.writeFileSync(file, buf);

    const r = checkPdf(buf);
    chk('以 %PDF-1.4 开头', r.header);
    chk('以 %%EOF 结尾', r.eof);
    chk('xref 每条偏移都指向对象头', r.xrefIntact,
      r.xref.badRows.length ? r.xref.badRows.slice(0, 3).join('; ') : r.xref.rows + ' 条全对');
    chk('图片数与页数一致', r.jpegCount === r.count, r.jpegCount + ' / ' + r.count);
    console.log('    ' + path.join(OUT, 'live-report.pdf') + '  ' +
      r.count + ' 页  ' + Math.round(buf.length / 1024) + ' KB  ' + took + 'ms');
    chk('文件名是 .pdf', /\.pdf$/.test(await page.evaluate(() => window.__pdfDownloaded || '')),
      await page.evaluate(() => window.__pdfDownloaded || ''));
  }

  chk('线上页面零报错', errs.length === 0, errs.slice(0, 3).join(' | '));
  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
  if (fail) { console.log('失败项：\n - ' + bad.join('\n - ')); process.exit(1); }
})();

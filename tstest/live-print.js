/* 线上打印版式核验（2026-11-28）
   为什么要单独一支：打印参数写在 xlsx 内部的 worksheet XML 里，页面上一眼看不出，
   本地断言只能用「我自己生成的 XML」自证。这支脚本从线上真点一次导出、把落到
   磁盘的那个文件解开看，验的是用户手里那份文件的打印行为。

   2026-11-28 之前的缺陷：六张表一律 A4 横向 + fitToWidth=1（压一页宽），
   合规清单 13 列自然宽 57.6cm 会被缩到 47%，11pt 中文变 5.2pt，纸上认不出。
   现在：宽表走 A3（paperSize=8），数据表每页重复表头（Print_Titles）。

   数值口径：Excel 1 字符宽 ≈ 7px @96dpi；可用宽 = 纸宽 - 左右各 0.4 英寸。
   断言阈值 8pt —— 低于这个字号中文印在纸上会糊成一团。 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const LIVE = 'https://tradescope-ai.app.workbuddy.host';
const CODE = 'PF545XQTIW';
const OUT = path.join(__dirname, 'xlsx-out');

let pass = 0;
const fails = [];
function chk(name, ok, detail) {
  if (ok) {
    pass++;
    console.log('  ✓ ' + name + (detail ? ' — ' + detail : ''));
  } else {
    fails.push(name + (detail ? ' — ' + detail : ''));
    console.log('  ✗ ' + name + (detail ? ' — ' + detail : ''));
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 从解开的 worksheet XML 里取列宽，算自然宽与打印后的字号 */
function naturalCm(xml) {
  const ws = (xml.match(/<col [^>]*width="[\d.]+"/g) || []).map(
    (m) => Number(m.match(/width="([\d.]+)"/)[1])
  );
  return ws.reduce((a, b) => a + b, 0) * 7 / 96 * 2.54;
}
const USE = { 8: 42.0 - 0.8 * 2.54, 9: 29.7 - 0.8 * 2.54 };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) {
    try { fs.unlinkSync(path.join(OUT, f)); } catch (e) {}
  }

  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    protocolTimeout: 180000
  });
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e.message || e)));
  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await page.setRequestInterception(true);
  page.on('request', (r) => r.continue().catch(() => {}));

  const client = await page.target().createCDPSession();
  await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: OUT });

  console.log('\n== 一、线上真点一次导出 ==');
  await page.goto(LIVE + '/app.html?demo=1&go=1&sharecode=' + CODE, {
    waitUntil: 'domcontentloaded',
    timeout: 60000
  });
  await page.waitForSelector('#reportSheet', { timeout: 90000 });
  await page.click('#btnExcel');

  let files = [];
  for (let i = 0; i < 60; i++) {
    files = fs.readdirSync(OUT).filter((f) => /\.xlsx$/i.test(f));
    if (files.length) break;
    await sleep(250);
  }
  chk('线上导出落到磁盘', files.length > 0, files[0] || '没下到');
  if (!files.length) {
    await browser.close();
    console.log('\n结果：' + pass + ' 通过，' + fails.length + ' 失败');
    process.exit(1);
  }

  const bytes = fs.readFileSync(path.join(OUT, files[0]));
  /* xlsx.js 自己写的 ZIP 是 store（不压缩），所以内部 XML 在字节里是明文，
     不需要解压就能取到。 */
  const z = bytes.toString('latin1');

  console.log('\n== 二、纸张按表宽选，不是一律 A4 ==');
  const a3 = (z.match(/paperSize="8"/g) || []).length;
  const a4 = (z.match(/paperSize="9"/g) || []).length;
  chk('三张宽表用 A3', a3 === 3, a3 + ' 张');
  chk('三张窄表仍用 A4', a4 === 3, a4 + ' 张');
  chk('六张表都是横向、只压一页宽、纵向不限页',
    (z.match(/orientation="landscape" fitToWidth="1" fitToHeight="0"/g) || []).length === 6,
    (z.match(/orientation="landscape"/g) || []).length + ' 处横向');
  chk('六张表全部横向居中', (z.match(/horizontalCentered="1"/g) || []).length === 6,
    (z.match(/horizontalCentered="1"/g) || []).length + ' 处');

  console.log('\n== 三、打印出来字够不够大 ==');
  /* 用 <worksheet xmlns 定位，避免把关系表里的 Target="worksheets/…" 也当成一张表 */
  const sheets = z.match(/<worksheet xmlns[\s\S]*?<\/worksheet>/g) || [];
  const names = ['概览', '合规清单', '市场适配', '本地化文案', '定价测算', '追问记录'];
  const dim = [];
  const seen = [];
  sheets.forEach((s, i) => {
    const paper = Number((s.match(/paperSize="(\d+)"/) || [])[1]);
    const cm = naturalCm(s);
    const pt = 11 * Math.min(1, (USE[paper] || USE[9]) / cm);
    seen.push(names[i] + ' ' + (paper === 8 ? 'A3' : 'A4') + ' ' + pt.toFixed(1) + 'pt');
    if (pt < 8) dim.push(names[i] + ' ' + pt.toFixed(1) + 'pt');
  });
  chk('六张表打印后字号都 ≥ 8pt', sheets.length === 6 && dim.length === 0,
    dim.length ? dim.join('、') : seen.join(' / '));

  console.log('\n== 四、跨页时每页都有表头 ==');
  chk('四张数据表设了 Print_Titles', (z.match(/_xlnm\.Print_Titles/g) || []).length === 4,
    (z.match(/_xlnm\.Print_Titles/g) || []).length + ' 条');
  /* 表名是中文，上面按 latin1 解码后已是乱码，所以只断结构不断字面：
     引号 + !$1:$1 都是 ASCII，能稳稳匹配。localSheetId 是 0 起，概览(0)/定价(4) 不该有。 */
  const titles = z.match(/_xlnm\.Print_Titles" localSheetId="(\d+)">'[^']+'!\$1:\$1</g) || [];
  chk('每条 Print_Titles 都把表名用单引号包住并指向 $1:$1', titles.length === 4,
    titles.length + ' 条，localSheetId=' + titles.map((t) => t.match(/localSheetId="(\d+)"/)[1]).join(','));
  chk('概览与定价测算没有设（它们本来就不跨页）',
    !/localSheetId="0"[^>]*>'[^']+'!\$1:\$1</.test(z) && titles.length === 4);
  chk('Print_Titles 排在 </sheets> 之后（顺序反了 Excel 报文件损坏）',
    z.indexOf('<definedNames>') > z.indexOf('</sheets>'),
    'sheets@' + z.indexOf('</sheets>') + ' definedNames@' + z.indexOf('<definedNames>'));

  console.log('\n== 五、没有回退成旧样式 ==');
  chk('字体不是 Calibri', !/Calibri/.test(z));
  chk('有合并单元格（标题/元信息/免责声明不被挤成竖条）', (z.match(/<mergeCell /g) || []).length >= 4,
    (z.match(/<mergeCell /g) || []).length + ' 处');
  chk('表头有整圈边框不是只画底线', /borderId="2"/.test(z));
  chk('页面零报错', errs.length === 0, errs.length ? errs[0] : '0 条');

  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fails.length + ' 失败');
  if (fails.length) {
    console.log('失败项：');
    fails.forEach((f) => console.log(' - ' + f));
    process.exit(1);
  }
})();

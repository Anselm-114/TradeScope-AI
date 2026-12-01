/* V2 · 需求 3（上）：PDF 分页不能把新加的东西切成半截
 *
 * v2 往报告里塞了三种会撑高度的块：每条的官方出处（.comp-ref）、
 * 调性说明（.lz-tone）、以及几处提示行。这些块都不高，但正好落在页底时，
 * 分页算法会怎么处理，只能拿真的舞台量。
 *
 * 这套测四件事：
 *   一、页数合理（不为一条尾巴单独开一页）
 *   二、每个断点都落在原子边界上——不存在"某个可见块被页底横切"
 *   三、出处块整块在同一页里（这是最容易出事的一种：URL 被切断，打印出来是残的）
 *   四、调性行不被拆开，且页底不留孤立标题
 */
const fs = require('fs');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK = fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js', 'utf8');
const APP = 'http://127.0.0.1:8123/app.html';

let pass = 0, fail = 0;
const bad = [];
function chk(n, ok, ex) {
  if (ok) { pass++; console.log('  ✓ ' + n + (ex ? ' — ' + ex : '')); }
  else { fail++; bad.push(n); console.log('  ✗ ' + n + (ex ? '  → ' + ex : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 240000
  });
  const p = await browser.newPage();
  const perrs = [];
  p.on('pageerror', (e) => perrs.push(String(e.message).slice(0, 160)));
  await p.evaluateOnNewDocument(() => {
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.register) {
        navigator.serviceWorker.register = () => Promise.resolve({ scope: '', active: null, waiting: null, unregister: () => Promise.resolve() });
      }
    } catch (e) {}
  });
  await p.setViewport({ width: 1440, height: 1000 });
  await p.setRequestInterception(true);
  p.on('request', (req) => {
    if (req.url().indexOf('workbuddy-cloud-sdk.js') >= 0) req.respond({ status: 200, contentType: 'text/javascript', body: MOCK });
    else req.continue();
  });
  await p.goto(APP, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.waitForFunction(() => document.getElementById('authGate') && document.getElementById('authGate').hidden === true, { timeout: 25000 });
  await sleep(400);

  console.log('\n== 一、先把报告做实（三个市场，内容够长才有分页可谈） ==');
  await p.click('#btnDemo');
  await sleep(250);
  await p.evaluate(() => {
    ['DE', 'US', 'BR'].forEach((c) => document.querySelector('[data-mk="' + c + '"]').click());
  });
  await p.click('#btnToStep2');
  await sleep(250);
  await p.click('#btnRun');
  await p.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  /* 等模型层把市场解读与文案补完，否则报告高度还在变，量出来的分页没有意义 */
  await p.waitForFunction(() => {
    const t = document.getElementById('reportRoot').textContent || '';
    return t.indexOf('正在') < 0 && t.length > 3000;
  }, { timeout: 90000 }).catch(() => {});
  await sleep(2500);

  const built = await p.evaluate(() => {
    const t = document.getElementById('reportRoot').textContent || '';
    return {
      len: t.length,
      refs: document.querySelectorAll('#reportRoot .comp-ref').length,
      tone: document.querySelectorAll('#reportRoot .lz-tone').length,
      h3: document.querySelectorAll('#reportRoot .report h3').length
    };
  });
  chk('报告有内容（>3000 字）', built.len > 3000, built.len + ' 字');
  chk('合规里带出处块', built.refs >= 3, built.refs + ' 块');
  chk('文案里有调性行', built.tone >= 1, built.tone + ' 行');
  chk('有多个章节标题（才可能出现孤立标题）', built.h3 >= 4, built.h3 + ' 个 h3');

  console.log('\n== 二、拿导出时同一个舞台量分页 ==');
  const layout = await p.evaluate(() => {
    const I = TS.pdf._internals;
    const reportEl = document.querySelector('#reportRoot .report');
    const b = I.buildStage(reportEl);
    const stage = b.stage;
    const totalH = Math.ceil(stage.getBoundingClientRect().height);
    const atoms = I.collectAtoms(stage);
    const pages = I.paginate(atoms, totalH);
    const base = stage.getBoundingClientRect().top;

    /* 每个可见块的绝对上下沿，用来判断"页底横切" */
    const blocks = Array.from(stage.querySelectorAll('.comp-ref, .lz-tone, .comp-item, .rp-card, .qa, .ask')).map((el) => {
      const r = el.getBoundingClientRect();
      return {
        cls: el.className,
        top: r.top - base,
        bottom: r.top - base + r.height,
        text: (el.textContent || '').slice(0, 24)
      };
    });

    const heights = pages.map((pg) => Math.round(pg[1] - pg[0]));
    b.win.parentNode.removeChild(b.win);
    return {
      PAGE_H: I.PAGE_H,
      PAGE_W: I.PAGE_W,
      totalH: totalH,
      pages: pages.length,
      heights: heights,
      atoms: atoms.length,
      blocks: blocks.slice(0, 400)
    };
  });
  chk('舞台宽度是 A4 内容宽 695px', layout.PAGE_W === 695, layout.PAGE_W + 'px');
  chk('页高 1009px（A4 减掉页边距）', layout.PAGE_H === 1009, layout.PAGE_H);
  /* 页数不能凭感觉给区间：三个市场、含模型解读与三语文案，本来就长。
     真正该守的是"不浪费纸"——页数不该显著超过 总高÷页高 的理论下限 +3。 */
  const floor = Math.ceil(layout.totalH / layout.PAGE_H);
  chk('页数不显著超过理论下限（不浪费纸）', layout.pages <= floor + 3, layout.pages + ' 页 / 理论 ' + floor + ' 页');
  chk('页数不少于理论下限（没漏内容）', layout.pages >= floor, layout.pages + ' 页 / 理论 ' + floor + ' 页');
  chk('原子数足够多（说明按块切而不是整页硬切）', layout.atoms >= 40, layout.atoms + ' 个原子');

  console.log('\n== 三、没有"很矮的尾页" ==');
  const body = layout.heights.slice(0, -1);
  const tail = layout.heights[layout.heights.length - 1];
  chk('每一页都接近满页（不浪费纸）', body.every((h) => h > layout.PAGE_H * 0.5), body.join('/'));
  chk('最后一页不是一条缝（>120px）', tail > 120, tail + 'px');

  console.log('\n== 四、页底不横切可见块 ==');
  /* 断点集合：每页的下沿（除最后一页） */
  const cuts = [];
  let acc = 0;
  layout.heights.forEach((h, i) => {
    acc += h;
    if (i < layout.heights.length - 1) cuts.push(acc);
  });
  const sliced = layout.blocks.filter((bl) => cuts.some((c) => bl.top < c - 2 && bl.bottom > c + 2));
  chk('没有任何块被页底切开', sliced.length === 0,
    sliced.slice(0, 3).map((x) => x.cls + '@' + Math.round(x.top)).join(' | ') || '0 处');

  const refs = layout.blocks.filter((b) => /comp-ref/.test(b.cls));
  const refSliced = refs.filter((bl) => cuts.some((c) => bl.top < c - 2 && bl.bottom > c + 2));
  chk('出处块尤其不能切（URL 断了打印出来是残的）', refSliced.length === 0,
    refSliced.length + ' 块被切 / 共 ' + refs.length + ' 块');

  const tones = layout.blocks.filter((b) => /lz-tone/.test(b.cls));
  const toneSliced = tones.filter((bl) => cuts.some((c) => bl.top < c - 2 && bl.bottom > c + 2));
  chk('调性行整行留在同一页', toneSliced.length === 0, toneSliced.length + ' 行被切 / 共 ' + tones.length + ' 行');

  console.log('\n== 五、页底不留孤立标题 ==');
  /* 精确定义：某一页上"最后一个原子"如果是标题，就是孤立标题。
     不能用"标题离断点小于 90px"来判——同一行的两栏兄弟原子会让标题看起来贴近页底，
     其实下面还有内容，那是正常排版。 */
  const orphanInfo = await p.evaluate((cuts) => {
    const I = TS.pdf._internals;
    const reportEl = document.querySelector('#reportRoot .report');
    const b = I.buildStage(reportEl);
    const stage = b.stage;
    const atoms = I.collectAtoms(stage);
    b.win.parentNode.removeChild(b.win);
    const out = [];
    cuts.forEach((c) => {
      const onPage = atoms.filter((a) => a.bottom <= c + 0.5);
      if (!onPage.length) return;
      const last = onPage[onPage.length - 1];
      const gap = c - last.bottom;
      /* 低于 24px 的空隙里再放不下正文，所以"最后一格是标题"才是真孤儿 */
      if (last.heading && gap < 120) out.push({ h: Math.round(last.h), gap: Math.round(gap) });
    });
    return { orphans: out, totalHeadings: atoms.filter((a) => a.heading).length };
  }, cuts);
  chk('页底没有标题孤零零挂着', orphanInfo.orphans.length === 0,
    orphanInfo.orphans.map((o) => 'gap ' + o.gap + 'px').join(',') || ('0 个 / 共 ' + orphanInfo.totalHeadings + ' 个标题原子'));

  console.log('\n== 六、手机宽度导出不会拿手机版式去装 A4 ==');
  await p.setViewport({ width: 390, height: 844 });
  await sleep(500);
  const narrow = await p.evaluate(() => {
    const I = TS.pdf._internals;
    const reportEl = document.querySelector('#reportRoot .report');
    const b = I.buildStage(reportEl);
    const stage = b.stage;
    /* print.css 里 .pdf-a4 作用域把版式压回桌面布局；量一下有没有漏掉 */
    const grid2 = Array.from(stage.querySelectorAll('.tldr, .score-grid, .mk-2col')).map((el) => {
      return window.getComputedStyle(el).gridTemplateColumns;
    });
    const w = stage.getBoundingClientRect().width;
    b.win.parentNode.removeChild(b.win);
    return { width: w, cols: grid2 };
  });
  chk('390px 视口下舞台仍是 695px', narrow.width === 695, narrow.width + 'px');
  chk('双栏区块在舞台上没有塌成单栏', narrow.cols.length === 0 || narrow.cols.some((c) => c.split(' ').length >= 2),
    narrow.cols.join(' | ') || '无多栏区块');

  chk('页面零报错', perrs.length === 0, perrs.slice(0, 2).join(' | '));

  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败  （' + layout.pages + ' 页 / 总高 ' + layout.totalH + 'px）');
  if (fail) { console.log('失败项：\n - ' + bad.join('\n - ')); process.exit(1); }
})();

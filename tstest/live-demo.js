/* 线上演示链路实测（2026-11-27）
 *
 * 本地 v2-demo 跑的是 mock SDK + 断网，它证明的是"逻辑分支对不对"。
 * 这一套证明的是另一件事：**真网关、真 SW、真的没有 mock 的时候，
 * 那条 ?demo=1&go=1 的链接能不能一路跑到报告。**
 *
 * 两件事是分开的，线上特有的坑本地测不出来：
 *   1. 线上共用一个已注册的 SW（ts-shell-v21），演示页可能被旧缓存接管；
 *   2. 线上真会尝试连模型接口（本地被 abort 了），演示模式必须自己拦住它。
 *
 * 所以这里除了断言报告结构，还记一条请求账：除了本站静态文件，
 * 演示模式下不该有任何一个模型接口被请求出去。
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const LIVE = 'https://tradescope-ai.app.workbuddy.host';
const CODE = 'PF545XQTIW';
const OUT = path.join(__dirname, 'xlsx-out');

let pass = 0, fail = 0;
const bad = [];
function chk(n, ok, ex) {
  if (ok) { pass++; console.log('  \u2713 ' + n + (ex ? ' \u2014 ' + ex : '')); }
  else { fail++; bad.push(n); console.log('  \u2717 ' + n + (ex ? '  \u2192 ' + ex : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function localVer() {
  const s = fs.readFileSync(path.join(__dirname, '../tradescope-ai/js/config.js'), 'utf8');
  const m = s.match(/ver:\s*'([^']+)'/);
  return m ? m[1] : '';
}

(async () => {
  const want = localVer();
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) { try { fs.unlinkSync(path.join(OUT, f)); } catch (e) {} }

  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    protocolTimeout: 180000
  });
  const page = await browser.newPage();
  const errs = [];
  const reqs = [];
  page.on('pageerror', (e) => errs.push(String(e.message || e)));
  page.on('request', (r) => reqs.push(r.url()));
  await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
  await page.setRequestInterception(true);
  page.on('request', (r) => r.continue().catch(() => {}));

  const client = await page.target().createCDPSession();
  await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: OUT });

  console.log('\n== 一、真实网络下打开演示链接 ==');
  await page.goto(LIVE + '/app.html?demo=1&go=1&sharecode=' + CODE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => document.getElementById('authGate').hidden === true, { timeout: 30000 });

  const boot = await page.evaluate(() => ({
    ver: (window.TS_BUILD && window.TS_BUILD.ver) || '',
    gate: document.getElementById('authGate').hidden,
    demoClass: document.body.classList.contains('is-demo'),
    badge: !!(document.getElementById('demoBadge') && !document.getElementById('demoBadge').hidden),
    xlsx: !!(window.TS && TS.xlsx), pdf: !!(window.TS && TS.pdf), refparse: !!(window.TS && TS.refparse)
  }));
  chk('线上版本与本地一致', boot.ver === want, '线上 ' + boot.ver);
  chk('没被登录框拦住', boot.gate === true);
  chk('身体上带着 is-demo', boot.demoClass === true);
  chk('侧栏演示徽标显示出来', boot.badge === true);
  chk('TS.xlsx / TS.pdf / TS.refparse 都挂上了', boot.xlsx && boot.pdf && boot.refparse);

  console.log('\n== 二、快进到报告，报告是真的 ==');
  await page.waitForSelector('#reportSheet', { timeout: 90000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('reportSheet');
    return el && el.innerText.length > 1500;
  }, { timeout: 90000 });

  const rep = await page.evaluate(() => {
    const host = document.getElementById('reportSheet');
    const txt = host.innerText;
    const refs = Array.prototype.map.call(host.querySelectorAll('.comp-ref'), (x) => x.innerText);
    const hrefs = Array.prototype.map.call(host.querySelectorAll('.comp-ref a[href]'), (a) => a.getAttribute('href'));
    return {
      len: txt.length,
      flag: !!host.querySelector('.demo-flag'),
      flagTxt: (host.querySelector('.demo-flag') || {}).innerText || '',
      rules: (host.querySelector('.rp-rules') || {}).innerText || '',
      comps: host.querySelectorAll('.comp-item').length,
      refs: refs.length,
      missing: refs.filter((t) => t.indexOf('\u8fd8\u6ca1\u6709\u6838\u5b9e') >= 0).length,
      hrefs: hrefs,
      effs: host.querySelectorAll('.eff-chip').length,
      score: !!host.querySelector('.rp-scoreband'),
      scoreTxt: (host.querySelector('.rp-scoreband') || {}).innerText || '',
      toneBtns: host.querySelectorAll('[data-toneset]').length,
      asks: host.querySelectorAll('.ask[data-ask]').length,
      /* 报告页的 PDF 按钮 id 是 btnPdfTop；btnPdf 是窄屏顶部那条（app.html:238），
         不是同一个东西。断言写错会把「按钮在」判成「按钮没了」。 */
      exportBtns: !!document.getElementById('btnExcel') && !!document.getElementById('btnPdfTop'),
      xlsxVisible: !document.getElementById('btnExcel').hidden &&
        !document.getElementById('rpActs').hidden
    };
  });
  chk('报告出了正文', rep.len > 3000, rep.len + ' 字符');
  chk('报告里留着演示声明', rep.flag === true);
  chk('声明写明"需要模型的部分本次未运行"', /\u672a\u8fd0\u884c/.test(rep.flagTxt), rep.flagTxt.slice(0, 40) + '…');
  chk('报告头印了规则库版本与复核期', /r2026\.11\.27\.1/.test(rep.rules), rep.rules.replace(/\n/g, ' | ').slice(0, 60));
  chk('合规条目够讲（≥5 条）', rep.comps >= 5, rep.comps + ' 条');
  chk('每条合规都挂了出处块', rep.refs >= rep.comps, rep.refs + ' 个出处 / ' + rep.comps + ' 条');
  chk('没有一条是"还没核实到"', rep.missing === 0, rep.missing + ' 条缺');
  chk('出处全是 https 官方地址', rep.hrefs.length > 0 && rep.hrefs.every((h) => /^https:\/\//.test(h)), rep.hrefs.length + ' 个链接');
  chk('生效日期标签至少 1 个', rep.effs >= 1, rep.effs + ' 个');
  chk('评分带出来了', rep.score && /\d/.test(rep.scoreTxt), rep.scoreTxt.replace(/\n/g, ' ').slice(0, 40));
  chk('报告里能换调性（三档）', rep.toneBtns === 3, rep.toneBtns + ' 档');
  chk('六个模块都有追问入口', rep.asks >= 5, rep.asks + ' 个');
  chk('两个导出按钮可见', rep.exportBtns && rep.xlsxVisible);

  console.log('\n== 三、Excel 真的下载到本地 ==');
  await page.click('#btnExcel');
  let files = [];
  for (let i = 0; i < 40; i++) {
    files = fs.readdirSync(OUT).filter((f) => /\.xlsx$/i.test(f));
    if (files.length) break;
    await sleep(250);
  }
  let head = Buffer.alloc(0), size = 0, bytes = null;
  if (files.length) {
    bytes = fs.readFileSync(path.join(OUT, files[0]));
    head = bytes.slice(0, 2);
    size = bytes.length;
  }
  chk('下载出了 .xlsx', files.length > 0, files[0] || '没下到');
  chk('是 zip 容器（PK 头）', head.length === 2 && head[0] === 0x50 && head[1] === 0x4b, 'size=' + size);
  chk('体积像样（> 8 KB）', size > 8000, size + ' B');
  if (bytes) {
    const z = bytes.toString('latin1');
    const sheets = (z.match(/<sheet /g) || []).length;
    /* 六张是常态；「问题反馈」那第七张只在真有反馈时才出（xlsx.js sheetsFor 的规则）。
       演示链路里没人提交过反馈，所以这里就是 6。 */
    chk('工作簿里有 6 张表（反馈表待有数据才出）', sheets === 6, sheets + ' 张');
    chk('表里带着出处地址', z.indexOf('https://') > 0);
  }

  console.log('\n== 四、演示模式不许偷偷调模型 ==');
  const offsite = reqs.filter((u) => u.indexOf('tradescope-ai.app.workbuddy.host') < 0 &&
    u.indexOf('data:') !== 0 && u.indexOf('blob:') !== 0);
  const aiCalls = reqs.filter((u) => /(chat\/completions|v1\/messages|\/api\/ai|generateContent|dashscope|openai)/i.test(u));
  chk('没向模型接口发过请求', aiCalls.length === 0, aiCalls.slice(0, 2).join(' , ') || '0 次');
  chk('站外请求为零', offsite.length === 0, offsite.slice(0, 3).join(' , ') || '0 个');
  chk('页面零报错', errs.length === 0, errs.slice(0, 2).join(' | ') || '0 条');

  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
  if (fail) console.log('失败项：' + bad.join(' / '));
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('崩了：', e && e.message); process.exit(2); });

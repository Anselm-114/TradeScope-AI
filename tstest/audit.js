/* 第一轮：真页面审计（不 mock）。查 JS 报错、资源 404、布局溢出、可访问性基础项 */
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';

const report = [];
function add(section, ok, detail) {
  report.push({ section, ok, detail });
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });

  async function auditPage(file, label, viewport) {
    const page = await browser.newPage();
    await page.setViewport(viewport);
    const errors = [];
    const failed = [];
    const bad = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200));
    });
    page.on('pageerror', (e) => errors.push('pageerror: ' + String(e.message).slice(0, 200)));
    page.on('requestfailed', (r) => failed.push(r.url() + ' :: ' + (r.failure() || {}).errorText));
    page.on('response', (r) => {
      if (r.status() >= 400) bad.push(r.status() + ' ' + r.url());
    });

    await page.goto(BASE + '/' + file, { waitUntil: 'networkidle2', timeout: 45000 }).catch((e) => {
      errors.push('goto: ' + e.message);
    });
    await new Promise((r) => setTimeout(r, 2500));

    // 布局溢出
    const overflow = await page.evaluate(() => {
      const de = document.documentElement;
      const out = { scrollW: de.scrollWidth, clientW: de.clientWidth, offenders: [] };
      if (de.scrollWidth > de.clientWidth + 1) {
        document.querySelectorAll('*').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.right > de.clientWidth + 2 && out.offenders.length < 8) {
            out.offenders.push(el.tagName + '.' + (el.className || '').toString().slice(0, 30) + ' right=' + Math.round(r.right));
          }
        });
      }
      return out;
    });

    // 重复 id
    const dupIds = await page.evaluate(() => {
      const seen = {};
      const dup = [];
      document.querySelectorAll('[id]').forEach((el) => {
        if (seen[el.id]) dup.push(el.id);
        seen[el.id] = 1;
      });
      return [...new Set(dup)];
    });

    // 图片 alt
    const noAlt = await page.evaluate(() =>
      Array.from(document.querySelectorAll('img')).filter((i) => i.alt === null || i.alt === undefined).length
    );

    // 可点击元素的可访问名（空按钮）
    const namelessBtns = await page.evaluate(() =>
      Array.from(document.querySelectorAll('button')).filter((b) => {
        const t = (b.textContent || '').trim();
        const al = b.getAttribute('aria-label') || b.getAttribute('title');
        return !t && !al;
      }).length
    );

    // 登录闸门是否出现（未登录应出现）
    const gate = await page.evaluate(() => {
      const g = document.getElementById('authGate');
      if (!g) return 'no-gate';
      return g.hidden ? 'hidden' : 'visible';
    });

    add(label, errors.length === 0, 'JS 错误 ' + errors.length + (errors.length ? ' → ' + errors.slice(0, 4).join(' | ') : ''));
    add(label, failed.length === 0, '请求失败 ' + failed.length + (failed.length ? ' → ' + failed.slice(0, 3).join(' | ') : ''));
    add(label, bad.filter((x) => !/40[01]/.test(x)).length === 0, 'HTTP>=400 ' + JSON.stringify(bad.slice(0, 4)));
    add(label, overflow.scrollW <= overflow.clientW + 1, `横向溢出 ${overflow.scrollW} vs ${overflow.clientW} ${JSON.stringify(overflow.offenders)}`);
    add(label, dupIds.length === 0, '重复 id ' + JSON.stringify(dupIds));
    add(label, noAlt === 0, 'img 缺 alt ' + noAlt);
    add(label, namelessBtns === 0, '无名称按钮 ' + namelessBtns);
    add(label, '登录闸门状态: ' + gate, true);

    await page.close();
    return { errors, failed, bad };
  }

  await auditPage('index.html', '首页/桌面', { width: 1440, height: 900 });
  await auditPage('index.html', '首页/手机', { width: 375, height: 812, isMobile: true });
  await auditPage('app.html', '工作台/桌面', { width: 1440, height: 900 });
  await auditPage('app.html', '工作台/手机', { width: 375, height: 812, isMobile: true });
  await auditPage('app.html', '工作台/平板', { width: 820, height: 1180 });

  await browser.close();

  let fail = 0;
  report.forEach((r) => {
    if (!r.ok) fail++;
    console.log((r.ok ? '  OK  ' : ' FAIL ') + '[' + r.section + '] ' + r.detail);
  });
  console.log('\n结果：' + (report.length - fail) + ' / ' + report.length + ' 通过');
  process.exit(fail ? 1 : 0);
})();

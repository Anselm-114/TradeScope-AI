/* 开屏退场时序：必须等「内容就绪」，不能和网络赛跑。
 *
 * 用户原话：「桌面打开有时候一闪一闪的，有时候就不会。」
 * 「有时候」= 赛跑。开屏原来固定 1.1s 自动退场，而工作台要等 TS.cloud.boot()
 * （token 需要刷新的那几次真的走网络）。boot 慢的那一次，开屏退完页面还是空的，
 * 几百毫秒后内容才长出来 —— 那一跳就是「闪」。
 *
 * 本文件验证三件事：
 *   1. 正常打开：开屏消失之前，登录卡片/工作台已经可见（不出现空白期）
 *   2. boot() 永不返回（把 leaveSplash 屏蔽掉）：开屏一直盖着，直到 3.4s 兜底
 *   3. 兜底必须真的生效——宁可多等，也不能永久盖住页面
 */
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = process.argv[2] || 'http://127.0.0.1:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const chk = (name, ok, detail) => {
  if (ok) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
};

/* 在页面内用 requestAnimationFrame 逐帧采样。
   早先是外部每 100ms 轮询一次——0.3s 的淡出只够采到一两个点，
   「是否渐变」这条断言就会随机红绿。采样频率低于被测现象的持续时间，
   测的其实是运气，不是代码。 */
async function trace(page, ms) {
  await page.evaluate((dur) => {
    window.__tr = [];
    const t0 = performance.now();
    const tick = () => {
      const sp = document.getElementById('splash');
      const g = document.getElementById('authGate');
      const work = document.querySelector('.shell');
      const cs = sp ? getComputedStyle(sp) : null;
      const wcs = work ? getComputedStyle(work) : null;
      window.__tr.push({
        t: Math.round(performance.now()),
        op: cs ? Number(cs.opacity) : null,
        vis: cs ? cs.visibility : null,
        gate: g ? g.hidden === false : null,
        workVisible: wcs ? wcs.display !== 'none' && wcs.visibility !== 'hidden' : null,
        bodyGated: document.body.classList.contains('gated')
      });
      if (performance.now() - t0 < dur) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, ms);
  await sleep(ms + 400);
  return page.evaluate(() => window.__tr || []);
}

async function open(browser, pageFile, opts = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 860 });
  await page.setCacheEnabled(false);
  if (opts.blockLeave) {
    /* 模拟「boot() 永远不返回」：pwa.js 想挂 leaveSplash 进来时直接丢掉，
       app.js 轮询 40 次（约 400ms）后放弃 —— 剩下的就只有 3.4s 兜底。 */
    await page.evaluateOnNewDocument(() => {
      let stored = null;
      Object.defineProperty(window, 'TS_LEAVE_SPLASH', {
        configurable: true,
        get() { return stored; },
        set(v) { window.__leaveBlocked = (window.__leaveBlocked || 0) + 1; }
      });
    });
  }
  await page.goto(BASE + '/' + pageFile + '?sharecode=PF545XQTIW', { waitUntil: 'domcontentloaded', timeout: 30000 });
  return page;
}

const goneAt = (arr) => {
  const hit = arr.find((r) => r.vis === 'hidden' || r.op === 0);
  return hit ? hit.t : null;
};
const firstOpaque = (arr) => {
  const hit = arr.find((r) => r.op >= 0.99);
  return hit ? hit.t : null;
};
/* 内容就绪的最早时刻：登录卡片显示，或工作台可见 */
const contentAt = (arr) => {
  const hit = arr.find((r) => r.gate === true || r.workVisible === true);
  return hit ? hit.t : null;
};

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    args: ['--no-sandbox', '--disable-gpu'], protocolTimeout: 120000
  });

  /* ---------- 1. 工作台正常打开 ---------- */
  console.log('\n【工作台 app.html · 正常】');
  {
    const p = await open(browser, 'app.html');
    const tr = await trace(p, 3000);
    const g = goneAt(tr), c = contentAt(tr), o = firstOpaque(tr);
    console.log('    不透明@' + o + 'ms  内容@' + c + 'ms  消失@' + g + 'ms');
    chk('开屏真的出现过（满不透明）', o !== null && o < 1200, String(o));
    chk('开屏在 2.5s 内退完', g !== null && g <= 2500, String(g));
    chk('开屏消失前内容已就位（没有空白期）', c !== null && g !== null && c <= g,
      '内容@' + c + ' 开屏@' + g);
    chk('没有出现「先空后满」的中间态',
      !tr.some((r) => r.op === 0 && r.gate === false && r.workVisible === false && r.bodyGated === false),
      '存在一帧：开屏已透明、闸门未显示、工作台不可见');
    await p.close();
  }

  /* ---------- 2. 工作台 · boot() 永不返回 ---------- */
  console.log('\n【工作台 app.html · boot() 永不返回（兜底）】');
  {
    const p = await open(browser, 'app.html', { blockLeave: true });
    const tr = await trace(p, 4200);
    const g = goneAt(tr);
    const at1500 = tr.filter((r) => r.t <= 1500).pop();
    console.log('    1.5s 时不透明度=' + (at1500 ? at1500.op : '?') + '  消失@' + g + 'ms');
    chk('1.2s 之前不会自己退（不再和网络赛跑）', at1500 && at1500.op >= 0.99, at1500 ? String(at1500.op) : '?');
    /* 兜底是「pwa.js 执行后 3.4s」触发 .leaving，退场本身还要 0.42+0.30=0.72s。
       所以完全消失的时刻 = pwa.js 执行时刻 + 4.1s。线上首次加载 pwa.js 本身就晚了
       三四百毫秒，整条会到 4.5s 左右。这里验的是「一定会退」，不是「退得多快」，
       上限给到 5.5s 是为了不把网络抖动测成失败。 */
    chk('兜底生效：5.5s 内一定退完（不会永久盖住页面）', g !== null && g <= 5500, String(g));
    await p.close();
  }

  /* ---------- 3. 落地页不该等任何人 ---------- */
  console.log('\n【落地页 index.html · 静态内容】');
  {
    const p = await open(browser, 'index.html');
    const tr = await trace(p, 2600);
    const g = goneAt(tr);
    console.log('    序列 op：' + tr.slice(0, 24).map((r) => r.t + ':' + r.op).join(' '));
    console.log('    data-left=' + (await p.evaluate(() => {
      const s = document.getElementById('splash');
      return s ? (s.getAttribute('data-left') || '(空)') : '(无元素)';
    })) + '  消失@' + g + 'ms');
    chk('2.2s 内退完（不等网络）', g !== null && g <= 2200, String(g));
    /* 开屏不能一闪就没：至少要让用户看见方块落定。1.0s 是下限，低于它就是「闪一下」。 */
    chk('开屏至少显示 1.0s（低于这个就是一闪而过）', g === null || g >= 1000, String(g));
    /* 退场必须是渐变。抓过的 bug：.leaving 复用同一个 animation-name，
       浏览器按「同一个动画继续跑」处理、不重置时间轴，结果整层一帧内硬切——
       那一帧硬切本身就是一次闪。硬切时采样拿不到中间值。 */
    const mids = tr.filter((r) => typeof r.op === 'number' && r.op > 0.05 && r.op < 0.95);
    chk('退场是渐变不是硬切（采到中间透明度）', mids.length >= 2,
      '中间帧数=' + mids.length + ' ' + JSON.stringify(mids.map((r) => r.t + ':' + r.op.toFixed(2))));
    await p.close();
  }

  /* ---------- 4. 结构：兜底与触发都在 ---------- */
  console.log('\n【样式结构】');
  {
    const p = await open(browser, 'index.html');
    const css = await p.evaluate(() => {
      const found = { leavingRule: false, baseDelay: null, hasMarkOut: false };
      for (const sheet of Array.from(document.styleSheets)) {
        let rules = [];
        try { rules = Array.from(sheet.cssRules || []); } catch (e) { continue; }
        for (const r of rules) {
          if (r.selectorText === '.splash.leaving') {
            found.leavingRule = true;
            const m = /(\d*\.?\d+)s/.exec(r.style.animation || '');
            found.leavingDelay = m ? parseFloat(m[1]) : null;
          }
          if (r.selectorText === '.splash') {
            const d = parseFloat(r.style.animationDelay);
            if (!isNaN(d)) found.baseDelay = d;
          }
          if (r.type === CSSRule.KEYFRAMES_RULE && r.name === 'markOut') found.hasMarkOut = true;
        }
      }
      return found;
    });
    chk('存在 .splash.leaving（退场由 JS 触发）', css.leavingRule === true);
    chk('基础动画的兜底延迟 ≥ 3s', css.baseDelay !== null && css.baseDelay >= 3, String(css.baseDelay));
    chk('存在 markOut 关键帧（方块单独化开）', css.hasMarkOut === true);
    await p.close();
  }

  await browser.close();
  console.log('\n结果：' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})();

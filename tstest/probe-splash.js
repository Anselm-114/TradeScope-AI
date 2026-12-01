/* 开屏节奏探针：把动画定格在指定秒数截图，看每一帧到底长什么样。
 * 每次定格都新开一个浏览器进程：复用同一个实例连开多个 context 时，
 * 中途会出现 Target.createBrowserContext 会话失效，跑到第 6 张必崩。 */
const puppeteer = require('puppeteer-core');
const OUT = 'D:/workbuddy/2026-11-24-12-29-42/tstest/preview';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const launch = () => puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });

(async () => {
  // 1) 定格截图
  for (const t of [0.1, 0.3, 0.46, 0.62, 0.78, 0.92, 1.08, 1.18]) {
    const b = await launch();
    const p = await b.newPage();
    await p.setViewport({ width: 900, height: 620, deviceScaleFactor: 2 });
    await p.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
    /* 定格用 Web Animations API，不要用「paused + 负 delay」：
       改 delay 会把 .splash 自己的 0.77s 延迟一起搬走，整层在 0.5s 就淡完了，
       量到的是探针造出来的假象。currentTime 是「相对动画起点的绝对时刻」，
       包含 delay，三条动画会原样停在文档时间 t 那一帧。 */
    await p.evaluate((tt) => {
      const ms = tt * 1000;
      document.getAnimations().forEach((a) => {
        try {
          a.pause();
          a.currentTime = ms;
        } catch (e) {}
      });
    }, t);
    await sleep(250);
    const st = await p.evaluate(() => {
      const el = document.getElementById('splash');
      const mk = el.querySelector('.splash-mark');
      const cs = getComputedStyle(el);
      const cm = getComputedStyle(mk);
      return { layerOp: cs.opacity, vis: cs.visibility, markOp: cm.opacity, scale: /matrix\(([\d.]+)/.exec(cm.transform)[1] };
    });
    console.log(t.toFixed(2) + 's  layer=' + st.layerOp + '  vis=' + st.vis + '  mark=' + st.markOp + '  scale=' + st.scale);
    await p.screenshot({ path: OUT + '/sp-' + String(t).replace('.', '_') + '.png' });
    await b.close();
  }

  // 2) 真实运行：按真实时间采样，确认停留窗口与消失时刻
  const b2 = await launch();
  const p2 = await b2.newPage();
  await p2.setViewport({ width: 900, height: 620 });
  await p2.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
  const t0 = Date.now();
  console.log('\n真实时间采样：');
  for (let i = 0; i < 16; i++) {
    const s = await p2.evaluate(() => {
      const el = document.getElementById('splash');
      if (!el) return null;
      const cs = getComputedStyle(el);
      const cm = getComputedStyle(el.querySelector('.splash-mark'));
      return { op: +cs.opacity, mop: +cm.opacity, vis: cs.visibility };
    });
    console.log(
      '  ' + String(Date.now() - t0).padStart(4) + 'ms  layer=' + (s ? s.op : '?') + '  mark=' + (s ? s.mop : '?') + '  ' + (s ? s.vis : '')
    );
    await sleep(80);
  }
  await b2.close();
})();

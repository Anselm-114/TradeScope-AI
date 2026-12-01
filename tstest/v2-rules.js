/* V2.1 · 权威性与更新机制
 *
 * 这套盯两件事：
 *   一、可追溯：版本号有单一来源、每条条目有核验日、有日期的必须能对回它的依据（cite）
 *   二、会过期：旧版报告 / 没记版本的报告 / 整库过复审期，三种情况都要自己说出来
 *
 * 最要紧的是"反向"那几条：把数据喂脏，校验器必须报错。
 * 不做反向，前几条只是"恰好今天是好的"。
 */
const fs = require('fs');
const path = require('path');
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

/* ---------- 数据层 ---------- */
global.window = { TS: {} };
require('D:/workbuddy/2026-11-24-12-29-42/tradescope-ai/js/data.js');
const D = global.window.TS.DATA;

/* 和 rules-audit.js 同口径的校验器，但这里只关心"能不能追溯" */
function auditEff(rules) {
  const errs = [];
  rules.forEach((r) => {
    const tag = r.market + '|' + r.title;
    if (!r.eff) return;
    if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(r.eff.from || '')) errs.push('日期格式：' + tag);
    if (['apply', 'force', 'pass'].indexOf(r.eff.kind) < 0) errs.push('kind 非法：' + tag);
    if (!r.eff.note || r.eff.note.length < 8) errs.push('没写出处说明：' + tag);
    /* 日精度就必须能在 cite 里找到同一天——否则这个日期是从天上掉下来的 */
    if (/^\d{4}-\d{2}-\d{2}$/.test(r.eff.from) && String(r.cite || '').indexOf(r.eff.from) < 0) {
      errs.push('日期与依据对不上：' + tag + ' → ' + r.eff.from + ' 不在 cite 里');
    }
  });
  return errs;
}

(async () => {
  console.log('\n== 一、版本只有一个来源 ==');
  const M = D.RULES_META || {};
  chk('存在 RULES_META 且版本号是 rYYYY.MM.DD.N 形式', /^r\d{4}\.\d{2}\.\d{2}\.\d+$/.test(M.ver || ''), M.ver);
  chk('核验日与 REF_ASOF 是同一个（不许两处各写一个）', M.asof === D.REF_ASOF, M.asof + ' / ' + D.REF_ASOF);
  chk('规则条数与实际数据一致', M.ruleCount === D.RULES.length, M.ruleCount + ' / ' + D.RULES.length);
  chk('复审周期是 90 天', M.reviewDays === 90, String(M.reviewDays));
  const due = D.reviewDue('2026-11-27');
  chk('复审到期日按 90 天推得出来', due === '2027-02-25', due);
  chk('到期日算得对（跨年不越界）', D.reviewDue('2026-12-31') === '2027-03-31', D.reviewDue('2026-12-31'));

  console.log('\n== 二、每条都能追到"什么时候核的" ==');
  const noAsof = D.RULES.filter((r) => !r.asof);
  chk('58 条全部有条目级核验日', noAsof.length === 0, noAsof.length + ' 条缺');
  chk('核验日都是同一个口径（不是各条乱写）',
    D.RULES.every((r) => r.asof === D.REF_ASOF), D.REF_ASOF);

  const cov = D.effCoverage();
  chk('覆盖率统计对得上（58 条里 5 条有结构化日期）',
    cov.total === D.RULES.length && cov.dated === D.RULES.filter((r) => r.eff).length,
    cov.dated + ' / ' + cov.total);
  chk('覆盖率里记了"缺条号"的条数', cov.uncited === D.RULES.filter((r) => !r.cite).length, cov.uncited + ' 条');

  console.log('\n== 三、生效日期不许是编的 ==');
  const errs = auditEff(D.RULES);
  chk('每条 eff 都有格式、kind、出处说明，且日期能在依据里找到', errs.length === 0, errs.slice(0, 3).join(' | '));
  const gpsr = D.RULES.filter((r) => /GPSR/.test(r.title))[0];
  chk('GPSR 记的是"起适用"而不是笼统的"生效"', gpsr.eff.kind === 'apply', gpsr.eff.kind + ' / ' + D.effText(gpsr.eff));
  chk('GPSR 的日期是 2024-12-13', gpsr.eff.from === '2024-12-13', gpsr.eff.from);
  const prop = D.RULES.filter((r) => /Prop 65/.test(r.title))[0];
  chk('Prop 65 只记到月（官网只给了"1986 年 11 月通过"）',
    prop.eff.p === 'month' && prop.eff.from === '1986-11', prop.eff.from + ' / ' + prop.eff.kind);

  /* 反向：故意把日期改错，校验器必须红 */
  const dirty = JSON.parse(JSON.stringify(D.RULES));
  const victim = dirty.filter((r) => /VerpackG/.test(r.title))[0];
  victim.eff = { from: '2019-01-01', kind: 'force', note: '凭记忆填的起始日' };
  chk('反向：给一条没依据的日期，校验器报错', auditEff(dirty).length > 0, auditEff(dirty)[0] || '');
  const dirty2 = JSON.parse(JSON.stringify(D.RULES));
  dirty2[0].eff = { from: '2024/12/13', kind: 'apply', note: '斜杠写成日期' };
  chk('反向：日期格式不规范也报错', auditEff(dirty2).length > 0, auditEff(dirty2)[0] || '');

  /* ---------- 浏览器 ---------- */
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });
  const p = await browser.newPage();
  const perrs = [];
  p.on('pageerror', (e) => perrs.push(String(e.message || e)));
  await p.evaluateOnNewDocument(() => {
    try {
      Object.defineProperty(navigator, 'serviceWorker', { get: () => undefined, configurable: true });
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
  /* 改完记录要重渲染，但不能 reload：reload 之后登录态不会恢复，会停在登录门。
     用 hash 往返触发路由重渲染，和用户点历史再点回来是同一条路径。 */
  async function rerender(page, rid) {
    await page.evaluate((id) => {
      location.hash = '#history';
      return new Promise((res) => {
        setTimeout(() => {
          location.hash = '#report/' + id;
          setTimeout(res, 900);
        }, 320);
      });
    }, rid);
  }

  await p.goto(APP, { waitUntil: 'networkidle2', timeout: 60000 });
  await p.waitForFunction(() => document.getElementById('authGate') && document.getElementById('authGate').hidden === true, { timeout: 25000 });
  await sleep(400);
  await p.click('#btnDemo');
  await sleep(300);
  await p.evaluate(() => document.querySelector('[data-mk="DE"]').click());
  await p.click('#btnToStep2');
  await sleep(250);
  await p.click('#btnRun');
  await p.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 25000 });
  await sleep(1800);

  console.log('\n== 四、报告头先说清"这是哪一版、什么时候核的" ==');
  const head = await p.evaluate(() => {
    const line = document.querySelector('.rp-rules');
    const items = Array.from(document.querySelectorAll('.comp-item'));
    const chipOf = (kw) => {
      const it = items.filter((e) => e.textContent.indexOf(kw) >= 0)[0];
      const c = it ? it.querySelector('.eff-chip') : null;
      return { has: !!c, text: c ? c.textContent.trim() : '', title: c ? c.getAttribute('title') : '' };
    };
    const comp = document.querySelector('#secCompliance');
    return {
      has: !!line,
      text: line ? line.textContent.replace(/\s+/g, ' ') : '',
      chips: document.querySelectorAll('.eff-chip').length,
      gpsr: chipOf('GPSR'),
      gpsrText: (function () {
        var it = items.filter(function (e) { return e.textContent.indexOf('GPSR') >= 0; })[0];
        return it ? it.textContent.replace(/\s+/g, ' ') : '';
      })(),
      verpack: chipOf('VerpackG'),
      covLead: comp ? (Array.from(comp.querySelectorAll('p.lead')).map((e) => e.textContent).join(' ')) : '',
      disclaimer: ((Array.from(document.querySelectorAll('.disclaimer'))
        .filter((e) => e.textContent.indexOf('免责说明') >= 0)[0] || {}).textContent || ''),
      banner: document.querySelectorAll('[data-rb]').length
    };
  });
  chk('报告头有版本行', head.has);
  chk('版本行写了规则库版本', /r2026\.11\.27\.\d/.test(head.text), head.text.slice(0, 40));
  chk('版本行写了核验日', /2026-11-27 核验/.test(head.text), head.text);
  chk('版本行写了规则数与来源数（58 条 / 45 个）', /58 条规则/.test(head.text) && /45 个官方来源/.test(head.text), head.text);
  chk('版本行交代了生效日期覆盖到几条', /5/.test(head.text) && /生效日期/.test(head.text), head.text);
  chk('合规章节补了一句"5 / 58 条有结构化日期"', /5 \/ 58/.test(head.covLead), head.covLead.slice(-60));
  chk('GPSR 那条印出了生效日期', head.gpsr.has && /2024-12-13/.test(head.gpsr.text), head.gpsr.text);
  chk('生效日期带了 hover 说明（点不出法案原文时也知道依据）', head.gpsr.title.length > 10, head.gpsr.title.slice(0, 30));
  chk('日期只印一次（依据里已有就不再挂标签，否则同一句话说两遍）',
    (head.gpsrText.match(/2024-12-13/g) || []).length === 1,
    (head.gpsrText.match(/2024-12-13/g) || []).length + ' 次');
  chk('没有日期的条目不硬凑标签（VerpackG 无日期就不印）', head.verpack.has === false, head.verpack.text);
  chk('免责说明里写的是规则库版本，不是写死的 rules-v1',
    /r2026\.11\.27\.\d/.test(head.disclaimer) && !/（rules-v1）/.test(head.disclaimer), head.disclaimer.slice(0, 46));
  chk('新版报告不该弹任何过期横幅', head.banner === 0, head.banner + ' 条横幅');
  chk('页面零报错', perrs.length === 0, perrs.slice(0, 2).join(' | '));

  console.log('\n== 五、新记录把版本快照落库 ==');
  const snap = await p.evaluate(() => {
    const id = location.hash.replace(/^#report\//, '');
    return TS.store.getRecord(id).then((rec) => ({
      ver: rec.result.rules && rec.result.rules.ver,
      asof: rec.result.rules && rec.result.rules.asof,
      reviewBy: rec.result.rules && rec.result.rules.reviewBy,
      count: rec.result.rules && rec.result.rules.count,
      itemsEff: (rec.result.compliance.items || []).filter((i) => i.eff).length,
      itemAsof: (rec.result.compliance.items || []).every((i) => !!i.asof || i.market === '*')
    }));
  });
  chk('记录里落了规则库版本', snap.ver === M.ver, snap.ver);
  chk('记录里落了核验日', snap.asof === M.asof, snap.asof);
  chk('记录里落了复审到期日', snap.reviewBy === due, snap.reviewBy);
  chk('记录里落了条数（用于判断"当时是不是全量"）', snap.count === D.RULES.length, String(snap.count));
  chk('落库的条目带着自己的生效日期', snap.itemsEff >= 1, snap.itemsEff + ' 条');

  console.log('\n== 六、旧报告要自己承认过期 ==');
  const oldVer = 'r2026.10.01.1';
  const rid = await p.evaluate(() => location.hash.replace(/^#report\//, ''));
  await p.evaluate((v) => {
    const id = location.hash.replace(/^#report\//, '');
    return TS.store.getRecord(id).then((rec) => {
      rec.result.rules.ver = v;
      rec.result.rules.asof = '2026-10-01';
      return TS.store.saveRecord(rec);
    });
  }, oldVer);
  await rerender(p, rid);

  const oldBanner = await p.evaluate(() => {
    const b = document.querySelector('[data-rb="old"]');
    return {
      has: !!b,
      text: b ? b.textContent.replace(/\s+/g, ' ') : '',
      btn: !!document.querySelector('[data-rerun]'),
      noversion: !!document.querySelector('[data-rb="noversion"]')
    };
  });
  chk('旧版报告出现黄色横幅', oldBanner.has);
  chk('横幅点名了它用的是哪一版', oldBanner.text.indexOf(oldVer) >= 0, oldBanner.text.slice(0, 50));
  chk('横幅点名了当前是哪一版', oldBanner.text.indexOf(M.ver) >= 0, M.ver);
  chk('横幅给了「用同样的商品重跑」的出口', oldBanner.btn);
  chk('旧版不算「没版本」，两种横幅不叠着弹', oldBanner.noversion === false);

  /* 点重跑：回到第一步并带出商品 */
  await p.evaluate(() => document.querySelector('[data-rerun]').click());
  await sleep(600);
  const rerun = await p.evaluate(() => ({
    hash: location.hash,
    step1: !document.getElementById('step1').hidden,
    name: document.getElementById('fName').value,
    mk: document.querySelectorAll('[data-mk].on').length
  }));
  chk('点重跑回到第一步', rerun.step1 && rerun.hash.indexOf('report') < 0, rerun.hash);
  chk('商品名带出来了', rerun.name.length > 1, rerun.name);
  chk('市场也带出来了（DE）', rerun.mk === 1, rerun.mk + ' 个选中');

  console.log('\n== 七、连版本都没记的老记录，更要说话 ==');
  /* 上一步点过「重跑」，hash 已经是 #new，不能再从 hash 取 id——用第六节存的 rid */
  const rid2 = await p.evaluate((id) => {
    return TS.store.getRecord(id).then((rec) => {
      delete rec.result.rules;
      return TS.store.saveRecord(rec).then(() => id);
    });
  }, rid);
  await rerender(p, rid2);
  const noVer = await p.evaluate(() => {
    const b = document.querySelector('[data-rb="noversion"]');
    return { has: !!b, text: b ? b.textContent.replace(/\s+/g, ' ') : '' };
  });
  chk('没有版本快照的记录会说明这一点', noVer.has);
  chk('并告诉它当前版本是什么', noVer.text.indexOf(M.ver) >= 0, noVer.text.slice(0, 60));

  console.log('\n== 八、整库过了复审期也要说 ==');
  const dueBanner = await p.evaluate(() => {
    /* 把库的核验日改成两年前，模拟"90 天没复核"。
       注意这里只改数据，不改记录——记录里的 ver 与库仍一致，
       所以能单独测出"到期"这一条，不会被"旧版"那条混掉。 */
    TS.DATA.RULES_META.asof = '2024-01-01';
    const id = location.hash.replace(/^#report\//, '');
    location.hash = '#history';
    return new Promise((res) => {
      setTimeout(() => {
        location.hash = '#report/' + id;
        setTimeout(() => {
          const b = document.querySelector('[data-rb="due"]');
          res({ has: !!b, text: b ? b.textContent.replace(/\s+/g, ' ') : '' });
        }, 800);
      }, 300);
    });
  });
  chk('超过 90 天没复核时出现红色横幅', dueBanner.has);
  chk('横幅写出了上次核验日与应复核日', /2024-01-01/.test(dueBanner.text) && /2024-03-31/.test(dueBanner.text),
    dueBanner.text.slice(0, 70));
  chk('并且说明"条目没有失效，只是该复核了"', /没有失效/.test(dueBanner.text));

  console.log('\n== 九、导出 Excel 也要能追溯 ==');
  const xls = await p.evaluate(() => {
    const id = location.hash.replace(/^#report\//, '');
    return TS.store.getRecord(id).then((rec) => {
      const sheets = TS.xlsx.sheetsFor(rec, { time: '2026-11-27 16:00' });
      const comp = sheets.filter((s) => s.name === '合规清单')[0];
      const ov = sheets.filter((s) => s.name === '概览')[0];
      const head = comp.rows[0].map((c) => c.v);
      const gpsrRow = comp.rows.filter((r) => String(r[1].v).indexOf('GPSR') >= 0)[0] || [];
      return {
        head: head,
        effCol: gpsrRow[head.indexOf('生效日期')] ? gpsrRow[head.indexOf('生效日期')].v : '',
        asofCol: gpsrRow[head.indexOf('条目核验日')] ? gpsrRow[head.indexOf('条目核验日')].v : '',
        ovText: ov.rows.map((r) => r.map((c) => c.v).join(' ')).join(' | ')
      };
    });
  });
  chk('合规清单有「生效日期」列', xls.head.indexOf('生效日期') >= 0, xls.head.join(','));
  chk('合规清单有「条目核验日」列', xls.head.indexOf('条目核验日') >= 0);
  chk('GPSR 行的生效日期是 2024-12-13 起适用', /2024-12-13/.test(xls.effCol), xls.effCol);
  chk('GPSR 行带了核验日', /2026-11-27/.test(xls.asofCol), xls.asofCol);
  chk('概览里有一行规则库版本', /规则库 r2026/.test(xls.ovText), (xls.ovText.match(/规则库[^|]{0,40}/) || [''])[0]);

  chk('全程页面零报错', perrs.length === 0, perrs.slice(0, 2).join(' | '));

  await browser.close();
  console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
  if (fail) { console.log('失败项：\n - ' + bad.join('\n - ')); process.exit(1); }
})();

/* V2.2 · 合规条目的问题反馈闭环（2026-11-27）
 *
 * 这套盯的是一件事：**用户说「这条不对」的时候，那句话有没有留下来。**
 *
 * 为什么这条比"再多加几条规则"更要紧：规则库 90 天复审一次，靠人去读原文；
 * 如果有十个真实用户踩到过同一条规则的变化，这个信号现在是完全丢掉的。
 * 反馈是唯一能把它接回来的通道。
 *
 * 同时要守住四条边界，不然反馈会变成"点了就消失"的假功能：
 *   1. 不改结论——提交后条目原样在，只能是「待核实」
 *   2. 不空转——不选原因、选「漏了要求」不写补充，都要拦下来
 *   3. 不忘版本——反馈得带上是哪一版规则库，不然攒十条也复盘不出东西
 *   4. 不丢——hash 往返（等价于点历史再点回来）之后还在，说明落库了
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

  function recId(page) {
    return page.evaluate(() => location.hash.replace(/^#report\//, ''));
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

  /* ============ 一、入口长在每一条上 ============ */
  console.log('\n== 一、每条合规结论都有入口 ==');
  const entry = await p.evaluate(() => {
    const items = Array.from(document.querySelectorAll('#reportRoot .comp-item'));
    return {
      items: items.length,
      opens: document.querySelectorAll('#reportRoot .fb-open').length,
      panels: document.querySelectorAll('#reportRoot .fb-panel').length,
      panelsHidden: Array.from(document.querySelectorAll('#reportRoot .fb-panel')).every((x) => x.hidden),
      /* 入口必须是"能看见但很轻"：字号明显小于正文，不能做成主按钮 */
      fs: (function () {
        const b = document.querySelector('#reportRoot .fb-open');
        return b ? parseFloat(getComputedStyle(b).fontSize) : 0;
      })(),
      txt: ((document.querySelector('#reportRoot .fb-open') || {}).textContent || '').trim(),
      /* 出处块之后才是它——顺序反了会让人以为反馈是出处的一部分 */
      afterRef: (function () {
        const it = document.querySelector('#reportRoot .comp-item');
        if (!it) return false;
        const ref = it.querySelector('.comp-ref');
        const fb = it.querySelector('.comp-fb');
        if (!ref || !fb) return !ref && !!fb;
        return !!(ref.compareDocumentPosition(fb) & Node.DOCUMENT_POSITION_FOLLOWING);
      })()
    };
  });
  chk('每条条目都有一个入口（数量对得上）', entry.items > 0 && entry.opens === entry.items,
    entry.opens + ' / ' + entry.items);
  chk('每条都有面板，但默认全收起（不铺开满屏表单）', entry.panels === entry.items && entry.panelsHidden,
    entry.panels + ' 个 / 默认收起=' + entry.panelsHidden);
  chk('入口在中文字面是「这条有问题？」，不是「举报」这类压倒性的词', entry.txt === '这条有问题？', entry.txt);
  chk('入口字号明显小于正文（11px 级别，不跟勾选框抢注意力）', entry.fs > 0 && entry.fs <= 12, entry.fs + 'px');
  chk('入口排在出处块之后（不是出处的一部分）', entry.afterRef);
  /* 汇总块在没人反映过的时候必须不存在：凭空摆一个「你反映过 0 条」
     会让每个第一次进来的人都以为这是要填的表。 */
  const noSum = await p.evaluate(() => document.querySelectorAll('#reportRoot .fb-sum').length);
  chk('没人反映过时，汇总块不存在', noSum === 0, noSum + ' 个');

  /* ============ 二、点开才出现，选类目是单选 ============ */
  console.log('\n== 二、点开：四个分类，单选 ==');
  const opened = await p.evaluate(() => {
    const it = document.querySelector('#reportRoot .comp-item');
    const id = it.querySelector('[data-fbopen]').getAttribute('data-fbopen');
    it.querySelector('[data-fbopen]').click();
    const panel = Array.from(document.querySelectorAll('[data-fbpanel]')).filter((x) => x.getAttribute('data-fbpanel') === id)[0];
    const opts = panel ? Array.from(panel.querySelectorAll('.fb-opt')) : [];
    /* 连点两个：单选组必须互斥，否则"过时了"和"不适用"会同时成立 */
    if (opts[0]) opts[0].querySelector('input').checked = true;
    if (opts[1]) opts[1].querySelector('input').checked = true;
    const on = opts.filter((o) => o.querySelector('input').checked).length;
    return {
      id: id,
      shown: panel ? !panel.hidden : false,
      n: opts.length,
      labels: opts.map((o) => (o.querySelector('b') || {}).textContent || ''),
      hints: opts.map((o) => (o.querySelector('em') || {}).textContent || ''),
      checked: on,
      hasNote: !!(panel && panel.querySelector('[data-fbnote]')),
      hasSend: !!(panel && panel.querySelector('[data-fbsend]')),
      hasCancel: !!(panel && panel.querySelector('[data-fbcancel]')),
      tail: ((panel || {}).textContent || '').indexOf('仍按这一条执行') >= 0
    };
  });
  chk('点了才展开（默认不占版面）', opened.shown);
  chk('四个分类，覆盖四种不同的运维动作', opened.n === 4, opened.labels.join(' / '));
  chk('每个分类都有一句什么时候该选它', opened.hints.every((h) => h && h.length >= 6), opened.hints.join(' | '));
  chk('分类互斥（连点两个只剩一个选中）', opened.checked === 1, String(opened.checked));
  chk('有补充框、提交、取消三样', opened.hasNote && opened.hasSend && opened.hasCancel);
  chk('面板上写着「核实之前仍按这一条执行」（不让人以为点了就免了义务）', opened.tail);

  /* ============ 三、空提交要拦 ============ */
  console.log('\n== 三、空转的提交要拦下来 ==');
  const empty = await p.evaluate(() => {
    const panel = document.querySelector('.fb-panel:not([hidden])');
    const host = document.getElementById('toastHost');
    const before = host ? host.children.length : 0;
    Array.from(panel.querySelectorAll('.fb-opt input')).forEach((r) => { r.checked = false; });
    panel.querySelector('[data-fbsend]').click();
    const added = host && host.children.length > before ? host.children[host.children.length - 1] : null;
    return {
      toast: added ? added.textContent : '',
      stillOpen: !panel.hidden
    };
  });
  chk('不选分类直接提交：拦下并说清要选什么', /选一类/.test(empty.toast), empty.toast.slice(0, 40));
  chk('拦下时面板不关（关了等于白填）', empty.stillOpen);

  const missingNoNote = await p.evaluate(() => {
    const panel = document.querySelector('.fb-panel:not([hidden])');
    const inputs = Array.from(panel.querySelectorAll('.fb-opt input'));
    const miss = inputs.filter((r) => r.value === 'missing')[0];
    miss.checked = true;
    panel.querySelector('[data-fbnote]').value = '';
    const host = document.getElementById('toastHost');
    const before = host ? host.children.length : 0;
    panel.querySelector('[data-fbsend]').click();
    const added = host && host.children.length > before ? host.children[host.children.length - 1] : null;
    return { toast: added ? added.textContent : '', stillOpen: !panel.hidden };
  });
  chk('选「漏了关键要求」却不写补充：拦下（只勾分类等于什么都说不清）',
    /写一句/.test(missingNoNote.toast), missingNoNote.toast.slice(0, 40));
  chk('同样不关面板', missingNoNote.stillOpen);

  /* ============ 四、正经提交：入库、留痕、带版本 ============ */
  console.log('\n== 四、提交之后：留下什么 ==');
  const id = await recId(p);
  const submitted = await p.evaluate((rid) => {
    const panel = document.querySelector('.fb-panel:not([hidden])');
    const stale = Array.from(panel.querySelectorAll('.fb-opt input')).filter((r) => r.value === 'stale')[0];
    stale.checked = true;
    panel.querySelector('[data-fbnote]').value = '  德国包装法 2022 年改过一次登记口径，这条的说明还是旧的  ';
    const itemId = panel.getAttribute('data-fbpanel');
    const itemsBefore = document.querySelectorAll('#reportRoot .comp-item').length;
    panel.querySelector('[data-fbsend]').click();
    return {
      itemId: itemId,
      closed: panel.hidden,
      itemsAfter: document.querySelectorAll('#reportRoot .comp-item').length,
      badge: (function () {
        const w = Array.from(document.querySelectorAll('[data-fbwrap]')).filter((x) => x.getAttribute('data-fbwrap') === itemId)[0];
        const b = w ? w.querySelector('.fb-badge') : null;
        return b ? b.textContent : '';
      })(),
      again: (function () {
        const w = Array.from(document.querySelectorAll('[data-fbwrap]')).filter((x) => x.getAttribute('data-fbwrap') === itemId)[0];
        const o = w ? w.querySelector('[data-fbopen]') : null;
        return o ? o.textContent.trim() : '';
      })(),
      rid: rid
    };
  }, id);
  chk('提交后面板收起', submitted.closed);
  chk('条目没有消失（反馈不改结论）', submitted.itemsAfter === entry.items, submitted.itemsAfter + ' / ' + entry.items);
  chk('条目上留下「你反映过 · 待核实」', /你反映过/.test(submitted.badge) && /待核实/.test(submitted.badge), submitted.badge);
  chk('标签用「待核实」而不是「已采纳 / 已修正」（我们还没核）', !/已采纳|已修正|已处理/.test(submitted.badge), submitted.badge);
  chk('入口变成「再补一句」（不重复摆一遍表单）', submitted.again === '再补一句', submitted.again);

  await sleep(700);
  const stored = await p.evaluate((rid) => {
    return TS.store.getRecord(rid).then((rec) => {
      const fb = (rec && rec.fb) || {};
      const keys = Object.keys(fb);
      const one = keys.length ? fb[keys[0]] : null;
      return {
        n: keys.length,
        r: one ? one.r : '',
        note: one ? one.note : '',
        at: one ? one.at : '',
        ver: one ? one.ver : '',
        rulesVer: (rec && rec.result && rec.result.rules && rec.result.rules.ver) || ''
      };
    });
  }, id);
  chk('落库了（重新读记录能读到）', stored.n === 1, stored.n + ' 条');
  chk('分类存对了', stored.r === 'stale', stored.r);
  chk('补充存下来了，并且前后空格被去掉', stored.note === '德国包装法 2022 年改过一次登记口径，这条的说明还是旧的', JSON.stringify(stored.note));
  chk('有时间戳', /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(stored.at || ''), stored.at);
  chk('记下了当时的规则库版本（不记版本的反馈复盘不出东西）',
    !!stored.ver && stored.ver === stored.rulesVer, stored.ver + ' / 报告 ' + stored.rulesVer);

  /* ============ 五、勾选与反馈互不干扰 ============ */
  console.log('\n== 五、反馈不影响「已确认」与评分 ==');
  const untouched = await p.evaluate((itemId) => {
    const it = Array.from(document.querySelectorAll('#reportRoot .comp-item')).filter((x) => {
      const w = x.querySelector('[data-fbwrap]');
      return w && w.getAttribute('data-fbwrap') === itemId;
    })[0];
    const tick = it ? it.querySelector('.tick') : null;
    return { resolved: tick ? tick.classList.contains('on') : null, score: (document.querySelector('.rp-scoreband .big, .score-band .big') || {}).textContent || '' };
  }, submitted.itemId);
  chk('反馈不会顺手把这条标成「已确认」', untouched.resolved === false, String(untouched.resolved));

  /* 汇总块：反映过之后才出现，说清去向 */
  const sum = await p.evaluate(() => {
    const el = document.querySelector('#reportRoot .fb-sum');
    if (!el) return { has: false, head: '', items: 0, title: '', tag: '', foot: '', inSec: false, afterList: false };
    return {
      has: true,
      head: (el.querySelector('.fb-sum-h') || {}).textContent || '',
      items: el.querySelectorAll('li').length,
      title: ((el.querySelector('li b') || {}).textContent || ''),
      tag: ((el.querySelector('.fb-sum-tag') || {}).textContent || ''),
      foot: (el.querySelector('.fb-sum-foot') || {}).textContent || '',
      /* 位置：必须在合规章节里、在条目列表之后 */
      inSec: !!el.closest('#secCompliance'),
      afterList: (function () {
        const list = document.getElementById('compList');
        return list ? !!(list.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) : false;
      })()
    };
  });
  chk('反映过之后才出现汇总块', sum.has);
  chk('汇总块在合规章节内、排在条目列表之后（不是飘在别处）', sum.inSec && sum.afterList,
    'inSec=' + sum.inSec + ' afterList=' + sum.afterList);
  chk('标题写清几条、并且是「待核实」', /反映过 1 条/.test(sum.head) && /待核实/.test(sum.head), sum.head);
  chk('列出的是那条义务的标题，不是内部 id', sum.items === 1 && !/^DE_/.test(sum.title) && sum.title.length > 3, sum.title);
  chk('带上分类', /已经变了/.test(sum.tag), sum.tag);
  chk('写清「仍按原样执行」（不让人以为提了就能免）', /仍按原样执行/.test(sum.foot), sum.foot.slice(0, 30));
  chk('指出反馈的去向是规则库版本，不是客服工单', /升版本|规则库/.test(sum.foot), sum.foot.slice(-40));
  chk('带上当时那一版规则库号', /r\d{4}\.\d{2}\.\d{2}/.test(sum.foot), (sum.foot.match(/r\d{4}\.[\d.]+/) || [''])[0]);

  /* ============ 六、往返一次还在 ============ */
  console.log('\n== 六、重新打开这份报告：反馈还在 ==');
  await rerender(p, id);
  const after = await p.evaluate(() => {
    const w = Array.from(document.querySelectorAll('[data-fbwrap]'))[0];
    return {
      badges: document.querySelectorAll('#reportRoot .fb-badge').length,
      text: document.querySelectorAll('#reportRoot .fb-badge').length
        ? document.querySelector('#reportRoot .fb-badge').textContent : '',
      openTxt: w ? ((w.querySelector('[data-fbopen]') || {}).textContent || '').trim() : ''
    };
  });
  chk('重渲染后标签还在', after.badges === 1, after.badges + ' 个');
  chk('文案一致（不是重新问一遍）', /待核实/.test(after.text) && after.openTxt === '再补一句', after.openTxt);

  /* 「再补一句」必须预填上次的内容，否则用户要重填一遍 */
  const prefilled = await p.evaluate(() => {
    const w = Array.from(document.querySelectorAll('[data-fbwrap]'))[0];
    w.querySelector('[data-fbopen]').click();
    const panel = document.querySelector('.fb-panel:not([hidden])');
    const note = panel ? panel.querySelector('[data-fbnote]') : null;
    const checked = panel ? Array.from(panel.querySelectorAll('.fb-opt input')).filter((r) => r.checked) : [];
    return {
      note: note ? note.value : '',
      n: checked.length,
      val: checked.length ? checked[0].value : ''
    };
  });
  chk('「再补一句」预填了上次写的字', /包装法 2022/.test(prefilled.note), prefilled.note.slice(0, 20));
  chk('上次选的分类也回填了', prefilled.n === 1 && prefilled.val === 'stale', prefilled.val);

  /* ============ 七、EXCEL 里能看到 ============ */
  console.log('\n== 七、反馈要能导出（否则只活在页面里） ==');
  const xl = await p.evaluate(() => {
    return TS.store.getRecord(location.hash.replace(/^#report\//, '')).then((rec) => {
      const out = TS.xlsx.build(rec, { pricing: null });
      const names = out.sheets.map((s) => s.name);
      const fbSheet = out.sheets.filter((s) => /反馈|问题/.test(s.name))[0];
      let text = '';
      if (fbSheet) {
        /* 单元格是 { v, s } 对象，s 是样式号；拼文本只取 v */
        fbSheet.rows.forEach((r) => {
          text += (Array.isArray(r) ? r.map((c) => (c && c.v != null ? c.v : '')).join(' ') : String(r)) + '\n';
        });
      }
      return { names: names, has: !!fbSheet, text: text };
    });
  });
  chk('工作簿里有「问题反馈」这张表', xl.has, xl.names.join(' / '));
  chk('表里写了分类与补充原文', /已经变了/.test(xl.text) && /包装法 2022/.test(xl.text), xl.text.slice(0, 60).replace(/\n/g, ' '));
  chk('表里带上规则库版本（方便对照是哪一版出的问题）', /r\d{4}\./.test(xl.text), (xl.text.match(/r\d{4}\.[\d.]+/) || [''])[0]);

  /* ============ 八、页面零报错 ============ */
  console.log('\n== 八、页面零报错 ==');
  chk('无未捕获异常', perrs.length === 0, perrs.slice(0, 2).join(' | '));

  console.log('\n' + (fail === 0 ? '全部通过' : '失败：' + bad.join('；')) + ' — ' + pass + ' 通过 / ' + fail + ' 失败');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('跑了崩溃：', e && e.message);
  process.exit(2);
});

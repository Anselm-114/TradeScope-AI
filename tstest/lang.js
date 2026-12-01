/* 语言一致性检测的单元测试：真阳性不能漏，真阴性不能误杀 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = 'http://127.0.0.1:8123';

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.goto(BASE + '/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise((r) => setTimeout(r, 1200));

  const cases = [
    {
      name: '德语位置放英文标题 → 应命中',
      market: { lang: 'de', langZh: '德语' },
      l10n: {
        title: 'Bamboo Desktop Organizer 3-Tier, 32×24×28 cm',
        bullets: ['Two drawers separate small parts from documents', 'Assembles in minutes without tools'],
        description: 'Keep a desk usable with two drawers for pens and papers.'
      },
      expect: true
    },
    {
      name: '真德语 → 不应命中',
      market: { lang: 'de', langZh: '德语' },
      l10n: {
        title: 'Bambus Schreibtisch-Organizer, 3 Ebenen, ohne Werkzeug',
        bullets: ['Zwei Schubladen trennen Kleinteile und Dokumente', 'Montage ohne Werkzeug in wenigen Minuten'],
        description: 'Ordnung am Arbeitsplatz: Der Organizer aus Bambus bietet zwei Ebenen für Dokumente und Stifte.'
      },
      expect: false
    },
    {
      name: '德语里夹中文 → 应命中',
      market: { lang: 'de', langZh: '德语' },
      l10n: { title: '竹制桌面收纳盒 Bambus Organizer', bullets: [], description: '' },
      expect: true
    },
    {
      name: '英语位置放中文 → 应命中',
      market: { lang: 'en', langZh: '英语' },
      l10n: { title: '竹制桌面收纳盒三层', bullets: [], description: '这是一段描述文字，用来说明这个商品' },
      expect: true
    },
    {
      name: '真英语 → 不应命中',
      market: { lang: 'en', langZh: '英语' },
      l10n: { title: 'Bamboo Desktop Organizer, 3-Tier', bullets: ['Two drawers separate small parts'], description: 'Keep the desk clear.' },
      expect: false
    },
    {
      name: '葡语位置放英文 → 应命中',
      market: { lang: 'pt', langZh: '葡萄牙语' },
      l10n: {
        title: 'Bamboo Desktop Organizer, 3 Tiers, Tool Free',
        bullets: ['Two drawers separate small parts from documents'],
        description: 'Storage for the office desk with drawers.'
      },
      expect: true
    },
    {
      name: '真葡语 → 不应命中',
      market: { lang: 'pt', langZh: '葡萄牙语' },
      l10n: {
        title: 'Organizador de Mesa em Bambu, 3 Prateleiras, sem Ferramentas',
        bullets: ['Duas gavetas para documentos e canetas', 'Montagem sem ferramentas'],
        description: 'Organize a mesa do escritório com prateleiras para documentos.'
      },
      expect: false
    },
    {
      name: '日语位置放纯汉字 → 应命中',
      market: { lang: 'ja', langZh: '日语' },
      l10n: { title: '竹製卓上収納箱三層引出無工具組立', bullets: [], description: '机上周辺整頓収納' },
      expect: true
    },
    {
      name: '真日语（有假名）→ 不应命中',
      market: { lang: 'ja', langZh: '日语' },
      l10n: { title: 'バンブー製デスク収納ボックス 3段', bullets: ['工具なしで組み立て可能'], description: 'デスク周りを整える竹製収納です。' },
      expect: false
    },
    {
      name: '空文案 → 不应命中',
      market: { lang: 'de', langZh: '德语' },
      l10n: { title: '', bullets: [], description: '' },
      expect: false
    }
  ];

  const res = await page.evaluate((cs) => {
    return cs.map((c) => ({ name: c.name, expect: c.expect, got: TS.ai._langIssue(c.l10n, c.market) }));
  }, cases);

  let fail = 0;
  res.forEach((r) => {
    const hit = !!r.got;
    const ok = hit === r.expect;
    if (!ok) fail++;
    console.log((ok ? '  OK   ' : ' FAIL  ') + r.name + ' → ' + (hit ? '命中「' + r.got + '」' : '未命中'));
  });
  console.log('\n' + (res.length - fail) + ' / ' + res.length + ' 通过');

  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e.message);
  process.exit(2);
});

/* 生成一份真实的 xlsx，交给 Python openpyxl 打开验证。
   这里不做断言，只产出文件；断言在 v2-xlsx.js 里。 */
const fs = require('fs');
const path = require('path');

global.window = { TS: {} };
global.Blob = global.Blob || function () {};
require('D:/workbuddy/2026-11-24-12-29-42/tradescope-ai/js/data.js');
require('D:/workbuddy/2026-11-24-12-29-42/tradescope-ai/js/engine.js');
require('D:/workbuddy/2026-11-24-12-29-42/tradescope-ai/js/xlsx.js');

const TS = global.window.TS;

const record = {
  id: 'rec_xlsx_probe',
  createdAt: new Date().toISOString(),
  product: {
    name: '竹制三层桌面收纳盒',
    brand: 'BAMBOO&CO',
    color: '原木色',
    category: 'home',
    material: '楠竹',
    subcategory: 'A4 尺寸',
    description: '三层抽屉，放文具、线材与文件，桌面立刻清爽。免工具组装，圆角处理，适合书桌与办公桌使用。',
    dimensions: { l: '32', w: '24', h: '18', unit: 'cm' },
    weight: { value: '1.2', unit: 'kg' },
    cost: { value: '28', currency: 'CNY' },
    imageIds: [],
    tone: 'premium',
    refLink: 'https://www.amazon.de/dp/B0C1234XYZ?th=1'
  },
  targetMarkets: ['DE', 'US']
};

TS.engine.analyze(record);
// 造两条模型结果，验证文案表能取到东西
record.result.ai = {
  model: 'mock-text',
  total: 4,
  markets: {
    DE: {
      l10n: {
        title: 'Handgefertigte Bambus-Schreibtischablage, 3 Etagen',
        bullets: ['Massivholz, präzise verarbeitet', 'Montage ohne Werkzeug'],
        description: 'Ordnung mit Substanz: drei Etagen aus Bambus.',
        keywords: ['Schreibtischablage', 'Bambus'],
        notes: ['Traglast je Etage ergänzen']
      },
      toneId: 'premium',
      toneHits: 2
    }
  }
};
record.result.compliance.items[0].resolved = true;
record.result.qa = {
  'compliance': [
    { r: 'u', t: '德国包装法到底要注册几个号？', at: '2026-11-27 10:02' },
    { r: 'a', t: '一个 LUCID 登记号，加上与 dual system 的合同。具体以官方链接原文为准。', at: '2026-11-27 10:02' }
  ],
  'market:DE': [{ r: 'u', t: '清关流程能细化吗', at: '2026-11-27 10:05' }]
};

const out = TS.xlsx.build(record, {
  time: '2026-11-27 10:00',
  priceInputs: [
    { label: '头程与物流（单件）', value: '12', note: '你填的' },
    { label: '平台佣金 %', value: '15', note: '你填的' }
  ],
  pricing: TS.engine.pricing(record, { freight: 12, commission: 15, tax: 0, returns: 3, margin: 30 })
});

const dir = 'D:/workbuddy/2026-11-24-12-29-42/tstest/out';
fs.mkdirSync(dir, { recursive: true });
const p = path.join(dir, 'probe.xlsx');
fs.writeFileSync(p, Buffer.from(out.bytes));
console.log('已写出', p, out.bytes.length, 'bytes');
console.log('文件名', out.name);
console.log('工作表', out.sheets.map((s) => s.name + '(' + s.rows.length + '行)').join(' | '));

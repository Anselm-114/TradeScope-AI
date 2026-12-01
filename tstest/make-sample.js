/* 生成一份"像现场导出的"样本：时间用真实时间，其他和 v2-xlsx 一致。
   目的只是给人看排版，不进测试断言。 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const APP = 'http://127.0.0.1:8123/app.html';
const OUT = path.join(__dirname, 'out', '样本-概览.xlsx');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MOCK = fs.readFileSync(path.join(__dirname, 'mock-sdk.js'), 'utf8');

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'new',
    args: ['--no-sandbox'],
    protocolTimeout: 180000
  });
  const p = await browser.newPage();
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
  await p.click('#btnDemo');
  await sleep(250);
  await p.evaluate(() => document.querySelector('[data-mk="DE"]').click());
  await p.click('#btnToStep2');
  await sleep(250);
  await p.click('#btnRun');
  await p.waitForFunction(() => /^#report\//.test(location.hash), { timeout: 30000 });
  await sleep(2200);

  const now = new Date();
  const pad = (x) => String(x).padStart(2, '0');
  const stamp = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) +
    ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());

  const meta = await p.evaluate(async (time) => {
    const id = location.hash.replace(/^#report\//, '');
    const rec = await TS.store.getRecord(id);
    rec.product.tone = 'premium';
    rec.result.qa = {
      compliance: [
        { r: 'u', t: '这几项我该先办哪一个？', at: '11-28 01:40' },
        { r: 'a', t: '先确认 GPSR 的欧盟责任人，再谈包装注册。', at: '11-28 01:40' }
      ]
    };
    await TS.store.saveRecord(rec);
    const pr = TS.engine.pricing(rec, { freight: '18', commission: '15', tax: '19', returns: '6', margin: '35' });
    const out = TS.xlsx.build(rec, {
      time: time,
      pricing: pr,
      priceInputs: [
        { label: '头程运费（每件）', value: '18 CNY' },
        { label: '平台佣金', value: '15%' },
        { label: '综合税费', value: '19%' },
        { label: '退货率', value: '6%' },
        { label: '目标毛利', value: '35%' }
      ]
    });
    const buf = new Uint8Array(await out.blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
    return { b64: btoa(s), name: out.name };
  }, stamp);

  fs.writeFileSync(OUT, Buffer.from(meta.b64, 'base64'));
  console.log('已生成 ' + OUT + '  (' + fs.statSync(OUT).size + ' B, ' + meta.name + ')');
  await browser.close();
})();

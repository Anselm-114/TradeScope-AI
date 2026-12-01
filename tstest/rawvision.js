const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', userDataDir: 'D:/workbuddy/2026-11-24-12-29-42/tstest/profile', args: ['--no-sandbox'], protocolTimeout: 300000 });
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:8123/app.html', { waitUntil: 'networkidle2', timeout: 60000 });
  await new Promise(r => setTimeout(r, 2000));

  const out = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 720; c.height = 540;
    const g = c.getContext('2d');
    g.fillStyle = '#efe9df'; g.fillRect(0, 0, 720, 540);
    g.fillStyle = '#7a5c3a'; g.fillRect(70, 300, 580, 200);
    g.fillStyle = '#b98b57'; g.fillRect(70, 120, 580, 26); g.fillRect(70, 200, 580, 26);
    g.fillStyle = '#2b2b2b'; g.font = 'bold 34px sans-serif'; g.fillText('BAMBOO DESK ORGANIZER', 80, 70);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
    const ab = await blob.arrayBuffer();
    const b64 = btoa(String.fromCharCode.apply(null, new Uint8Array(ab)));
    const dm = 'data:image/jpeg;base64,' + b64;

    const append = [
      '',
      '本次任务：商品图识别。输出 JSON：',
      '{"category":"品类判断","appearance":"外观描述（形状/颜色/结构/表面处理）",',
      ' "likelyUse":"可能的用途",',
      ' "sellingPoints":["从图上看得到的卖点"],',
      ' "unsure":["图上判断不了、必须由卖家确认的属性"]}',
      'unsure 里必须包含：材质真伪、尺寸、承重、认证、是否含小零件这类图上看不出来的东西。'
    ].join('\n');

    const r = await TS.ai.complete({
      model: TS.ai.modelInfo().vision,
      temperature: 0.3,
      messages: [{ role: 'user', content: [
        { type: 'text', text: '看这张商品实拍图，判断它是什么、长什么样、大概做什么用。只依据图上能看见的东西。\n' + append },
        { type: 'image_url', image_url: { url: dm } }
      ] }]
    });
    return { raw: String(r.text || '').slice(0, 1400), model: TS.ai.modelInfo().vision };
  });
  console.log('模型：' + out.model);
  console.log('--- 原始输出 ---');
  console.log(out.raw);
  await browser.close();
})().catch(e => { console.error('崩：' + e.message); process.exit(1); });

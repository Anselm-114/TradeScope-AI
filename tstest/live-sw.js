/* 线上 SW 链路实测：注册地址带不带构建号、缓存代号是不是新的一版。
   这两个东西决定了「装过的设备下次打开会不会自己换新」——本地测通不代表线上通，
   因为线上是真实网关 + 真实响应头（本地 serve.js 的头发的不一样）。 */
const puppeteer = require('puppeteer-core');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = 'https://tradescope-ai.app.workbuddy.host/?sharecode=PF545XQTIW';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], protocolTimeout: 120000 });
  const p = await b.newPage();
  await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
  await p.goto(URL, { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(5000);
  const info = await p.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const ks = await caches.keys();
    return {
      build: window.TS_BUILD && window.TS_BUILD.ver,
      ctrl: navigator.serviceWorker.controller && navigator.serviceWorker.controller.scriptURL,
      active: reg && reg.active && reg.active.scriptURL,
      scope: reg && reg.scope,
      caches: ks.sort()
    };
  });
  console.log(JSON.stringify(info, null, 1));
  await b.close();
})();

/* 诊断：导航为什么没命中缓存。
 * 只做一件事——把「缓存里到底存了什么键」和「导航请求的 URL 长什么样」摆到一起。
 */
const puppeteer = require('puppeteer-core');
const http = require('http');
const fs = require('fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const TARGET = 'http://127.0.0.1:8123';
const PROFILE = 'D:/workbuddy/2026-11-24-12-29-42/tstest/.profile-diag';
const PORT = 8198;
const Q = '?sharecode=PF545XQTIW';

let failHtml = false;
const proxy = http.createServer((req, res) => {
  if (req.url.indexOf('/__fail') === 0) {
    failHtml = req.url.indexOf('on') >= 0;
    res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
    res.end('fail=' + failHtml);
    return;
  }
  const up = http.request(TARGET + req.url, { method: req.method, headers: req.headers }, (r) => {
    const ct = r.headers['content-type'] || '';
    if (failHtml && ct.indexOf('text/html') >= 0) {
      res.writeHead(500, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end('<h1>simulated upstream failure</h1>');
      return;
    }
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  });
  up.on('error', () => { try { res.writeHead(502); res.end('proxy error'); } catch (e) {} });
  req.pipe(up);
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await new Promise((r) => proxy.listen(PORT, r));
  try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch (e) {}

  const b = await puppeteer.launch({
    executablePath: EDGE, headless: 'new', args: ['--no-sandbox'], userDataDir: PROFILE,
  });
  const p = await b.newPage();
  await p.goto('http://127.0.0.1:' + PORT + '/index.html' + Q, { waitUntil: 'networkidle2', timeout: 30000 });
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true)).catch(() => {});
  await sleep(2500);

  const info = await p.evaluate(async () => {
    const ks = await caches.keys();
    const out = [];
    for (const k of ks) {
      const c = await caches.open(k);
      const reqs = await c.keys();
      out.push({ cache: k, urls: reqs.map((r) => r.url).filter((u) => /index\.html/.test(u)) });
    }
    const target = location.origin + '/index.html' + location.search;
    const bare = location.origin + '/index.html';
    const hitWithSearch = await caches.match(target);
    const hitBare = await caches.match(bare);
    const hitIgnoreSearch = await caches.match(target, { ignoreSearch: true });
    return {
      caches: out,
      navUrl: target,
      hitWithSearch: !!hitWithSearch,
      hitBare: !!hitBare,
      hitIgnoreSearch: !!hitIgnoreSearch,
      controlled: !!navigator.serviceWorker.controller,
    };
  });
  console.log(JSON.stringify(info, null, 2));

  /* 再走一次导航，看 SW 到底返回了什么 */
  failHtml = true;
  const resp = await p.goto('http://127.0.0.1:' + PORT + '/index.html' + Q, { waitUntil: 'domcontentloaded' }).catch((e) => null);
  await sleep(400);
  console.log('nav status:', resp ? resp.status() : 'null');
  console.log('nav fromSW:', resp ? resp.fromServiceWorker() : 'null');
  console.log('body:', (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 120));

  await b.close();
  proxy.close();
})();

/* 最小静态服务器：只服务 tradescope-ai 目录，用于本地真浏览器测试 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';
const PORT = Number(process.argv[2] || 8123);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8'
};

http
  .createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/') p = '/index.html';
    const file = path.join(ROOT, p);
    if (!file.startsWith(path.resolve(ROOT))) {
      res.writeHead(403).end('forbidden');
      return;
    }
    fs.readFile(file, (err, buf) => {
      if (err) {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('404');
        return;
      }
      /* 不能用 no-store。cache-update.js 的「对照组」要证明的是
         「没有 SW 兜底时，改完文件用户会拿到旧的」——那需要一个真的会缓存的服务器。
         no-store 把 HTTP 缓存彻底关掉，对照组永远拿到新内容，
         这条断言就必然红，而它一红整条链路就失去区分力（实验组也就证明不了什么）。
         max-age=60 更接近真实部署（CDN 与浏览器都会缓存），且够短，改文件一分钟后自然生效。 */
      res.writeHead(200, {
        'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
        'cache-control': 'public, max-age=60'
      });
      res.end(buf);
    });
  })
  .listen(PORT, '127.0.0.1', () => console.log('serving on http://127.0.0.1:' + PORT));

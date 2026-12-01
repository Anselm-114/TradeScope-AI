/* 对照：没有 SW、只有浏览器 HTTP 缓存时，改文件后第二次请求拿到的是新的还是旧的？
   如果这里也拿到新的 → 说明本环境根本不缓存，主测试无区分力，要换方法。
   如果这里拿到旧的 → 说明 bug 真实存在，主测试通过就是修复生效。 */
const fs=require('fs'),path=require('path'),puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT='D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';
const CSS=path.join(ROOT,'css','app.css');
const MOCK=fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js','utf8');
const PROBE='/* __CTRL_PROBE_b91c__ */';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const orig=fs.readFileSync(CSS,'utf8');
const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox'],protocolTimeout:120000});
const p=await b.newPage();
try{
  await p.evaluateOnNewDocument(()=>{
    try{localStorage.clear()}catch(e){}
    /* 关键：不给注册 SW，只留浏览器自己的 HTTP 缓存 */
    try{Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:undefined})}catch(e){}
  });
  await p.setRequestInterception(true);
  p.on('request',r=>{ if(r.url().indexOf('workbuddy-cloud-sdk.js')>=0) r.respond({status:200,contentType:'text/javascript',body:MOCK}); else r.continue(); });
  await p.goto('http://127.0.0.1:8123/app.html?sharecode=PF545XQTIW',{waitUntil:'networkidle2'});
  await sleep(600);
  const swGone=await p.evaluate(()=>!navigator.serviceWorker);
  console.log('SW 已禁用：', swGone);
  const a=await p.evaluate(async()=>{const r=await fetch('./css/app.css');const t=await r.text();return {s:r.status,len:t.length,probe:t.indexOf('__CTRL_PROBE_b91c__')>=0};});
  console.log('第一次：',JSON.stringify(a));
  fs.writeFileSync(CSS,orig+'\n'+PROBE+'\n');
  await sleep(1200);
  const c=await p.evaluate(async()=>{const r=await fetch('./css/app.css');const t=await r.text();return {s:r.status,len:t.length,probe:t.indexOf('__CTRL_PROBE_b91c__')>=0};});
  console.log('第二次：',JSON.stringify(c));
  console.log(c.probe ? '对照结论：无 SW 也能拿到新内容 → 本环境不缓存，主测试无区分力' : '对照结论：无 SW 时拿到旧内容 → bug 真实存在，主测试通过即修复生效');
} finally { fs.writeFileSync(CSS,orig); await b.close(); }
})();

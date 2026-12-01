const fs=require('fs'),puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK=fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js','utf8');
const IOS='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox'],protocolTimeout:120000});
const p=await b.newPage();
const errs=[]; p.on('pageerror',e=>errs.push(String(e.message).slice(0,200)));
await p.setUserAgent(IOS);
await p.setViewport({width:390,height:844,isMobile:true,hasTouch:true,deviceScaleFactor:2});
await p.evaluateOnNewDocument(()=>{
  try{localStorage.clear()}catch(e){}
  /* 模拟 iOS 主屏独立窗口 */
  try{Object.defineProperty(navigator,'standalone',{configurable:true,get:()=>true})}catch(e){}
  const mm=window.matchMedia;
  window.matchMedia=function(q){
    if(String(q).indexOf('standalone')>=0) return {matches:true,media:q,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}};
    return mm.call(window,q);
  };
  try{navigator.serviceWorker.register=function(){return Promise.resolve({unregister:()=>Promise.resolve()})}}catch(e){}
});
await p.setRequestInterception(true);
p.on('request',r=>{ if(r.url().indexOf('workbuddy-cloud-sdk.js')>=0) r.respond({status:200,contentType:'text/javascript',body:MOCK}); else r.continue(); });
await p.goto('http://127.0.0.1:8123/app.html?sharecode=PF545XQTIW',{waitUntil:'networkidle2'});
await sleep(900);
/* 种一条记录并进报告页 */
const rid=await p.evaluate(async()=>{
  const db=TS.cloud.db();
  const id='rec_pdfprobe1';
  await db.from('ts_records').insert({client_id:id,payload:{product:{name:'蓝牙键盘',category:'electronics',imageIds:[]},targetMarkets:['US']},product_name:'蓝牙键盘',category:'electronics',markets:['US'],score:72,verdict:'可小批量测试',status:'done',cover_path:null,created_at:new Date().toISOString(),updated_at:new Date().toISOString()});
  return id;
});
await p.evaluate(id=>{location.hash='report/'+id;},rid);
await sleep(1400);
const info=await p.evaluate(()=>{
  const g=id=>document.getElementById(id);
  const bp=g('btnPrint'), bp2=g('btnPrint2');
  function box(el){ if(!el) return null; const r=el.getBoundingClientRect(); return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),hidden:el.hidden,disp:getComputedStyle(el).display,vis:getComputedStyle(el).visibility}; }
  let hit=null,hit2=null;
  if(bp&&!bp.hidden){ const r=bp.getBoundingClientRect(); const e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2); hit=e?(e.id||e.className||e.tagName):null; }
  if(bp2){ const r=bp2.getBoundingClientRect(); const e=document.elementFromPoint(r.x+r.width/2,Math.min(r.y+r.height/2,innerHeight-2)); hit2=e?(e.id||e.className||e.tagName):null; }
  return {url:location.hash,
    btnPrint:box(bp), btnPrint2:box(bp2), hitAtBtnPrint:hit, hitAtBtnPrint2:hit2,
    modalCount:document.querySelectorAll('.modal-host').length,
    visibleModals:[...document.querySelectorAll('.modal-host')].filter(n=>!n.hidden).map(n=>n.id||n.className),
    hasPdfHelp:!!document.querySelector('.pdf-help'),
    docW:document.documentElement.scrollWidth, winW:innerWidth};
});
console.log('页面状态：',JSON.stringify(info,null,1));
/* 点顶栏按钮 */
let r1='(按钮不可见)';
if(info.btnPrint && !info.btnPrint.hidden){
  await p.click('#btnPrint').catch(e=>{r1='点不到：'+e.message});
  await sleep(500);
  r1=await p.evaluate(()=>{const m=document.querySelector('.pdf-help');if(!m) return '没有 .pdf-help 弹层';
    const h=m.querySelector('h3'); const r=m.getBoundingClientRect();
    return 'pdf-help 出现，标题='+(h?h.textContent:'?')+' 尺寸='+Math.round(r.width)+'x'+Math.round(r.height)+' 可见='+(r.width>0&&r.height>0);});
}
console.log('点 #btnPrint →',r1);
await p.evaluate(()=>{document.querySelectorAll('.pdf-help').forEach(n=>{const h=n.closest('.modal-host');if(h)h.remove()})});
/* 点底部按钮 */
let r2='(无此按钮)';
if(info.btnPrint2){
  await p.evaluate(()=>{const e=document.getElementById('btnPrint2');e.scrollIntoView({block:'center'})});
  await sleep(400);
  await p.click('#btnPrint2').catch(e=>{r2='点不到：'+e.message});
  await sleep(500);
  r2=await p.evaluate(()=>{const m=document.querySelector('.pdf-help');return m?('pdf-help 出现，标题='+(m.querySelector('h3')||{}).textContent):'没有 .pdf-help 弹层'});
}
console.log('点 #btnPrint2 →',r2);
console.log('JS 报错：',errs.length?errs.join(' | '):'无');
await b.close();
})();

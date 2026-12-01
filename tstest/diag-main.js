const fs=require('fs'),puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK=fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js','utf8');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox'],protocolTimeout:120000});
const p=await b.newPage();
await p.setViewport({width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
await p.evaluateOnNewDocument(()=>{try{localStorage.clear()}catch(e){}
 try{navigator.serviceWorker.register=function(){return Promise.resolve({unregister:()=>Promise.resolve()})}}catch(e){}});
await p.setRequestInterception(true);
p.on('request',r=>{ if(r.url().indexOf('workbuddy-cloud-sdk.js')>=0) r.respond({status:200,contentType:'text/javascript',body:MOCK}); else r.continue(); });
await p.goto('http://127.0.0.1:8123/app.html?sharecode=PF545XQTIW',{waitUntil:'networkidle2'});
await sleep(800);
await p.evaluate(()=>{location.hash='method'});
await sleep(900);
const info=await p.evaluate(()=>{
  const at=document.elementFromPoint(195,500);
  const chain=[];
  let el=at;
  while(el&&el!==document.documentElement){ const cs=getComputedStyle(el);
    if(cs.overflowY!=='visible'||el.scrollHeight>el.clientHeight+2) chain.push({cls:(el.className||el.tagName).toString().slice(0,28),oy:cs.overflowY,h:cs.height,sh:el.scrollHeight,ch:el.clientHeight});
    el=el.parentElement; }
  const cs=id=>{const e=document.querySelector(id); if(!e)return null; const c=getComputedStyle(e); return {oy:c.overflowY,h:c.height,sh:e.scrollHeight,ch:e.clientHeight};};
  return {at:at?(at.className||at.tagName).toString().slice(0,40):null, chain,
    html:{sh:document.documentElement.scrollHeight,ch:document.documentElement.clientHeight,oy:getComputedStyle(document.documentElement).overflowY},
    body:cs('body'), shell:cs('.shell'), main:cs('main'), hasMain:!!document.querySelector('main'),
    scrolling:document.scrollingElement?document.scrollingElement.tagName:null};
});
console.log(JSON.stringify(info,null,1));
const cdp=await p.target().createCDPSession();
await cdp.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:195,y:500,deltaX:0,deltaY:600});
await sleep(600);
console.log('wheel 之后 scrollY=',await p.evaluate(()=>Math.round(window.scrollY)));
/* 试着滚 inner 元素 */
const inner=await p.evaluate(()=>{
  const cands=[...document.querySelectorAll('*')].filter(e=>e.scrollHeight>e.clientHeight+50);
  return cands.slice(0,6).map(e=>({c:(e.className||e.tagName).toString().slice(0,30),sh:e.scrollHeight,ch:e.clientHeight,st:e.scrollTop,tag:e.tagName}));
});
console.log('可能的滚动容器：',JSON.stringify(inner,null,1));
await b.close();
})();

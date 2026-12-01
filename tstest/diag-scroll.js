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
const id='rec_diagscroll';
const seed=await p.evaluate(async(i)=>{
  const db=TS.cloud.db();
  await db.from('ts_records').insert({client_id:i,payload:{product:{name:'蓝牙键盘',category:'electronics',imageIds:[]},targetMarkets:['US']},product_name:'蓝牙键盘',category:'electronics',markets:['US'],score:72,verdict:'可小批量测试',status:'done',cover_path:null,created_at:new Date().toISOString(),updated_at:new Date().toISOString()});
  location.hash='report/'+i;
  return 'ok';
},id);
console.log('seed', seed);
await sleep(1500);
const m=await p.evaluate(()=>({
  hash:location.hash.slice(0,40),
  hasBtnPrint:!!document.getElementById('btnPrint'),
  btnHidden:(document.getElementById('btnPrint')||{}).hidden,
  scrollH:document.scrollingElement.scrollHeight,
  bodyH:document.body.scrollHeight,
  docH:document.documentElement.scrollHeight,
  winH:innerHeight,
  shellH:(document.querySelector('.shell')||{scrollHeight:0}).scrollHeight,
  views:[...document.querySelectorAll('.view')].map(v=>({id:v.id,hidden:v.hidden,h:v.scrollHeight})),
  mainOverflow:getComputedStyle(document.querySelector('main')||document.body).overflowY,
  contentLen:(document.body.innerText||'').length
}));
console.log(JSON.stringify(m,null,1));
await b.close();
})();

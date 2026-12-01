const fs=require('fs'),puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK=fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js','utf8');
const IOS_UA='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox'],protocolTimeout:120000});
for(const w of [390,320]){
  const p=await b.newPage();
  await p.setUserAgent(IOS_UA);
  await p.setViewport({width:w,height:844,deviceScaleFactor:2});
  await p.evaluateOnNewDocument(()=>{
    try{localStorage.clear()}catch(e){}
    window.print=function(){};
    try{Object.defineProperty(navigator,'standalone',{configurable:true,get:()=>true})}catch(e){}
    const mm=window.matchMedia;
    window.matchMedia=function(q){ if(String(q).indexOf('standalone')>=0) return {matches:true,media:q,addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}}; return mm.call(window,q); };
    try{navigator.serviceWorker.register=function(){return Promise.resolve({unregister:()=>Promise.resolve()})}}catch(e){}
  });
  await p.setRequestInterception(true);
  p.on('request',r=>{ if(r.url().indexOf('workbuddy-cloud-sdk.js')>=0) r.respond({status:200,contentType:'text/javascript',body:MOCK}); else r.continue(); });
  await p.goto('http://127.0.0.1:8123/app.html?sharecode=PF545XQTIW',{waitUntil:'networkidle2'});
  await sleep(800);
  const id='rec_shot_'+w;
  await p.evaluate(async(i)=>{
    const db=TS.cloud.db();
    await db.from('ts_records').insert({client_id:i,payload:{product:{name:'蓝牙键盘',category:'electronics',imageIds:[]},targetMarkets:['US']},product_name:'蓝牙键盘',category:'electronics',markets:['US'],score:72,verdict:'可小批量测试',status:'done',cover_path:null,created_at:new Date().toISOString(),updated_at:new Date().toISOString()});
    location.hash='report/'+i;
  },id);
  await sleep(1200);
  await p.click('#btnPrint');
  await sleep(500);
  await p.screenshot({path:'D:/workbuddy/2026-11-24-12-29-42/tstest/p2-'+w+'.png'});
  const m=await p.evaluate(()=>{
    const h=document.querySelector('.pdf-help');
    const acts=Array.from(h.querySelectorAll('.actions button'));
    const boxes=acts.map(x=>{const r=x.getBoundingClientRect();return {t:x.textContent,w:Math.round(r.width),h:Math.round(r.height),y:Math.round(r.y),clipped:x.scrollWidth>x.clientWidth+1}});
    const r=h.getBoundingClientRect();
    return {layer:{w:Math.round(r.width),h:Math.round(r.height)},buttons:boxes, actWrapH:Math.round(h.querySelector('.actions').getBoundingClientRect().height)};
  });
  console.log(w+'px', JSON.stringify(m));
  await p.close();
}
await b.close();
})();

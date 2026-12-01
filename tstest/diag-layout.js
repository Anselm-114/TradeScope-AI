const fs=require('fs'),puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK=fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js','utf8');
(async()=>{
const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox'],protocolTimeout:120000});
async function run(w,h){
  const p=await b.newPage();
  await p.evaluateOnNewDocument(()=>{try{localStorage.clear()}catch(e){}
   try{navigator.serviceWorker.register=function(){return Promise.resolve({unregister:()=>Promise.resolve()})}}catch(e){}});
  await p.setViewport({width:w,height:h});
  await p.setRequestInterception(true);
  p.on('request',r=>{ if(r.url().indexOf('workbuddy-cloud-sdk.js')>=0) r.respond({status:200,contentType:'text/javascript',body:MOCK}); else r.continue(); });
  await p.goto('http://127.0.0.1:8123/app.html?sharecode=PF545XQTIW',{waitUntil:'networkidle2'});
  await new Promise(r=>setTimeout(r,800));
  await p.evaluate(()=>{location.hash='method'});
  await new Promise(r=>setTimeout(r,600));
  const m=await p.evaluate(()=>{
    const a=document.getElementById('buildInfo').getBoundingClientRect();
    const b=document.getElementById('btnReloadApp').getBoundingClientRect();
    const overlap = !(a.right<=b.left+0.5 || b.right<=a.left+0.5 || a.bottom<=b.top+0.5 || b.bottom<=a.top+0.5);
    return {w:innerWidth, overlap, a:{x:Math.round(a.x),y:Math.round(a.y),w:Math.round(a.width),h:Math.round(a.height),r:Math.round(a.right),b:Math.round(a.bottom)}, b:{x:Math.round(b.x),y:Math.round(b.y),w:Math.round(b.width),h:Math.round(b.height),r:Math.round(b.right),b:Math.round(b.bottom)}, gap: Math.round(b.left-a.right), docOverflow: document.documentElement.scrollWidth>document.documentElement.clientWidth+1};
  });
  // 批量条按钮文字溢出
  await p.evaluate(async()=>{
    const db=TS.cloud.db();
    for(let i=0;i<2;i++) await db.from('ts_records').insert({client_id:'rec_l'+i,payload:{product:{name:'商品'+i,category:'home',imageIds:[]},targetMarkets:['US']},product_name:'商品'+i,category:'home',markets:['US'],score:70,verdict:'x',status:'done',cover_path:null,created_at:new Date().toISOString(),updated_at:new Date().toISOString()});
    location.hash='history';
  });
  await new Promise(r=>setTimeout(r,800));
  await p.click('#histManage');
  await new Promise(r=>setTimeout(r,400));
  const btn=await p.evaluate(()=>{
    const d=document.getElementById('histDelSel');
    const r=d.getBoundingClientRect();
    return {text:d.textContent, cw:Math.round(d.clientWidth), sw:Math.round(d.scrollWidth), w:Math.round(r.width), h:Math.round(r.height), clipped: d.scrollWidth>d.clientWidth+1};
  });
  console.log('viewport '+w+'x'+h, JSON.stringify(m), 'delBtn', JSON.stringify(btn));
  await p.close();
}
await run(1440,980);
await run(1024,800);
await run(390,844);
await b.close();
})();

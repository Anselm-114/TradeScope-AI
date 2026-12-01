const fs=require('fs'),puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK=fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js','utf8');
(async()=>{
const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox'],protocolTimeout:120000});
for (const w of [390,1440]) {
  const p=await b.newPage();
  await p.evaluateOnNewDocument(()=>{try{localStorage.clear()}catch(e){}
   try{navigator.serviceWorker.register=function(){return Promise.resolve({unregister:()=>Promise.resolve()})}}catch(e){}});
  await p.setViewport({width:w,height:900,deviceScaleFactor:2});
  await p.setRequestInterception(true);
  p.on('request',r=>{ if(r.url().indexOf('workbuddy-cloud-sdk.js')>=0) r.respond({status:200,contentType:'text/javascript',body:MOCK}); else r.continue(); });
  await p.goto('http://127.0.0.1:8123/app.html?sharecode=PF545XQTIW',{waitUntil:'networkidle2'});
  await new Promise(r=>setTimeout(r,700));
  await p.evaluate(async()=>{
    const db=TS.cloud.db();
    for(let i=0;i<2;i++) await db.from('ts_records').insert({client_id:'rec_b'+i,payload:{product:{name:'商品'+i,category:'home',imageIds:[]},targetMarkets:['US']},product_name:'商品'+i,category:'home',markets:['US'],score:70,verdict:'x',status:'done',cover_path:null,created_at:new Date().toISOString(),updated_at:new Date().toISOString()});
    location.hash='history';
  });
  await new Promise(r=>setTimeout(r,700));
  await p.click('#histManage');
  await new Promise(r=>setTimeout(r,400));
  const m=await p.evaluate(()=>{
    const d=document.getElementById('histDelSel');
    const r=d.getBoundingClientRect();
    const rng=document.createRange(); rng.selectNodeContents(d);
    const t=rng.getBoundingClientRect();
    const cs=getComputedStyle(d);
    return {btn:{x:+r.x.toFixed(1),w:+r.width.toFixed(1),right:+r.right.toFixed(1)},
      text:{x:+t.x.toFixed(1),w:+t.width.toFixed(1),right:+t.right.toFixed(1)},
      padL:cs.paddingLeft,padR:cs.paddingRight,ml:cs.marginLeft,justify:cs.justifyContent,overflow:cs.overflow};
  });
  console.log(w, JSON.stringify(m));
  await p.screenshot({path:'D:/workbuddy/2026-11-24-12-29-42/tstest/d5-btn-'+w+'.png', clip:{x:0,y:0,width:w,height:900}});
  await p.close();
}
await b.close();
})();

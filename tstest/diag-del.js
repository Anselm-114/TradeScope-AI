const fs=require('fs'),puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MOCK=fs.readFileSync('D:/workbuddy/2026-11-24-12-29-42/tstest/mock-sdk.js','utf8');
(async()=>{
const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox'],protocolTimeout:120000});
const p=await b.newPage();
await p.evaluateOnNewDocument(()=>{try{localStorage.clear()}catch(e){}
 try{navigator.serviceWorker.register=function(){return Promise.resolve({unregister:()=>Promise.resolve()})}}catch(e){}});
await p.setRequestInterception(true);
p.on('request',r=>{ if(r.url().indexOf('workbuddy-cloud-sdk.js')>=0) r.respond({status:200,contentType:'text/javascript',body:MOCK}); else r.continue(); });
await p.goto('http://127.0.0.1:8123/app.html?sharecode=PF545XQTIW',{waitUntil:'networkidle2'});
await new Promise(r=>setTimeout(r,900));
const out=await p.evaluate(async()=>{
  const db=TS.cloud.db();
  await db.from('ts_records').insert({client_id:'rec_x1',payload:{product:{name:'A',category:'home',imageIds:[]},targetMarkets:['US']},product_name:'A',category:'home',markets:['US'],score:70,verdict:'x',status:'done',cover_path:null,created_at:new Date().toISOString(),updated_at:new Date().toISOString()});
  const res={};
  try{ res.rec=await TS.store.getRecord('rec_x1'); }catch(e){ res.getErr=String(e&&e.message||e); }
  try{ res.del=await TS.store.deleteRecord('rec_x1'); }catch(e){ res.delErr=String(e&&e.message||e); }
  try{ res.ids=await TS.store.listIds(); }catch(e){ res.idsErr=String(e&&e.message||e); }
  return res;
});
console.log(JSON.stringify(out,null,2));
await b.close();
})();

const puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async()=>{
const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox'],protocolTimeout:90000});
const p=await b.newPage();
await p.setViewport({width:390,height:844});
await p.goto('https://tradescope-ai.app.workbuddy.host/app.html?sharecode=PF545XQTIW',{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,2200));
const o=await p.evaluate(()=>({
  href:location.href.slice(0,80),
  hasEl:!!document.getElementById('buildInfo'),
  txt:(document.getElementById('buildInfo')||{}).textContent||'(无元素)',
  ver:(window.TS_BUILD&&window.TS_BUILD.ver)||''
}));
console.log(JSON.stringify(o,null,1));
await b.close();
})();

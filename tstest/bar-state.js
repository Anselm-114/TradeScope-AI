const puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
(async()=>{
  const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox']});
  const p=await b.newPage();
  await p.setViewport({width:1366,height:900});
  await p.goto('https://tradescope-ai.app.workbuddy.host/?sharecode=PF545XQTIW',{waitUntil:'networkidle2'});
  for(const t of [600,1600,3200]){
    await new Promise(r=>setTimeout(r,t===600?600:t-600));
    const s=await p.evaluate(()=>{
      const bar=document.getElementById('installBar');
      const btn=document.getElementById('installBtn');
      const hint=document.getElementById('installHint');
      if(!bar) return {none:true};
      return {
        barHidden: bar.hidden,
        btnText: btn?btn.textContent:'',
        hintHidden: hint?hint.hidden:null,
        hintText: hint?hint.textContent.replace(/\s+/g,'').slice(0,60):'',
        barCSS: getComputedStyle(bar).display,
        hintCSS: hint?getComputedStyle(hint).display:''
      };
    });
    console.log(t+'ms',JSON.stringify(s));
  }
  await b.close();
})();

const puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox'],protocolTimeout:120000});
const p=await b.newPage();
await p.setViewport({width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
/* 宽页面：没有任何 overflow 限制，横向滚轮应该能滚 */
await p.setContent('<body style="margin:0"><div style="width:2000px;height:3000px;background:linear-gradient(90deg,#fff,#333)">宽</div></body>');
await sleep(300);
const before=await p.evaluate(()=>({sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth,x:Math.round(window.scrollX)}));
const cdp=await p.target().createCDPSession();
await cdp.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:195,y:500,deltaX:400,deltaY:0});
await sleep(500);
const after=await p.evaluate(()=>({x:Math.round(window.scrollX)}));
console.log('宽页面横向对照：',JSON.stringify(before),'→',JSON.stringify(after), after.x>0?'横向滚轮可用（有区分力）':'横向滚轮也不可用');
await b.close();
})();

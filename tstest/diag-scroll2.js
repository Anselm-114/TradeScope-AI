const puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox'],protocolTimeout:120000});
async function run(label, touch, htmlStyle){
  const p=await b.newPage();
  await p.setViewport({width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
  const cdp=await p.target().createCDPSession();
  if(touch) await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
  await p.setContent('<body style="margin:0;'+(htmlStyle||'')+'"><div style="height:3000px;background:linear-gradient(#fff,#333)">长页面</div></body>');
  await sleep(300);
  const h=await p.evaluate(()=>document.documentElement.scrollHeight);
  await cdp.send('Input.synthesizeScrollGesture',{x:195,y:500,xDistance:0,yDistance:-600,gestureSourceType:'touch',speed:1200});
  await sleep(600);
  const y=await p.evaluate(()=>Math.round(window.scrollY));
  /* 再试鼠标滚轮方式 */
  await p.evaluate(()=>window.scrollTo(0,0));
  await sleep(200);
  await cdp.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:195,y:500,deltaX:0,deltaY:600});
  await sleep(500);
  const y2=await p.evaluate(()=>Math.round(window.scrollY));
  console.log(label+': height='+h+' touchGestureY='+y+' wheelY='+y2);
  await p.close();
}
await run('A 裸页+触摸模拟','yes','');
await run('B 裸页+overflow-x:hidden','yes','overflow-x:hidden;');
await run('C 裸页+overscroll none','yes','overflow-x:hidden;overscroll-behavior:none;');
await run('D 裸页无触摸模拟','no','');
await b.close();
})();

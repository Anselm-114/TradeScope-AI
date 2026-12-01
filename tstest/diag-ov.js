const puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox'],protocolTimeout:120000});
async function run(label,htmlCss,bodyCss){
  const p=await b.newPage();
  await p.setViewport({width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
  const cdp=await p.target().createCDPSession();
  await p.setContent('<!DOCTYPE html><style>html{'+htmlCss+'}body{'+bodyCss+'}</style><body style="margin:0"><div style="height:3000px;background:linear-gradient(#fff,#333)">长</div></body>');
  await sleep(250);
  await cdp.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:195,y:500,deltaX:0,deltaY:600});
  await sleep(500);
  const w=await p.evaluate(()=>Math.round(window.scrollY));
  await p.evaluate(()=>window.scrollTo(0,0));
  await sleep(150);
  await p.keyboard.press('PageDown');
  await sleep(500);
  const k=await p.evaluate(()=>Math.round(window.scrollY));
  const st=await p.evaluate(()=>{const s=document.scrollingElement||document.documentElement;return {tag:s?s.tagName:'null',sh:s?s.scrollHeight:0,ch:s?s.clientHeight:0,st:s?s.scrollTop:0, y:Math.round(window.scrollY)};});
  console.log(label.padEnd(30),'wheel='+w,' PageDown='+k, JSON.stringify(st));
  await p.close();
}
await run('1 裸','','');
await run('2 html overflow-x:hidden','overflow-x:hidden','');
await run('3 html overscroll:none','overscroll-behavior:none','');
await run('4 两者都有','overflow-x:hidden;overscroll-behavior:none','');
await run('5 全（含body）','overflow-x:hidden;overscroll-behavior:none','overflow-x:hidden;overscroll-behavior-y:none');
await run('6 body 用 clip','overflow-x:hidden;overscroll-behavior:none','overflow-x:clip');
await run('7 body clip + max-width','overflow-x:hidden;overscroll-behavior:none','overflow-x:clip;max-width:100%');
await b.close();
})();

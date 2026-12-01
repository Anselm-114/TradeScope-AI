const puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox'],protocolTimeout:120000});
/* A. 完全裸页面：没有任何 meta，捏合能不能放大？判断 headless 是否支持真缩放 */
const p=await b.newPage();
await p.setViewport({width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
const cdp=await p.target().createCDPSession();
await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
await p.setContent('<body style="margin:0"><div style="height:3000px;background:linear-gradient(#fff,#333)">长页面</div></body>');
await sleep(300);
const s0=await p.evaluate(()=>visualViewport.scale);
await cdp.send('Input.synthesizePinchGesture',{x:195,y:400,scaleFactor:2.5,relativeSpeed:800,gestureSourceType:'touch'});
await sleep(600);
const s1=await p.evaluate(()=>visualViewport.scale);
console.log('裸页面（无 meta）：before='+s0+' after='+s1+'  →  headless '+(s1>1.05?'支持真缩放':'不支持真缩放'));
/* 用 CDP 直接设页面缩放，看 visualViewport 是否会反映（这是另一种观测手段） */
try{ await cdp.send('Emulation.setPageScaleFactor',{pageScaleFactor:2}); await sleep(300);
  console.log('  setPageScaleFactor=2 后 scale='+await p.evaluate(()=>visualViewport.scale));
}catch(e){ console.log('  setPageScaleFactor 不可用: '+e.message); }
/* B. 两指 touchmove 是否被我写的监听 preventDefault（这是真正能验证代码的观测） */
const prev=await p.evaluate(()=>{
  window.__pv=[];
  document.addEventListener('touchmove',function(e){ window.__pv.push({n:e.touches.length,prevented:e.defaultPrevented}); },false);
  return 'installed';
});
await p.evaluate(()=>{ window.__pv=[]; });
await p.evaluate(()=>{
  const mk=(id,x,y)=>new Touch({identifier:id,target:document.body,clientX:x,clientY:y,pageX:x,pageY:y});
  const t1=mk(1,180,400), t2=mk(2,210,400);
  const ev=new TouchEvent('touchmove',{bubbles:true,cancelable:true,touches:[t1,t2],targetTouches:[t1,t2],changedTouches:[t1,t2]});
  const notPrevented=document.body.dispatchEvent(ev);
  window.__pv.push({dispatchReturned:notPrevented,prevented:ev.defaultPrevented});
});
console.log('合成两指 touchmove：',JSON.stringify(await p.evaluate(()=>window.__pv)));
await b.close();
})();

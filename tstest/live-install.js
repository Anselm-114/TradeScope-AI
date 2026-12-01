const puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL='https://tradescope-ai.app.workbuddy.host/?sharecode=PF545XQTIW';
const OUT='D:/workbuddy/2026-11-24-12-29-42/tstest/preview';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let pass=0,fail=0;
const chk=(n,c,e)=>{ if(c){pass++;console.log('  ✓ '+n);} else {fail++;console.log('  ✗ '+n+(e?'  → '+e:''));} };
(async()=>{
  const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox']});
  const ctx=await b.createBrowserContext();
  const p=await ctx.newPage();
  await p.setViewport({width:1440,height:900,deviceScaleFactor:2});
  const errs=[];
  p.on('pageerror',e=>errs.push(String(e)));
  p.on('console',m=>{ if(m.type()==='error') errs.push(m.text()); });
  await p.goto(URL,{waitUntil:'networkidle2',timeout:60000});
  await sleep(2600);

  const g=await p.evaluate(()=>{
    const bar=document.getElementById('installBar');
    const nav=document.getElementById('navInstall');
    if(!bar) return {none:true};
    const cs=getComputedStyle(bar), r=bar.getBoundingClientRect();
    const nr=nav?nav.getBoundingClientRect():null;
    return {
      pos:cs.position, bottom:Math.round(r.bottom), top:Math.round(r.top), w:Math.round(r.width),
      ih:window.innerHeight, iw:window.innerWidth,
      barHidden:bar.hidden, navHidden:nav?nav.hidden:null, navW:nr?Math.round(nr.width):0,
      build:window.TS_BUILD?window.TS_BUILD.ver:'', btn:document.getElementById('installBtn').textContent
    };
  });
  console.log('\n线上实测');
  chk('浮条是 fixed', g.pos==='fixed', g.pos);
  chk('浮条贴在视口底部', g.barHidden===false && g.bottom<=g.ih && g.bottom>=g.ih-60, JSON.stringify({bottom:g.bottom,ih:g.ih,hidden:g.barHidden}));
  chk('浮条没横向溢出', g.w<=g.iw-20, g.w+'/'+g.iw);
  chk('导航入口也出现了', g.navHidden===false && g.navW>0, JSON.stringify({hidden:g.navHidden,w:g.navW}));
  /* 这条原来写死一个版本号（2026.11.25.8），每发一版就得手改，忘了就红。
     但这条断言真正要验的不是「等于某个字面量」，是「设备吃到的是线上当前那一版」——
     写死字面量只能证明我没忘改测试，证明不了缓存有没有更新。
     现在现取线上 config.js 的 ver 再比，发版不用再动它。 */
  let onlineVer=null;
  try{
    const r=await fetch('https://tradescope-ai.app.workbuddy.host/js/config.js?sharecode=PF545XQTIW&_t='+Date.now());
    onlineVer=((await r.text()).match(/ver:\s*'([^']+)'/)||[])[1]||null;
  }catch(e){}
  chk('设备执行到线上当前版本 '+(onlineVer||'?'), !!onlineVer && g.build===onlineVer, g.build);

  await p.evaluate(()=>window.scrollTo(0,document.body.scrollHeight*0.6));
  await sleep(400);
  const after=await p.evaluate(()=>{
    const r=document.getElementById('installBar').getBoundingClientRect();
    return {bottom:Math.round(r.bottom), ih:window.innerHeight, y:Math.round(window.scrollY)};
  });
  chk('滚到 60% 处仍在视口底部', after.y>400 && after.bottom<=after.ih && after.bottom>=after.ih-60, JSON.stringify(after));

  await p.screenshot({path:OUT+'/live-install.png'});
  chk('页面零报错', errs.length===0, errs.slice(0,3).join(' | '));
  await ctx.close(); await b.close();
  console.log('\n结果：'+pass+' 通过 / '+fail+' 失败');
  process.exit(fail?1:0);
})();

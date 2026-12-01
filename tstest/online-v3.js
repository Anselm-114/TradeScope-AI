/* 线上真机模拟：真浏览器打开线上地址，确认「设备实际拿到的」是 v3 + 新版本号。
   curl 只能证明服务器上放的是新字节，证明不了浏览器会不会用旧缓存 —— 这两件事不一样。 */
const puppeteer=require('puppeteer-core');
const EDGE='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL='https://tradescope-ai.app.workbuddy.host/?sharecode=PF545XQTIW';
let pass=0,fail=0; const bad=[];
function chk(n,ok,ex){ if(ok){pass++;console.log('  ✓ '+n);} else {fail++;bad.push(n);console.log('  ✗ '+n+(ex?'  → '+ex:''));} }
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const b=await puppeteer.launch({executablePath:EDGE,headless:'new',args:['--no-sandbox'],protocolTimeout:120000});
const p=await b.newPage();
const errs=[];
p.on('pageerror',e=>errs.push(String(e.message).slice(0,200)));
await p.setViewport({width:390,height:844});
await p.goto(URL,{waitUntil:'domcontentloaded'});
const reg=await p.evaluate(async()=>{
  const r=await Promise.race([navigator.serviceWorker.ready,new Promise(x=>setTimeout(()=>x(null),15000))]);
  return r?{state:r.active&&r.active.state,script:r.active&&r.active.scriptURL}:null;
});
console.log('   (当前页面：'+p.url()+')');
/* ready 返回时可能还在 activating，这不是问题：reload 后看 controller 与缓存名更能说明结果 */
chk('线上 SW 已注册', !!(reg && reg.script), JSON.stringify(reg));
chk('SW 注册地址带分享码（不然预缓存会 403）', !!(reg&&reg.script&&/sharecode=PF545XQTIW/.test(reg.script)), reg&&reg.script);
await p.reload({waitUntil:'domcontentloaded'});
await sleep(1500);
const st=await p.evaluate(async()=>({
  ctl:!!navigator.serviceWorker.controller,
  keys:(await caches.keys()).filter(k=>k.indexOf('ts-')===0).sort(),
  build:(document.getElementById('buildInfo')||{}).textContent||'',
  /* 未登录时 app.html 会跳回登录页，那里没有 buildInfo 元素。
     所以以 window.TS_BUILD 为准——那是设备真正执行到的那份 config.js 报出的版本。 */
  buildVer:(window.TS_BUILD&&window.TS_BUILD.ver)||'',
  buildAt:(window.TS_BUILD&&window.TS_BUILD.at)||'',
  href:location.href
}));
chk('页面已被 SW 接管', st.ctl===true, String(st.ctl));
chk('缓存名是 v3', st.keys.indexOf('ts-shell-v3')>=0, JSON.stringify(st.keys));
chk('没有 v2 残留', !st.keys.some(k=>/-v2$/.test(k)), JSON.stringify(st.keys));
chk('设备拿到的 config.js 版本是 2026.11.24.4', st.buildVer==='2026.11.24.4', st.buildVer+' @ '+st.buildAt);
chk('buildInfo 若在页面上则显示同一版本', st.build===''||/2026\.11\.24\.4/.test(st.build), st.build);
/* 关键一条：真浏览器里取 app.js，内容必须含本轮新增的防御代码 */
const js=await p.evaluate(async()=>{
  const r=await fetch('./js/pwa.js',{credentials:'same-origin'});
  const t=await r.text();
  return {s:r.status, len:t.length, hasDef:/typeof reg\.update !== 'function'/.test(t)};
});
chk('浏览器实际取到的 pwa.js 含本轮改动', js.s===200 && js.hasDef===true, JSON.stringify(js));
chk('无 JS 报错', errs.length===0, errs.join(' | '));
await b.close();
console.log('\n'+(fail===0?'全部通过':'有失败')+'：'+pass+' 通过 / '+fail+' 失败');
if(fail) process.exit(1);
})().catch(e=>{console.error('异常',e);process.exit(1);});

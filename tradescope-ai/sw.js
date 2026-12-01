/* TradeScope AI — Service Worker
 *
 * 设计原则（每一条都对应一个真实的坑）：
 *
 * 1. 绝不拦截 /.cloud/ 下的任何请求。数据、图片、鉴权全走那里，缓存它等于让用户看到旧数据、
 *    或者用过期 token 去读别人的东西。这条是红线。
 *
 * 2. 站点靠 ?sharecode= 放行。所以**每一个 SW 自己发出的请求都必须带码**，否则服务端返回 403，
 *    预缓存会静默变成空壳——本地测不出来（本地没有网关），线上就是「装完断网必挂」。
 *
 * 3. 缓存键统一成 origin+pathname（丢掉 query）。原因是同一个页面会因为 ?sharecode= 出现
 *    好几个变体，不归一化的话离线时按路径找会漏。以前导航层用归一化键、静态资源层用完整 URL，
 *    两套键互不相认，这是真 bug。
 *
 * 4. 页面导航 network-first，但只缓存 200 的 HTML。403 不能当成功响应缓存，
 *    否则用户会永久看到失效页。
 *
 * 5. 失效页必须能自救。以前那个「重试」按钮是 location.reload()，reload 回同一个 403 地址，
 *    永远打不开——这是「装完打不开」最直接的成因。现在改成真正跳到带码的地址。
 *
 * 6. 图标请求**不拦截**。iOS 取 apple-touch-icon 时不认 Service Worker，直连最稳。
 *
 * 7. 每个版本换一次 VERSION。activate 时把旧版本缓存全删掉，避免新旧文件混着用。
 */

/* v4：换标。图标文件名没变、内容变了，不换 VERSION 的话
 * 老用户装着的 SW 会一直从旧缓存里拿那个 TS 蓝块。
 *
 * v5：开屏重做（tokens.css 的 .splash 整段换了，landing.css 的安装条换了）。
 * 这两个 CSS 的**文件名没变**，只改了内容——不换 VERSION，已经装过的那台设备
 * 会继续从 v4 缓存里拿旧 CSS，看到的还是「一白一黑一闪」的旧开屏，然后说
 * 「你不是改了吗」。跟 v4 是同一个坑，只是这次踩在 CSS 上。
 *
 * v6：桌面安装条改右下角胶囊（landing.css 的 @media min-width:900 段，
 * 外加 js/pwa.js 的 desktopCopy 多了一句开头）。还是同一个坑：文件名没变。
 * 这条规则现在稳定成立——**只改 CSS/JS 内容、不换文件名，就必须换 VERSION**。
 *
 * v7：pwa.js 改了注册方式（sw 地址带构建号 + controller 换人后自动 reload）。
 * 这一版本身就是修「发布到了、设备还是旧样子」的，所以它自己必须能被换上去——
 * 不能又变成需要用户手动清缓存才能拿到的那一版。
 *
 * v8：开屏真正的成因不是动画节奏，是动画**开始之前**那一段：
 * 外部 CSS 没到时 body 是透明的，浏览器就拿自己的默认画布去画——
 * 深色系统下那是深灰，于是先黑一帧再变白。修法是把底色写进 head 的内联样式
 * 和 <meta name="color-scheme">，让它不等任何外部文件。
 * tokens.css 的 .splash 底色也跟着改了（不再用渐变），文件名还是没变。
 *
 * v9：开屏退场改成「等内容就绪再退」，不再和 TS.cloud.boot() 赛跑——
 * 那场赛跑就是「有时候闪、有时候不闪」。改到 tokens.css（.splash.leaving
 * 换用 splashFade）+ pwa.js + app.js，文件名没变，照规矩换 VERSION。
 *
 * v10：这一版动的是**策略本身**，不是样式。
 * 用户给了决定性的一条信息：「从链接打开不黑，从桌面图标和手机打开先黑再闪」。
 * 差别不在页面里，在打开方式——标签页贴在一个已经画好的窗口里，图标要先新建窗口。
 * 于是两处改：
 *   a) 导航从网络优先改成**缓存优先 + 后台更新**。原来窗口都建好了还要等 HTML
 *      从网上回来，那段空窗就是「先黑屏」。
 *   b) 独立窗口里网页这一层开屏整个让位（tokens.css 的 display-mode 那段），
 *      系统已经给过一次启动画面，再播一次就是「然后再闪」。
 * a 改的是这个文件自己，b 改的是 CSS——两条都照规矩换 VERSION。
 *
 * v11：静态资源也从「网络优先」改成「先给缓存」。追这一版才发现瓶颈根本不在导航：
 * HTML 64ms 就到了，可每个 CSS/JS 还要各等 250ms 做网络确认，first-paint 被拖到
 * 452ms——页面早就到了却白不了，因为样式表没到浏览器不肯画。四个文件各收一遍
 * 过路费，加起来就是用户看到的黑。
 *
 * v12：两个 html 的 head 里补了 12 条 apple-touch-startup-image，manifest 的版本号
 * 从 v=6 提到 v=7。前者是「用主屏图标启动时先黑一下」的唯一解药：那一帧由 iOS
 * 自己画，网页碰不到，只有启动图能让它从黑变浅。后者因为 manifest 改过内容却
 * 没换地址，Chromium 按地址缓存，旧快照一直不更新。html 和 manifest 都变了，
 * 照规矩换 VERSION。
 *
 * v13：把「独立窗口就把开屏让出去」这条规则收窄成 class。白天那版把
 * display-mode: standalone 一律当成「系统已经给过启动画面」，但 Windows 桌面应用
 * 根本没有那一次，只有一帧窗口底色（深色系统下是黑）。于是关掉开屏换来的不是
 * 「一步到位」，而是「黑 → 直接是界面」——用户当晚的原话：「连开场动画都没了」。
 * 现在只有 iOS / Android 让出，桌面保留。改了 CSS 和两个 html，换 VERSION。
 *
 * v14：定稿前的清理，四件事。
 * ① 把 README.md（78KB 内部交接说明，开头自己写着「不是给客户看的」）和
 *    tools/sync-sharecode.js 搬出发布目录——它们原来能被任何人直接下载。
 * ② 两个页面加分享卡 og / twitter 标签，配一张 1200×630 的封面图。
 *    图片地址带 sharecode，否则抓取器过不了网关。
 * ③ 根目录加 robots.txt + 页面加 meta robots：邀请码准入的站不该被收录。
 * ④ 平台判断从 /Android/ 放宽到 /Android|HarmonyOS|OpenHarmony/。鸿蒙 NEXT 的 UA
 *    不含 Android，会被判成桌面，结果是手机上两次开场。判错的代价不对称，所以偏保守。
 * 页面和 head 内联脚本都动了，换 VERSION。
 *
 * v15：邀请码闸门放开。js/config.js 新增 INVITE_REQUIRED = false，新账号
 * 不再需要邀请码，验证码过了就开通。机制整套留着（表、RPC、管理后台、URL 带
 * invite 自动填），只把开关拨到 false——以后要收回来改一行。
 * 动到 config.js / app.js / app.html 三个文件，换 VERSION。
 *
 * 一件写在这里免得以后搞错的事：**放开闸门不影响额度。** 每日 5 次的上限写在
 * 数据库 ts_use_quota() 里（v_limit := 5，按 Asia/Shanghai 自然日），它只看
 * auth.uid() 和 ts_usage 表，跟邀请码没有任何关系。真正拦成本的地方在数据库，
 * 不在前端这一行开关。
 *
 * v16：导出 PDF 改成自己生成文件。新增 js/pdf.js 与 vendor/modern-screenshot.js，
 * 两者都进预缓存——离线也要能导出历史报告，这是核心功能不是锦上添花。
 * 动到 app.html（多一个 script）、js/app.js（exportPdf 改为转调）、
 * css/print.css 与 css/app.css（.pdf-a4 作用域与进度层），换 VERSION。
 *
 * v17（V2.0）：新增 js/refparse.js（竞品链接解析）、js/xlsx.js（Excel 导出），
 * 两者都进预缓存——导 Excel 与解析链接都要能离线做完，不能因为断网就少一个功能。
 * 动到 app.html（链接入口、调性单选、导出按钮组、两个 script）、js/app.js、
 * js/data.js（官方链接库 + 调性词库 + 规划市场）、js/engine.js、js/ai.js、
 * css/app.css。data.js 变更是最要命的一条：老版本页面配旧 data.js 会没有 ref 字段，
 * 报告里的官方链接整块消失——所以这次必须换 VERSION，不能只覆盖文件。
 *
 * v18：js/pdf.js 改了分页判据（带官方出处的那一条整块走，不再被页底横切），
 * js/engine.js 加了一道拒收（点名的市场还没接规则库时不出结论），
 * js/app.js 跟着加了对应处理。这三处都在已预缓存的文件里，只换 VERSION 即可。
 *
 * v19（V2.1）：data.js 加了 RULES_META（规则库版本）与每条规则的 eff/asof；
 * app.js 的报告头改成读这份 meta，并多两种横幅（旧版 / 过复审期）。
 * 同样必须换 VERSION：旧 app.js 配新 data.js 不会报错，只是永远不显示版本——
 * 静默失效最难查，比报错难查得多。
 *
 * v20（V2.2）：app.js 加了合规条目的问题反馈，xlsx.js 多一张「问题反馈」表
 * （只在真有反馈时出）。同样必须换版本——旧 app.js 不认 record.fb 这个字段，
 * 用户提交的反馈会照常存进记录、但在旧代码上一条都看不见，等于提交了个寂寞。
 *
 * v21（V2.3）：新增 js/demo.js（本地演示模式）。它必须进预缓存——这个功能的存在理由
 * 就是"断网也能演示"，离线拿不到它等于没有。app.html 多了登录框入口与侧栏状态位，
 * app.js 加了 boot 分支与 aiAvailable 短路。这一版必须换 VERSION：
 * 旧 app.html 里没有 demo.js 的 script 标签，旧 app.js 不认 ?demo=1，
 * 结果是打开演示链接照旧停在登录框——用户会以为这个功能根本不存在。
 *
 * v22（2026-11-28）：管理台多了「反馈」一列（app.js 的 fbAdminCell + css/app.css 的 .adm-fb），
 * 配合云端 ts_admin_records 多返回一个 payload->'fb'。必须换 VERSION 的原因是**两者会错配**：
 * 新 app.js 配旧函数 → 每一行都显示破折号，看着像"没人提过反馈"；
 * 旧 app.js 配新函数 → 函数多给的键被忽略，同样看不见。
 * 这一对错配都不会报错，只会安静地显示"没有"——比报错难查得多。
 *
 * v23（2026-11-28）：侧栏分区标题 "Workspace" 改成"工作台"。只有 app.html 一个词，
 * 但 app.html 在预缓存里，不换 VERSION 的话装过的设备会一直显示英文——预览截图里
 * 那一行是评委第一眼看到的位置。
 *
 * v24（2026-11-28）：Excel 导出重排版 + 打印版式。改了 js/xlsx.js（在预缓存里），必须换版本，
 * 否则装过的设备会一直导出旧样式——而旧样式有个真问题：概览第 2 行的长串被压在
 * 一行高的格子里，文字压到下一行上。样式表也换了字体（Calibri → 微软雅黑）、
 * 加了合并单元格、四边框、冻结、筛选、行高计算。
 * 同一版还改了打印：原来六张表一律 A4 横向压一页宽，合规清单 13 列自然宽 57.6cm，
 * Excel 会缩到 47%（11pt 中文变 5.2pt，纸上认不出）；现在宽表走 A3、列宽收窄到
 * 打印后 ≥8pt，数据表每页重复表头。
 *
 * v25（2026-11-28）：AI 解读偶发「没出来」。根因是模型把 JSON 写坏（少括号/混解释/被截断），
 * 原来的做法是直接抛错。现改为 completeJson()：解析失败自动重试一次，marketRead 温度 0.7→0.5。
 * 改了 js/ai.js 与 js/app.js 的提示文案，两者都在预缓存里，必须换版本。 */

var VERSION = 'v25';
var SHELL = 'ts-shell-' + VERSION;
var RUNTIME = 'ts-runtime-' + VERSION;

/* 分享码从 SW 自己的脚本地址上读（注册时由 js/pwa.js 带上）。
 * 不走 importScripts('js/config.js') 的原因：那个请求本身也需要带码才能过网关，
 * 而码又写在 config.js 里——死循环。从 self.location 读，零重复、零循环。
 * 读不到就退回「靠 cookie」，比整个 SW 装不上要好。 */
var CODE = '';
try {
  CODE = new URL(self.location.href).searchParams.get('sharecode') || '';
} catch (e) {}


function withCode(path) {
  if (!CODE) return path;
  return path + (path.indexOf('?') >= 0 ? '&' : '?') + 'sharecode=' + encodeURIComponent(CODE);
}

/* 归一化缓存键：同一个文件不带多个 query 变体 */
function cacheKeyOf(u) {
  var url = (u instanceof URL) ? u : new URL(u, self.location.href);
  return url.origin + url.pathname;
}

/* 每一次网络请求都必须向服务器确认有没有新版。
 *
 * 为什么不能省（这是 v3 才补上的坑）：
 * 站点的静态文件只带 Last-Modified，没有 Cache-Control。这种响应浏览器会
 * 自己用启发式缓存估一个过期时间——大约是「文件距上次改动时长」的一成。
 * 结果就是：文件很久没动、用户这几天又一直在用，估出来的新鲜期能有十几小时，
 * 这十几小时里浏览器压根不发请求，新版本发布了也看不见。
 * 表现为「设置页版本号还是旧的」，而我在服务器上查明明是新的，两边对不上。
 *
 * 'no-cache' 的语义不是「不用缓存」，是「先问一句变没变」：
 * 没变就回 304、0 字节、用本地那份；变了才下载。
 * 服务器实测支持 If-Modified-Since（304），所以这条的代价只有一次往返。
 */
var REVALIDATE = { cache: 'no-cache' };

var ASSET_RE = /\.(?:js|css|png|jpg|jpeg|webp|svg|woff2?|ttf|ico)$/i;

/* 装上就能看见界面的最小集合 */
var PRECACHE = [
  './index.html',
  './app.html',
  './css/tokens.css',
  './css/app.css',
  './css/landing.css',
  './css/print.css',
  './js/config.js',
  './js/data.js',
  './js/engine.js',
  './js/ai.js',
  './js/store.js',
  './js/demo.js',
  './js/cloud.js',
  './js/app.js',
  './js/refparse.js',
  './js/pdf.js',
  './js/xlsx.js',
  './js/pwa.js',
  './vendor/workbuddy-cloud-sdk.js',
  './vendor/modern-screenshot.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(SHELL).then(function (cache) {
      /* 逐个下：单个失败不影响整体，避免一个 404 让 SW 永远装不上。
         但和以前不同的是：这里手工 fetch + put，一是为了带上分享码，
         二是把键归一化，离线时才能按路径命中。 */
      return Promise.all(
        PRECACHE.map(function (path) {
          var abs = new URL(path, self.location.href).href;
          return fetch(withCode(abs), { cache: 'reload', credentials: 'same-origin' })
            .then(function (res) {
              if (!res || res.status !== 200) return null;
              return cache.put(cacheKeyOf(abs), res);
            })
            .catch(function () { return null; });
        })
      );
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (k) {
          if (k !== SHELL && k !== RUNTIME) return caches.delete(k);
          return null;
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function isCloudPath(pathname) {
  return pathname.indexOf('/.cloud/') >= 0 || pathname.indexOf('/.cloud') === 0;
}

/* 失效时用来跳回去的地址。用相对路径，让浏览器按当前 origin 解析。 */
function healTarget() {
  if (!CODE) return '';
  return 'app.html?sharecode=' + encodeURIComponent(CODE);
}

function noticePage(o) {
  var action = o.href
    ? '<a class="go" href="' + o.href + '">' + o.action + '</a>'
    : '';
  var auto = '';
  if (o.href) {
    /* 自动跳一次。用 sessionStorage 挡一下，防止码本身是错的导致无限跳。
       用户能感觉到「自己好了」，而不是对着一个按钮发愣。 */
    auto =
      '<script>(function(){try{if(!sessionStorage.getItem("ts.heal")){' +
      'sessionStorage.setItem("ts.heal","1");location.replace(' +
      JSON.stringify(o.href) + ');}}catch(e){}})();<\/script>';
  }
  var html =
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + o.title + '</title><style>' +
    'html,body{height:100%;margin:0}' +
    'body{display:flex;align-items:center;justify-content:center;background:#f7f9fc;' +
    'font:15px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans SC",sans-serif;' +
    'color:#2a3348;padding:24px}' +
    '.c{max-width:420px;background:#fff;border:1px solid #e4eaf3;border-radius:16px;' +
    'padding:28px 26px;box-shadow:0 8px 30px rgba(10,16,32,.06)}' +
    'h1{font-size:17px;margin:0 0 10px;color:#0a1020}' +
    'p{margin:0 0 8px;color:#46506a;font-size:14px}' +
    '.go{display:block;text-align:center;text-decoration:none;margin-top:16px;padding:11px;' +
    'border-radius:10px;background:#1b4dff;color:#fff;font-size:14px;font-weight:600}' +
    '</style></head><body><div class="c"><h1>' + o.title + '</h1>' + o.body + action +
    '</div>' + auto + '</body></html>';
  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

/* 访问凭据失效：给一条真能走通的路，而不是 reload 死循环 */
function expiredPage() {
  var target = healTarget();
  if (target) {
    return noticePage({
      title: '链接过期了',
      body: '<p>你手上这个地址的访问凭据已经失效。</p>' +
        '<p>正在自动用正确的分享码重新打开。如果没有自动跳，点下面这个按钮。</p>',
      href: target,
      action: '重新打开'
    });
  }
  /* 连码都没有：只能请人重发链接。别给假按钮。 */
  return noticePage({
    title: '链接不完整',
    body: '<p>这个图标的地址里缺少分享码，所以打不开。</p>' +
      '<p>请让给你链接的人重新发一条完整链接（带 <b>?sharecode=</b> 那段），' +
      '在浏览器里打开一次，再回到主屏点图标就能用了。</p>',
    action: ''
  });
}

function offlinePage() {
  return noticePage({
    title: '现在连不上网',
    body: '<p>这个应用的分析结果都存在云端，需要联网才能读取。</p>' +
      '<p>检查一下网络，回来点下面重试。</p>',
    action: ''
  });
}

/* —— 导航请求：先给缓存，再后台更新（stale-while-revalidate）——
 *
 * 2026-11-26 改：这一版之前是**网络优先**。在浏览器标签页里看不出问题——
 * 标签页本身就在一个已存在的窗口里，多等几百毫秒只是「慢一点」。
 * 但从桌面上那个图标冷启动时不是这样：系统要先新建一个独立窗口，
 * 窗口建好后先画自己的底色（深色 Windows 下是深灰），再等 HTML 从网络回来
 * 才画第一帧。这段空窗就是用户报的「先黑屏」。
 *
 * 换成缓存优先后，HTML 从本地磁盘直接返回，空窗被压到几十毫秒以内。
 * 代价是「恰好在发版那一刻打开，可能拿到上一版 HTML」——但 VERSION 一变，
 * activate 里就清空并重新预缓存，所以缓存里几乎总是当前版；
 * 何况这条也让断网启动真的能用（原来的网络优先在离线时要等超时才回缓存）。
 *
 * HTML 内容不因登录态而异（纯静态外壳），所以先给缓存不会串账号。
 */
async function handleNavigate(event, request, url) {
  var key = cacheKeyOf(url);
  var cached = null;
  try { cached = await caches.match(key); } catch (e) { cached = null; }

  if (cached) {
    /* 后台拉一次新版覆盖缓存，下次打开生效。
       故意不 await：让它拖住首帧就白改了。
       但必须挂到 event.waitUntil 上——游离的 promise 不受保护，
       事件处理一结束 worker 就可能被浏览器停掉，那次更新会做到一半被掐断。
       这一条是测试抓出来的：第 1 次给旧、第 2 次还是旧，说明后台压根没写进去。
       waitUntil 只延长 worker 的存活，不延长用户等待。 */
    event.waitUntil(
      fetch(request, REVALIDATE).then(function (r) {
        if (!r || r.status !== 200) return null;
        var type = r.headers.get('Content-Type') || '';
        if (type.indexOf('text/html') < 0) return null;
        var copy = r.clone();
        return caches.open(SHELL).then(function (c) { return c.put(key, copy); }).catch(function () {});
      }).catch(function () {})
    );
    return cached;
  }

  /* 没缓存（首次访问，或刚清过）才走网络 */
  try {
    var response = await fetch(request, REVALIDATE);

    if (response && response.status === 200) {
      var type = response.headers.get('Content-Type') || '';
      if (type.indexOf('text/html') >= 0) {
        var copy = response.clone();
        caches.open(SHELL).then(function (cache) { cache.put(key, copy); }).catch(function () {});
      }
      return response;
    }

    /* 403 = 分享码被网关拒了。给自救页，不要 reload 死循环。 */
    if (response && response.status === 403) return expiredPage();

    return offlinePage();
  } catch (err) {
    /* 真离线 */
    var fallback = await caches.match(cacheKeyOf('./app.html'));
    if (fallback) return fallback;
    return offlinePage();
  }
}

/* —— 静态资源：先给缓存，再后台更新 ——
 *
 * 2026-11-26 改。这一处和导航是老问题的新证据：用户说从图标打开「先黑屏」，
 * 我把线上热启动的资源耗时打出来才看见真相——
 *   HTML 从缓存回来只用了 64ms，可 tokens.css / landing.css / config.js / pwa.js
 *   每一个都要等 250ms，first-paint 被拖到 452ms。
 * 也就是说，HTML 早就到了，页面却白不了，因为**样式表还没到，浏览器不肯画**。
 * 那段 250ms 全是每个文件各跑一次网络确认——网络优先在每个资源上都收一遍过路费，
 * 四个文件加起来就是那 450ms 的黑。
 *
 * 改成缓存优先后，CSS/JS 从本地磁盘直接给，first-paint 跟着落到 100ms 附近。
 * 更新靠的是 VERSION：只要 VERSION 一变，activate 就清空并重新预缓存，
 * 缓存里就是新文件了。所以代价仍然是「恰好在发版那一刻打开可能拿到上一版」，
 * 和导航那条同一个量级、同一个兜底。
 */
async function handleAsset(event, request, url) {
  var key = cacheKeyOf(url);
  var hit = null;
  try { hit = await caches.match(key); } catch (e) { hit = null; }

  if (hit) {
    /* 同上：后台更新必须挂在 event.waitUntil 上，否则 worker 一停就断在半路。
     *
     * 还有一处更隐蔽的错（也是测试抓出来的）：原来这里写的是 RUNTIME，
     * 但读的时候用的是 caches.match(key)——它会搜**所有** cache，并且按
     * 创建顺序返回第一个命中的。预缓存的 CSS/JS 在 SHELL 里，SHELL 又先建，
     * 于是后台把新版写进 RUNTIME 也没用：下次读还是 SHELL 里那份旧的。
     * 表现和「后台没更新」一模一样，但原因完全不同——写必须写回会被读到的地方。
     * 统一写 SHELL：它是版本化的，activate 会随 VERSION 一起换掉，语义也一致。 */
    event.waitUntil(
      fetch(request, REVALIDATE).then(function (r) {
        if (!r || r.status !== 200) return null;
        var copy = r.clone();
        return caches.open(SHELL).then(function (c) { return c.put(key, copy); }).catch(function () {});
      }).catch(function () {})
    );
    return hit;
  }

  try {
    var response = await fetch(request, REVALIDATE);
    if (response && response.status === 200) {
      var copy = response.clone();
      caches.open(SHELL).then(function (c) { c.put(key, copy); }).catch(function () {});
    }
    return response;
  } catch (err) {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

/* —— manifest 走缓存优先，离线也能被浏览器读到 —— */
async function handleCacheFirst(request, url) {
  var key = cacheKeyOf(url);
  var hit = await caches.match(key);
  if (hit) return hit;
  try {
    var response = await fetch(request, REVALIDATE);
    if (response && response.status === 200) {
      var copy = response.clone();
      caches.open(RUNTIME).then(function (c) { c.put(key, copy); });
    }
    return response;
  } catch (err) {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;

  var url;
  try { url = new URL(request.url); } catch (e) { return; }

  /* 只处理同源 */
  if (url.origin !== self.location.origin) return;

  /* 云服务接口、对象存储、鉴权——一律不碰 */
  if (isCloudPath(url.pathname)) return;

  /* 图标不拦截：iOS 取 apple-touch-icon 时不认 SW，直连最稳 */
  if (url.pathname.indexOf('/icons/') >= 0) return;

  /* 页面导航 */
  if (request.mode === 'navigate') {
    event.respondWith(handleNavigate(event, request, url));
    return;
  }

  if (url.pathname.indexOf('manifest.json') >= 0) {
    event.respondWith(handleCacheFirst(request, url));
    return;
  }

  if (ASSET_RE.test(url.pathname) || url.pathname === '/' || url.pathname === '') {
    event.respondWith(handleAsset(event, request, url));
  }
});

/* 页面可以主动要求新版本立刻接管 */
self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

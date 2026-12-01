/* TradeScope AI — PWA 装配
 *
 * 只做两件事：注册 Service Worker；在浏览器支持安装时，给一个看得见的入口。
 * 这个文件出任何错都不该影响主流程（分析、保存、报告都不依赖它），所以整体包了 try/catch。
 *
 * 安装入口的显示规则：
 * - 已经在独立窗口里跑（装过了）→ 不显示
 * - 用户手动关掉 → 30 天内不再出现
 * - Chrome / Edge（桌面、安卓）→ 监听 beforeinstallprompt，拿到就显示
 * - iOS Safari → 没有事件可用，改成一句「点分享 → 添加到主屏幕」的引导
 * - 其他情况 → 不显示，别打扰人
 */
(function () {
  'use strict';

  /* ---------------- 1. 注册 Service Worker ---------------- */
  /* 2026-11-26 补的两件事，起因是「改完也发布了，用户那台设备还是旧样子」。
     关机重启没用——浏览器缓存和 SW 缓存都在磁盘上，重启不清它们。

     ① sw 地址必须带 v=<构建号>。
        不带的话，浏览器认定的「这个 SW 脚本」永远是同一个 URL。它确实会在导航时
        问一次有没有新版，但这一步会被 HTTP 缓存和节流拖住（Safari 最长 24 小时）。
        带上构建号之后，每次发版对浏览器来说都是一个**新脚本**，必须重新 install，
        没有商量的余地。scope 不受影响，缓存键也只取 pathname，不受 query 干扰。

     ② 新 SW 接管后自动刷一次。
        sw 里的 skipWaiting + clients.claim 只能让新 SW「接管」，
        已经渲染在屏幕上的那份 HTML/CSS 不会重新解析。用户第一眼看到的仍是旧样式，
        要第二次打开才是新的——这就是「我关机重启了还是没变」的真实机制。
        所以这里在 controller 换人时主动 reload 一次，第一次打开就换新。
        首访不刷（那时本来就没有 controller，claim 会触发一次假变更，刷了只是白闪）。 */
  try {
    var secure = location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1';
    if ('serviceWorker' in navigator && secure) {
      var hadController = !!navigator.serviceWorker.controller;
      var reloadCount = 0;
      try { reloadCount = parseInt(sessionStorage.getItem('ts.sw.reloads') || '0', 10) || 0; } catch (e) {}

      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (!hadController) return;
        /* 最多刷两次：防「两个 SW 来回抢」这种极端情况变成无限刷新 */
        if (reloadCount >= 2) return;
        try { sessionStorage.setItem('ts.sw.reloads', String(reloadCount + 1)); } catch (e) {}
        reloadCount++;
        location.reload();
      });

      window.addEventListener('load', function () {
        /* 必须带分享码：sw.js 自己也是一次网关请求，不带码就是 403，
         * 而 register 失败只会静静 reject——预缓存跟着全空，
         * 表现就是「装完之后断网打不开」。 */
        var code = window.TS_SHARECODE || '';
        var ver = (window.TS_BUILD && window.TS_BUILD.ver) || '';
        var qs = [];
        if (code) qs.push('sharecode=' + encodeURIComponent(code));
        if (ver) qs.push('v=' + encodeURIComponent(ver));
        var swUrl = 'sw.js' + (qs.length ? '?' + qs.join('&') : '');
        navigator.serviceWorker
          .register(swUrl)
          .then(function (reg) {
            /* 主动问一次「sw.js 本身有没有新版」。
             * 浏览器对 SW 脚本的自动更新检查是节流过的（Safari 约 24 小时一次），
             * 而手机装成主屏图标后没有地址栏、没有刷新键，用户连手动刷新的机会都没有。
             * 失败就算了——拿不到新 SW 不影响页面代码更新（那走的是 network-first）。 */
            if (!reg || typeof reg.update !== 'function') return;
            try {
              var p = reg.update();
              if (p && typeof p.catch === 'function') p.catch(function () {});
            } catch (e) { /* update 抛错不影响使用 */ }
          })
          .catch(function () {
            /* 注册失败只是没有离线外壳，不影响使用，不报错给用户看 */
          });
      });
    }
  } catch (e) { /* 忽略 */ }

  /* ---------------- 2. 缩放：交给系统，这里不做任何拦截 ---------------- */
  /* 2026.11.25.2 撤掉的一层保护，记在这里，免得以后有人又加回去。
   *
   * 原来这里拦三样东西：iOS 的 gesturestart/change/end、两指以上的 touchmove、
   * 300ms 内的第二次点击（双击放大）。目的是让页面「固定」，装成主屏应用后
   * 不会被放大着拖走——主屏应用没有地址栏，也没有刷新键。
   *
   * 撤掉的原因：看不清字时不能放大，是比「可能拖偏」更硬的损失。
   * 而且三个都拦全了才自洽——只留双击拦截反而更糟：iOS 放大之后，
   * 双击空白处本来是「缩回原始大小」的手势，被 preventDefault 吃掉之后，
   * 用户放大了就再也回不来，只能退出重开。所以这层整个删掉，不留半套。
   *
   * 页面为什么仍然不会随便乱动：见 css/tokens.css 顶部「页面固定」那条——
   * 不回弹、不横向溢出、不触发下拉刷新，靠的是 CSS，不是事件拦截。 */

  /* ---------------- 2.5 开屏什么时候退 ----------------
   * 直接起因：用户说「桌面打开有时候一闪一闪的，有时候就不会」。
   *
   * 「有时候」这三个字就是线索——它不是一种视觉效果，是一次赛跑。
   * 工作台第一屏要等 TS.cloud.boot()（会话校验；token 要刷新的那几次真的走网络），
   * 而开屏原来是写死 1.1s 自动退场。于是：
   *   boot() 先回来 → 化开时页面已经画好，一点都不闪
   *   boot() 后回来 → 化开时还是一片空白，几百毫秒后内容突然长出来 = 闪
   * 同一台机器、同一个版本，两次打开可以一次闪一次不闪，就是这个原因。
   *
   * 所以退场改由「内容就绪」驱动：
   *   落地页（静态内容，不需要等谁）→ DOM 解析完就开始计
   *   工作台 → 等 js/app.js 在 boot() 落定后发出的 ts:ready
   * 再加一条兜底：3.4s 无条件退。宁可多等一秒，也不能因为脚本挂了永久盖住页面。
   *
   * 为什么不用「固定等 2 秒」这种笨办法：快的时候白等 1 秒，
   * 慢的时候还是不够——它治不了「有时候」，只是把不闪的门槛挪高了一点。 */
  var spl = document.getElementById('splash');
  var MIN_SHOW = 950; /* 短于这个时长就不像一次启动，像闪了一下。
                        必须 ≥ markIn 的 0.95s：方块还没落定就被打断，
                        会从半路直接跳到 markOut 的起点。
                        再长就是白等——退场本来就还有 0.72s。 */
  var splashLeft = false;
  var splashT0 = (window.performance && performance.now) ? performance.now() : Date.now();

  function leaveSplash(why) {
    if (!spl || splashLeft) return;
    splashLeft = true;
    var now = (window.performance && performance.now) ? performance.now() : Date.now();
    var wait = Math.max(0, MIN_SHOW - (now - splashT0));
    setTimeout(function () {
      spl.classList.add('leaving');
      try { spl.setAttribute('data-left', why || ''); } catch (e) {}
    }, wait);
  }
  /* 暴露出去：app.js 在 boot() 落定后会直接调用一次，
     同时也会派发 ts:ready 事件——两条路都留着，任何一条通了就够。 */
  window.TS_LEAVE_SPLASH = leaveSplash;
  document.addEventListener('ts:ready', function () { leaveSplash('ready'); });

  if (spl) {
    /* 落地页没有 boot() 要等，DOM 解析完内容就齐了 */
    var staticPage = !document.body.classList.contains('app-body');
    if (staticPage) {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { leaveSplash('static'); });
      } else {
        leaveSplash('static');
      }
    }
    /* 兜底 */
    setTimeout(function () { leaveSplash('timeout'); }, 3400);
  }

  /* ---------------- 3. 安装入口 ---------------- */
  /* 为什么键名带 .v2：老版本把「装完了」和「用户关掉了」记进同一个键。
     装完那一刻会写一笔，而 localStorage 是跟着 origin 走的——用户把桌面上的
     应用删掉之后，那一笔还在，于是他重新打开网页，安装入口被自己三十天前
     的记录挡在门外，表现就是「找不到下载按钮」。
     换键名等于一次性作废那批旧记录，不用让用户自己去清站点数据。 */
  var DISMISS_KEY = 'ts.install.dismissed.v2';
  var WECHAT_KEY = 'ts.install.wechat';

  /* 老键顺手擦掉。留着不会生效，但会让以后翻 DevTools 的人以为它还在管事。 */
  try { localStorage.removeItem('ts.install.dismissed'); } catch (e) {}
  var bar = document.getElementById('installBar');
  var btn = document.getElementById('installBtn');
  var closeBtn = document.getElementById('installClose');
  var hint = document.getElementById('installHint');
  /* 顶部导航里那个同名入口。加它是因为底部浮条在手机上正好压在指纹条 /
     手势区那条位置，视线不往那儿看；导航栏永远在页面最上面，第一眼就在那儿。 */
  var navBtn = document.getElementById('navInstall');
  if (!bar || !btn) return;

  /* 显隐统一走这里：浮条、导航入口、页面底部留白必须是同一个状态。
     分开写迟早漏一处，表现成「浮条没了但导航里还挂着安装」。 */
  function setEntries(on) {
    bar.hidden = !on;
    if (navBtn) navBtn.hidden = !on;
    try { document.body.classList.toggle('has-install-bar', on); } catch (e) {}
  }

  var deferred = null;
  var mode = '';   /* 'prompt' | 'ios' | 'android' | 'wechat' */

  function standalone() {
    try {
      return window.matchMedia('(display-mode: standalone)').matches ||
        window.navigator.standalone === true;
    } catch (e) { return false; }
  }

  function daysAgo(key, days) {
    try {
      var t = parseInt(localStorage.getItem(key) || '0', 10);
      if (!t) return false;
      return Date.now() - t < days * 24 * 3600 * 1000;
    } catch (e) { return false; }
  }

  function remember(key) {
    try { localStorage.setItem(key, String(Date.now())); } catch (e) {}
  }

  /* 每种环境给不同的话。微信和 iOS 都不可能「点一下就装」，必须说清楚手动怎么做，
     否则用户会以为按钮坏了。
     安卓这里尤其不能糊弄：各家菜单既不同名也不同位置，说错一句用户就找不到，
     只会觉得「这功能是不是坏了」。所以按识别出的浏览器只给他那一条路径。 */
  var COPY = {
    ios: '在 iPhone / iPad 上：点 Safari 底部或顶部的「分享」按钮，往下找到<b>「添加到主屏幕」</b>，再点「添加」。' +
      '装完就像一个普通 App，从主屏点开是全屏的，没有地址栏。' +
      '如果哪天主屏图标打不开，用原来那条<b>完整分享链接</b>在 Safari 里再开一次，就恢复了。',
    wechat: '微信里装不了。点右上角「⋯」，选<b>「在浏览器打开」</b>，' +
      '在浏览器里再点一次安装。装好之后从主屏打开，就不用再经过微信了。'
  };

  /* 电脑上的兜底引导。
   *
   * 为什么要它：桌面 Chrome / Edge 的安装入口原本只靠 beforeinstallprompt 这一个事件。
   * 但那个事件不是「能不能装」的等价物——它只是浏览器**此刻愿不愿意主动提**：
   * 用户卸载过、拒绝过、或者浏览器自己有抑制记录，事件就不来。事件不来，
   * 按钮就永远不出现，而站点本身完全可安装（manifest、图标、SW 全都合格）。
   * 结果就是「想装的人找不到入口」。所以补一条常驻的说明，点开就知道菜单在哪。
   *
   * 2026-11-25 改写：原来是「右上角「…」→「应用」→「安装此站点为应用」」这样一条路径，
   * 而新版 Edge 的菜单里根本没有「应用」这一项（他截图里就是空的）。
   * 现在改成按「最可靠的先」排序：地址栏图标 → 浮条按钮 → 菜单。 */
  function desktopCopy() {
    var ua = UA ? UA.ua : '';
    var edge = /Edg\//i.test(ua);
    /* 桌面浮条是右下角胶囊，只放一行，副行「不用每次输网址…」被 CSS 藏了。
       那句话不能就此消失——它才是"为什么要装"的理由，所以补到面板头上。 */
    var head = '装成 App 之后：不用每次输网址，全屏打开，跟下载的软件一样。<br /><br />';
    var tail = '<br /><br /><b>三处都没有的话：</b>可能是装过、只是桌面图标被删了。' +
      '地址栏输入 <b>' + (edge ? 'edge://apps' : 'chrome://apps') + '</b> 回车，' +
      '列表里有「贸瞰 AI」就右键 → 「创建快捷方式」，勾上桌面。';
    var mid = '<b>② 这条浮条上如果写的是「安装」</b>：直接点它，会弹浏览器自己的安装确认框。' +
      '写的是「怎么装」，说明浏览器这次没主动给按钮，走 ① 或 ③。';
    if (edge) {
      return head + '在电脑上装，按这个顺序找：<br />' +
        '<b>① 地址栏最右边</b>：有个「显示器 + 向下箭头」的小图标，点它就是安装。<br />' +
        mid + '<br />' +
        '<b>③ 右上角「…」</b> → 「应用」→ 「安装此站点为应用」' +
        '（有的版本直接写「安装 贸瞰 AI」，也可能没有这一项，那就是 ① 为主）。' + tail;
    }
    return head + '在电脑上装，按这个顺序找：<br />' +
      '<b>① 地址栏最右边</b>：有个「显示器 + 向下箭头」的小图标，点它就是安装。<br />' +
      mid + '<br />' +
      '<b>③ 右上角「⋮」</b> → 找「安装 贸瞰 AI」或「安装应用」' +
      '（也可能收在「投放、保存和分享」下面）。' + tail;
  }

  /* 安卓各家的菜单叫法和位置都不一样，硬套一句「点右上角 ⋮」会让人找不到。
     键是 UA 里的特征串，值是「告诉他在哪、叫什么」。 */
  var ANDROID_STEPS = {
    huawei: '华为 / 荣耀浏览器：点<b>右下角那四个点</b> → 「添加至」→ 「桌面」。',
    honor: '荣耀浏览器：点<b>右下角那四个点</b> → 「添加至」→ 「桌面」。',
    xiaomi: '小米 / 红米浏览器：点<b>右下角那个「⋮」</b> → 「添加到桌面」。' +
      '菜单里没有的话走「工具箱 → 添加快捷方式」，注意要选<b>「手机桌面」</b>，' +
      '不然只会存成浏览器收藏，桌面上什么都不会出现。',
    oppo: 'OPPO / 一加浏览器：点<b>底部工具栏右侧的菜单</b> → 「添加快捷方式」或「添加到桌面」。' +
      '有的版本这两项藏在「更多」里面。',
    vivo: 'vivo / iQOO 浏览器：点<b>底部右侧三横线</b> → 「添加到桌面」。' +
      '第一屏没看到就点「更多工具」展开。',
    quark: '夸克：点<b>底部中间那三条杠</b> → 「工具箱」→ 「添加到桌面」。',
    uc: 'UC：先把这页收藏，再到收藏列表里<b>长按</b>这一条 → 「添加快捷方式到桌面」。',
    samsung: '三星浏览器：点<b>右上角「⋮」</b> → 「添加页面到」→ 「主屏幕」。',
    chrome: 'Chrome：点<b>右上角「⋮」</b> → 「安装应用」。' +
      '有些版本这一项写的是「添加到主屏幕」，意思一样。',
    edge: 'Edge：点<b>底部中间的「…」</b> → 「添加到手机」→ 「安装」。'
  };

  /* 装完长什么样，得提前说，否则国产机上会以为装了个假 App。
     只有带 Google 服务的 Chrome 和三星机器上的三星浏览器才会装成 WebAPK
     （真正进「设置 → 应用」的那种）；其余一律是带浏览器角标的快捷方式。 */
  var ANDROID_NOTE = '<br /><br />' +
    '<b>装出来是什么样：</b>图标会出现在桌面。点开一般是全屏、没有地址栏；' +
    '如果打开后还带着浏览器的地址栏，说明这个浏览器没按独立窗口打开，' +
    '不影响使用，想更接近 App 就换 Chrome 再装一次。';

  function androidCopy(brand) {
    var step = ANDROID_STEPS[brand] ||
      '点浏览器的菜单，找<b>「安装应用」</b>、<b>「添加到桌面」</b>或<b>「添加到主屏幕」</b>——' +
      '各家叫法不同，Chrome 和三星在右上角，华为和小米在右下角，OPPO、vivo、夸克在底部。';
    return '在安卓上：' + step + ANDROID_NOTE;
  }

  function copyFor(m) {
    /* UA 在下面才赋值，这里防一手，别让「取不到品牌」变成整块引导消失 */
    if (m === 'android') return androidCopy(UA ? UA.brand : '');
    if (m === 'desktop') return desktopCopy();
    return COPY[m] || '';
  }

  function show(m) {
    if (standalone()) return;
    if (m === 'wechat') {
      /* 微信里每次打开都提示会很烦，一周一次够了 */
      if (daysAgo(WECHAT_KEY, 7)) return;
    } else if (daysAgo(DISMISS_KEY, 30)) {
      return;
    }
    mode = m;
    if (hint) {
      hint.innerHTML = copyFor(m);
      hint.hidden = true;
    }
    btn.textContent = m === 'prompt' ? '安装' : (m === 'wechat' ? '怎么办' : '怎么装');
    setEntries(true);
  }

  function hide() {
    setEntries(false);
  }

  var UA = (function () {
    var ua = navigator.userAgent || '';
    var isAndroid = /Android/i.test(ua);
    var platform = navigator.platform || '';
    var iosLike = /iPad|iPhone|iPod/.test(ua) ||
      (platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var wechat = /MicroMessenger/i.test(ua);
    /* 微信、QQ、微博的内置浏览器 UA 里都带 Safari，必须排掉，否则会给出错误的 iOS 引导 */
    var safari = /safari/i.test(ua) &&
      !/chrome|crios|fxios|edgios|android|micromessenger|qq\/|weibo/i.test(ua);

    /* 认浏览器：顺序有意义，先把各家的定制串排掉，最后才轮到 Chrome。
       注意 Chrome 必须最后判、而且要判得严：几乎所有国产浏览器的 UA 都抄了
       「Chrome/内核版本号」，宽松匹配会把它们全都认成 Chrome，然后给出一句
       「点右上角 ⋮」——而它们的菜单根本不在那儿。宁可落到通用说明，也不要认错。 */
    var brand = '';
    if (/HuaweiBrowser/i.test(ua)) brand = 'huawei';
    else if (/HonorBrowser/i.test(ua)) brand = 'honor';
    else if (/MiuiBrowser|XiaoMi\//i.test(ua)) brand = 'xiaomi';
    else if (/HeyTapBrowser|OppoBrowser/i.test(ua)) brand = 'oppo';
    else if (/VivoBrowser/i.test(ua)) brand = 'vivo';
    else if (/Quark/i.test(ua)) brand = 'quark';
    else if (/UCBrowser/i.test(ua)) brand = 'uc';
    else if (/SamsungBrowser/i.test(ua)) brand = 'samsung';
    else if (/EdgA|Edg\//i.test(ua)) brand = 'edge';
    /* 真 Chrome for Android 的 UA 以「Chrome/版本 Mobile Safari/537.36」收尾，
       不带 Version/4.0（那是套壳 WebView 的痕迹），也不带 ; wv（WebView 装不了）。 */
    else if (/Chrome\/[\d.]+ Mobile Safari\/[\d.]+\s*$/i.test(ua) &&
      !/Version\/4\.0|;\s*wv\b/i.test(ua)) brand = 'chrome';

    return { ua: ua, android: isAndroid, ios: iosLike, wechat: wechat, safari: safari, brand: brand,
      /* 电脑上只有 Chromium 系（Chrome / Edge）能把这个站装成应用；
         Firefox、桌面 Safari 走这套流程没有意义，所以兜底引导只给它们两家。 */
      desktop: !isAndroid && !iosLike && !wechat && /Windows NT|Macintosh|X11|CrOS/i.test(ua),
      chromeLike: /Chrome\/\d+/i.test(ua) || /Edg\/\d+/i.test(ua) };
  })();

  /* Chrome / Edge / 安卓 Chrome */
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    /* 微信里就算触发了也别走安装流程，那条路在微信里走不通 */
    if (UA.wechat) return;
    show('prompt');
  });

  (function autoDetect() {
    /* 微信优先判，它的 UA 同时满足 iOS 特征 */
    if (UA.wechat) {
      setTimeout(function () { if (!mode) show('wechat'); }, 300);
      return;
    }
    if (UA.ios && UA.safari) {
      /* 等一下，让 beforeinstallprompt 有机会先来 */
      setTimeout(function () { if (!deferred && !mode) show('ios'); }, 800);
      return;
    }
    /* 安卓非 Chrome（如国产浏览器）没有事件可用，给菜单引导 */
    if (UA.android) {
      setTimeout(function () { if (!deferred && !mode) show('android'); }, 900);
      return;
    }
    /* 电脑上：事件没来不等于装不了，可能只是浏览器不愿主动提（卸载过 / 拒绝过）。
       等足 1.2 秒，事件真来了就用「安装」那条；没来就给一句「菜单在哪儿」。 */
    if (UA.desktop && UA.chromeLike) {
      setTimeout(function () { if (!deferred && !mode) show('desktop'); }, 1200);
    }
  })();

  function runInstall() {
    if (mode === 'prompt' && deferred) {
      deferred.prompt();
      deferred.userChoice.then(function (choice) {
        if (choice && choice.outcome === 'accepted') {
          hide();
        } else {
          remember(DISMISS_KEY);
          hide();
        }
        deferred = null;
      }).catch(function () {
        deferred = null;
      });
      return;
    }
    /* 手动安装的环境：点一下展开步骤说明，再点收起 */
    if (hint) {
      hint.hidden = !hint.hidden;
      btn.textContent = hint.hidden
        ? (mode === 'wechat' ? '怎么办' : '怎么装')
        : '收起';
    }
  }

  btn.addEventListener('click', runInstall);

  if (navBtn) {
    navBtn.addEventListener('click', function () {
      /* 先让浮条出现（可能之前被关掉过），再走完全同一套逻辑——
         两条入口共用一份代码，就不会出现「导航里点了没反应」 */
      setEntries(true);
      runInstall();
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener('click', function () {
      remember(mode === 'wechat' ? WECHAT_KEY : DISMISS_KEY);
      hide();
    });
  }

  window.addEventListener('appinstalled', function () {
    hide();
    /* 这里**不再**记 DISMISS。
       装完之后页面本身就在独立窗口里跑，standalone() 已经把入口挡掉了，
       再记一笔纯属多余；而这一笔的代价很大：localStorage 跟着 origin 走，
       用户哪天把应用卸了、想重装，会被自己三十天前记的这条挡在门外。
       「装完了」和「用户关掉了」是两件事，不能共用一个键。 */
  });
})();

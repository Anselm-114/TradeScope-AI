/* TradeScope AI — 分享码与启动地址
 *
 * 为什么单独一个文件（2026-11 实测，不是推测）：
 * ----------------------------------------------------------------
 * iOS Safari **完全忽略** manifest 的 start_url。实测依据是 Stack Overflow 上被反复
 * 验证的结论：iPhone 上「添加到主屏幕」保存的是**用户点击那一刻地址栏里的 URL**，
 * manifest 的 start_url 只对 Chrome / Edge / 安卓生效。
 *
 * 后果：如果用户在任何一个不带 ?sharecode= 的地址上点了「添加到主屏幕」，
 * 主屏图标就永久钉死在一个 403 地址上。点开是一片「链接不完整」——里面全是写给
 * 开发者的操作指引，普通用户没有任何出路。这就是「装完打不开」的真身。
 *
 * 所以这里的做法是：**让地址栏永远带码**。页面一加载就把 URL 补齐（replaceState
 * 静默改，不刷新、不产生历史记录），这样无论用户在哪一页点添加，存下来的都是
 * 能打开的地址。
 *
 * 这个文件同时被页面和 Service Worker 加载，所以不能假设 window 存在。
 */
(function () {
  'use strict';

  /* 唯一的真实来源。改这里，然后跑同步脚本：
     node ../tools-不发布/sync-sharecode.js
     （那个脚本住在发布目录之外，不会跟着网页上传，
      避免 https://站点/tools/sync-sharecode.js 被任何人下载） */
  var CODE = 'PF545XQTIW';
  var STORE_KEY = 'ts.sharecode';

  /* 构建标识：每次发布改这两行。设置页底部会原样显示。
     为什么要有它——用户没法判断「我这台设备上跑的是不是刚发的那版」，
     浏览器装的 PWA 会缓存旧文件，出了问题也说不清是在哪一版上出的。
     显示的永远是**当前真正执行到的这份 config.js**，所以它不会撒谎。 */
  var BUILD = { ver: '2026.11.28.4', at: '2026-11-28 13:52' };
  try {
    if (typeof window !== 'undefined') window.TS_BUILD = BUILD;
  } catch (e) {}

  /* ---- 邀请码闸门 ----
   * true  = 新账号必须先兑换邀请码才能建号（试点期用来控制规模）
   * false = 谁都能注册，验证码过了就开通
   * 2026-11-26 改成 false。理由：控制规模的目的已经达到，接下来要的是
   * 「谁想用都能用」，不该让人卡在「找发链接的人要一个 16 位码」。
   *
   * 为什么留着开关而不是删掉那套代码：邀请码的表、RPC、管理后台都在，
   * 以后要收回来只改这一行，不用重新写一遍。删代码容易，恢复难。
   *
   * 一件必须说清的事：**这个开关不影响额度**。每日上限写在数据库的
   * ts_use_quota() 里（v_limit := 5，按 Asia/Shanghai 自然日），跟邀请码
   * 一点关系都没有。所以放开闸门不会让任何人多出一次分析，新账号注册完
   * 照样是每天 5 次。真正拦成本的地方在数据库，不在这一行。
   */
  var INVITE_REQUIRED = false;
  try {
    if (typeof window !== 'undefined') window.TS_INVITE_REQUIRED = INVITE_REQUIRED;
  } catch (e) {}

  self.TS_SHARECODE = CODE;

  /* Service Worker 环境：只需要常量，到此为止 */
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  /* 首页上有几个指向 app.html 的链接，本身不带参数。
     sharecode 到 app.html 会自己补回来，但 invite（邀请码）补不回来——
     用户从首页点「进入工作台」，邀请码就丢了，还得手打 16 位。
     所以 DOM 就绪后，把当前 URL 里的这两个参数带到站内相对链接上。

     注意位置：这段必须放在下面那个 try 之前。因为 URL 已经带 sharecode 时，
     那个 try 会 return 出整个函数——写在它后面就永远轮不到执行。 */
  function carryParamsToLinks() {
    try {
      var u = new URL(window.location.href);
      var inv = u.searchParams.get('invite') || '';
      var sc = u.searchParams.get('sharecode') || '';
      if (!inv && !sc) return;
      Array.prototype.forEach.call(document.querySelectorAll('a[href]'), function (a) {
        var href = a.getAttribute('href');
        if (!href) return;
        /* 只碰站内相对链接；外链、mailto、纯锚点一律不动 */
        if (/^(https?:|\/\/|mailto:|tel:|#|javascript:)/i.test(href)) return;
        var hash = '';
        var hi = href.indexOf('#');
        if (hi >= 0) {
          hash = href.slice(hi);
          href = href.slice(0, hi);
        }
        /* 已经带了查询串的不重复加，免得叠成两层 */
        if (href.indexOf('?') >= 0) return;
        var q = [];
        if (sc) q.push('sharecode=' + encodeURIComponent(sc));
        if (inv) q.push('invite=' + encodeURIComponent(inv));
        if (!q.length) return;
        a.setAttribute('href', href + '?' + q.join('&') + hash);
      });
    } catch (e) {
      /* 加不上就退回「进去后手填」，不影响别的 */
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', carryParamsToLinks);
  } else {
    carryParamsToLinks();
  }

  /* 下面的清理逻辑只给页面用。任何一步失败都不该影响页面继续跑。 */
  try {
    var here = new URL(window.location.href);
    var inUrl = here.searchParams.get('sharecode') || '';

    if (inUrl) {
      /* URL 里有码就是最新的事实，记下来供以后缺码时用 */
      try { window.localStorage.setItem(STORE_KEY, inUrl); } catch (e) {}
      /* 页面正常带着码打开了，说明上次那次「失效→自愈」已经成功。
         把标记清掉，这样下一次真过期时还能自动跳，而不是等用户自己点按钮。 */
      try { window.sessionStorage.removeItem('ts.heal'); } catch (e) {}
      return;
    }

    /* URL 里没码：优先用上次记住的（可能是换过的码），没有才用固化的这个 */
    var remembered = '';
    try { remembered = window.localStorage.getItem(STORE_KEY) || ''; } catch (e) {}
    var use = remembered || CODE;

    /* 只补 sharecode，保留原本的路径与 hash。file:// 下 replaceState 会抛，忽略即可。 */
    here.searchParams.set('sharecode', use);
    var next = here.pathname + here.search + here.hash;
    window.history.replaceState(null, '', next);
  } catch (e) {
    /* 地址栏补不上不是致命问题，页面照常工作，只是主屏图标可能存到无码地址 */
  }
})();

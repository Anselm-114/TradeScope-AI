/* TradeScope AI — 竞品链接解析
 *
 * 先把话说在前面，因为这决定了这个模块能做什么、不能做什么：
 *
 * **浏览器端抓不了别人的商品页。** 跨站请求会被 CORS 挡住，即便绕过，
 * 平台还会按 UA / 频次拦，拿回来的多半是一个登录墙或验证码页。
 * 真正的抓取必须在服务端做（服务端代理 + 反爬策略 + 合规审查），
 * 而这一版没有服务端。
 *
 * 所以这里做的是一件**确定能做的事**，并且只做这一件：
 *   从链接本身读出可验证的信息——哪个平台、哪个站点区域、路径里带了哪些商品词、
 *   ASIN / 商品 ID 是什么、有没有搜索关键词参数。
 * 这些全部来自 URL 字符串，不联网、不猜、不带"大概"。
 *
 * 预留的服务端接口写在 TS.refparse.fetch() 里：它现在明确返回 not_available，
 * 将来接上代理只换这一个函数，上层不用改。**不做一个"看起来在抓"的假进度条。**
 */
window.TS = window.TS || {};

(function (TS) {
  'use strict';

  /* 平台识别：域名后缀 → 站点区域。market 只在国内六个已上线市场里给值，
     其余给 null（不硬凑一个"相近市场"，那会误导合规判断）。 */
  var PLATFORMS = [
    {
      re: /(^|\.)amazon\.(de|fr|it|es|nl|pl|se|co\.uk|com|ca|com\.mx|com\.br|co\.jp|sg|ae|sa|com\.au|in|com\.tr)$/i,
      name: 'Amazon',
      zh: '亚马逊',
      market: function (host) {
        var map = {
          'amazon.de': 'DE',
          'amazon.com': 'US',
          'amazon.com.br': 'BR',
          'amazon.co.jp': 'JP',
          'amazon.es': null,
          'amazon.com.mx': null
        };
        return map[host] !== undefined ? map[host] : null;
      }
    },
    { re: /(^|\.)temu\.com$/i, name: 'Temu', zh: 'Temu', market: null },
    { re: /(^|\.)aliexpress\.(com|us|ru)$/i, name: 'AliExpress', zh: '速卖通', market: null },
    { re: /(^|\.)shein\.com$/i, name: 'SHEIN', zh: 'SHEIN', market: null },
    { re: /(^|\.)ebay\.(com|de|co\.uk)$/i, name: 'eBay', zh: 'eBay', market: null },
    { re: /(^|\.)walmart\.com$/i, name: 'Walmart', zh: '沃尔玛', market: 'US' },
    { re: /(^|\.)mercadolivre\.com\.br$/i, name: 'Mercado Livre', zh: 'Mercado Livre（巴西）', market: 'BR' },
    { re: /(^|\.)mercadolibre\.com(\.mx|\.cl)?$/i, name: 'Mercado Libre', zh: 'Mercado Libre（拉美）', market: null },
    { re: /(^|\.)shopee\.(com\.br|vn|co\.th|sg|my|ph|id)$/i, name: 'Shopee', zh: 'Shopee', market: function (h) { return /\.br$/.test(h) ? 'BR' : /\.vn$/.test(h) ? 'VN' : null; } },
    { re: /(^|\.)lazada\.(vn|sg|co\.th|com\.my|co\.id)$/i, name: 'Lazada', zh: 'Lazada', market: function (h) { return /\.vn$/.test(h) ? 'VN' : null; } },
    { re: /(^|\.)coupang\.com$/i, name: 'Coupang', zh: 'Coupang', market: 'KR' },
    { re: /(^|\.)rakuten\.co\.jp$/i, name: 'Rakuten', zh: '乐天', market: 'JP' },
    { re: /(^|\.)1688\.com$/i, name: '1688', zh: '1688', market: null },
    { re: /(^|\.)taobao\.com$/i, name: 'Taobao', zh: '淘宝', market: null },
    { re: /(^|\.)etsy\.com$/i, name: 'Etsy', zh: 'Etsy', market: null },
    { re: /(^|\.)tiktok\.com$/i, name: 'TikTok Shop', zh: 'TikTok Shop', market: null }
  ];

  /* 路径里这些段没有信息量，留着只会把商品词挤掉 */
  var STOP = {
    dp: 1, gp: 1, product: 1, products: 1, item: 1, items: 1, p: 1, s: 1, ref: 1, html: 1,
    aspx: 1, htm: 1, index: 1, detail: 1, details: 1, listing: 1, shop: 1, store: 1,
    www: 1, com: 1, net: 1, co: 1, jp: 1, br: 1, de: 1, us: 1, vn: 1, kr: 1, mx: 1, cl: 1,
    sp: 1, se: 1, th: 1, psc: 1, qid: 1, sr: 1, keywords: 1, keyword: 1, search: 1,
    pd: 1, g: 1, b: 1, ss: 1, i: 1, e: 1, d: 1, m: 1, n: 1, c: 1,
    offer: 1, offers: 1, catalog: 1, goods: 1, page: 1, view: 1, id: 1, pid: 1, sku: 1,
    /* 虚词：留着只会让"商品词"看起来像一串连词 */
    the: 1, for: 1, with: 1, and: 1, und: 1, mit: 1, für: 1, von: 1, dem: 1, der: 1,
    die: 1, das: 1, ein: 1, eine: 1, em: 1, da: 1, do: 1, dos: 1,
    con: 1, para: 1, por: 1, los: 1, las: 1, el: 1, la: 1
  };

  /* 长得像 ID 的东西不是商品词：ASIN、平台内部 ID、`ref=sr_1_3` 这类片段。
     混进商品名里只会让用户照抄一串乱码。 */
  function looksLikeId(t) {
    if (/[=]/.test(t)) return true;
    if (/^B0[A-Z0-9]{8}$/i.test(t)) return true;
    if (/^[A-Z]{2,4}\d{3,}$/i.test(t)) return true;
    if (/^[a-z]{1,4}\d+$/i.test(t)) return true;
    return false;
  }

  function hostOf(url) {
    return String(url || '')
      .replace(/^[a-z]+:\/\//i, '')
      .split('/')[0]
      .split('?')[0]
      .toLowerCase();
  }

  /* www 只是前缀，不是站点身份。带不带 www 的 amazon.de 是同一个站点。 */
  function bare(h) {
    return String(h || '').replace(/^www\./i, '');
  }

  function tokens(str) {
    var out = [];
    String(str || '')
      .split(/[-_/\s+%,.()]+/)
      .forEach(function (w) {
        var t = w.trim();
        if (!t) return;
        if (t.length < 2 && !/[\u4e00-\u9fff]/.test(t)) return;
        if (STOP[t.toLowerCase()]) return;
        if (looksLikeId(t)) return;
        if (/^[0-9]+$/.test(t)) return; /* 纯数字是变体 ID，不是商品词 */
        if (t.length > 30) return;
        if (out.indexOf(t) < 0) out.push(t);
      });
    return out;
  }

  /* Amazon 的 ASIN 是唯一能拿去自己复核的稳定锚点，单独抓出来 */
  function asinOf(url) {
    var m =
      String(url).match(/\/(?:dp|gp\/product|product)\/([A-Z0-9]{10})(?:[/?#]|$)/i) ||
      String(url).match(/[?&]asin=([A-Z0-9]{10})(?:[&#]|$)/i);
    return m ? m[1].toUpperCase() : '';
  }

  function parse(raw) {
    var input = String(raw || '').trim();
    if (!input) return { ok: false, reason: 'empty', message: '先把链接贴进来' };

    /* 允许用户只贴域名后半截（很多人从 App 里复制出来不带协议） */
    var url = input;
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url.replace(/^\/+/, '');

    var host = '';
    var pathname = '';
    var search = '';
    try {
      var u = new URL(url);
      host = u.hostname.toLowerCase();
      pathname = u.pathname;
      search = u.search;
    } catch (e) {
      return { ok: false, reason: 'invalid', message: '这不像一个网址。从浏览器地址栏整条复制过来再试。' };
    }

    if (!/\./.test(host)) {
      return { ok: false, reason: 'invalid', message: '网址里没有域名，检查一下是不是复制少了。' };
    }

    var hit = null;
    for (var i = 0; i < PLATFORMS.length; i++) {
      if (PLATFORMS[i].re.test(host)) {
        hit = PLATFORMS[i];
        break;
      }
    }

    var marketCode = null;
    if (hit && typeof hit.market === 'function') marketCode = hit.market(bare(host));
    else if (hit) marketCode = hit.market;

    /* 商品词：路径里最长的几段通常就是商品名（Amazon 把 slug 放在 /dp/ 前面） */
    var segs = pathname.split('/').filter(Boolean);
    var words = [];
    segs.forEach(function (seg) {
      var dec = seg;
      try {
        dec = decodeURIComponent(seg);
      } catch (e) {}
      words = words.concat(tokens(dec));
    });

    /* 搜索关键词参数也是真实信息：说明用户是从搜索结果页复制的 */
    var qs = '';
    try {
      var sp = new URL(url).searchParams;
      qs = sp.get('k') || sp.get('q') || sp.get('keywords') || sp.get('keyword') || '';
    } catch (e) {}
    if (qs) words = tokens(qs).concat(words);

    /* 去重保序，最多 8 个 */
    var seen = {};
    words = words.filter(function (w) {
      var k = w.toLowerCase();
      if (seen[k]) return false;
      seen[k] = 1;
      return true;
    });

    var asin = asinOf(url);

    return {
      ok: true,
      url: url,
      host: host,
      platform: hit ? hit.name : '',
      platformZh: hit ? hit.zh : '未识别的站点',
      known: !!hit,
      marketCode: marketCode,
      asin: asin,
      words: words.slice(0, 8),
      hasQuery: !!qs,
      /* 这段话会原样显示在界面上，所以它必须准确：我们读的是链接，不是页面 */
      message: hit
        ? '已识别为 ' + hit.zh + (marketCode ? '（对应市场：' + marketCode + '）' : '') + '。以下内容只来自链接本身。'
        : '没识别出平台，但仍能从链接里取出几个商品词。以下内容只来自链接本身。'
    };
  }

  /* 预留的服务端抓取接口。现在是明确不可用，不是"正在加载"。
     将来接上代理，改成返回 Promise<{title, price, bullets, images}> 即可，
     上层只需要判断 ready。 */
  function fetchPage() {
    return Promise.reject({
      code: 'not_available',
      message: '这一版没有服务端代理，抓不了别人的商品页。现在能做的只有解析链接本身。'
    });
  }

  TS.refparse = {
    ready: false, /* ← 唯一的开关。改成 true 之前，界面不会假装能抓页面 */
    parse: parse,
    fetch: fetchPage,
    _platforms: PLATFORMS,
    _tokens: tokens
  };
})(window.TS);

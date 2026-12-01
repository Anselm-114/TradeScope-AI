/* TradeScope AI — 报告导出 PDF（真正生成文件，不依赖打印）
 *
 * 为什么要有这个文件
 * ----------------------------------------------------------------
 * 原来「导出 PDF」是 window.print() + print.css。这条路在桌面上成立，
 * 在手机上不行，而且是**静默失败**：iOS 从主屏图标打开时 print 被 WebKit
 * 直接吞掉（bug 325259 / 327504），华为/小米自带浏览器把 print 的响应逻辑
 * 整个去掉了。用户看到的是「点了没反应」，还以为产品坏了。
 *
 * 之前的做法是「弹一层说明，让他去 Safari 里重开」—— 那等于把问题推给用户。
 * 2026-11-26 用户明确说了：要的是最后能直接打印成 PDF 的格式，电脑手机都要。
 *
 * 所以改成自己生成 PDF 文件：
 *   报告 DOM → 按 A4 宽度重排 → 逐页截图 → 打包成 PDF → 下载
 * 这条路不需要浏览器的打印能力，任何能跑 JS 的地方都能用。
 *
 * 技术选择（都试过，不是拍脑袋）
 * ----------------------------------------------------------------
 * 1) 不用 html2canvas —— 它不支持 CSS Grid，而报告的头图区、评分区全是 grid。
 *    截出来元素会堆在一起。
 * 2) 用 modern-screenshot —— 走 SVG foreignObject，由浏览器自己渲染，
 *    CSS 支持度和屏幕完全一致。29KB，按需加载（只有点了导出才去取）。
 * 3) PDF 容器自己拼，不引 jsPDF —— 一份「每页一张 JPEG」的 PDF，
 *    结构就十几个对象，自己写 80 行就够，省 350KB。平台不做 gzip，
 *    这 350KB 是实打实要用户掏流量和等待的。
 * 4) 不用 @media print 的样式 —— 导出这条路根本没有「打印」这个动作，
 *    媒体查询按设备类型走，一条都不会命中。所以另写了 .pdf-a4 作用域
 *    （在 css/print.css 末尾），两边内容是一对，测试在守。
 *
 * 分页
 * ----------------------------------------------------------------
 * 不能按固定高度硬切 —— 会把表格的一行、段落的一行切成两半（第一版就切了）。
 * 所以先量出所有「原子块」（叶子级、不会再拆的块元素）的上下边界，
 * 再贪心装箱：下一个原子放不进当前页，就在上一个原子的底边断页。
 * 遇到单个原子比整页还高（超长段落），才退化成硬切。
 *
 * 已知代价，不藏
 * ----------------------------------------------------------------
 * · PDF 里的文字是位图，不能选中、不能搜索。要向量文字就必须内嵌中日韩字体
 *   （5–10MB），对手机流量来说不划算。打印和存档够用。
 * · 一份 7 页的报告生成约 4 秒，中途有进度层，不会让人干等。
 */
(function () {
  'use strict';

  var LIB_URL = 'vendor/modern-screenshot.js';

  /* 695 × 1009 px = A4 内容区 184mm × 267mm（@96dpi，14mm 上 / 16mm 下 / 13mm 左右）
     为什么宽度定 695：15px 正文 ÷ 96 × 25.4 = 3.97mm = 11.25pt，正好是文档正文该有的字号。
     也就是说容器宽度定对了，屏幕上的字号一个都不用改，打印出来就是对的。 */
  var PAGE_W = 695;
  var PAGE_H = 1009;

  /* 2.3 倍：695 → 1599px 宽，在 A4 上是 221dpi。
     打印够清楚（正文笔画不糊），体积约是 2.6 倍的六成，生成也快两成。
     往上调有代价：每页多 40% 字节、每页多 0.2 秒，而 2.6 倍肉眼在屏幕上看不出差别。 */
  var SCALE = 2.3;
  var QUALITY = 0.85;
  var MAX_PAGES = 40;   /* 再长就不是报告，是年鉴了；超过直接说清楚，别让人等 5 分钟 */

  /* A4 在 PDF 里的单位是 pt（1/72 英寸） */
  var A4_W = 595.28;
  var A4_H = 841.89;
  var MG_L = 36.85;     /* 13mm */
  var MG_T = 39.69;     /* 14mm */
  var MG_B = 45.35;     /* 16mm */
  var CONTENT_W = 521.57; /* 184mm */

  var libPromise = null;

  /* ---------------- 渲染库：按需加载 ---------------- */

  function loadLib() {
    if (window.modernScreenshot) return Promise.resolve(window.modernScreenshot);
    if (libPromise) return libPromise;
    libPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = LIB_URL;
      s.async = true;
      s.onload = function () {
        if (window.modernScreenshot) resolve(window.modernScreenshot);
        else reject(new Error('渲染库加载完了，但没有可用接口'));
      };
      s.onerror = function () {
        libPromise = null;   /* 允许下次重试，别把一次网络抖动变成永久失效 */
        reject(new Error('渲染库没取到，检查一下网络'));
      };
      document.head.appendChild(s);
    });
    return libPromise;
  }

  /* ---------------- 小工具 ---------------- */

  function raf2() {
    return new Promise(function (res) {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { res(); });
      });
    });
  }

  function tip(msg, isErr) {
    var host = document.getElementById('toastHost');
    if (!host) return;
    var el = document.createElement('div');
    el.className = 'toast' + (isErr ? ' err' : '');
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transition = 'opacity .25s';
      setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 260);
    }, isErr ? 4600 : 2600);
  }

  /* ---------------- 进度层 ---------------- */

  function busy() {
    var host = document.createElement('div');
    host.className = 'pdf-busy';
    host.setAttribute('role', 'dialog');
    host.setAttribute('aria-modal', 'true');
    host.setAttribute('aria-live', 'polite');
    host.innerHTML =
      '<div class="pdf-busy-card">' +
      '<p class="t">正在生成 PDF</p>' +
      '<p class="s"></p>' +
      '<div class="pdf-busy-bar"><i></i></div>' +
      '</div>';
    document.body.appendChild(host);

    var t = host.querySelector('.t');
    var s = host.querySelector('.s');
    var bar = host.querySelector('.pdf-busy-bar i');

    return {
      set: function (title, sub, pct) {
        if (title) t.textContent = title;
        if (sub) s.textContent = sub;
        if (typeof pct === 'number') {
          bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
        }
      },
      close: function () {
        if (host.parentNode) host.parentNode.removeChild(host);
      }
    };
  }

  /* ---------------- 失败层 ----------------
   * 不再说「你去 Safari 里重新打开」。那是把活儿推回给用户。
   * 这里给的是：这次卡在哪一步、还剩哪条路能走。 */

  function failOverlay(reason, canPrint) {
    var host = document.createElement('div');
    host.className = 'modal-host';
    host.setAttribute('role', 'dialog');
    host.setAttribute('aria-modal', 'true');

    var box = document.createElement('div');
    box.className = 'modal pdf-fail';

    var h = document.createElement('h3');
    h.textContent = '这次没能生成文件';

    var p = document.createElement('p');
    p.className = 'pdf-help-body';
    p.textContent = canPrint
      ? '可以直接生成的那条路没走通，但还有一种办法能拿到 PDF。'
      : '换个时间再试一次通常就好，不用怀疑是自己操作错了。';

    var why = document.createElement('p');
    why.className = 'why';
    why.textContent = reason || '未知原因';

    var actions = document.createElement('div');
    actions.className = 'actions';

    var btnOk = document.createElement('button');
    btnOk.type = 'button';
    btnOk.className = canPrint ? 'btn btn-ghost' : 'btn btn-primary';
    btnOk.textContent = '知道了';

    var btnPrint = null;
    if (canPrint) {
      btnPrint = document.createElement('button');
      btnPrint.type = 'button';
      btnPrint.className = 'btn btn-primary';
      btnPrint.textContent = '改用打印另存为 PDF';
    }

    if (btnPrint) actions.appendChild(btnPrint);
    actions.appendChild(btnOk);

    box.appendChild(h);
    box.appendChild(p);
    box.appendChild(why);
    box.appendChild(actions);
    host.appendChild(box);
    document.body.appendChild(host);

    function close() {
      document.removeEventListener('keydown', onKey);
      if (host.parentNode) host.parentNode.removeChild(host);
    }
    function onKey(e) {
      if (e.key === 'Escape') close();
    }
    btnOk.addEventListener('click', close);
    if (btnPrint) {
      btnPrint.addEventListener('click', function () {
        close();
        setTimeout(function () {
          try { window.print(); } catch (e) {}
        }, 60);
      });
    }
    host.addEventListener('click', function (e) {
      if (e.target === host) close();
    });
    document.addEventListener('keydown', onKey);
    try { btnOk.focus(); } catch (e) {}
  }

  /* ---------------- 搭 A4 舞台 ----------------
   * 用同一份 DOM 反复渲染每一页，靠改 top 偏移换页，
   * 而不是每页重新 innerHTML —— 那样每一页都要重新加载一次商品图。 */

  function buildStage(reportEl) {
    var win = document.createElement('div');
    win.id = 'pdfWin';
    win.style.cssText =
      'position:fixed;left:-20000px;top:0;' +
      'width:' + PAGE_W + 'px;height:' + PAGE_H + 'px;' +
      'overflow:hidden;background:#fff;z-index:-1;';

    var stage = document.createElement('div');
    stage.id = 'pdfStage';
    /* app-body：报告样式依赖它（正文行高、颜色都在这里定义）。
       pdf-a4：把打印版的修正规则挂上去（见 css/print.css 末尾）。 */
    stage.className = 'app-body pdf-a4';
    stage.style.cssText =
      'position:absolute;left:0;top:0;width:' + PAGE_W + 'px;' +
      'background:#fff;padding:0;margin:0;';
    stage.innerHTML = reportEl.outerHTML;

    win.appendChild(stage);
    document.body.appendChild(win);
    return { win: win, stage: stage };
  }

  function teardown(win) {
    if (win && win.parentNode) win.parentNode.removeChild(win);
  }

  /* 等商品图加载完。等不到也不能卡死——图没出来就先出 PDF，
     总比让人对着一个转圈等到放弃强。 */
  function waitImages(scope) {
    var imgs = Array.prototype.slice.call(scope.querySelectorAll('img'));
    if (!imgs.length) return Promise.resolve();
    return Promise.all(imgs.map(function (img) {
      if (img.complete && img.naturalWidth > 0) {
        return ('decode' in img) ? img.decode().catch(function () {}) : Promise.resolve();
      }
      return new Promise(function (res) {
        var done = false;
        function fin() {
          if (done) return;
          done = true;
          res();
        }
        img.addEventListener('load', fin);
        img.addEventListener('error', fin);
        setTimeout(fin, 6000);
      });
    }));
  }

  /* ---------------- 量原子块 ----------------
   * 把报告拆成一个个「原子」：每个原子要么整块进一页，要么整块进下一页。
   * 切点落在原子之间，所以不会把一行字、一张表格行劈成两半。
   *
   * 两种东西不允许再往内拆：
   *   1) 卡片（有圆角或完整边框的框）：拆开就是「上半张在上一页、下半张在下一页」，
   *      而且标题会留在上一页、内容跑到下一页。第一版就出现了这个问题：
   *      第 7 页顶部直接从「✓ 商品名称」开始，上面的小标题孤零零躺在第 6 页。
   *      判据用 border-radius > 0 —— 卡片都有圆角，而 .rp-sec 这种分隔容器的
   *      圆角是 0，仍然允许拆（它一条能有 800px 高，不拆就会大片留白）。
   *   2) 小到不值得拆的块（< 90px，三四行字以内）。
   */

  function isCardBox(el) {
    var cs = window.getComputedStyle(el);
    if ((parseFloat(cs.borderTopLeftRadius) || 0) > 0) return true;
    var bg = cs.backgroundColor;
    var hasBg = bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)';
    if (!hasBg) return false;
    return ['Top', 'Right', 'Bottom', 'Left'].every(function (k) {
      return (parseFloat(cs['border' + k + 'Width']) || 0) > 0;
    });
  }

  function isHeading(el) {
    if (/^H[1-6]$/.test(el.tagName)) return true;
    var cs = window.getComputedStyle(el);
    var fw = parseInt(cs.fontWeight, 10) || 400;
    if (fw < 600) return false;
    if (el.children.length) return false;
    var t = (el.textContent || '').trim();
    return t.length > 0 && t.length < 40;
  }

  function collectAtoms(stage) {
    var base = stage.getBoundingClientRect().top;
    var out = [];

    (function walk(node) {
      var kids = node.children;
      for (var i = 0; i < kids.length; i++) {
        var el = kids[i];
        var cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (cs.position === 'fixed' || cs.position === 'absolute') continue;

        var r = el.getBoundingClientRect();
        if (r.height < 1) continue;

        /* 除了卡片，还有一种东西必须整块走：**带官方出处的那一条**。
           .comp-item 既没圆角也没底色，按卡片判据它不算卡片，于是允许往里拆；
           拆开之后「义务在哪一页、出处翻到下一页」，读者对不上号——
           v2 加了出处块之后，这种切法才变得常见（块变高了）。
           判据直接看内容而不是看类名：谁肚子里装了 .comp-ref，谁就整块走。 */
        var keepWhole = isCardBox(el) || !!el.querySelector('.comp-ref');
        var canSplit = r.height > 90 && !(r.height <= PAGE_H * 0.92 && keepWhole);

        var hasBlockChild = false;
        if (canSplit) {
          for (var j = 0; j < el.children.length; j++) {
            var k = el.children[j];
            var ks = window.getComputedStyle(k);
            if (ks.display === 'none') continue;
            if (ks.display === 'inline' || ks.display === 'inline-block') continue;
            if (k.getBoundingClientRect().height < 1) continue;
            hasBlockChild = true;
            break;
          }
        }

        if (canSplit && hasBlockChild) {
          walk(el);
          continue;
        }

        var top = r.top - base;
        out.push({
          top: top,
          bottom: top + r.height,
          h: r.height,
          heading: hasBlockChild ? false : isHeading(el)
        });
      }
    })(stage);

    out.sort(function (a, b) { return a.top - b.top; });
    return out;
  }

  /* ---------------- 装箱分页 ----------------
   * 贪心装箱 + 两条排版规约：
   *   · 不在标题后面断页（标题在页底、内容在下一页，叫 orphan heading，
   *     打印出来像排版事故）
   *   · 断点只落在原子边界上
   */

  function paginate(atoms, totalH) {
    var pages = [];
    var start = 0;
    var cursor = 0;
    var lastIdx = -1;

    function cutAt(at) {
      if (at > start + 8) pages.push([start, at]);
      start = at;
      cursor = at;
      lastIdx = -1;
    }

    /* 游标只能往前走。
       同一行的两栏（grid 里左右两个列表）top 相同、bottom 不同，谁先谁后
       取决于排序是否稳定。如果后处理的是矮的那一栏，直接 cursor = a.bottom
       就把游标推回去了 —— 切点会落进旁边那一栏的中间，把一列字劈成两半。
       第一版就踩了这个坑：第 3 页底部的列表被切掉半个字。 */
    function place(i) {
      var a = atoms[i];
      if (a.bottom > cursor) {
        cursor = a.bottom;
        lastIdx = i;
      }
    }

    for (var i = 0; i < atoms.length; i++) {
      var a = atoms[i];

      if (a.bottom - start <= PAGE_H) {
        place(i);
        continue;
      }

      /* 这一块放不下了，要在当前页断 */
      if (lastIdx >= 0 && atoms[lastIdx].heading) {
        /* 页底正好是个标题 —— 把它一起推到下一页，别让它孤零零挂着 */
        var back = lastIdx > 0 ? atoms[lastIdx - 1].bottom : atoms[lastIdx].top;
        if (back > start + 8) {
          cutAt(back);
          if (a.bottom - start <= PAGE_H) {
            place(i);
            continue;
          }
        }
      }

      if (cursor > start + 8) {
        cutAt(cursor);
        if (a.bottom - start <= PAGE_H) {
          place(i);
          continue;
        }
      }

      /* 走到这里说明单个原子比整页还高（超长段落/超长卡片），只能硬切。
         按整页高度切，不留下一条几像素的尾巴单独占一页。 */
      while (a.bottom - start > PAGE_H) {
        pages.push([start, start + PAGE_H]);
        start += PAGE_H;
        cursor = start;
        lastIdx = -1;
      }
      place(i);
    }

    if (totalH > start) pages.push([start, Math.min(totalH, start + PAGE_H)]);

    /* 去掉高度几乎为零的尾页（浮动、margin 塌陷都会留一条缝） */
    return pages.filter(function (p) { return p[1] - p[0] > 8; });
  }

  /* ---------------- 渲染一页 ---------------- */

  function renderPage(ms, win, stage, top, h) {
    win.style.height = h + 'px';
    stage.style.top = (-top) + 'px';

    return raf2().then(function () {
      return ms.domToCanvas(win, {
        width: PAGE_W,
        height: h,
        scale: SCALE,
        backgroundColor: '#ffffff'
      });
    }).then(function (canvas) {
      return new Promise(function (resolve, reject) {
        canvas.toBlob(function (b) {
          if (!b) {
            canvas.width = canvas.height = 0;
            return reject(new Error('第 ' + (Math.round(top / PAGE_H) + 1) + ' 页转图片失败'));
          }
          var fr = new FileReader();
          fr.onload = function () {
            var bytes = new Uint8Array(fr.result);
            var w = canvas.width;
            var ch = canvas.height;
            /* 立刻放掉画布内存：一页 1807×2600 是 18MB，
               7 页攒着不放，手机上会被浏览器回收掉整个标签页 */
            canvas.width = canvas.height = 0;
            resolve({ bytes: bytes, w: w, h: ch });
          };
          fr.onerror = function () {
            canvas.width = canvas.height = 0;
            reject(new Error('第 ' + (Math.round(top / PAGE_H) + 1) + ' 页读取失败'));
          };
          fr.readAsArrayBuffer(b);
        }, 'image/jpeg', QUALITY);
      });
    });
  }

  /* ---------------- 拼 PDF ----------------
   * 结构：Catalog → Pages → 每页（Page + Image + Contents）。
   * 图片用 DCTDecode 直接内嵌原始 JPEG 字节，PDF 阅读器原生支持，不用重新编码。
   */

  function buildPdf(images) {
    var parts = [];
    var total = 0;
    var offs = {};

    function put(u8) {
      parts.push(u8);
      total += u8.length;
    }
    function ascii(s) {
      var n = s.length;
      var u = new Uint8Array(n);
      for (var i = 0; i < n; i++) u[i] = s.charCodeAt(i) & 0xff;
      put(u);
    }
    function begin(n) {
      offs[n] = total;
      ascii(n + ' 0 obj\n');
    }
    function end() {
      ascii('\nendobj\n');
    }
    function num(v) {
      return (Math.round(v * 100) / 100).toString();
    }

    /* 第二行那四个字节是给工具看的「我是二进制文件」标记。
       少了它，有些老阅读器会按文本处理，图片流就被改坏了。 */
    ascii('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');

    var n = images.length;
    var count = 2 + n * 3;

    begin(1);
    ascii('<< /Type /Catalog /Pages 2 0 R >>');
    end();

    var kids = [];
    for (var p = 0; p < n; p++) kids.push((3 + p * 3) + ' 0 R');
    begin(2);
    ascii('<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + n + ' >>');
    end();

    for (var i = 0; i < n; i++) {
      var img = images[i];
      var pageId = 3 + i * 3;
      var imgId = pageId + 1;
      var contId = pageId + 2;

      /* 图按内容区宽度铺满，高度按像素比例。超高了就等比缩，
         保证不会跑出纸外（硬切出来的最后一页可能偏高）。 */
      var wPt = CONTENT_W;
      var hPt = CONTENT_W * (img.h / img.w);
      var maxH = A4_H - MG_T - MG_B;
      if (hPt > maxH) {
        var k = maxH / hPt;
        wPt *= k;
        hPt = maxH;
      }
      var xPt = MG_L + (CONTENT_W - wPt) / 2;
      var yPt = A4_H - MG_T - hPt;

      begin(pageId);
      ascii(
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + num(A4_W) + ' ' + num(A4_H) + ']' +
        ' /Resources << /XObject << /Im0 ' + imgId + ' 0 R >> >>' +
        ' /Contents ' + contId + ' 0 R >>'
      );
      end();

      begin(imgId);
      ascii(
        '<< /Type /XObject /Subtype /Image /Width ' + img.w + ' /Height ' + img.h +
        ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode' +
        ' /Length ' + img.bytes.length + ' >>\nstream\n'
      );
      put(img.bytes);
      ascii('\nendstream');
      end();

      var stream = 'q ' + num(wPt) + ' 0 0 ' + num(hPt) + ' ' + num(xPt) + ' ' + num(yPt) + ' cm /Im0 Do Q\n';
      begin(contId);
      ascii('<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream');
      end();
    }

    var xref = total;
    ascii('xref\n0 ' + (count + 1) + '\n');
    ascii('0000000000 65535 f \n');
    for (var o = 1; o <= count; o++) {
      /* 每条恰好 20 字节：10 位偏移 + 空格 + 5 位代次 + 空格 + 类型 + 空格 + 换行。
         少一个字节，整张 xref 表就错位，阅读器直接报「文件已损坏」。 */
      ascii(('0000000000' + (offs[o] || 0)).slice(-10) + ' 00000 n \n');
    }
    ascii('trailer\n<< /Size ' + (count + 1) + ' /Root 1 0 R >>\n');
    ascii('startxref\n' + xref + '\n%%EOF\n');

    var out = new Uint8Array(total);
    var pos = 0;
    for (var q = 0; q < parts.length; q++) {
      out.set(parts[q], pos);
      pos += parts[q].length;
    }
    return new Blob([out], { type: 'application/pdf' });
  }

  /* ---------------- 交付 ---------------- */

  function fileName(reportEl) {
    var t = '';
    var h = reportEl.querySelector('.rp-head h2');
    if (h) t = (h.textContent || '').trim();
    /* 文件名里不能有这些字符，Windows 会直接拒绝保存 */
    t = t.replace(/[\\/:*?"<>|\r\n\t]/g, '').replace(/\s+/g, ' ').slice(0, 40).trim();
    var d = new Date();
    var p = function (x) { return x < 10 ? '0' + x : '' + x; };
    var stamp = d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
    return '贸瞰AI-预检报告' + (t ? '-' + t : '') + '-' + stamp + '.pdf';
  }

  function deliver(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    /* 立刻 revoke 会让还没开始的下载拿到空文件，尤其安卓。
       30 秒足够任何正常的下载启动。 */
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 30000);
  }

  /* ---------------- 主流程 ---------------- */

  function run() {
    var root = document.getElementById('reportRoot');
    var reportEl = root && root.querySelector('.report');
    if (!reportEl) {
      tip('还没生成报告，先生成一份再来导出', true);
      return Promise.resolve(false);
    }

    var name = fileName(reportEl);
    var ui = busy();
    var win = null;
    var ms = null;

    function bail(e) {
      ui.close();
      teardown(win);
      win = null;
      failOverlay(
        (e && e.message) ? e.message : String(e),
        true
      );
      return false;
    }

    ui.set('正在生成 PDF', '准备版面…', 3);

    return loadLib().then(function (lib) {
      ms = lib;

      var b = buildStage(reportEl);
      win = b.win;
      var stage = b.stage;

      return waitImages(stage).then(function () {
        return raf2();
      }).then(function () {
        var totalH = Math.ceil(stage.getBoundingClientRect().height);
        var atoms = collectAtoms(stage);
        var pages = paginate(atoms, totalH);

        if (!pages.length) throw new Error('报告是空的，没有可导出的内容');
        if (pages.length > MAX_PAGES) {
          throw new Error(
            '这份报告有 ' + pages.length + ' 页，超过一次导出的上限（' + MAX_PAGES + ' 页）。' +
            '建议只导出需要的部分，或者用打印另存为 PDF。'
          );
        }

        var images = [];
        var idx = 0;

        function step() {
          if (idx >= pages.length) return Promise.resolve(images);

          var pg = pages[idx];
          var h = Math.min(PAGE_H, Math.round(pg[1] - pg[0]));
          var no = idx + 1;

          ui.set(
            '正在生成 PDF',
            '第 ' + no + ' / ' + pages.length + ' 页',
            8 + (idx / pages.length) * 82
          );

          return renderPage(ms, win, stage, pg[0], h).then(function (img) {
            images.push(img);
            idx += 1;
            return step();
          });
        }

        ui.set('正在生成 PDF', '共 ' + pages.length + ' 页', 6);
        return step();
      });
    }).then(function (images) {
      ui.set('正在封装文件', '加起来…', 94);
      return raf2().then(function () {
        var blob = buildPdf(images);
        teardown(win);
        win = null;
        if (!blob || !blob.size) throw new Error('生成的文件是空的');
        deliver(blob, name);
        ui.close();
        tip('PDF 已生成（' + Math.round(blob.size / 1024) + ' KB），在下载里');
        return true;
      });
    }).catch(bail);
  }

  window.TS = window.TS || {};
  window.TS.pdf = {
    run: run,
    /* 供测试断言用：把内部步骤暴露出来，避免测试只能靠黑盒猜 */
    _internals: {
      PAGE_W: PAGE_W,
      PAGE_H: PAGE_H,
      paginate: paginate,
      collectAtoms: collectAtoms,
      buildPdf: buildPdf,
      /* 分页正确性没法黑盒测：要拿到和导出时同一个舞台、同一批原子，
         才能验证"某一页的底边有没有切进一张卡片里"。 */
      buildStage: buildStage,
      teardown: teardown
    }
  };
})();

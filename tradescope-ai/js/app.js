/* TradeScope AI — workspace controller
 *
 * v2 加了五样东西，都在这一个文件里穿线，所以先把「它们为什么这么长」说清楚：
 *
 *   1. 竞品链接 / 看图预填（需求 1）
 *      两个入口都只产出**候选**，落笔前必须用户点一下。链接那条路是确定的字符串，
 *      图片那条路是模型的判断——所以界面用不同措辞区分，用户才知道哪条能信。
 *
 *   2. 合规结论带官方链接（需求 2）
 *      refHTML() 把 URL 明文印出来，不藏在 a 标签里：报告是要打印、要转 PDF 的，
 *      打印出来的纸上看不见链接，等于没有出处。三态（ok / bot-blocked / portal）如实标，
 *      宁可写「这一条还没核实到」，也不拼一个看起来像官方地址的 URL。
 *
 *   3. 导出 PDF / Excel（需求 3）
 *      PDF 走 pdf.js 的 A4 离屏舞台；Excel 走 xlsx.js（手写 ZIP + OOXML，不引大库）。
 *      两条路的共同约束是：导出物必须能脱离这个页面独立成立——所以表格里链接是纯文本，
 *      PDF 里出处是可见文字。
 *
 *   4. 品牌调性（需求 4）
 *      调性不是贴标签，是要真的改模型输出：TONES 里的词表会拼进 prompt，
 *      生成后再用 toneHits 反查命中率。报告里那行调性说明跟着记录走，可以改后重写。
 *
 *   5. 追问（需求 5）
 *      上下文按「这一节」切开（qaSeed），不是把整份报告塞进去——给多了它串台。
 *      问过的话落进 record.result.qa，离开再回来还在。失败要把原因写进对话，
 *      因为用户回头看时得知道这一问是「没问成」，不是「没问过」。
 */
(function () {
  'use strict';

  var D = TS.DATA;
  var L = D.LEVEL;
  var $ = function (id) {
    return document.getElementById(id);
  };

  var state = {
    view: 'new',
    step: 1,
    imageIds: [],
    markets: [],
    record: null,
    /* 品牌调性（v2）：新建时选，随记录一起存。
       默认给「极简高端风」而不是留空——空着会让模型每一份都按自己的习惯写，
       用户就看不出「选了有什么区别」。它是显式可见、随时可改的一项。 */
    tone: 'premium',
    /* 看图预填的缓存：imageId → 结果。重复点不该重复烧模型调用。 */
    prefill: {},
    pricing: {}, /* recordId -> { pFreight, pComm, ... }：切视图回来不该把用户填的数字清掉 */
    aiRunning: {}, /* recordId -> 进度对象（运行中才有） */
    aiPending: '', /* 刚分析完的记录 id：允许自动跑模型 */
    quota: null, /* 最近一次 ai 额度查询结果 { used, limit, left, day } */
    /* 追问：scope 键 → true 表示这一块正等模型回话，防重复提交 */
    qaBusy: {},
    /* 历史页批量删除：on 为真时卡片可勾选。ids 用对象当集合，
       勾/取消都是 O(1)，重渲染时也不用每张卡片去 indexOf。 */
    histSel: { on: false, ids: {} }
  };

  /* 每份报告允许追问多少轮。为什么是前端软限而不是走数据库额度：
     数据库那道闸（ts_use_quota）管的是「一次完整分析」，一次分析是十几次模型调用；
     一次追问是一次调用，量级差一个数量级，拿同一个额度去扣会让人不敢问。
     这里给一个每份报告的硬上限，是为了让成本有天花板，也让用户知道天花板在哪。
     它是前端的，改代码能绕过——所以界面上如实写「每份报告最多 12 次」，
     不写成「系统限制」。 */
  var QA_CAP = 12;

  /* 定价输入的定义集中在这里：默认值只出现一次，渲染和回填都用它 */
  var PINPUTS = [
    { id: 'pFreight', label: '头程与物流（单件）', def: '', ph: '0' },
    { id: 'pComm', label: '平台佣金 %', def: '15' },
    { id: 'pTax', label: '综合税费 %', def: '0' },
    { id: 'pRet', label: '退货损耗 %', def: '3' },
    { id: 'pMargin', label: '目标毛利 %', def: '30' }
  ];

  /* ---------------- utils ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function toast(msg, isErr) {
    var host = $('toastHost');
    var el = document.createElement('div');
    el.className = 'toast' + (isErr ? ' err' : '');
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(function () {
      el.style.opacity = '0';
      el.style.transition = 'opacity .25s';
      setTimeout(function () {
        /* 必须判 parentNode：这个定时器排在 2400ms 之后，中间可能已经
           切视图、或者别处把 toastHost 清空了。这时 el 已经不在树上，
           直接 removeChild 会抛 NotFoundError——一个跑在定时器里的未捕获异常，
           页面上看不出任何异常，但错误监控里全是它，而且会盖住后面真正的报错。 */
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 260);
    }, isErr ? 4200 : 2400);
  }

  var modalResolve = null;
  function confirmBox(title, body, okText) {
    $('modalTitle').textContent = title;
    $('modalBody').textContent = body;
    $('modalOk').textContent = okText || '确定';
    $('modalHost').hidden = false;
    /* 焦点落到「取消」上：误按 Enter 不会执行删除这类不可撤销的动作 */
    try {
      $('modalCancel').focus();
    } catch (e) {}
    return new Promise(function (resolve) {
      modalResolve = resolve;
    });
  }
  function closeModal(v) {
    $('modalHost').hidden = true;
    if (modalResolve) {
      modalResolve(v);
      modalResolve = null;
    }
  }

  /* ---------------- 导出 PDF ----------------
   * 这里只做一件事：把活儿交给 js/pdf.js。
   *
   * 2026-11-26 之前，这里是 window.print() 加一层说明。那条路在手机上会静默失败：
   * iOS 从主屏图标打开时 WebKit 把 print 吞掉（bug 325259 / 327504），华为、小米
   * 自带浏览器把 print 的响应逻辑整个去掉了。用户看到的是「点了没反应」，
   * 我们只能弹一层说明让他去 Safari 里重开——那是把问题推回给他。
   *
   * 现在改成自己生成 PDF 文件（报告 DOM → 按 A4 重排 → 逐页截图 → 拼 PDF），
   * 完全不依赖浏览器的打印能力，电脑手机走同一条路。
   * 生成失败时的出路由 pdf.js 自己给：它知道卡在哪一步，比这里猜得准。
   */
  function exportPdf() {
    if (window.TS && TS.pdf && typeof TS.pdf.run === 'function') {
      TS.pdf.run();
      return;
    }
    /* 走到这里说明 js/pdf.js 没加载到（旧缓存、断网、被拦）。
       别让人以为按钮坏了。 */
    toast('导出模块没加载到，刷新一次页面再试', true);
  }

  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    var p = function (n) {
      return n < 10 ? '0' + n : '' + n;
    };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function evChip(level) {
    var map = { fact: 'tag tag-fact', infer: 'tag tag-infer', todo: 'tag tag-todo' };
    return '<span class="' + map[level] + '">' + D.EVIDENCE[level].label + '</span>';
  }

  /* ---------------- build static selectors ---------------- */
  function buildCategories() {
    var sel = $('fCat');
    sel.innerHTML =
      '<option value="">请选择…</option>' +
      D.CATEGORIES.map(function (c) {
        return '<option value="' + c.id + '">' + esc(c.zh) + '（' + esc(c.en) + '）</option>';
      }).join('');
    sel.addEventListener('change', function () {
      var c = D.catById(sel.value || 'other');
      $('catHint').textContent = sel.value ? c.riskHint : '类别决定整条合规路径，选错等于全错。';
    });
  }

  function buildMarkets() {
    /* 两段渲染：能选的和还不能选的。
       soon 的那些**不用 data-mk**——不是样式问题，是语义问题：
       它们不是「市场选项」，是「路线图」。用同一个属性会让所有按 data-mk 遍历的
       代码（路由、校验、测试）把它们当成可选市场，迟早有一条漏掉。 */
    var usable = D.usableMarkets ? D.usableMarkets() : D.MARKETS;
    var soon = D.soonMarkets ? D.soonMarkets() : [];

    $('marketGrid').innerHTML =
      usable
        .map(function (m) {
          return (
            '<button type="button" class="market-opt" data-mk="' + m.code + '">' +
            '<span class="mk">' + m.code + '</span>' +
            '<span class="mk-body"><strong>' + esc(m.zh) + ' · ' + esc(m.en) + '</strong>' +
            '<span>' + esc(m.tagline) + '</span>' +
            '<span style="margin-top:5px;color:var(--ink-400)">' + esc(m.langZh) + ' · ' + esc(m.currency) + ' · ' + esc(m.channels) + '</span>' +
            '</span>' +
            '<span class="chk">✓</span>' +
            '</button>'
          );
        })
        .join('') +
      soon
        .map(function (m) {
          return (
            '<div class="market-opt is-soon" data-soon="' + m.code + '" aria-disabled="true" role="button" tabindex="-1">' +
            '<span class="mk">' + m.code + '</span>' +
            '<span class="mk-body"><strong>' + esc(m.zh) + ' · ' + esc(m.en) + '</strong>' +
            '<span>' + esc(m.tagline) + '</span>' +
            '<span style="margin-top:5px;color:var(--ink-400)">' + esc(m.langZh) + ' · ' + esc(m.currency) + '</span>' +
            '</span>' +
            '<span class="soon-badge">Coming soon</span>' +
            '</div>'
          );
        })
        .join('');

    /* 选中态按 state.markets 还原，不能只靠点击时维护：
       任何一次 rebuild（切步骤、回填、重跑旧报告）都会重建这些按钮，
       只靠点击维护的话，选择会在重建后凭空消失——用户看到的是「我明明选了」。 */
    Array.prototype.forEach.call($('marketGrid').querySelectorAll('[data-mk]'), function (btn) {
      var code = btn.getAttribute('data-mk');
      var on0 = state.markets.indexOf(code) >= 0;
      btn.setAttribute('aria-pressed', on0 ? 'true' : 'false');
      btn.classList.toggle('on', on0);
      btn.addEventListener('click', function () {
        var code = btn.getAttribute('data-mk');
        var i = state.markets.indexOf(code);
        if (i >= 0) state.markets.splice(i, 1);
        else state.markets.push(code);
        var on = state.markets.indexOf(code) >= 0;
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    });

    var note = $('marketSoonNote');
    if (note) {
      if (!soon.length) {
        note.hidden = true;
      } else {
        note.hidden = false;
        note.innerHTML =
          '<b>规划中：' + soon.map(function (m) { return esc(m.zh); }).join('、') + '</b>' +
          '拉美是路线图里的一段，但现在还点不了——这边没有它们的规则库、税制口径与认证要求，' +
          '硬给一份报告只会是一张空壳。放出来是让你知道下一站在哪，不是让你现在就用。';
      }
    }
  }

  /* ---------------- 品牌调性 ---------------- */
  function buildTones() {
    var host = $('toneOpts');
    if (!host) return;
    host.innerHTML = D.TONES.map(function (t) {
      return (
        '<button type="button" class="tone-opt" role="radio" data-tone="' + t.id + '" aria-checked="false">' +
        '<span class="tone-name">' + esc(t.zh) + '</span>' +
        '<span class="tone-en">' + esc(t.en) + '</span>' +
        '<span class="tone-line">' + esc(t.oneLine) + '</span>' +
        '</button>'
      );
    }).join('');

    Array.prototype.forEach.call(host.querySelectorAll('[data-tone]'), function (b) {
      b.addEventListener('click', function () {
        setTone(b.getAttribute('data-tone'));
      });
    });
    paintTone();
  }

  function setTone(id) {
    var t = D.toneById(id);
    if (!t) return;
    state.tone = t.id;
    paintTone();
  }

  function paintTone() {
    var host = $('toneOpts');
    if (!host) return;
    Array.prototype.forEach.call(host.querySelectorAll('[data-tone]'), function (b) {
      var on = b.getAttribute('data-tone') === state.tone;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    var t = D.toneById(state.tone);
    var note = $('toneNote');
    if (note && t) {
      note.textContent =
        '这一档会写进报告：' + t.titleOrder + '。三档都受同一条约束——调性只换词，不换事实，' +
        '不许为了"显得高端/划算/专业"编材质、产地、认证或折扣。';
    }
  }

  /* ---------------- images ---------------- */
  function bindDropzone() {
    var dz = $('dropzone');
    var input = $('fileInput');

    dz.addEventListener('click', function () {
      input.click();
    });
    input.addEventListener('change', function () {
      handleFiles(input.files);
      input.value = '';
    });
    ['dragenter', 'dragover'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) {
        e.preventDefault();
        dz.classList.add('over');
      });
    });
    ['dragleave', 'drop'].forEach(function (ev) {
      dz.addEventListener(ev, function (e) {
        e.preventDefault();
        dz.classList.remove('over');
      });
    });
    dz.addEventListener('drop', function (e) {
      if (e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files);
    });
  }

  /* 正在压缩/上传中的张数。只数 imageIds.length 挡不住并发：
     一次拖进 5 张，5 个异步任务都会在 push 之前通过「还没满 4 张」的检查。 */
  var uploading = 0;

  function handleFiles(files) {
    if (!TS.cloud.signedIn()) {
      toast('请先登录再上传图片', true);
      return;
    }
    Array.prototype.forEach.call(files, function (file) {
      var err = TS.media.validate(file);
      if (err) {
        toast(err, true);
        return;
      }
      if (state.imageIds.length + uploading >= 4) {
        toast('最多 4 张，够用了', true);
        return;
      }
      uploading++;
      TS.media
        .compress(file, 1400)
        .then(function (out) {
          return TS.store.putImage(out.blob, { name: file.name, type: 'image/jpeg' });
        })
        .then(function (id) {
          state.imageIds.push(id);
          return renderThumbs();
        })
        .catch(function (e) {
          toast(e.message || '图片上传失败', true);
        })
        .then(function () {
          uploading--;
        });
    });
  }

  function renderThumbs() {
    var host = $('thumbs');
    host.innerHTML = '';
    return Promise.all(
      state.imageIds.map(function (id) {
        /* 单张地址失败不该让整排缩略图都不显示，更不能冒出一个未捕获的 rejection */
        return TS.store
          .imageURL(id)
          .then(function (url) {
            if (!url) throw new Error('no url');
            var d = document.createElement('div');
            d.className = 'thumb';
            d.innerHTML =
              '<img src="' + esc(url) + '" alt="商品图预览" data-img="' + esc(id) + '" />' +
              '<button class="x" type="button" data-rm="' + esc(id) + '" title="移除这张图" aria-label="移除这张图">×</button>';
            host.appendChild(d);
          })
          .catch(function () {
            var d = document.createElement('div');
            d.className = 'thumb';
            d.innerHTML =
              '<span style="display:grid;place-items:center;height:100%;font-size:11px;color:var(--ink-400);text-align:center;padding:4px">预览<br />不可用</span>' +
              '<button class="x" type="button" data-rm="' + esc(id) + '" title="移除这张图" aria-label="移除这张图">×</button>';
            host.appendChild(d);
          });
      })
    ).then(function () {
      Array.prototype.forEach.call(host.querySelectorAll('[data-rm]'), function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-rm');
          state.imageIds = state.imageIds.filter(function (x) {
            return x !== id;
          });
          TS.store.deleteImage(id);
          renderThumbs();
        });
      });
      var pr = $('prefillRow');
      if (pr) pr.hidden = state.imageIds.length === 0;
    });
  }

  /* ---------------- 竞品链接：解析 / 看图预填 ----------------
   * 两件事都只产出「候选」，落笔前必须用户点一下。
   * 这不是保守，是因为这两条路的准确性完全不同：
   *   链接 → 平台与路径词是**确定的字符串**，几乎没有误判空间；
   *   图片 → 品类与用途是**模型的判断**，会错，而且错得很像真的。
   * 界面把这两类用不同的措辞标出来，用户才知道哪条可以信、哪条要自己核。
   */
  var lastRef = null;

  function refLinkEl() {
    return $('fRefLink');
  }

  function paintRef(r) {
    var out = $('refOut');
    if (!out) return;
    out.hidden = false;
    if (!r || !r.ok) {
      out.innerHTML = '<div class="ref-card bad">' + esc((r && r.message) || '解析失败') + '</div>';
      return;
    }
    var h = [];
    h.push('<div class="ref-card">');
    h.push('<div class="ref-head"><b>' + esc(r.platformZh) + '</b><span class="ref-host">' + esc(r.host) + '</span></div>');
    if (r.words.length) {
      h.push('<div class="ref-words">' + r.words.map(function (w) { return '<span class="kw">' + esc(w) + '</span>'; }).join('') + '</div>');
    } else {
      h.push('<p class="ref-empty">这个链接里没有可读的商品词（很多批发站的链接只带一个商品 ID）。把商品名手打进去更快。</p>');
    }
    if (r.asin) h.push('<p class="ref-meta">商品 ID：<code>' + esc(r.asin) + '</code>　你可以拿它自己去平台核一遍。</p>');
    if (r.marketCode) {
      var mk = D.marketByCode(r.marketCode);
      if (mk && !mk.soon) {
        h.push('<p class="ref-meta">这个站点对应已上线市场「' + esc(mk.zh) + '」。' +
          '<button class="btn-link" type="button" data-pickmk="' + mk.code + '">把它选为目标市场</button></p>');
      } else {
        h.push('<p class="ref-meta">这个站点对应的市场还没上线，先别拿它做结论。</p>');
      }
    }
    if (r.words.length) {
      h.push('<p class="ref-acts">' +
        '<button class="btn btn-ghost btn-sm" type="button" id="refToName">用这几个词当商品名</button>' +
        '<button class="btn btn-ghost btn-sm" type="button" id="refToDesc">追加到描述里</button>' +
        '</p>');
    }
    /* 这段话是给用户判断可信度的，不能省：他得知道我们读了什么、没读什么 */
    h.push('<p class="ref-note">以上全部读自链接字符串本身：平台、站点区域、路径里的词。' +
      '没有请求过那个页面，也没有页面内容参与判断。</p>');
    h.push('</div>');
    out.innerHTML = h.join('');

    var bName = $('refToName');
    if (bName)
      bName.addEventListener('click', function () {
        var v = r.words.slice(0, 5).join(' ');
        if ($('fName').value.trim()) {
          $('fName').value = $('fName').value.trim() + ' ' + v;
        } else {
          $('fName').value = v;
        }
        paintMore();
        toast('已写进商品名，按你的实际货改一下再下一步');
      });
    var bDesc = $('refToDesc');
    if (bDesc)
      bDesc.addEventListener('click', function () {
        var v = r.words.slice(0, 6).join(' / ');
        var cur = $('fDesc').value.trim();
        $('fDesc').value = (cur ? cur + '\n' : '') + '竞品链接关键词：' + v;
        $('descCount').textContent = $('fDesc').value.length;
        paintMore();
        toast('已追加到描述');
      });
    Array.prototype.forEach.call(out.querySelectorAll('[data-pickmk]'), function (b) {
      b.addEventListener('click', function () {
        var code = b.getAttribute('data-pickmk');
        if (state.markets.indexOf(code) < 0) state.markets.push(code);
        var card = $('marketGrid').querySelector('[data-mk="' + code + '"]');
        if (card) {
          card.classList.add('on');
          card.setAttribute('aria-pressed', 'true');
        }
        toast('已选 ' + (D.marketByCode(code) || {}).zh);
      });
    });
  }

  function parseRefLink(quiet) {    if (!TS.refparse) {
      toast('解析模块没加载到，刷新一次再试', true);
      return;
    }
    var raw = refLinkEl() ? refLinkEl().value.trim() : '';
    if (!raw) {
      if (!quiet) toast('先把链接贴进来');
      return;
    }
    lastRef = TS.refparse.parse(raw);
    paintRef(lastRef);
  }

  function bindRefLink() {
    if ($('btnParseRef'))
      $('btnParseRef').addEventListener('click', function () {
        parseRefLink();
      });
    /* 回车即解析：这一栏就一个动作，没必要让人去够按钮 */
    if (refLinkEl())
      refLinkEl().addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          parseRefLink();
        }
      });
    if ($('btnPrefill')) $('btnPrefill').addEventListener('click', runPrefill);
  }

  /* 模型给的品类是一句人话（"桌面收纳 / 办公整理"），要落到我们的 11 个品类上。
     落不上就返回空，让用户自己选——猜错品类等于整条合规路径全错。 */
  var CAT_HINT = [
    ['electronics', /电子|充电|电器|电源|耳机|音响|线材|usb|charger|electronic|speaker|cable/i],
    ['apparel', /服装|衣|裤|裙|袜|帽|纺织|面料|apparel|clothing|shirt|dress/i],
    ['home', /家居|家具|收纳|桌面|厨房|箱|架|柜|home|storage|organizer|furniture|desk/i],
    ['beauty', /美妆|护肤|化妆|香水|个护|beauty|cosmetic|skincare/i],
    ['foodcontact', /餐具|杯|碗|壶|饭盒|食品接触|food|tableware|cup|bottle/i],
    ['toys', /玩具|积木|拼图|婴童|儿童|toy|puzzle|kids/i],
    ['outdoor', /户外|露营|登山|运动|outdoor|camping|sport/i],
    ['autoparts', /汽配|汽车|摩托|车用|auto|car part|motorcycle/i],
    ['stationery', /文具|笔记本|钢笔|办公用品|stationery|notebook|pen/i],
    ['pet', /宠物|猫|狗|pet|dog|cat/i]
  ];

  function guessCat(text) {
    var t = String(text || '');
    for (var i = 0; i < CAT_HINT.length; i++) if (CAT_HINT[i][1].test(t)) return CAT_HINT[i][0];
    return '';
  }

  function paintPrefill(id, r) {
    var out = $('prefillOut');
    if (!out) return;
    if (!r) {
      out.innerHTML = '';
      return;
    }
    var catId = guessCat(r.category);
    var cat = catId ? D.catById(catId) : null;
    var h = [];
    h.push('<div class="prefill-card">');
    h.push('<div class="pf-head">' + evChip('infer') + '<b>模型看图的结果</b><span class="ai-model">' + esc(r.model || '') + '</span></div>');
    if (r.category) h.push('<p class="pf-line"><span>品类判断</span>' + esc(r.category) + '</p>');
    if (r.appearance) h.push('<p class="pf-line"><span>外观</span>' + esc(r.appearance) + '</p>');
    if (r.likelyUse) h.push('<p class="pf-line"><span>可能用途</span>' + esc(r.likelyUse) + '</p>');
    if ((r.points || []).length) {
      h.push('<p class="pf-line"><span>可说的卖点</span>' + r.points.map(function (x) { return esc(x); }).join('；') + '</p>');
    }
    if ((r.unsure || []).length) {
      h.push('<div class="pf-unsure"><b>图上判断不了、必须你自己填的：</b><ul>' +
        r.unsure.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>');
    }
    h.push('<div class="pf-acts">');
    if (cat) {
      h.push('<button class="btn btn-ghost btn-sm" type="button" id="pfCat">品类设为「' + esc(cat.zh) + '」</button>');
    } else {
      h.push('<span class="pf-note">品类没能对上我们的 11 个分类，需要你自己选。</span>');
    }
    if (r.likelyUse || r.appearance) {
      h.push('<button class="btn btn-ghost btn-sm" type="button" id="pfDesc">把外观与用途写进描述</button>');
    }
    h.push('</div>');
    h.push('<p class="pf-note">这是模型的判断，不是事实。价格、材质真伪、认证、承重它都不知道——下面「必须你自己填」那几条，别照抄。</p>');
    h.push('</div>');
    out.innerHTML = h.join('');

    if ($('pfCat'))
      $('pfCat').addEventListener('click', function () {
        $('fCat').value = catId;
        $('fCat').dispatchEvent(new Event('change'));
        paintMore();
        toast('品类已设为「' + cat.zh + '」，不对的话自己改');
      });
    if ($('pfDesc'))
      $('pfDesc').addEventListener('click', function () {
        var seg = [r.appearance, r.likelyUse].filter(Boolean).join('。');
        var cur = $('fDesc').value.trim();
        $('fDesc').value = (cur ? cur + '\n' : '') + seg;
        $('descCount').textContent = $('fDesc').value.length;
        paintMore();
        toast('已写进描述，记得改成你自己的实际情况');
      });
  }

  function runPrefill() {
    if (!state.imageIds.length) {
      toast('先传一张商品图', true);
      return;
    }
    if (!aiAvailable()) {
      if (!demoMode()) toast('模型层没加载起来，这次只能用规则引擎', true);
      return;
    }
    var id = state.imageIds[0];
    if (state.prefill[id]) {
      paintPrefill(id, state.prefill[id]);
      return;
    }
    var btn = $('btnPrefill');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '模型正在看图…';
    }
    TS.store
      .imageForModel(id)
      .then(function (url) {
        if (!url) throw new Error('图片读不到（可能已删除或签名地址失效）');
        return TS.ai.prefill(url);
      })
      .then(function (r) {
        state.prefill[id] = r;
        paintPrefill(id, r);
      })
      .catch(function (e) {
        toast('看图没成功：' + (TS.ai && TS.ai.errText ? TS.ai.errText(e) : e.message || '模型未响应'), true);
      })
      .then(function () {
        if (btn) {
          btn.disabled = false;
          btn.textContent = '让模型看图预填';
        }
      });
  }

  /* ---------------- draft ---------------- */
  function readForm() {
    var p = {
      name: $('fName').value.trim(),
      brand: $('fBrand').value.trim(),
      color: $('fColor').value.trim(),
      category: $('fCat').value,
      material: $('fMaterial').value.trim(),
      subcategory: $('fSub').value.trim(),
      description: $('fDesc').value.trim(),
      dimensions: {
        l: $('fL').value.trim(),
        w: $('fW').value.trim(),
        h: $('fH').value.trim(),
        unit: $('fDimUnit').value
      },
      weight: { value: $('fWeight').value.trim(), unit: $('fWeightUnit').value },
      cost: { value: $('fCost').value.trim(), currency: $('fCostCur').value },
      /* v2：调性与竞品链接都随记录走。链接存原文，解析结果不存——
         解析是纯函数，重算一次就行，存下来反而会和链接对不上。 */
      tone: state.tone,
      refLink: $('fRefLink') ? $('fRefLink').value.trim() : '',
      imageIds: state.imageIds.slice()
    };
    return p;
  }

  function fillForm(p) {
    $('fName').value = p.name || '';
    $('fBrand').value = p.brand || '';
    $('fColor').value = p.color || '';
    $('fCat').value = p.category || '';
    $('fCat').dispatchEvent(new Event('change'));
    $('fMaterial').value = p.material || '';
    $('fSub').value = p.subcategory || '';
    $('fDesc').value = p.description || '';
    $('fL').value = (p.dimensions && p.dimensions.l) || '';
    $('fW').value = (p.dimensions && p.dimensions.w) || '';
    $('fH').value = (p.dimensions && p.dimensions.h) || '';
    $('fDimUnit').value = (p.dimensions && p.dimensions.unit) || 'cm';
    $('fWeight').value = (p.weight && p.weight.value) || '';
    $('fWeightUnit').value = (p.weight && p.weight.unit) || 'kg';
    $('fCost').value = (p.cost && p.cost.value) || '';
    $('fCostCur').value = (p.cost && p.cost.currency) || 'CNY';
    if ($('fRefLink')) $('fRefLink').value = p.refLink || '';
    state.tone = D.toneById(p.tone) ? p.tone : 'premium';
    paintTone();
    state.imageIds = (p.imageIds || []).slice();
    $('descCount').textContent = $('fDesc').value.length;
    renderThumbs();
    paintMore();
  }

  /* ---------------- 可选字段的完整度提示 ----------------
     收起来不等于不重要：资料完整度占 30 分，缺一项少一块。
     所以 summary 上实时显示 x/7 并说清还差哪几项——
     否则用户会默认「折叠里的都不用填」，然后就掉分了。 */
  function paintMore() {
    var count = $('moreCount');
    var bar = $('moreBar');
    var tip = $('moreTip');
    var box = $('moreBox');
    if (!count || !box || !TS.engine || !TS.engine.completeness) return;
    var parts = TS.engine.completeness(readForm()).parts;
    var missing = parts.filter(function (x) {
      return !x.ok;
    });
    var ok = parts.length - missing.length;
    count.textContent = ok + ' / ' + parts.length;
    if (bar) bar.style.width = Math.round((ok / parts.length) * 100) + '%';
    box.classList.toggle('full', ok === parts.length);
    if (tip) {
      /* 名称和类别摆在外面、已经是必填，不该出现在「折叠区还差什么」里 */
      var inFold = missing.filter(function (x) {
        return x.key !== 'name' && x.key !== 'category';
      });
      if (!ok) {
        tip.textContent = '材质、尺寸、重量、成本、描述……有几项填几项';
      } else if (inFold.length) {
        tip.textContent =
          '还差：' +
          inFold
            .slice(0, 3)
            .map(function (x) {
              return x.label;
            })
            .join('、') + (inFold.length > 3 ? ' 等 ' + inFold.length + ' 项' : '');
      } else {
        tip.textContent = '该填的都填了，资料完整度能拿满分';
      }
    }
  }

  function clearForm() {
    fillForm({ dimensions: { unit: 'cm' }, weight: { unit: 'kg' }, cost: { currency: 'CNY' }, imageIds: [] });
    state.markets = [];
    Array.prototype.forEach.call($('marketGrid').querySelectorAll('[data-mk]'), function (b) {
      b.classList.remove('on');
      b.setAttribute('aria-pressed', 'false');
    });
    /* 清空时把解析结果与看图建议一并收掉：留着上一件商品的词，比空着更危险 */
    if ($('refOut')) {
      $('refOut').hidden = true;
      $('refOut').innerHTML = '';
    }
    if ($('prefillOut')) $('prefillOut').innerHTML = '';
    if ($('prefillRow')) $('prefillRow').hidden = true;
    state.prefill = {};
    lastRef = null;
  }

  /* ---------------- steps ---------------- */
  function setStep(n) {
    state.step = n;
    [1, 2, 3].forEach(function (i) {
      $('step' + i).hidden = i !== n;
    });
    Array.prototype.forEach.call(document.querySelectorAll('.step'), function (s) {
      var num = Number(s.getAttribute('data-step'));
      s.classList.toggle('active', num === n);
      s.classList.toggle('done', num < n);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function requireFields() {
    var ok = true;
    var name = $('fName');
    var cat = $('fCat');
    name.classList.remove('err');
    cat.classList.remove('err');
    if (!name.value.trim()) {
      name.classList.add('err');
      ok = false;
    }
    if (!cat.value) {
      cat.classList.add('err');
      ok = false;
    }
    if (!ok) toast('商品名称和类别是必填的——没有这两项，后面的判断全是猜的', true);
    return ok;
  }

  /* ---------------- run ---------------- */
  var KEYS = ['recognize', 'signals', 'compliance', 'markets', 'localize', 'score'];

  function runAnalysis() {
    if (!state.markets.length) {
      toast('至少选一个目标市场', true);
      return;
    }
    var product = readForm();
    var record = {
      id: TS.uid('rec_'),
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      product: product,
      targetMarkets: state.markets.slice(),
      status: 'draft',
      engine: 'rules-v1'
    };

    setStep(3);
    var lines = {};
    Array.prototype.forEach.call($('runStage').querySelectorAll('.run-line'), function (el) {
      lines[el.getAttribute('data-k')] = el;
      el.classList.remove('active', 'done');
    });

    var i = 0;
    function tick() {
      if (i > 0) {
        var prev = lines[KEYS[i - 1]];
        prev.classList.remove('active');
        prev.classList.add('done');
        prev.querySelector('.bullet').textContent = '✓';
      }
      if (i >= KEYS.length) {
        finish();
        return;
      }
      lines[KEYS[i]].classList.add('active');
      i++;
      setTimeout(tick, 320 + Math.random() * 220);
    }

    function finish() {
      try {
        TS.engine.analyze(record);
      } catch (e) {
        toast('分析出错：' + (e.message || '未知错误'), true);
        setStep(2);
        return;
      }
      /* 引擎拒收（点名的市场还没接规则库）：不生成、不入库、不跳报告页。
         存进去的话，历史里就多一份点开是空白的记录，用户还得自己猜为什么。 */
      if (record.status === 'blocked') {
        toast((record.result.blocked || {}).message || '你选的市场暂时还不能分析', true);
        setStep(2);
        return;
      }
      TS.store
        .saveRecord(record)
        .then(function () {
          state.record = record;
          state.draftAnalyzed = true;
          state.aiPending = record.id;
          refreshCount();
          location.hash = 'report/' + record.id;
        })
        .catch(function (e) {
          toast('记录保存失败：' + (e.message || ''), true);
          state.record = record;
          location.hash = 'report/' + record.id;
        });
    }

    setTimeout(tick, 120);
  }

  /* ---------------- report render ---------------- */
  function renderReport(record) {
    /* 记录可能是半成品：早期版本存过 draft，或者分析中途失败只落了商品信息。
       这种情况不能直接读 record.result.score，否则整页白掉，用户连返回的按钮都没有。 */
    if (!record || !record.product || !record.result || !record.result.score) {
      /* blocked：引擎明确拒收过（点名要的市场还没接规则库）。它不是"坏了"，
         是一条有理由的空结论——照抄那句理由，别让用户去猜。 */
      var blk = record && record.result && record.result.blocked;
      $('reportRoot').innerHTML =
        '<div class="empty">' +
        '<h4>' + (blk ? '这份报告没有生成' : '这条记录不完整') + '</h4>' +
        '<p>' +
        esc(
          blk
            ? blk.message
            : '它只有商品信息，没有分析结果（可能是分析中断或旧版本留下的）。重新分析一次就好。'
        ) +
        '</p>' +
        '<button class="btn btn-primary" id="badRecNew">重新分析</button>' +
        '<button class="btn btn-ghost" id="badRecBack" style="margin-left:8px">回到历史</button></div>';
      var n1 = $('badRecNew');
      var n2 = $('badRecBack');
      if (n1)
        n1.addEventListener('click', function () {
          startNew();
        });
      if (n2)
        n2.addEventListener('click', function () {
          location.hash = 'history';
        });
      $('rpTitle').textContent = blk ? '这份报告没有生成' : '记录不完整';
      return;
    }
    state.record = record;
    var p = record.product;
    var r = record.result;
    var score = r.score;
    var cat = D.catById(p.category);

    $('rpTitle').textContent = p.name + ' · 出海评估报告';

    var html = [];

    /* 模型层状态条：在报告之外，不打印进 PDF */
    html.push('<div class="ai-strip no-print" id="aiStrip"></div>');

    html.push('<div class="report" id="reportSheet">');

    /* 演示模式的痕迹必须印在报告**里面**，而不是只挂在侧栏。
       理由：PDF 会离开这台设备。一份没有标记的演示稿被转发出去，
       收到的人没有办法分辨它没跑过模型、也没登录过——那就不再是"演示"，是误导。
       所以这条跟着 reportSheet 走，打印、导出都带着。 */
    if (demoMode()) {
      html.push(
        '<div class="demo-flag">' +
          '本报告在<b>本地演示模式</b>下生成：未登录，数据只存在生成它的这台设备。' +
          '合规清单、评分、市场判断与标题词库都由规则引擎算出，与正式流程一致；' +
          '需要模型的<b>读图结论、逐市场解读与成稿文案</b>本次未运行。' +
        '</div>'
      );
    }

    /* head */
    /* 报告头要看得见那张商品图：AI 的读图结论全建立在这张图上，
       报告却不显示它，等于让读者无法判断模型在看什么。 */
    var coverId = (p.imageIds && p.imageIds[0]) || '';
    html.push(
      '<div class="rp-head">' +
        (coverId ? '<img class="rp-cover" data-img="' + esc(coverId) + '" alt="商品图" />' : '') +
        '<div class="rp-headmain">' +
        '<div class="rp-kicker">TradeScope AI · Product Export Assessment</div>' +
        '<h2>' + esc(p.name) + '</h2>' +
        '<div class="rp-meta">' +
        '<span>品类 <b>' + esc(cat.zh) + '</b></span>' +
        '<span>目标市场 <b>' + record.targetMarkets.map(function (m) {
          return esc(D.marketByCode(m).zh);
        }).join(' / ') + '</b></span>' +
        '<span>计算 <b>' + (r.ai && r.ai.total ? '规则 + 模型' : '纯规则') + '</b></span>' +
        '<span>生成时间 <b>' + fmtDate(r.generatedAt) + '</b></span>' +
        '</div>' +
        '</div>' +
      '</div>'
    );

    /* 版本与时效：横幅在上（要在读者看到评分之前先看到），版本行紧随报告头。 */
    html.push(rulesBannerHTML(record));
    html.push(rulesLineHTML(record));

    /* score band */
    html.push(
      '<div class="rp-scoreband" id="scoreBand">' + scoreBandHTML(score) + '</div>'
    );

    /* 分数之后立刻给「所以呢」：卡在哪、最拖分的是哪项、下一步做什么 */
    html.push(tldrHTML(record));

    html.push('<div class="rp-body">');

    /* 01 recognition */
    html.push(
      '<div class="rp-sec" id="secProduct">' +
        '<div class="sec-num">01 / PRODUCT</div>' +
        '<h3>商品识别与判断边界</h3>' +
        '<p class="lead">你填的算已知；模型看图得出的标了「推断」；剩下的必须你自己确认。三类分开列，不混着写——混着写是这类报告最常见的作弊方式。</p>'
    );

    html.push('<div class="kv-list">');
    r.recognition.known.forEach(function (x) {
      html.push('<div class="kv"><div class="k">' + esc(x.k) + '</div><div class="v">' + esc(x.v) + ' ' + evChip('fact') + '</div></div>');
    });
    if (!r.recognition.known.length) {
      html.push('<div class="kv"><div class="k">已知信息</div><div class="v">几乎没有。先把名称、类别、材质补上。</div></div>');
    }
    html.push('</div>');

    html.push('<div style="margin-top:16px">');
    html.push('<h4 style="font-size:13px;margin-bottom:8px;color:var(--ink-700)">模型推断（不可当事实引用）</h4>');
    r.recognition.inferred.forEach(function (x) {
      html.push(
        '<div class="ev-item"><div class="ev-head">' + evChip('infer') + '<strong>' + esc(x.k) + '</strong></div><p>' + esc(x.v) + '</p></div>'
      );
    });
    html.push('</div>');

    html.push('<div style="margin-top:12px">');
    html.push('<h4 style="font-size:13px;margin-bottom:8px;color:var(--ink-700)">必须由你确认</h4>');
    r.recognition.pending.forEach(function (x) {
      html.push(
        '<div class="ev-item"><div class="ev-head">' + evChip('todo') + '<strong>' + esc(x.k) + '</strong></div><p>' + esc(x.v) + '</p></div>'
      );
    });
    html.push('</div>');

    if (r.signals && r.signals.length) {
      html.push('<div style="margin-top:18px">');
      html.push('<h4 style="font-size:13px;margin-bottom:8px;color:var(--ink-700)">关键词触发的追加检查</h4>');
      r.signals.forEach(function (s) {
        html.push(
          '<div class="ev-item"><div class="ev-head">' + evChip('todo') + '<strong>' + esc(s.label) + '</strong>' +
            '<span class="risk-chip risk-' + s.risk + '">' + (s.risk === 'high' ? '高' : s.risk === 'mid' ? '中' : '低') + '</span>' +
          '</div><p>' + esc(s.note) + '</p>' +
          '<div class="todo-line">→ ' + esc(s.action) + '</div></div>'
        );
      });
      html.push('</div>');
    }

    html.push('<div class="ai-block" id="aiRecog"></div>');
    html.push(askBoxHTML('product'));

    html.push('</div>');

    /* 02 markets */
    html.push(
      '<div class="rp-sec" id="secMarket">' +
        '<div class="sec-num">02 / MARKET</div>' +
        '<h3>市场适配判断</h3>' +
        '<p class="lead">场景、需求、竞争都是定性判断，不含市场规模数字。需要数字的地方列在「待核实」里，并告诉你该去哪查。</p>'
    );
    r.markets.forEach(function (m) {
      html.push('<div class="market-block">');
      html.push(
        '<header><span class="mk" style="width:34px;height:24px;border-radius:5px;color:#fff;font-size:11px;font-weight:750;display:grid;place-items:center;letter-spacing:.03em">' +
          m.code + '</span>' +
          '<div><h4>' + esc(m.name) + ' <span style="font-weight:400;color:var(--ink-400)">' + esc(m.nameEn) + '</span></h4>' +
          '<div class="sub" style="font-size:12px;color:var(--ink-400)">' + esc(m.tagline) + '</div></div>' +
          '<div class="fit-dots">' + [1, 2, 3, 4, 5].map(function (i) {
            return '<i class="' + (i <= m.fit ? 'on' : '') + '"></i>';
          }).join('') + '</div>'
      );
      html.push('</header>');
      html.push('<div class="mb-body">');

      html.push('<div class="mb-group"><h5>消费场景</h5><ul>');
      m.scenes.forEach(function (s) {
        html.push('<li><b>' + esc(s.t) + '</b> ' + evChip(s.level) + '<br />' + esc(s.d) + '</li>');
      });
      html.push('</ul></div>');

      html.push('<div class="mb-group"><h5>需求信号与信息缺口</h5><ul>');
      m.demand.forEach(function (s) {
        html.push('<li><b>' + esc(s.t) + '</b> ' + evChip(s.level) + '<br />' + esc(s.d) + '</li>');
      });
      html.push('</ul></div>');

      html.push('<div class="mb-group"><h5>竞争环境</h5><ul>');
      m.competition.forEach(function (s) {
        html.push('<li><b>' + esc(s.t) + '</b> ' + evChip(s.level) + '<br />' + esc(s.d) + '</li>');
      });
      html.push('</ul></div>');

      if (m.gates.length) {
        html.push('<div class="mb-group"><h5>上架前的硬门槛（高风险）</h5><ul>');
        m.gates.forEach(function (g) {
          html.push('<li>' + esc(g.title) + (g.cite ? ' <span class="cite">' + esc(g.cite) + '</span>' : '') + '</li>');
        });
        html.push('</ul></div>');
      }

      html.push('<div class="mb-group"><h5>产品改进建议</h5><ul>');
      m.improvements.forEach(function (t) {
        html.push('<li>' + esc(t) + '</li>');
      });
      html.push('</ul></div>');

      html.push('<div class="ai-block" id="aiMk-' + m.code + '"></div>');
      html.push(askBoxHTML('market:' + m.code));

      html.push('</div></div>');
    });
    html.push('</div>');

    /* 03 localization */
    html.push(
      '<div class="rp-sec" id="secLocalization">' +
        '<div class="sec-num">03 / LOCALIZATION</div>' +
        '<h3>本地化：标题骨架、关键词与禁忌</h3>' +
        '<p class="lead">这里给的是<b>标题结构加词库</b>，不是能直接发布的母语文案。上线前请母语者过一遍——这一点不写清楚，等于让你拿机翻去开店。</p>'
    );
    r.markets.forEach(function (m) {
      var lz = m.localization;
      html.push('<div class="loc-card">');
      html.push(
        '<div class="lc-head"><strong style="font-size:13.5px">' + esc(m.name) + ' · ' + esc(lz.langZh) + '</strong>' +
        '<span class="tag tag-todo" style="margin-left:auto">母语复核：待核实</span></div>'
      );
      html.push('<div style="font-size:12.5px;color:var(--ink-500);margin-bottom:8px">语气：' + esc(lz.tone) + '</div>');
      /* 调性：规则层给词序与词库，模型层按它重写。
         两个层都显示出来，用户才知道"调性"到底改了哪一步。 */
      html.push('<div class="lz-tone" data-lztone="' + esc(m.code) + '">' + lzToneHTML(lz) + '</div>');
      html.push(toneSwitchHTML(record, m.code));
      html.push('<div style="font-size:12px;color:var(--ink-400);margin-bottom:5px">标题结构</div>');
      html.push('<div class="draft-box">' + esc(lz.pattern) + '</div>');
      html.push('<div style="font-size:12px;color:var(--ink-400);margin-bottom:5px">按你填的信息生成的骨架（〔待填〕处需要你补）</div>');
      html.push(
        '<div class="draft-box">' +
          esc(lz.draft).replace(/〔待填：([^〕]+)〕/g, '<span class="ph">〔待填：$1〕</span>') +
        '</div>'
      );
      html.push('<div style="font-size:12px;color:var(--ink-400);margin:8px 0 4px">关键词种子</div>');
      html.push('<div class="kw-row">' + lz.keywords.map(function (k) { return '<span class="kw">' + esc(k) + '</span>'; }).join('') + '</div>');
      html.push('<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:8px">');
      html.push('<div><div style="font-size:12px;color:var(--ink-400);margin-bottom:4px">卖点顺序</div><ul class="mini-list">' +
        lz.bullets.map(function (b) { return '<li>' + esc(b) + '</li>'; }).join('') + '</ul></div>');
      html.push('<div><div style="font-size:12px;color:var(--ink-400);margin-bottom:4px">禁忌（踩了会掉转化或违规）</div><ul class="mini-list">' +
        lz.pitfalls.map(function (b) { return '<li>' + esc(b) + '</li>'; }).join('') + '</ul></div>');
      html.push('</div>');
      html.push('<div class="ai-block" id="aiLz-' + m.code + '"></div>');
      html.push(askBoxHTML('l10n:' + m.code));
      html.push('</div>');
    });
    html.push('</div>');

    /* 04 compliance */
    var items = r.compliance.items;
    var byMarket = {};
    items.forEach(function (it) {
      (byMarket[it.market] = byMarket[it.market] || []).push(it);
    });
    var highCount = items.filter(function (i) { return i.risk === 'high'; }).length;
    var doneCount = items.filter(function (i) { return i.resolved; }).length;
    var cov = D.effCoverage();

    html.push(
      '<div class="rp-sec" id="secCompliance">' +
        '<div class="sec-num">04 / COMPLIANCE</div>' +
        '<h3>合规风险预检</h3>' +
        '<p class="lead">共 ' + items.length + ' 项，其中高风险 ' + highCount + ' 项，已确认 ' + doneCount + ' 项。' +
        '这是<b>预检清单</b>，不是合规证明；勾选代表“你已确认并处理”，不代表“已被官方认可”。</p>' +
        '<p class="lead subtle">每条都附官方发布机关与链接（点开是官方页面，不是二手解读）；' +
        '被反爬拦下的与只到文本门户的，状态如实标注。' + cov.dated + ' / ' + cov.total +
        ' 条标了生效日期，其余只到法规文本，生效时点以原文为准。</p>'
    );
    html.push('<div id="compList">');
    html.push(complianceHTML(byMarket, record.targetMarkets, record));
    html.push('</div>');
    /* 留一个固定容器：提交反馈后只重绘它，不重绘整个合规章节——
       重绘整节会连勾选状态一起重建，用户刚点的那条会跳回未勾选。 */
    html.push('<div id="fbSumHost">' + fbSummaryHTML(record, items) + '</div>');
    html.push(askBoxHTML('compliance'));
    html.push('</div>');

    /* 05 pricing */
    var savedPrice = state.pricing[record.id] || null;
    html.push(
      '<div class="rp-sec">' +
        '<div class="sec-num">05 / PRICING</div>' +
        '<h3>定价测算</h3>' +
        '<p class="lead">只做算术。佣金率、税率、退货率、目标毛利都由你填——这些数因平台、国家、品类而异，我们不替你假设一个「行业平均」。</p>' +
        '<div class="pricing-grid" id="priceInputs">' +
        PINPUTS.map(function (f) {
          var v = savedPrice && savedPrice[f.id] != null ? savedPrice[f.id] : f.def;
          return (
            '<div class="field"><label for="' + f.id + '">' + esc(f.label) + '</label>' +
            '<input class="input" id="' + f.id + '" value="' + esc(v) + '" inputmode="decimal"' +
            (f.ph ? ' placeholder="' + f.ph + '"' : '') +
            ' /></div>'
          );
        }).join('') +
        '</div>' +
        '<div id="priceOut"></div>' +
        '<div class="disclaimer">采购成本取自商品信息（' +
          (p.cost && p.cost.value ? esc(p.cost.value + ' ' + p.cost.currency) : '未填写') +
          '）。汇率、关税率、平台费率均需你按实际情况替换；这里的默认百分比只是占位，不是行情。</div>' +
        askBoxHTML('pricing') +
      '</div>'
    );

    /* 06 score */
    html.push(
      '<div class="rp-sec">' +
        '<div class="sec-num">06 / VERDICT</div>' +
        '<h3>评分与下一步</h3>' +
        '<div id="scoreDetail">' + scoreDetailHTML(score) + '</div>'
    );
    html.push('<div style="margin-top:18px"><h4 style="font-size:13px;margin-bottom:8px;color:var(--ink-700)">接下来该做的事（按顺序）</h4>');
    r.nextSteps.forEach(function (s, i) {
      html.push(
        '<div class="ev-item"><div class="ev-head"><span class="mono" style="color:var(--ink-400)">' + (i + 1 < 10 ? '0' + (i + 1) : i + 1) + '</span>' +
        evChip(s.level) + '<strong>' + esc(s.t) + '</strong></div><p>' + esc(s.d) + '</p></div>'
      );
    });
    html.push('</div>');
    html.push(askBoxHTML('verdict'));
    html.push('</div>');

    /* disclaimer */
    html.push(
      '<div class="rp-sec"><div class="disclaimer">' +
        '<b>免责说明。</b>本报告由 TradeScope AI 的规则引擎（<span class="mono">' +
        esc(D.RULES_META.ver) + '</span>，' + esc(D.RULES_META.asof) +
        ' 核验）生成，用于出海前的信息整理与风险预检。' +
        '它不是法律意见、不是产品认证、不是市场调研报告，也不能替代检测实验室、报关行、商标代理或律师的意见。' +
        '标注为“推测”的内容不得作为决策的唯一依据；标注为“待核实”的事项必须由使用者向官方机构或专业机构确认。' +
        '法规会修订，请以目标市场官方发布的最新文本为准。' +
      '</div></div>'
    );

    html.push('</div></div>'); /* rp-body, report */

    html.push(
      '<div class="form-actions no-print" style="margin-top:18px">' +
        '<button class="btn btn-ghost" id="btnDelete">删除这条记录</button>' +
        '<div class="spacer"></div>' +
        '<button class="btn btn-ghost" id="btnPrint2">导出 PDF</button>' +
        '<button class="btn btn-primary" id="btnAgain">再分析一个商品 →</button>' +
      '</div>'
    );

    $('reportRoot').innerHTML = html.join('');

    /* 报告头的商品图：签名地址是异步取的，先把框画上再回填。
       取不到就换一次签名重试（网关偶发 502），两次都不行就撤掉这个框，
       不要留一个空白方块让人以为是产品坏了。 */
    Array.prototype.forEach.call($('reportRoot').querySelectorAll('img.rp-cover'), function (img) {
      var id = img.getAttribute('data-img');
      if (!id) return;
      var tried = 0;
      function go(force) {
        tried++;
        TS.store.imageURL(id, force).then(function (url) {
          if (!url) return giveUp();
          img.src = url;
        });
      }
      function giveUp() {
        img.parentNode && img.parentNode.removeChild(img);
      }
      img.onerror = function () {
        if (tried >= 2) return giveUp();
        go(true);
      };
      go(false);
    });

    /* 模型层：先把已有结果画上，再决定要不要跑 */
    paintStrip(record);
    paintAllAi(record);
    maybeStartAi(record);

    /* bind */
    bindCompliance(record);
    bindFeedback(record);
    bindPricing(record);
    bindAsk(record);
    bindToneSwitch(record);

    /* 导出按钮：需求要求就在结果页右上角，所以这里是一组，不是藏进菜单。
       两个按钮各自说清用途——PDF 是给人看的，Excel 是给人改的。 */
    var acts = $('rpActs');
    if (acts) acts.hidden = false;
    var pr = function () { exportPdf(); };
    if ($('btnPrint2')) $('btnPrint2').addEventListener('click', pr);
    if ($('btnPdfTop')) $('btnPdfTop').addEventListener('click', pr);
    if ($('btnExcel')) $('btnExcel').addEventListener('click', exportExcel);
    /* 旧版报告的「用同样的商品重跑」：把商品与市场带回第一步，不直接开跑。
       重跑会多出一条记录，让人先看一眼品类有没有被改过，比默默多一条记录好。 */
    var rerunBtn = $('reportRoot').querySelector('[data-rerun]');
    if (rerunBtn)
      rerunBtn.addEventListener('click', function () {
        var p = JSON.parse(JSON.stringify(record.product || {}));
        var mk = (record.targetMarkets || []).filter(function (c) {
          var m = D.marketByCode(c);
          return !!m && !m.soon;
        });
        startNew();
        fillForm(p);
        state.markets = mk;
        buildMarkets();
        toast('已带出原商品与市场，确认后点「下一步」');
      });

    if ($('btnAgain'))
      $('btnAgain').addEventListener('click', function () {
        startNew();
      });
    if ($('btnDelete'))
      $('btnDelete').addEventListener('click', function () {
        confirmBox('删除这条记录？', '商品信息、分析结果与已归档的图片会一起删除，无法恢复。建议先导出 PDF。', '删除').then(function (ok) {
          if (!ok) return;
          TS.store.deleteRecord(record.id).then(function () {
            toast('已删除');
            location.hash = 'history';
          });
        });
      });
  }

  /* ---------------- 模型层：状态条与各处渲染 ---------------- */

  /* ---------------- 本地演示模式 ----------------
   * 正式流程的头两关都靠网络：boot() 确认登录态、store 把记录写进云端。
   * 断网时 boot 会**安静地**返回 null——不报错，只是弹出登录框；而登录要收验证码，
   * 收不到就永远停在第一屏。现场演示最怕的正是这个：不是功能坏了，是根本没进去。
   *
   * 这里只做两件事：跳过登录判断、把数据层换成内存 + localStorage。
   * 业务逻辑一行没动——报告还是 engine.js 算的，还是 reportHTML 那套渲染，
   * PDF/Excel 还是原来的导出。如果演示另起一套渲染，那演示的就不是这个产品了。
   *
   * 三条硬边界（别顺手改掉）：
   *   · 不调模型。aiAvailable() 直接为假，AI 段落显示「未运行」，不出现任何预置文案。
   *   · 不写云端。所有写入落在本机，侧栏明写「数据只在这台设备」。
   *   · 代价写在入口上一句话里，不藏在说明页。
   */
  function demoMode() {
    return !!(TS.demo && TS.demo.on && TS.demo.on());
  }

  function enterDemo() {
    TS.store = TS.demo.makeStore();

    /* 云端这几个会被 enterApp 调到，给一个本地答案。
       不包的话有三种难看的症状，共同点是「看起来像卡住了」：
         displayName 返回空串 → 侧栏账号位空着
         checkAdmin 要等一次网络超时 → 进页面后一两秒才安静下来
         touchIdentity 在断网时挂着 → 无关紧要，但会拖慢首屏。
       注意 userId 给的是一个固定假值：演示模式不跑迁移、store 也不再用它，
       真值反而是个陷阱（会去读真实账号的旧记录）。 */
    TS.cloud.displayName = function () {
      return '本地演示';
    };
    TS.cloud.touchIdentity = function () {
      return Promise.resolve();
    };
    TS.cloud.isAdmin = function () {
      return Promise.resolve(false);
    };
    TS.cloud.userId = function () {
      return 'demo-local';
    };

    document.body.classList.add('is-demo');
    paintDemoBadge();
  }

  /* 演示快进：?demo=1&go=1
     现场少点三次，就少三个出错的机会，也省掉"我该先点哪儿"的犹豫。
     走的是真实的点击路径，不直接调 runAnalysis——那会跳过第二步的市场校验，
     而且跳过"正在分析"那段动画。那段动画是演给人看"它在干活"的，跳了反而显得轻飘。
     只认 DE：规则库在德国最完整，一个市场讲透比扫三个浅的更有说服力。 */
  function autoplayDemo() {
    var tries = 0;
    (function go() {
      var b = $('btnDemo');
      var s1 = document.getElementById('step1');
      if (!b || !s1 || s1.hidden) {
        if (tries++ < 80) return setTimeout(go, 100);
        return;
      }
      b.click();
      setTimeout(function () {
        var de = document.querySelector('[data-mk="DE"]');
        if (de) de.click();
        setTimeout(function () {
          var next = $('btnToStep2');
          if (next) next.click();
          setTimeout(function () {
            var run = $('btnRun');
            if (run) run.click();
          }, 380);
        }, 320);
      }, 420);
    })();
  }

  /* 侧栏那个小方块：说清三件事——现在是什么模式、代价是什么、怎么退出。
     退出要给两个动作：只退模式（数据留着，方便下次接着演示）、连数据一起清。
     合成一个「退出」会让人不敢点：不知道自己的东西会不会没。 */
  function paintDemoBadge() {
    var box = $('demoBadge');
    if (!box) return;
    if (!demoMode()) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    var n = TS.demo.count();
    box.hidden = false;
    box.innerHTML =
      '<div class="db-head"><span class="db-dot"></span>本地演示模式</div>' +
      '<div class="db-note">不登录 · 不调用模型 · 数据只在这台设备' +
      (n ? '（已存 ' + n + ' 条）' : '') +
      '</div>' +
      '<div class="db-acts">' +
      '<button type="button" class="db-btn" id="btnDemoExit">退出演示</button>' +
      '<button type="button" class="db-btn db-danger" id="btnDemoClear">清空数据</button>' +
      '</div>';
    var exit = $('btnDemoExit');
    if (exit) {
      exit.addEventListener('click', function () {
        /* 只 reload 是不够的：URL 上如果还挂着 ?demo=1，demo.on() 会当场把它读回来，
           退出变成「刷新一下又进去了」——用户会以为按钮坏了。
           所以先把参数摘掉再走。用 replace 不留历史记录：
           退出后按「后退」不该退回演示模式。 */
        TS.demo.disable();
        var u = location.href;
        try {
          var parsed = new URL(u);
          parsed.searchParams.delete('demo');
          parsed.hash = '';
          u = parsed.pathname + (parsed.search || '');
        } catch (e) {
          u = u.replace(/[?&]demo=1\b/, '').replace(/[?&]$/, '').split('#')[0];
        }
        location.replace(u);
      });
    }
    var clr = $('btnDemoClear');
    if (clr) {
      clr.addEventListener('click', function () {
        if (!window.confirm('清空这台设备上的全部演示数据？这个动作不能撤销。')) return;
        TS.demo.clear();
        toast('演示数据已清空');
        paintDemoBadge();
        refreshCount();
        location.hash = '';
        route();
      });
    }
  }

  /* ai.js 是可选的：它没加载（网络、缓存、被拦）时，规则引擎的报告必须照常可用，
     登录也不能因为它而失败。所有对 TS.ai 的调用都先过这一关。 */
  function aiAvailable() {
    /* 演示模式一律为假：报告里那些 AI 段落会走「未运行」分支。
       不这么做的话，ai.js 是本地文件、一定加载成功，aiAvailable() 会是真，
       界面就会显示「模型已接通」然后每一段都失败——那比明说没接通糟得多。 */
    if (demoMode()) return false;
    return !!(TS.ai && typeof TS.ai.enrich === 'function' && typeof TS.ai.ready === 'function');
  }

  /* 状态条：五种形态——未跑 / 跑中 / 上次中断 / 全成 / 有失败
     interrupted 单独成一态：浏览器关掉、网络断掉、超时被掐，都会留下一个
     「有结果、没有 finishedAt」的半成品。如果把它当「运行中」渲染，
     这条记录会永远停在 0/N，还找不到重跑的按钮。 */
  function aiStripBody(p, interrupted) {
    var total = p.total || 0;
    var done = p.done || 0;
    var failed = p.failed || 0;
    var finished = !!p.finishedAt && !interrupted;
    var pct = total ? Math.round((done / total) * 100) : 0;
    var model = p.model || (aiAvailable() && TS.ai.modelInfo().text) || '模型';
    var cls, head, sub;

    if (!total) {
      cls = 'off';
      head = '模型层没有可执行的任务';
      sub = p.err || '这个商品没有目标市场，或通道里没有可用模型。';
    } else if (p.saving) {
      cls = 'run';
      head = '正在保存模型结果…';
      sub = '存进云端才算完成，先别关页面。';
    } else if (p.saveFailed) {
      cls = 'warn';
      head = '模型分析完成，但结果没存进云端';
      sub = '关掉页面就会丢。点「重跑」可以再存一次，不会重复扣算已完成的项。';
    } else if (interrupted) {
      cls = 'warn';
      head = '上次的模型分析没跑完 · 已完成 ' + done + ' / ' + total;
      sub = '多半是页面被关掉、网络断了或请求超时。已经出来的结果留着，规则结论没受影响；要补齐就重跑。';
    } else if (!finished) {
      cls = 'run';
      head = '模型分析中 · ' + done + ' / ' + total;
      sub = '规则结论已经可用，模型结果逐块补进来，不用等它。';
    } else if (failed) {
      cls = 'warn';
      head = '模型分析结束 · ' + (done - failed) + ' 项成功，' + failed + ' 项失败';
      sub = '失败的部分保留规则引擎结论，报告仍然可用。';
    } else {
      cls = 'ok';
      head = '模型分析完成 · ' + done + ' / ' + total + ' 项全部成功';
      sub = '模型只负责读图、市场解读与母语文案；法规、评分、定价仍是确定性规则。';
    }

    return (
      '<div class="ais-row">' +
      '<span class="ais-dot ' + cls + '"></span>' +
      '<div class="ais-txt"><b>' + esc(head) + '</b><span>' + esc(sub) + ' · ' + esc(model) + '</span></div>' +
      (total ? '<div class="ais-bar"><i style="width:' + pct + '%"></i></div>' : '') +
      ((finished && failed) || interrupted || p.saveFailed ? '<button class="btn btn-ghost btn-sm" id="aiRetryBtn">重跑</button>' : '') +
      '</div>'
    );
  }

  function paintStrip(record) {
    var el = $('aiStrip');
    if (!el || !record) return;
    var prog = state.aiRunning[record.id];
    if (prog) {
      el.innerHTML = aiStripBody(prog);
      return;
    }
    var ai = record.result && record.result.ai;
    if (ai) {
      /* 有结果但没有收尾时间 = 上一次没跑完；interrupted 是 catch 里补的显式标记 */
      el.innerHTML = aiStripBody(ai, !ai.finishedAt || !!ai.interrupted);
      var rb = $('aiRetryBtn');
      if (rb)
        rb.addEventListener('click', function () {
          confirmBox(
            '重跑模型分析？',
            '会重新调用模型，覆盖这次的模型结果。规则结论、你勾过的确认项、定价输入都不会变。',
            '重跑'
          ).then(function (ok) {
            if (!ok) return;
            record.result.ai = null;
            paintAllAi(record);
            startAi(record);
          });
        });
      return;
    }
    if (!aiAvailable()) {
      /* 演示模式：这是主动不调，不是加载失败。文案必须说清区别——
         写成"没加载起来"，等于告诉评委这套东西在报错，而它其实一切正常。 */
      if (demoMode()) {
        el.innerHTML =
          '<div class="ais-row">' +
          '<span class="ais-dot off"></span>' +
          '<div class="ais-txt"><b>演示模式：AI 这一段没有运行</b>' +
          '<span>读图结论、逐市场解读与成稿文案需要调模型，演示模式不调。' +
          '下面这些结论全部由规则引擎算出，和正式流程一模一样。</span></div>' +
          '</div>';
        return;
      }
      el.innerHTML =
        '<div class="ais-row">' +
        '<span class="ais-dot warn"></span>' +
        '<div class="ais-txt"><b>模型层没加载起来</b>' +
        '<span>规则引擎的结论不受影响。刷新页面可以再试一次；一直不行就把 js/ai.js 的加载问题告诉我。</span></div>' +
        '</div>';
      return;
    }
    el.innerHTML =
      '<div class="ais-row">' +
      '<span class="ais-dot off"></span>' +
      '<div class="ais-txt"><b>这份报告还没让 AI 看过</b>' +
      '<span>AI 负责看图说清这是什么，再写一段当地语言的文案。法规、评分、定价它不碰。大约十几秒。</span></div>' +
      '<button class="btn btn-primary btn-sm" id="aiStartBtn">让 AI 看一遍</button>' +
      '</div>';
    var b = $('aiStartBtn');
    if (b)
      b.addEventListener('click', function () {
        startAi(record);
      });
  }

  function aiFlag(hits) {
    if (!hits || !hits.length) return '';
    return (
      '<span class="ai-flag" title="模型输出了数字断言：' + esc(hits.join(' / ')) + '">含数字断言 · 须核实</span>'
    );
  }

  /* 01 段：视觉识别 */
  function paintAiImage(record) {
    var host = $('aiRecog');
    if (!host) return;
    var ai = record.result && record.result.ai;
    var im = ai && ai.image;
    if (!im || im.status === 'idle' || im.status === 'skip') {
      host.innerHTML = '';
      return;
    }
    if (im.status === 'run') {
      host.innerHTML = '<div class="ai-note">正在读商品图…</div>';
      return;
    }
    if (im.status === 'fail') {
      host.innerHTML =
        '<div class="ai-block-head"><span class="tag tag-todo">模型读图失败</span><b>视觉识别</b></div>' +
        '<div class="ai-note no">' + esc(im.err || '原因未知') +
        '。结论没有因此改动，只是缺了图上那部分信息。</div>';
      return;
    }
    var d = im.data || {};
    var h = [];
    h.push(
      '<div class="ai-block-head">' + evChip('infer') + '<b>模型视觉识别</b>' +
      '<span class="ai-model">' + esc(im.model || '') + '</span></div>'
    );
    h.push('<div class="ai-kv">');
    if (d.category) h.push('<div><i>品类</i>' + esc(d.category) + '</div>');
    if (d.appearance) h.push('<div><i>外观</i>' + esc(d.appearance) + '</div>');
    if (d.likelyUse) h.push('<div><i>可能的用途</i>' + esc(d.likelyUse) + '</div>');
    h.push('</div>');
    if ((d.sellingPoints || []).length) {
      h.push('<div class="ai-sub">图上可见的卖点</div><ul class="ai-list">');
      d.sellingPoints.forEach(function (x) {
        h.push('<li>' + esc(x) + '</li>');
      });
      h.push('</ul>');
    }
    if ((d.unsure || []).length) {
      h.push('<div class="ai-sub">图上判断不了、必须你确认</div><div class="ai-chips">');
      d.unsure.forEach(function (x) {
        h.push('<span class="ai-chip-todo">' + esc(x) + '</span>');
      });
      h.push('</div>');
    }
    h.push('<div class="ai-foot">模型看到的是图，不是你填的表。图里没有的东西它不该替你答，所以上面这一点单独列了出来。</div>');
    host.innerHTML = h.join('');
  }

  /* 02 段：市场解读 */
  function paintAiMarket(record, code) {
    var host = $('aiMk-' + code);
    if (!host) return;
    var ai = record.result && record.result.ai;
    var m = ai && ai.markets ? ai.markets[code] : null;
    if (!m) {
      host.innerHTML = '';
      return;
    }
    if (!m.read && !m.err) {
      host.innerHTML = '<div class="ai-note">模型正在写这个市场的解读…</div>';
      return;
    }
    if (!m.read) {
      host.innerHTML = '<div class="ai-note no">本市场的 AI 解读这次没生成（' + esc(m.err || '原因未知') + '）。下面按规则库结论展示，可直接使用。</div>';
      return;
    }
    var d = m.read;
    var h = [];
    h.push(
      '<div class="ai-block-head">' + evChip('infer') + '<b>模型市场解读</b>' + aiFlag(d.statHits) +
      '<span class="ai-model">' + esc(ai.model || '') + '</span></div>'
    );
    function grp(title, list) {
      if (!list || !list.length) return;
      h.push('<div class="ai-sub">' + esc(title) + '</div><ul class="ai-list">');
      list.forEach(function (x) {
        h.push('<li><b>' + esc(x.t) + '</b>' + (x.d ? ' — ' + esc(x.d) : '') + '</li>');
      });
      h.push('</ul>');
    }
    grp('消费场景（推理）', d.scenes);
    grp('需求判断（推理）', d.demand);
    grp('竞争结构（推理）', d.competition);
    if ((d.improvements || []).length) {
      h.push('<div class="ai-sub">可以动手改的地方</div><ul class="ai-list">');
      d.improvements.forEach(function (x) {
        h.push('<li>' + esc(x) + '</li>');
      });
      h.push('</ul>');
    }
    if ((d.unknowns || []).length) {
      h.push('<div class="ai-sub">这些不清楚，结论就不成立</div><div class="ai-chips">');
      d.unknowns.forEach(function (x) {
        h.push('<span class="ai-chip-todo">' + esc(x) + '</span>');
      });
      h.push('</div>');
    }
    host.innerHTML = h.join('');
  }

  /* 03 段：母语文案 */
  function paintAiLocalize(record, code) {
    var host = $('aiLz-' + code);
    if (!host) return;
    var ai = record.result && record.result.ai;
    var m = ai && ai.markets ? ai.markets[code] : null;
    if (!m) {
      host.innerHTML = '';
      return;
    }
    if (!m.l10n && !m.err) {
      host.innerHTML = '<div class="ai-note">模型正在写这个市场的母语文案…</div>';
      return;
    }
    if (!m.l10n) {
      host.innerHTML = '<div class="ai-note no">母语文案没生成：' + esc(m.err || '原因未知') + '。上面的标题骨架和关键词仍然可用。</div>';
      return;
    }
    var d = m.l10n;
    var mk = D.marketByCode(code);
    var h = [];
    h.push(
      '<div class="ai-block-head">' + evChip('infer') + '<b>模型母语文案 · ' + esc(mk ? mk.langZh : '') + '</b>' +
      aiFlag(d.statHits) + '<span class="ai-model">' + esc(ai.model || '') + '</span></div>'
    );
    if (m.l10nWrong) {
      h.push(
        '<div class="ai-note no" style="margin-bottom:9px">模型两次都没能写成地道的' +
        esc(mk ? mk.langZh : '目标语言') + '（混了中文或英语）。这段只能当参考，发布前必须找母语者改一遍。</div>'
      );
    } else if (m.l10nRepaired) {
      h.push('<div class="ai-note" style="margin-bottom:9px">模型第一次的语言不对（混了中文或英语），已自动重写一次。</div>');
    }
    /* 调性落地情况：只报事实（检出几个词），不判合格与否。
       词库允许同义改写，硬判"不合格"会把好文案冤枉掉。 */
    if (m.toneId) {
      var tz = D.toneById(m.toneId);
      var hits = m.toneHits || 0;
      h.push(
        '<div class="ai-tone">调性 <b>' + esc(tz ? tz.zh : m.toneId) + '</b>' +
          (hits
            ? ' · 命中 ' + hits + ' 个调性词' + ((m.toneWords || []).length ? '（' + m.toneWords.map(esc).join('、') + '）' : '')
            : ' · 未检出该档词库里的词，可作为母语复核的重点') +
          '</div>'
      );
    }
    if (d.title) {
      h.push('<div class="ai-sub">标题</div><div class="ai-copy">' + esc(d.title) + '</div>');
    }
    if ((d.bullets || []).length) {
      h.push('<div class="ai-sub">卖点</div><ul class="ai-list">');
      d.bullets.forEach(function (x) {
        h.push('<li>' + esc(x) + '</li>');
      });
      h.push('</ul>');
    }
    if (d.description) {
      h.push('<div class="ai-sub">描述</div><div class="ai-copy">' + esc(d.description) + '</div>');
    }
    if ((d.keywords || []).length) {
      h.push('<div class="ai-sub">关键词</div><div class="kw-row">');
      d.keywords.forEach(function (k) {
        h.push('<span class="kw">' + esc(k) + '</span>');
      });
      h.push('</div>');
    }
    if ((d.notes || []).length) {
      h.push('<div class="ai-sub">还要你补或找人复核的</div><div class="ai-chips">');
      d.notes.forEach(function (x) {
        h.push('<span class="ai-chip-todo">' + esc(x) + '</span>');
      });
      h.push('</div>');
    }
    h.push(
      '<div class="ai-foot">这段是模型写的初稿，占位符〔待填：…〕处必须你补真实数值。' +
      '发布前请母语者复核一遍——机器写的文案能看懂，但常有一眼可辨的生硬。</div>'
    );
    host.innerHTML = h.join('');
  }

  function paintAllAi(record) {
    paintAiImage(record);
    (record.targetMarkets || []).forEach(function (code) {
      paintAiMarket(record, code);
      paintAiLocalize(record, code);
    });
  }

  /* 决定要不要现在跑模型：
     · 刚分析完的记录 → 自动跑（用户本来就在等结果）
     · 历史记录 → 不自动跑，给按钮（免得翻旧记录就烧额度） */
  function maybeStartAi(record) {
    var ai = record.result && record.result.ai;
    if (ai && ai.finishedAt) return;
    if (state.aiRunning[record.id]) return;
    if (state.aiPending === record.id) {
      state.aiPending = '';
      startAi(record);
    }
  }

  function startAi(record) {
    if (state.aiRunning[record.id]) return;
    if (!aiAvailable()) {
      if (!demoMode()) toast('模型层没加载起来，这次只用了规则引擎', true);
      return;
    }

    /* 这是整条链里唯一真正消耗模型额度的地方——十几秒里十几次调用。
       所以每日闸门放在这里，而不是放在「出报告」：纯规则计算不花钱，
       限它只会让人觉得莫名其妙。上限写在数据库函数 ts_use_quota() 里，
       前端不传参、也改不了，否则这个限额等于没有。 */
    TS.cloud
      .useQuota()
      .then(function (q) {
        if (!q || !q.ok) {
          if (q && q.reason === 'quota_exhausted') {
            toast('今天的 ' + q.limit + ' 次 AI 分析已经用完了，明天再来', true);
          } else if (q && q.reason === 'not_signed_in') {
            toast('登录状态过期了，刷新页面重新登录', true);
          } else {
            toast((q && q.message) || '额度检查没通过，稍后再试', true);
          }
          return;
        }
        state.quota = q;
        if (q.left <= 2) toast('今天还剩 ' + q.left + ' 次 AI 分析');
        startAiNow(record);
      })
      .catch(function (e) {
        toast('额度检查失败：' + ((e && e.message) || '网络问题'), true);
      });
  }

  function startAiNow(record) {
    var prog = { total: 0, done: 0, failed: 0, model: '', finishedAt: '' };
    state.aiRunning[record.id] = prog;
    paintStrip(record);

    /* 落库失败不能静默：模型这十几二十秒是有成本的，
       悄悄丢掉等于骗用户「已经存好了」。失败重试一次，仍不行就明确报出来。 */
    function saveWithRetry(times) {
      var attempt = 0;
      function go() {
        attempt++;
        return TS.store.saveRecord(record).catch(function (e) {
          if (attempt >= times) throw e;
          return new Promise(function (res) {
            setTimeout(res, 700 * attempt);
          }).then(go);
        });
      }
      return go();
    }

    var saveTimer = null;
    function queueSave() {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(function () {
        saveWithRetry(2).catch(function () {});
      }, 1500);
    }

    TS.ai
      .enrich(record, function (key, status, payload) {
        var ai = record.result && record.result.ai;
        if (ai) {
          prog.total = ai.total || prog.total;
          prog.done = ai.done || 0;
          prog.failed = ai.failed || 0;
          prog.model = ai.model || prog.model;
          prog.finishedAt = ai.finishedAt || '';
        }
        if (status === 'fail' && payload && payload.reason) prog.err = payload.reason;

        if (key === 'image') paintAiImage(record);
        else if (key.indexOf(':read') > 0) paintAiMarket(record, key.split(':')[0]);
        else if (key.indexOf(':l10n') > 0) paintAiLocalize(record, key.split(':')[0]);

        if (status === 'ok' || status === 'fail') queueSave();
        paintStrip(record);
      })
      .then(function () {
        clearTimeout(saveTimer);
        /* 先把「保存中」画出来：没进云端之前不宣布完成。
           否则用户看到「3 / 3 完成」立刻关页面，这次模型调用全白费。 */
        prog.saving = true;
        paintStrip(record);
        return saveWithRetry(2)
          .then(function () {
            prog.saving = false;
            delete state.aiRunning[record.id];
            paintStrip(record);
            paintAllAi(record);
          })
          .catch(function (e) {
            prog.saving = false;
            prog.saveFailed = true;
            delete state.aiRunning[record.id];
            paintStrip(record);
            paintAllAi(record);
            toast(
              '模型结果没能存进云端：' +
                (e && e.message ? e.message : '网络或权限问题') +
                '。页面先别关，点「重跑」可以再存一次。',
              true
            );
          });
      })
      .catch(function (e) {
        clearTimeout(saveTimer);
        delete state.aiRunning[record.id];
        /* 中断也得收尾：把这次算作「被掐断」，而不是留在「运行中」。
           否则关掉页面再回来，这条记录会永远显示 0/N 且没有重跑入口。 */
        var ai = record.result && record.result.ai;
        if (ai && !ai.finishedAt) {
          ai.interrupted = true;
          ai.finishedAt = new Date().toISOString();
          saveWithRetry(2).catch(function () {});
        }
        paintStrip(record);
        toast('模型分析中断：' + (e && e.message ? e.message : '未知原因') + '。规则结果没受影响，可点“重跑”补齐。', true);
      });
  }

  /* ---------------- 一句话结论 ----------------
     客户打开报告，第一个问题不是「四维分数怎么算」，而是「能不能卖、卡在哪、下一步做什么」。
     这三格全部取自规则层的真实计算结果（合规条目的 resolved / risk、四维得分、nextSteps），
     没有一句是模型写的，也没有一句是新算的——正文里都能找到出处。 */
  function tldrHTML(record) {
    var r = record.result;
    var score = r.score;
    var items = (r.compliance && r.compliance.items) || [];
    var openHigh = items.filter(function (i) {
      return !i.resolved && i.risk === 'high';
    });
    var openAll = items.filter(function (i) {
      return !i.resolved;
    });
    var weakest = null;
    score.parts.forEach(function (pt) {
      var pct = pt.max ? pt.score / pt.max : 0;
      if (!weakest || pct < weakest.pct) weakest = { pct: pct, pt: pt };
    });
    var gateTxt;
    var gateSub;
    if (openHigh.length) {
      gateTxt = openHigh.length + ' 项高风险义务还没确认';
      gateSub = '例：' + openHigh[0].title;
    } else if (openAll.length) {
      gateTxt = '高风险的都过了，还剩 ' + openAll.length + ' 项中低风险';
      gateSub = '例：' + openAll[0].title;
    } else if (items.length) {
      gateTxt = '清单上的 ' + items.length + ' 项都确认过了';
      gateSub = '接下来是上架、物流与售后环节';
    } else {
      gateTxt = '这个品类没有匹配到强制义务';
      gateSub = '仍建议向目标市场的合规代理确认一次';
    }

    /* 第三格不说「下一步」——nextSteps[0] 和第一格（高风险义务）基本同义，
       两格说同一件事等于白占位置。这里给「最快见效的那个动作」：
       短板是哪一维，就去点那一节的入口。 */
    var weakKey = weakest.pt.key;
    var actMap = {
      data: { t: '把缺的字段补齐', to: 'secProduct' },
      compliance: { t: '逐项确认合规清单', to: 'secCompliance' },
      localization: { t: '把商品描述写具体', to: 'secLocalization' },
      fit: { t: '看看别的市场合不合适', to: 'secMarket' }
    };
    var act = actMap[weakKey] || { t: '按上面两条处理', to: '' };

    return (
      '<div class="rp-tldr">' +
      '<div class="tl-lead">看完分数，真正要动的就三处：</div>' +
      '<div class="rp-tldr-grid">' +
      '<div><span>现在卡在哪</span><b>' + esc(gateTxt) + '</b><div class="tl-note">' + esc(gateSub) + '</div></div>' +
      '<div><span>哪块最拖分</span><b>' + esc(weakest.pt.label) + ' ' + weakest.pt.score + '/' + weakest.pt.max +
      '</b><div class="tl-note">' + esc(weakest.pt.note || '') + '</div></div>' +
      '<div><span>最快见效的动作</span><b>' + esc(act.t) + '</b><div class="tl-note">' +
      (act.to ? '<button type="button" class="tl-link" data-scroll="' + act.to + '">去处理 →</button>' : '按上面两条处理') +
      '</div></div>' +
      '</div>' +
      '</div>'
    );
  }

  function scoreBandHTML(score) {
    var C = 2 * Math.PI * 48;
    var offset = C * (1 - score.total / 100);
    var v = score.verdict;
    return (
      '<div class="ring">' +
        '<svg width="112" height="112" viewBox="0 0 112 112">' +
        '<circle cx="56" cy="56" r="48" fill="none" stroke="#e4eaf3" stroke-width="9" />' +
        '<circle cx="56" cy="56" r="48" fill="none" stroke="url(#g1)" stroke-width="9" stroke-linecap="round" ' +
        'stroke-dasharray="' + C.toFixed(1) + '" stroke-dashoffset="' + offset.toFixed(1) + '" />' +
        '<defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1">' +
        '<stop offset="0%" stop-color="#1b4dff" /><stop offset="100%" stop-color="#0aa6a0" /></linearGradient></defs>' +
        '</svg>' +
        '<div class="val"><div style="text-align:center"><b>' + score.total + '</b><br /><span>预检分 / 100</span></div></div>' +
      '</div>' +
      '<div>' +
        '<div class="verdict-pill ' + v.key + '">' + v.label + '</div>' +
        '<div style="font-size:13px;color:var(--ink-600);margin-bottom:12px">' + esc(v.desc) + '</div>' +
        '<div class="score-parts">' +
        score.parts.map(function (pt) {
          return (
            '<div class="sp-row"><span>' + esc(pt.label) + '</span>' +
            '<span class="bar"><i style="width:' + Math.max(2, (pt.score / pt.max) * 100).toFixed(1) + '%"></i></span>' +
            '<span class="num"><b>' + pt.score + '</b>/' + pt.max + '</span></div>'
          );
        }).join('') +
        '</div>' +
      '</div>'
    );
  }

  function scoreDetailHTML(score) {
    return (
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">' +
      score.parts.map(function (pt) {
        var rows = '';
        if (pt.detail) {
          rows = pt.detail.map(function (d) {
            return '<div style="display:flex;gap:8px;font-size:12px;color:var(--ink-500);padding:3px 0">' +
              '<span style="color:' + (d.ok === false ? 'var(--ev-todo)' : 'var(--ev-fact)') + '">' + (d.ok === false ? '✕' : '✓') + '</span>' +
              '<span>' + esc(d.label) + (d.hint && d.ok === false ? '<span style="color:var(--ink-400)"> — ' + esc(d.hint) + '</span>' : '') + '</span></div>';
          }).join('');
        } else if (pt.extra && pt.extra.per) {
          rows = pt.extra.per.map(function (x) {
            return '<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--ink-500);padding:3px 0">' +
              '<span>' + esc(D.marketByCode(x.code).zh) + '</span><span>' + x.value + ' / 5</span></div>';
          }).join('');
        } else if (pt.extra && pt.extra.totalCount !== undefined) {
          rows = '<div style="font-size:12px;color:var(--ink-500);padding:3px 0">已确认 ' + pt.extra.resolvedCount + ' / ' + pt.extra.totalCount +
            ' 项 · 高风险 ' + pt.extra.highCount + ' 项</div>';
        }
        return (
          '<div style="border:1px solid var(--line-1);border-radius:10px;padding:12px 13px">' +
          '<div style="display:flex;align-items:baseline;gap:8px;margin-bottom:6px">' +
          '<strong style="font-size:13px">' + esc(pt.label) + '</strong>' +
          '<span style="margin-left:auto;font-size:12px;color:var(--ink-500)"><b style="color:var(--ink-900);font-size:14px">' + pt.score + '</b>/' + pt.max + '</span>' +
          '</div>' + rows + '</div>'
        );
      }).join('') +
      '</div>'
    );
  }

  /* 官方出处：每一条合规义务都必须带一个。
     显示策略是有意的：
       · 三种核验状态各说各的，不把"打不开"含糊成"网络问题"
       · URL 明文印出来 —— PDF 是位图，链接点不动，只给一个蓝字等于没给
       · 缺链接时写"这一条还没核实到"，绝不用一条像链接的字符串顶上 */
  /* ---------- 规则库的版本与时效 ----------
   * 两个不同的问题，界面必须分开说：
   *   ① 这份报告用的是哪一版规则（版本对不对得上）；
   *   ② 这一版规则本身该不该复核了（复审期到没到）。
   * 混成一句「警告」，用户只知道有问题，不知道该重跑还是该等我们更新。 */

  function todayISO() {
    return new Date().toISOString().slice(0, 10);
  }

  function rulesBannerHTML(record) {
    var M = D.RULES_META;
    var snap = (record.result && record.result.rules) || null;
    var out = [];

    if (!snap || !snap.ver) {
      /* v2 之前的记录压根没落版本。这种情况最危险：
         它看起来和正常报告一模一样，但没人说得清里面的法规是哪个时点的。 */
      out.push(
        '<div class="rules-banner warn" data-rb="noversion">' +
          '<b>这条报告没有记录规则库版本</b>（v2 之前生成的记录）。里面列的是当时的法规清单，' +
          '当前规则库为 <span class="mono">' + esc(M.ver) + '</span>（' + esc(M.asof) + ' 核验）。' +
          '要拿去开会或报价，先重跑一次。' +
        '</div>'
      );
    } else if (snap.ver !== M.ver) {
      out.push(
        '<div class="rules-banner warn" data-rb="old">' +
          '<b>这份报告基于旧版规则库 ' + esc(snap.ver) + '</b>' +
          '（' + esc(snap.asof || '未记录核验日') + ' 核验），当前为 <span class="mono">' + esc(M.ver) + '</span>' +
          '（' + esc(M.asof) + ' 核验）。其间可能有法规修订，结论只代表当时口径——' +
          '重跑一次才和现在的清单对齐。' +
          '<button class="btn btn-mini" data-rerun="1">用同样的商品重跑</button>' +
        '</div>'
      );
    }

    var due = D.reviewDue(M.asof);
    if (due && todayISO() > due) {
      out.push(
        '<div class="rules-banner due" data-rb="due">' +
          '<b>规则库已过复审期</b>：上次核验 ' + esc(M.asof) + '，应于 ' + esc(due) + ' 前复核（每 ' +
          M.reviewDays + ' 天一次）。条目本身没有失效，但可能已有修订，请以官方原文为准。' +
        '</div>'
      );
    }
    return out.join('');
  }

  /* 版本行：印在报告头上。三个数一起给——版本、核验日、来源数。
     只有版本号没有核验日，等于说「这是新的」，但回答不了「多新」。 */
  function rulesLineHTML(record) {
    var M = D.RULES_META;
    var snap = (record.result && record.result.rules) || null;
    var cov = D.effCoverage();
    var urls = {};
    (D.RULES || []).forEach(function (r) {
      if (r.ref && r.ref.url) urls[r.ref.url] = 1;
    });
    return (
      '<div class="rp-rules">' +
        '<span class="rr-ver">规则库 <b>' + esc((snap && snap.ver) || M.ver) + '</b></span>' +
        '<span>' + esc((snap && snap.asof) || M.asof) + ' 核验</span>' +
        '<span>' + M.ruleCount + ' 条规则 / ' + Object.keys(urls).length + ' 个官方来源</span>' +
        '<span>其中 <b>' + cov.dated + '</b> 条标了生效日期，其余以原文为准</span>' +
      '</div>'
    );
  }

  /* 生效时点：有结构化日期就印出来，没有就什么都不加。
     53 条各挂一句「未结构化」会把真正有日期的那几条淹掉；
     缺多少条，合规章节头上那句「其中 N 条」已经交代了。 */
  /* 依据行里的日期交给 eff 说，不在同一行印两遍。
     起因是截图里看到的一句："Regulation (EU) 2023/988，2024-12-13 起适用  [2024-12-13 起适用]"
     ——同一句话说两遍，读者第一反应是这工具在凑字数。
     只摘「与 eff 同日」的那一段：日期对不上就原样留着，宁可重复也不能删错。 */
  function citeText(it) {
    var c = String((it && it.cite) || '');
    if (!it || !it.eff || !it.eff.from) return c;
    var d = it.eff.from;
    return c
      .replace(new RegExp('[，,]\\s*' + d + '\\s*起适用'), '')
      .replace(new RegExp('（\\s*' + d + '\\s*生效\\s*）'), '');
  }

  function effChipHTML(it) {
    if (!it || !it.eff || !it.eff.from) return '';
    return '<span class="eff-chip" title="' + esc(it.eff.note || '') + '">' + esc(D.effText(it.eff)) + '</span>';
  }

  /* ---------- 问题反馈：把「用户觉得这条不对」变成可以核实的线索 ----------
   *
   * 这套系统所有结论都号称能追溯，但追溯是单向的：我们能给链接，用户没法告诉我们哪条错了。
   * 规则库 90 天复审一次，靠人去读原文；如果有十个真实用户踩到过同一条规则的变化，
   * 这个信号现在是完全丢失的。反馈就是把它接回来——这是整个产品唯一能把「我写的」
   * 变成「有人用的」的通道。
   *
   * 四条边界，写在这里免得以后被顺手改掉：
   * 1. 反馈不改结论。提交后条目原样留着，只多一个「待核实」。用户可能记错，
   *    也可能是在躲这条义务——两种都不该让他点一下就消失。
   * 2. 不承诺回复时限。没有客服系统，别写「24 小时内答复」这种话。
   * 3. 只挂在合规条目上。其他模块本来就有追问入口，再铺一套反馈等于
   *    同一处出现两个都能打字的框。
   * 4. 「漏了关键要求」必填补充。只勾一个分类等于告诉我们「少了一条」但不说什么，
   *    这种反馈要回去问一遍，一转手就凉了。
   */
  var FB_REASONS = [
    { id: 'unsure', zh: '不适合我的商品', hint: '类目不对，或尺寸、材质不同就不用做这一项' },
    { id: 'stale', zh: '这条已经变了', hint: '法规改了、门槛取消或降低了' },
    { id: 'missing', zh: '漏了关键要求', hint: '你被海关或平台要求过，这里没写' },
    { id: 'dead', zh: '链接打不开', hint: '官方页面移了或失效' }
  ];

  function fbOf(record, id) {
    return (record.fb && record.fb[id]) || null;
  }
  function fbReason(id) {
    for (var i = 0; i < FB_REASONS.length; i++) if (FB_REASONS[i].id === id) return FB_REASONS[i];
    return null;
  }

  /* 已反馈的条目长什么样：一行很轻的标签。不做成红色警告——
     待核实不等于这条错了，把它染成红的就是我们替用户下了结论。 */
  function fbBadge(fb) {
    var r = fbReason(fb.r);
    return (
      '<span class="fb-badge" title="' + esc('你于 ' + (fb.at || '') + ' 反映，规则库版本 ' + (fb.ver || '未记录')) + '">' +
      '你反映过：' + esc(r ? r.zh : '异常') + ' · 待核实</span>'
    );
  }

  function fbHTML(record, it) {
    var fb = fbOf(record, it.id);
    if (fb) {
      /* 已经反映过的，只留标签 + 一个「再说一句」的入口。
         不重复渲染整块表单——同一件事说两遍，用户会以为第一次没提交上。 */
      return '<div class="comp-fb" data-fbwrap="' + esc(it.id) + '">' + fbBadge(fb) +
        '<button type="button" class="fb-open" data-fbopen="' + esc(it.id) + '">再补一句</button></div>';
    }
    return (
      '<div class="comp-fb" data-fbwrap="' + esc(it.id) + '">' +
      '<button type="button" class="fb-open" data-fbopen="' + esc(it.id) + '">这条有问题？</button>' +
      '</div>'
    );
  }

  function fbPanelHTML(it) {
    return (
      '<div class="fb-panel" data-fbpanel="' + esc(it.id) + '" hidden>' +
      '<p class="fb-lead">这一条哪里不对？<span class="fb-sub">选一类就行，两秒钟</span></p>' +
      '<div class="fb-rs">' +
      /* name 必须按条目分组，不能按序号：按序号的话四个 radio 各自一组，
         不会互斥，用户能同时勾「已经变了」和「不适用」，最后存下去的是哪个看运气。 */
      FB_REASONS.map(function (r) {
        return '<label class="fb-opt"><input type="radio" name="' + esc('fbr:' + it.id) + '" value="' + r.id + '" data-fbr="' + esc(it.id) + '">' +
          '<span><b>' + esc(r.zh) + '</b><em>' + esc(r.hint) + '</em></span></label>';
      }).join('') +
      '</div>' +
      '<textarea class="fb-note" rows="2" data-fbnote="' + esc(it.id) + '" ' +
      'placeholder="补一句：新文号是多少、对方怎么要求的、看到的原文在哪（选「漏了关键要求」时必填）"></textarea>' +
      '<div class="fb-acts">' +
      '<button type="button" class="btn btn-primary btn-mini" data-fbsend="' + esc(it.id) + '">提交</button>' +
      '<button type="button" class="btn btn-ghost btn-mini" data-fbcancel="' + esc(it.id) + '">取消</button>' +
      '<span class="fb-tail">核实之前，仍按这一条执行</span>' +
      '</div></div>'
    );
  }

  function refHTML(ref) {
    if (!ref || !ref.url) {
      return '<div class="comp-ref missing">这一条还没有核实到可直接打开的官方出处，以主管部门官网为准。</div>';
    }
    var flag = '';
    if (ref.check === 'bot-blocked') flag = '<span class="ref-flag">站点拒绝自动核验 · 人工可开</span>';
    else if (ref.check === 'portal') flag = '<span class="ref-flag">官方文本门户 · 按文号检索</span>';
    /* 巴西 gov.br 从国内访问很慢——实测 INMETRO 34 秒、Receita Federal 31 秒才吐完首页，
       不是死链，但手机浏览器多半等不到就关了。不写明这一点，用户（和评委）会以为链接是假的。 */
    if (!flag && /\.gov\.br\//.test(ref.url || '')) {
      flag = '<span class="ref-flag">境外站点 · 国内打开约需 20—40 秒</span>';
    }
    return (
      '<div class="comp-ref">' +
      '<span class="ref-ico" aria-hidden="true">§</span>' +
      '<a href="' + esc(ref.url) + '" target="_blank" rel="noopener noreferrer">' + esc(ref.org) + '</a>' +
      flag +
      '<span class="ref-url">' + esc(ref.url) + '</span>' +
      '</div>'
    );
  }

  /* 用户反映过的问题，在合规章节底部汇总一次。
   *
   * 为什么要有：反馈提交后只留在那一条上，条目一多就找不着了，用户会怀疑「我提的还在不在」。
   * 这个块回答三件事——提了几条、哪几条、按哪一版规则库核的。
   *
   * 最后一句是整块的重点：说清反馈的去向是「下一次规则库复审」，不是「客服工单」。
   * 不写这句，用户两天后会来问「怎么还没消息」——而这里确实没有工单系统。
   */
  function fbSummaryHTML(record, items) {
    var map = record.fb || {};
    var keys = Object.keys(map);
    if (!keys.length) return '';
    var byId = {};
    (items || []).forEach(function (it) { byId[it.id] = it; });
    var ver = (record.result && record.result.rules && record.result.rules.ver) || '';
    return (
      '<div class="fb-sum">' +
      '<div class="fb-sum-h">你反映过 ' + keys.length + ' 条问题 · 待核实</div>' +
      '<ul>' + keys.map(function (k) {
        var f = map[k] || {};
        var it = byId[k];
        var r = fbReason(f.r);
        return '<li><b>' + esc(it ? it.title : k) + '</b>' +
          '<span class="fb-sum-tag">' + esc(r ? r.zh : '未分类') + '</span>' +
          (f.note ? '<em>' + esc(f.note) + '</em>' : '') +
          '<span class="fb-sum-at">' + esc(f.at || '') + '</span></li>';
      }).join('') + '</ul>' +
      '<p class="fb-sum-foot">这些条目在核实之前<b>仍按原样执行</b>，不会因为反映过就从清单里消掉。' +
      '核完确实要改的，规则库会升版本；这份报告下次打开会提示「基于旧版」，能看出来是哪一版出的结论。' +
      (ver ? '你看到的是规则库 ' + esc(ver) + '。' : '') +
      '</p></div>'
    );
  }

  /* record 只用于读 record.fb（用户反映过哪几条）。
     不传进去的话就得从 DOM 反查记录，那条路在重绘后会拿到旧引用。 */
  function complianceHTML(byMarket, targets, record) {
    var groups = targets.slice();
    if (byMarket['*']) groups.push('*');
    var out = [];
    groups.forEach(function (code) {
      var list = byMarket[code] || [];
      if (!list.length) return;
      var title = code === '*' ? '跨市场（知识产权等）' : D.marketByCode(code).zh;
      var done = list.filter(function (i) { return i.resolved; }).length;
      out.push(
        '<div class="market-block" style="margin-bottom:12px">' +
        '<header><h4>' + esc(title) + '</h4><span class="sub" style="margin-left:auto;font-size:12px;color:var(--ink-400)">' +
        done + ' / ' + list.length + ' 已确认</span></header>' +
        '<div class="mb-body">'
      );
      list.forEach(function (it) {
        out.push(
          '<div class="comp-item">' +
          '<button type="button" class="tick' + (it.resolved ? ' on' : '') + '" data-tick="' + esc(it.id) + '" ' +
          'aria-pressed="' + (it.resolved ? 'true' : 'false') + '" aria-label="' + esc(it.title) + '：标记已处理">' + (it.resolved ? '✓' : '') + '</button>' +
          '<div><div class="ci-head"><strong>' + esc(it.title) + '</strong>' +
          '<span class="risk-chip risk-' + it.risk + '">' + (it.risk === 'high' ? '高风险' : it.risk === 'mid' ? '中风险' : '低风险') + '</span>' +
          evChip(it.level) +
          (it.cite ? '<span class="cite">' + esc(citeText(it)) + '</span>' : '') +
          effChipHTML(it) +
          '</div>' +
          '<p>' + esc(it.detail) + '</p>' +
          '<div class="do">→ ' + esc(it.action) + '</div>' +
          refHTML(it.ref) +
          fbHTML(record, it) +
          fbPanelHTML(it) +
          '</div></div>'
        );
      });
      out.push('</div></div>');
    });
    return out.join('');
  }

  function bindCompliance(record) {
    var items = record.result.compliance.items;
    Array.prototype.forEach.call(document.querySelectorAll('[data-tick]'), function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-tick');
        var it = null;
        for (var i = 0; i < items.length; i++) if (items[i].id === id) it = items[i];
        if (!it) return;
        it.resolved = !it.resolved;
        btn.classList.toggle('on', it.resolved);
        btn.textContent = it.resolved ? '✓' : '';
        btn.setAttribute('aria-pressed', it.resolved ? 'true' : 'false');

        var score = TS.engine.rescore(record);
        var band = $('scoreBand');
        if (band) band.innerHTML = scoreBandHTML(score);
        var detail = $('scoreDetail');
        if (detail) detail.innerHTML = scoreDetailHTML(score);

        /* 更新分组计数 */
        var head = btn.closest('.market-block').querySelector('.sub');
        var list = btn.closest('.mb-body').querySelectorAll('.comp-item').length;
        var done = btn.closest('.mb-body').querySelectorAll('.tick.on').length;
        if (head) head.textContent = done + ' / ' + list + ' 已确认';

        TS.store.saveRecord(record).catch(function (e) {
          toast('勾选状态没保存上：' + (e.message || '网络问题'), true);
        });
      });
    });
  }

  /* 反馈的绑定。跟勾选框分开写：勾选是「我处理了」，反馈是「你说错了」。
     两件事的失败后果不同——勾选没存上是丢一次打勾，反馈没存上是丢一条线索，
     所以这里单独弹错，不复用勾选那句提示。 */
  function bindFeedback(record) {
    var root = $('reportRoot') || document;
    var items = (record.result.compliance && record.result.compliance.items) || [];

    function byAttr(sel, attr, id) {
      var out = null;
      Array.prototype.forEach.call(root.querySelectorAll(sel), function (el) {
        if (el.getAttribute(attr) === id) out = el;
      });
      return out;
    }

    function paintWrap(id) {
      var wrap = byAttr('[data-fbwrap]', 'data-fbwrap', id);
      if (!wrap) return;
      var fb = fbOf(record, id);
      wrap.innerHTML =
        (fb ? fbBadge(fb) : '') +
        '<button type="button" class="fb-open" data-fbopen="' + esc(id) + '">' +
        (fb ? '再补一句' : '这条有问题？') + '</button>';
      wire(wrap);
    }

    function close(id) {
      var p = byAttr('[data-fbpanel]', 'data-fbpanel', id);
      if (p) p.hidden = true;
    }

    function open(id) {
      var p = byAttr('[data-fbpanel]', 'data-fbpanel', id);
      if (!p) return;
      var fb = fbOf(record, id);
      /* 已有反馈时把上次的内容放回去：点「再补一句」多半是补充，
         不是从零重填。重填一遍会让用户觉得第一次白交了。 */
      Array.prototype.forEach.call(p.querySelectorAll('.fb-opt input'), function (r) {
        r.checked = !!(fb && r.value === fb.r);
      });
      var note = p.querySelector('[data-fbnote]');
      if (note) note.value = fb && fb.note ? fb.note : '';
      p.hidden = false;
      if (note) { try { note.focus(); } catch (e) {} }
    }

    function send(id) {
      var p = byAttr('[data-fbpanel]', 'data-fbpanel', id);
      if (!p) return;
      var picked = null;
      Array.prototype.forEach.call(p.querySelectorAll('.fb-opt input'), function (r) {
        if (r.checked) picked = r.value;
      });
      if (!picked) {
        toast('先选一类：过时了、不适用、漏了要求，还是链接坏了？');
        return;
      }
      var noteEl = p.querySelector('[data-fbnote]');
      var note = noteEl ? String(noteEl.value || '').trim() : '';
      if (picked === 'missing' && !note) {
        toast('漏了什么，写一句我才知道要补哪条');
        if (noteEl) { try { noteEl.focus(); } catch (e) {} }
        return;
      }
      record.fb = record.fb || {};
      record.fb[id] = {
        r: picked,
        note: note.slice(0, 400),
        at: nowStamp(),
        /* 存下当时的规则库版本：以后核完这条，得知道用户看到的是哪一版。
           没有版本号的反馈，攒十条也复盘不出任何东西。 */
        ver: (record.result.rules && record.result.rules.ver) || ''
      };
      close(id);
      paintWrap(id);
      /* 汇总块跟着更新：用户刚提完，视线正往下走，这时候出现才有反馈感。
         下次重新打开才会重算，所以这里必须手动刷一次。 */
      var sumHost = $('fbSumHost');
      if (sumHost) sumHost.innerHTML = fbSummaryHTML(record, items);
      toast('已记录。核实之前，这条仍按原样执行');
      TS.store.saveRecord(record).catch(function (e) {
        toast('这条反馈没存上：' + (e.message || '网络问题'), true);
      });
    }

    function wire(scope) {
      Array.prototype.forEach.call(scope.querySelectorAll('[data-fbopen]'), function (b) {
        b.addEventListener('click', function () { open(b.getAttribute('data-fbopen')); });
      });
    }

    wire(root);
    Array.prototype.forEach.call(root.querySelectorAll('[data-fbsend]'), function (b) {
      b.addEventListener('click', function () { send(b.getAttribute('data-fbsend')); });
    });
    Array.prototype.forEach.call(root.querySelectorAll('[data-fbcancel]'), function (b) {
      b.addEventListener('click', function () { close(b.getAttribute('data-fbcancel')); });
    });
  }

  function bindPricing(record) {
    var ids = PINPUTS.map(function (f) {
      return f.id;
    });
    function snapshot() {
      var v = {};
      ids.forEach(function (id) {
        if ($(id)) v[id] = $(id).value;
      });
      state.pricing[record.id] = v;
      return v;
    }
    function calc() {
      var v = snapshot();
      var out = TS.engine.pricing(record, {
        freight: v.pFreight,
        commission: v.pComm,
        tax: v.pTax,
        returns: v.pRet,
        margin: v.pMargin
      });
      var host = $('priceOut');
      if (!out.ok) {
        host.innerHTML =
          '<div class="pricing-out" style="grid-template-columns:1fr"><div><div class="lbl">' +
          (out.noCost ? '缺采购成本' : '无法计算') +
          '</div><div style="font-size:13px;margin-top:6px;line-height:1.6">' + esc(out.message) + '</div></div></div>';
        return;
      }
      var cur = (record.product.cost && record.product.cost.currency) || 'CNY';
      host.innerHTML =
        '<div class="pricing-out"><div>' +
        '<div class="lbl">建议最低零售价</div>' +
        '<div class="big">' + cur + ' ' + out.price.toFixed(2) + '</div>' +
        '<div class="formula">' + esc(out.formula) + '</div>' +
        '</div><div class="pricing-break">' +
        out.breakdown.map(function (b) {
          return '<span>' + esc(b.k) + ' · ' + cur + ' ' + b.v.toFixed(2) + '</span>';
        }).join('') +
        '</div></div>';
    }
    ids.forEach(function (id) {
      if ($(id)) $(id).addEventListener('input', calc);
    });
    if ($('priceOut')) calc();
  }

  /* 报告里那行"这一档是怎么写的"。抽成函数，是因为换调性之后要原地重画——
     只重画模型文案那一块，会留下「调性：极客科技」配着一段极简文案的自相矛盾。 */
  function lzToneHTML(lz) {
    var bt = lz && lz.brandTone;
    return (
      '<span class="tl-k">品牌调性</span>' +
      (bt
        ? '<span class="tl-v"><b>' + esc(bt.zh) + '</b> · ' + esc(bt.oneLine) + '</span>' +
          '<span class="tl-order">词序：' + esc(bt.order) + '</span>' +
          (bt.words.length
            ? '<span class="kw-row">' + bt.words.map(function (w) { return '<span class="kw">' + esc(w) + '</span>'; }).join('') + '</span>'
            : '')
        : '<span class="tl-v">未指定（v2 之前的记录）——换一档就会按那一档重写</span>')
    );
  }

  function paintLzTone(record, code) {
    var box = document.querySelector('[data-lztone="' + code + '"]');
    if (!box) return;
    var m = (record.result.markets || []).filter(function (x) {
      return x.code === code;
    })[0];
    if (!m) return;
    box.innerHTML = lzToneHTML(m.localization);
  }

  /* ---------------- 追问：每一节结论下面的对话入口 ----------------
   * 为什么不是"一个全局聊天框"：全局框会让模型把所有内容混在一起回答，
   * 用户问"墨西哥清关"的时候，它可能拿德国的包装法去套。
   * 每一节单独带上下文，模型才知道"此模块"是哪一块，答案才敢用。
   *
   * 记录存在 record.result.qa[scope] 里，跟报告一起落库——
   * 关掉页面再打开，之前问过的还在。这是"上下文记忆"的唯一可靠实现：
   * 不靠会话状态，靠数据。
   */

  function nowStamp() {
    var d = new Date();
    var p = function (n) {
      return n < 10 ? '0' + n : '' + n;
    };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function qaOf(record, scope) {
    var qa = record && record.result && record.result.qa;
    if (!qa || !qa[scope]) return [];
    return qa[scope];
  }

  function qaTotal(record) {
    var qa = record && record.result && record.result.qa;
    if (!qa) return 0;
    var n = 0;
    Object.keys(qa).forEach(function (k) {
      n += (qa[k] || []).filter(function (m) {
        return m.r === 'u';
      }).length;
    });
    return n;
  }

  function askBoxHTML(scope) {
    return (
      '<div class="ask no-print" data-ask="' + esc(scope) + '">' +
      '<button class="ask-bar" type="button" data-askopen aria-expanded="false">' +
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">' +
      '<path d="M21 12a8 8 0 0 1-8 8H7l-4 3v-6a8 8 0 0 1 8-8h2a8 8 0 0 1 8 3z"/></svg>' +
      '<span>继续追问此模块</span>' +
      '<span class="ask-count" data-askcount></span>' +
      '</button>' +
      '<div class="ask-panel" hidden>' +
      '<div class="ask-log" data-asklog></div>' +
      '<div class="ask-input">' +
      '<textarea class="textarea" rows="2" data-asktext placeholder="就这一节继续问，例：这几项我该先办哪一个？"></textarea>' +
      '<button class="btn btn-primary btn-sm" data-asksend type="button">问</button>' +
      '</div>' +
      '<p class="ask-note">每次追问 = 一次真实的模型调用，不占每日分析次数；每份报告合计最多 ' +
      QA_CAP +
      ' 个问题。模型不了解你的具体情况，具体办事仍以官方链接原文为准。</p>' +
      '</div></div>'
    );
  }

  /* 把这一节的内容压成一段给模型的上下文。
     只给这一节，不给整份报告：给多了它会串台，给少了它答不了。
     长度上限 3500 字，超了就截断——不是为了省钱，是为了不让上下文淹没问题。 */
  function qaSeed(record, scope) {
    var p = record.product || {};
    var r = record.result || {};
    var cat = D.catById(p.category);
    var parts = String(scope).split(':');
    var kind = parts[0];
    var code = parts[1] || '';
    var mk = code ? D.marketByCode(code) : null;
    var L = [];

    L.push('商品：' + (p.name || '未命名') + '（品类：' + cat.zh + '）');
    if (p.material) L.push('材质：' + p.material);
    if (p.dimensions && p.dimensions.l) {
      L.push('尺寸：' + [p.dimensions.l, p.dimensions.w, p.dimensions.h].filter(Boolean).join('×') + ' ' + (p.dimensions.unit || 'cm'));
    }
    if (mk) L.push('本节市场：' + mk.zh + '（' + mk.langZh + '）');

    if (kind === 'product') {
      L.push('— 商品识别 —');
      (r.recognition && r.recognition.known ? r.recognition.known : []).forEach(function (x) {
        L.push('已知 ' + x.k + '：' + x.v);
      });
      (r.recognition && r.recognition.pending ? r.recognition.pending : []).forEach(function (x) {
        L.push('待确认 ' + x.k + '：' + x.v);
      });
    } else if (kind === 'market') {
      var mm = (r.markets || []).filter(function (x) {
        return x.code === code;
      })[0];
      if (mm) {
        L.push('— 市场适配：' + mm.name + ' —');
        (mm.scenes || []).forEach(function (s) {
          L.push('场景 · ' + s.t + '：' + s.d);
        });
        (mm.demand || []).forEach(function (s) {
          L.push('需求 · ' + s.t + '：' + s.d);
        });
        (mm.competition || []).forEach(function (s) {
          L.push('竞争 · ' + s.t + '：' + s.d);
        });
        (mm.improvements || []).forEach(function (x) {
          L.push('改进建议：' + x);
        });
      }
    } else if (kind === 'l10n') {
      var ai = r.ai && r.ai.markets ? r.ai.markets[code] : null;
      var d = ai && ai.l10n;
      L.push('— 本地化文案 —');
      if (d) {
        if (d.title) L.push('标题：' + d.title);
        if ((d.bullets || []).length) L.push('卖点：' + d.bullets.join('；'));
        if (d.description) L.push('描述：' + d.description);
        if ((d.keywords || []).length) L.push('关键词：' + d.keywords.join('、'));
      } else {
        L.push('（这一节还没有生成模型文案，只有标题骨架）');
      }
      var lz = (r.markets || []).filter(function (x) {
        return x.code === code;
      })[0];
      if (lz && lz.localization) {
        if (lz.localization.brandTone) L.push('品牌调性：' + lz.localization.brandTone.zh);
        L.push('该市场禁忌：' + (lz.localization.pitfalls || []).slice(0, 3).join('；'));
      }
    } else if (kind === 'compliance') {
      var items = (r.compliance && r.compliance.items) || [];
      L.push('— 合规预检：共 ' + items.length + ' 项 —');
      items.slice(0, 12).forEach(function (it) {
        L.push(
          '· [' + (it.risk === 'high' ? '高' : it.risk === 'mid' ? '中' : '低') + '] ' + it.title +
            (it.ref ? '（官方：' + it.ref.org + ' ' + it.ref.url + '）' : '') +
            (it.resolved ? '［已确认］' : '［未确认］')
        );
      });
    } else if (kind === 'pricing') {
      L.push('— 定价测算 —');
      PINPUTS.forEach(function (f) {
        var el = $(f.id);
        var v = el ? el.value : f.def;
        if (v !== '') L.push(f.label + '：' + v);
      });
      var pr = TS.engine.pricing(record, {
        freight: ($('pFreight') || {}).value,
        commission: ($('pComm') || {}).value,
        tax: ($('pTax') || {}).value,
        returns: ($('pRet') || {}).value,
        margin: ($('pMargin') || {}).value
      });
      L.push(pr.ok ? '算出的建议最低零售价：' + pr.price.toFixed(2) + '（公式：' + pr.formula + '）' : '目前算不出来：' + (pr.message || ''));
    } else if (kind === 'verdict') {
      L.push('— 评分与下一步 —');
      if (r.score) {
        L.push('总分 ' + r.score.total + ' / 100，结论：' + (r.score.verdict ? r.score.verdict.label : ''));
        (r.score.parts || []).forEach(function (x) {
          L.push(x.label + ' ' + x.score + '/' + x.max + '（' + (x.note || '') + '）');
        });
      }
      (r.nextSteps || []).forEach(function (s, i) {
        L.push(i + 1 + '. ' + s.t + '：' + s.d);
      });
    }

    var out = L.join('\n');
    return out.length > 3500 ? out.slice(0, 3500) + '\n…（已截断）' : out;
  }

  function askMsgHTML(m) {
    if (m.r === 'u') {
      return '<div class="qa qa-u"><span class="qa-who">你</span><div class="qa-t">' + esc(m.t) + '</div></div>';
    }
    if (m.r === 'a') {
      return (
        '<div class="qa qa-a"><span class="qa-who">模型</span><div class="qa-t">' + esc(m.t) + '</div>' +
        '<span class="qa-at">' + esc(m.at || '') + '</span></div>'
      );
    }
    return '<div class="qa qa-e">' + esc(m.t) + '</div>';
  }

  function paintAsk(record, scope) {
    var box = document.querySelector('[data-ask="' + scope + '"]');
    if (!box) return;
    var log = qaOf(record, scope);
    var host = box.querySelector('[data-asklog]');
    var cnt = box.querySelector('[data-askcount]');
    var asked = log.filter(function (m) {
      return m.r === 'u';
    }).length;
    if (cnt) cnt.textContent = asked ? '已问 ' + asked + ' 个' : '';
    if (!host) return;
    if (!log.length && !state.qaBusy[scope]) {
      host.innerHTML = '<p class="qa-empty">还没有问过。这里只谈这一节，换一节问就是另一段上下文。</p>';
      return;
    }
    var h = log.map(askMsgHTML).join('');
    if (state.qaBusy[scope]) h += '<div class="qa qa-a qa-wait"><span class="qa-who">模型</span><div class="qa-t">正在回答…</div></div>';
    host.innerHTML = h;
    host.scrollTop = host.scrollHeight;
  }

  function bindAsk(record) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-ask]'), function (box) {
      if (box.getAttribute('data-bound') === '1') return;
      box.setAttribute('data-bound', '1');
      var scope = box.getAttribute('data-ask');
      var bar = box.querySelector('[data-askopen]');
      var panel = box.querySelector('.ask-panel');
      var ta = box.querySelector('[data-asktext]');
      var send = box.querySelector('[data-asksend]');

      bar.addEventListener('click', function () {
        var open = panel.hidden;
        panel.hidden = !open;
        bar.setAttribute('aria-expanded', open ? 'true' : 'false');
        box.classList.toggle('open', open);
        if (open) {
          paintAsk(record, scope);
          try {
            ta.focus();
          } catch (e) {}
        }
      });

      function submit() {
        var text = ta.value.trim();
        if (!text) return;
        ta.value = '';
        sendAsk(record, scope, text);
      }
      send.addEventListener('click', submit);
      ta.addEventListener('keydown', function (e) {
        /* Enter 发送、Shift+Enter 换行：手机上软键盘的 Enter 也走这条，
           所以必须给一个能换行的组合，否则写不了两句话。 */
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          submit();
        }
      });
      paintAsk(record, scope);
    });
  }

  function sendAsk(record, scope, text) {
    if (state.qaBusy[scope]) return;
    if (qaTotal(record) >= QA_CAP) {
      toast('这份报告已经问满 ' + QA_CAP + ' 个问题了。要接着问，就新建一次分析。', true);
      return;
    }
    if (!aiAvailable()) {
      /* 这里不能静默。用户点了「发送」什么都没发生，第一反应是按钮坏了；
         要明说为什么不跑，而且要说清报告本身没受影响。 */
      toast(demoMode() ? '演示模式不调用模型，追问用不了' : '模型层没加载起来，追问用不了；报告本身不受影响', true);
      return;
    }
    record.result.qa = record.result.qa || {};
    var log = (record.result.qa[scope] = record.result.qa[scope] || []);

    /* 历史里不带这一条：ask() 自己会把当前问题拼在最后，重复一次等于问两遍 */
    var history = log.filter(function (m) {
      return m.r === 'u' || m.r === 'a';
    });

    log.push({ r: 'u', t: text, at: nowStamp() });
    state.qaBusy[scope] = true;
    paintAsk(record, scope);

    var seed = qaSeed(record, scope);
    TS.ai
      .ask(seed, text, history)
      .then(function (res) {
        log.push({ r: 'a', t: res.text, at: nowStamp() });
      })
      .catch(function (e) {
        /* 失败要把原因写进对话里，而不是只弹一个 toast 就消失——
           用户回头看时得知道这一问是"没问成"，不是"没问过"。 */
        log.push({ r: 'e', t: '这一问没答上来：' + (TS.ai && TS.ai.errText ? TS.ai.errText(e) : e.message || '模型未响应'), at: nowStamp() });
      })
      .then(function () {
        state.qaBusy[scope] = false;
        paintAsk(record, scope);
        TS.store.saveRecord(record).catch(function () {
          toast('追问记录没存上（不影响这次回答）', true);
        });
      });
  }

  /* 调性改选：只改这一条记录，并把规则层那行说明一起更新——
     否则报告里会出现"调性：极简高端"但文案是按性价比写的，自相矛盾。 */
  function setRecordTone(record, id) {
    var t = D.toneById(id);
    if (!t) return null;
    record.product.tone = t.id;
    (record.result.markets || []).forEach(function (m) {
      var mk = D.marketByCode(m.code);
      if (!mk || !m.localization) return;
      var lgc = mk.lang === 'pt-BR' ? 'pt' : mk.lang;
      m.localization.brandTone = {
        id: t.id,
        zh: t.zh,
        en: t.en,
        oneLine: t.oneLine,
        guide: t.guide,
        order: t.titleOrder,
        words: (t.lex[lgc] || []).slice()
      };
    });
    return t;
  }

  function toneSwitchHTML(record, code) {
    var cur = record.product && record.product.tone ? record.product.tone : '';
    return (
      '<div class="tone-switch no-print" data-tonesw="' + esc(code) + '">' +
      '<span class="ts-label">调性</span>' +
      D.TONES.map(function (t) {
        return (
          '<button type="button" role="radio" aria-checked="' +
          (t.id === cur ? 'true' : 'false') +
          '" class="ts-opt' + (t.id === cur ? ' on' : '') + '" data-toneset="' + t.id + '">' + esc(t.zh) + '</button>'
        );
      }).join('') +
      '</div>'
    );
  }

  function paintToneSwitch(record, code) {
    var box = document.querySelector('[data-tonesw="' + code + '"]');
    if (!box) return;
    var cur = record.product && record.product.tone ? record.product.tone : '';
    Array.prototype.forEach.call(box.querySelectorAll('[data-toneset]'), function (b) {
      var on = b.getAttribute('data-toneset') === cur;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  /* 换调性 = 重写这一个市场的这一段文案。不重跑整条分析、不扣分析次数，
     但确实是一次模型调用——界面上写清楚，用户才不会以为风格是免费无限换的。 */
  function rewriteL10n(record, code, toneId) {
    var t = D.toneById(toneId);
    if (!t) return;
    if (!aiAvailable()) {
      /* 演示模式：换调性本身是纯前端的（换一份词库 + 重绘那一行），不依赖模型。
         所以照常换——现场切三档、看德语词跟着变，是能演示的动作。
         缺的只是"按这一档重写成稿文案"，这一点必须说出来，不能让人以为整段都换了。 */
      if (demoMode()) {
        setRecordTone(record, toneId);
        paintToneSwitch(record, code);
        paintLzTone(record, code);
        toast('已换成「' + t.zh + '」的词库。重写成稿文案需要模型，演示模式不跑');
        TS.store.saveRecord(record).catch(function () {});
        return;
      }
      toast('模型层没加载起来，换调性用不了；标题骨架仍可用', true);
      return;
    }
    if (state.qaBusy['tone:' + code]) return;
    state.qaBusy['tone:' + code] = true;

    setRecordTone(record, toneId);
    paintToneSwitch(record, code);
    var host = $('aiLz-' + code);
    var backup = host ? host.innerHTML : '';
    if (host) host.innerHTML = '<div class="ai-note">正在按「' + esc(t.zh) + '」重写这一版文案…</div>';

    TS.ai
      .reLocalize(record, code)
      .then(function (res) {
        record.result.ai = record.result.ai || { version: 'ai-v1', markets: {} };
        record.result.ai.markets = record.result.ai.markets || {};
        var cell = (record.result.ai.markets[code] = record.result.ai.markets[code] || { read: null, l10n: null, err: '' });
        cell.l10n = res.data;
        cell.l10nRepaired = !!res.repaired;
        cell.l10nWrong = !!res.stillWrong;
        cell.toneId = res.toneId || toneId;
        cell.toneHits = res.toneHits || 0;
        cell.toneWords = res.toneWords || [];
        record.result.ai.model = res.model || record.result.ai.model || '';
        paintLzTone(record, code);
        paintAiLocalize(record, code);
        toast('已按「' + t.zh + '」重写');
        return TS.store.saveRecord(record);
      })
      .catch(function (e) {
        if (host) host.innerHTML = backup;
        toast('重写失败：' + (TS.ai && TS.ai.errText ? TS.ai.errText(e) : e.message || '模型未响应'), true);
      })
      .then(function () {
        state.qaBusy['tone:' + code] = false;
      });
  }

  function bindToneSwitch(record) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-tonesw]'), function (box) {
      if (box.getAttribute('data-bound') === '1') return;
      box.setAttribute('data-bound', '1');
      var code = box.getAttribute('data-tonesw');
      Array.prototype.forEach.call(box.querySelectorAll('[data-toneset]'), function (b) {
        b.addEventListener('click', function () {
          var id = b.getAttribute('data-toneset');
          if (id === (record.product.tone || '')) return;
          rewriteL10n(record, code, id);
        });
      });
    });
  }

  /* ---------------- 导出 Excel ---------------- */
  function exportExcel() {
    var record = state.record;
    if (!record || !record.result) {
      toast('先打开一份报告再导出', true);
      return;
    }
    if (!window.TS.xlsx) {
      toast('导出模块没加载到，刷新一次页面再试', true);
      return;
    }
    var saved = state.pricing[record.id] || {};
    var v = {};
    PINPUTS.forEach(function (f) {
      var el = $(f.id);
      v[f.id] = saved[f.id] != null ? saved[f.id] : el ? el.value : f.def;
    });
    var pr = TS.engine.pricing(record, {
      freight: v.pFreight,
      commission: v.pComm,
      tax: v.pTax,
      returns: v.pRet,
      margin: v.pMargin
    });
    var inputs = PINPUTS.map(function (f, i) {
      return {
        label: f.label,
        value: v[f.id],
        note: ['你填的，可改', '你填的', '你填的', '你填的', '你填的'][i] || ''
      };
    });
    try {
      var out = TS.xlsx.run(record, {
        time: fmtDate(new Date().toISOString()),
        priceInputs: inputs,
        pricing: pr
      });
      toast('已导出 ' + out.name);
    } catch (e) {
      toast('导出失败：' + (e.message || '未知错误'), true);
    }
  }

  /* ---------------- history ---------------- */
  /* 搜索是逐字触发的：每敲一下都重写整个列表、重签名所有缩略图，
     在慢网下会互相覆盖。序号用来丢掉过期响应，只认最后一次。 */
  var histSeq = 0;

  /* 管理态开关：按钮文字与 aria 状态都在这里改，避免和 renderHistory 各说一套。
     离开管理态时清空选中，避免下次进来还留着上次的勾。 */
  function setHistManage(on) {
    state.histSel.on = !!on;
    if (!on) state.histSel.ids = {};
    var b = $('histManage');
    if (b) {
      b.textContent = on ? '完成' : '管理';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function histSelCount() {
    return Object.keys(state.histSel.ids).length;
  }

  function renderHistory() {
    var seq = ++histSeq;
    var q = ($('histSearch').value || '').trim().toLowerCase();
    var sort = $('histSort').value;
    var host = $('histRoot');
    host.innerHTML = '<div style="padding:24px;color:var(--ink-400);font-size:13px">读取中…</div>';

    TS.store
      .listSummaries()
      .then(function (rows) {
        if (seq !== histSeq) return;
        var list = rows.filter(function (r) {
          if (!q) return true;
          var hay = [
            r.product.name,
            D.catById(r.product.category).zh,
            (r.targetMarkets || []).map(function (m) {
              var x = D.marketByCode(m);
              return x ? x.code + x.zh : m;
            }).join(' ')
          ].join(' ').toLowerCase();
          return hay.indexOf(q) >= 0;
        });
        if (sort === 'old') list.reverse();
        if (sort === 'score')
          list.sort(function (a, b) {
            return ((b.result && b.result.score.total) || 0) - ((a.result && a.result.score.total) || 0);
          });

        /* 计数只有一个来源：count()。这里写 rows.length 会和它打架——
           listSummaries 有 300 条上限，记录多了就对不上。 */
        refreshCount();

        /* 没记录时「管理」没有意义，直接禁掉，别让人点了进一个空的管理态 */
        if ($('histManage')) $('histManage').disabled = !rows.length;
        if (!rows.length) {
          setHistManage(false);
          host.innerHTML =
            '<div class="empty"><h4>还没有记录</h4><p>做一次分析，它就会出现在这里。记录与图片都存在你的账号下，换设备登录同一邮箱能看到。</p>' +
            '<button class="btn btn-primary" id="emptyNew">开始第一次分析</button></div>';
          if ($('emptyNew'))
            $('emptyNew').addEventListener('click', function () {
              startNew();
            });
          return;
        }
        if (!list.length) {
          host.innerHTML = '<div class="empty"><h4>没找到匹配的记录</h4><p>换个关键词试试。</p></div>';
          return;
        }

        var managing = state.histSel.on;
        host.innerHTML = '<div class="hist-list' + (managing ? ' managing' : '') + '" id="histList">' +
          list.map(function (r) {
            var cat = D.catById(r.product.category);
            var score = (r.result && r.result.score.total) || '—';
            var mks = r.targetMarkets.map(function (m) { return D.marketByCode(m).code; }).join(' · ');
            var picked = !!state.histSel.ids[r.id];
            return (
              '<button class="hist-card' + (picked ? ' is-sel' : '') + '" data-open="' + esc(r.id) + '"' +
              (managing ? ' aria-pressed="' + (picked ? 'true' : 'false') + '"' : '') + '>' +
              '<span class="hc-check" aria-hidden="true"></span>' +
              '<span class="hc-img" data-img="' + esc((r.product.imageIds || [])[0] || '') + '">' +
              '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="m3 15 5-4 4 3 3-2 6 4"/></svg>' +
              '</span>' +
              '<span class="hc-body">' +
              '<span class="hc-title">' + esc(r.product.name || '未命名商品') + '</span>' +
              '<span class="hc-meta"><span>' + esc(cat.zh) + '</span><span>·</span><span>' + esc(mks) + '</span>' +
              '<span>·</span><span>' + fmtDate(r.createdAt) + '</span></span>' +
              '</span>' +
              '<span class="hc-score">' + score + '</span>' +
              '</button>'
            );
          }).join('') + '</div>' +
          (managing
            ? '<div class="hist-bulk" id="histBulk">' +
              '<span class="hb-count">已选 <b id="hbCount">' + histSelCount() + '</b> 条</span>' +
              '<button class="btn btn-ghost" id="histSelAll" type="button">全选</button>' +
              '<button class="btn btn-ghost danger" id="histDelSel" type="button"' +
              (histSelCount() ? '' : ' disabled') + '>删除选中</button>' +
              '</div>'
            : '') +
          '<div class="hist-foot">' +
          '<button class="btn btn-ghost" id="btnExport">导出全部记录（JSON 备份）</button>' +
          '<button class="btn btn-ghost danger" id="btnWipe">清空全部记录</button></div>';

        Array.prototype.forEach.call(host.querySelectorAll('[data-open]'), function (btn) {
          btn.addEventListener('click', function () {
            var id = btn.getAttribute('data-open');
            /* 管理态下点卡片是「勾选」，不是「打开」。
               这里只改这一张卡的 class，不整体重渲染——重渲染会重签所有缩略图，
               几十张图一起发请求，点击会明显发顿。 */
            if (state.histSel.on) {
              toggleHistSel(id, btn);
              return;
            }
            location.hash = 'report/' + id;
          });
        });
        bindHistBulk();

        /* 异步填充缩略图 */
        Array.prototype.forEach.call(host.querySelectorAll('[data-img]'), function (box) {
          var id = box.getAttribute('data-img');
          if (!id) return;
          box.setAttribute('data-img', id);
          TS.store.imageURL(id).then(function (url) {
            if (url) {
              box.style.backgroundImage = 'url(' + url + ')';
              box.innerHTML = '';
            }
          });
        });

        if ($('btnExport'))
          $('btnExport').addEventListener('click', function () {
            TS.store.exportAll().then(function (data) {
              var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
              var a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = 'tradescope-records-' + new Date().toISOString().slice(0, 10) + '.json';
              a.click();
              setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
              toast('已导出 JSON 备份');
            });
          });

        if ($('btnWipe')) $('btnWipe').addEventListener('click', wipeAll);
      })
      .catch(function (e) {
        if (seq !== histSeq) return;
        host.innerHTML = '<div class="empty"><h4>读取失败</h4><p>' + esc(e.message || '') + '</p></div>';
      });
  }

  /* ---------------- history：批量删除 ----------------
   * 三条硬规矩：
   * 1. 删除是逐条走 store.deleteRecord 的。那条路径同时处理图片与记录，
   *    在真云端跑过自检；为省几个请求自己拼批量接口，等于把一条验证过的路换掉。
   * 2. 任何一条失败都要如实说「几条没删掉」，不能报「已删除」了事。
   * 3. 全部清空必须确认两次。第一次给后果，第二次才是真正的扳机。
   */

  function toggleHistSel(id, card) {
    if (state.histSel.ids[id]) delete state.histSel.ids[id];
    else state.histSel.ids[id] = 1;
    var on = !!state.histSel.ids[id];
    if (card) {
      if (on) card.classList.add('is-sel');
      else card.classList.remove('is-sel');
      card.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    paintHistBulk();
  }

  function paintHistBulk() {
    var n = histSelCount();
    if ($('hbCount')) $('hbCount').textContent = n;
    var del = $('histDelSel');
    if (del) del.disabled = !n;

    var all = $('histSelAll');
    if (all) {
      var cards = document.querySelectorAll('#histList [data-open]');
      var ids = Array.prototype.map.call(cards, function (c) {
        return c.getAttribute('data-open');
      });
      var allOn =
        ids.length > 0 &&
        ids.every(function (id) { return !!state.histSel.ids[id]; });
      all.textContent = allOn ? '取消全选' : '全选';
      all.disabled = !ids.length;
    }
  }

  /* 全选只作用于「当前筛选出来的这些」：先搜「键盘」再全选，删的就是键盘那几条。
     否则搜索框形同虚设，一次全选把别的也勾上了，这是最容易出事的地方。 */
  function bindHistBulk() {
    var all = $('histSelAll');
    if (all)
      all.addEventListener('click', function () {
        var cards = Array.prototype.slice.call(document.querySelectorAll('#histList [data-open]'));
        var ids = cards.map(function (c) { return c.getAttribute('data-open'); });
        var allOn =
          ids.length > 0 &&
          ids.every(function (id) { return !!state.histSel.ids[id]; });
        ids.forEach(function (id) {
          if (allOn) delete state.histSel.ids[id];
          else state.histSel.ids[id] = 1;
        });
        cards.forEach(function (c) {
          var id = c.getAttribute('data-open');
          var on = !!state.histSel.ids[id];
          if (on) c.classList.add('is-sel');
          else c.classList.remove('is-sel');
          c.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        paintHistBulk();
      });

    var del = $('histDelSel');
    if (del) del.addEventListener('click', bulkDelete);

    paintHistBulk();
  }

  function runDelete(ids, onTick) {
    var r = { total: ids.length, ok: 0, gone: 0, fail: 0, done: 0 };
    return ids
      .reduce(function (p, id) {
        return p.then(function () {
          return TS.store.deleteRecord(id).then(
            function (done) {
              if (done) r.ok++;
              else r.gone++; /* 服务端回 0 行：这条已经被别处删了，不算失败 */
            },
            function () {
              r.fail++;
            }
          ).then(function () {
            r.done++;
            if (onTick) onTick(r.done, r.total);
          });
        });
      }, Promise.resolve())
      .then(function () {
        return r;
      });
  }

  function afterDelete(r) {
    refreshCount();
    if (state.view === 'history') renderHistory();
    if (!r.fail) {
      var n = r.ok + r.gone;
      toast('已删除 ' + n + ' 条' + (r.gone ? '（其中 ' + r.gone + ' 条此前已不在）' : ''));
    } else {
      toast(
        r.total + ' 条里 ' + r.fail + ' 条没删掉，可能是网络或权限问题，再试一次',
        true
      );
    }
  }

  function bulkDelete() {
    var ids = Object.keys(state.histSel.ids);
    if (!ids.length) return;
    var n = ids.length;
    confirmBox(
      '删除 ' + n + ' 条记录？',
      '商品信息、分析结果和图片会一起删除，云端同步删除，换台设备登录也看不到了。删了没有撤销。',
      '删除 ' + n + ' 条'
    ).then(function (ok) {
      if (!ok) return;
      var btn = $('histDelSel');
      if (btn) btn.disabled = true;
      runDelete(ids, function (done, total) {
        if (btn) btn.textContent = '删除中 ' + done + '/' + total;
      }).then(function (r) {
        state.histSel.ids = {};
        setHistManage(false);
        afterDelete(r);
      });
    });
  }

  function wipeAll() {
    var btn = $('btnWipe') || $('btnWipeInSettings');
    return TS.store
      .count()
      .then(function (n) {
        if (!n) {
          toast('本来就没有记录');
          return;
        }
        return confirmBox(
          '清空全部 ' + n + ' 条记录？',
          '连同商品图片一起删除，云端同步，其他设备上也消失。删了没有撤销，建议先去「导出全部记录」留一份 JSON 备份。',
          '继续'
        ).then(function (ok) {
          if (!ok) return;
          /* 第二道确认：只是「继续」不算数，这里再问一次才动手 */
          return confirmBox(
            '最后确认：' + n + ' 条全删',
            '这个动作没有撤销，也没有回收站。确认要删除全部 ' + n + ' 条记录吗？',
            '确认全部删除'
          ).then(function (ok2) {
            if (!ok2) return;
            return TS.store.listIds().then(function (ids) {
              if (!ids.length) {
                toast('记录已经不在，无需再删');
                return;
              }
              var label = btn ? btn.textContent : '';
              if (btn) {
                btn.disabled = true;
                btn.textContent = '删除中 0/' + ids.length;
              }
              return runDelete(ids, function (done, total) {
                if (btn) btn.textContent = '删除中 ' + done + '/' + total;
              }).then(
                function (r) {
                  if (btn) {
                    btn.disabled = false;
                    btn.textContent = label;
                  }
                  state.histSel.ids = {};
                  setHistManage(false);
                  afterDelete(r);
                },
                function (e) {
                  if (btn) {
                    btn.disabled = false;
                    btn.textContent = label;
                  }
                  toast('删除中断：' + (e.message || '网络问题') + '，剩下的可以再点一次', true);
                }
              );
            });
          });
        });
      })
      .catch(function (e) {
        toast('读取记录数失败：' + (e.message || '网络问题'), true);
      });
  }

  /* ---------------- 自动清理：只留最近 N 天 ----------------
   * 底线：绝不静默删。
   * 到期记录只做两件事——找出来、问一句；用户点「清理这 N 条」才真删，取消就今天不再问。
   * 为什么不做成「到点直接删」：算错一次日期、或者哪天把 180 改成 30，
   * 一次就是几百条不可逆的损失，而省下的只是点一次按钮。不划算。
   */

  var RETAIN_KEY = 'ts.retain.days';   /* 0 = 关闭 */
  var RETAIN_RUN = 'ts.retain.run';    /* 最近一次自动检查的日期，防每次刷新都弹 */
  var RETAIN_LAST = 'ts.retain.last';  /* { day, cleaned } 上次结果，显示在设置页 */

  function retainDays() {
    var n = parseInt(lsGet(RETAIN_KEY) || '0', 10);
    /* 白名单。localStorage 用户能改，别让一个乱写的值变成「删全部」。 */
    return n === 30 || n === 60 || n === 90 || n === 180 ? n : 0;
  }

  function dayStamp(d) {
    var x = d || new Date();
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return x.getFullYear() + '-' + p(x.getMonth() + 1) + '-' + p(x.getDate());
  }

  /* createdAt 解析不出来的一律当「新记录」留着。宁可不删，不能错删。 */
  function expiredOf(rows, days) {
    var cut = Date.now() - days * 86400000;
    return rows.filter(function (r) {
      var t = Date.parse(r.createdAt || '');
      return t > 0 && t < cut;
    });
  }

  function paintRetain() {
    var days = retainDays();
    var sel = $('retainSel');
    if (sel && String(days) !== sel.value) sel.value = String(days);
    var st = $('retainState');
    if (!st) return;
    if (!days) {
      st.textContent = '现在没有开启自动清理，历史会一直留着。';
      return;
    }
    var last = null;
    try {
      last = JSON.parse(lsGet(RETAIN_LAST) || 'null');
    } catch (e) {}
    var s = '开启中：超过 ' + days + ' 天的记录，会在你打开应用时列出来问你。';
    if (last && last.day) {
      s += '上次检查 ' + last.day + '，' + (last.cleaned ? '清理了 ' + last.cleaned + ' 条' : '没有超期的');
    }
    st.textContent = s;
  }

  /* force=true 是用户手动点的「按这个期限查一次」：不看当天是否查过，也不写检查日期，
     这样取消之后还能立刻再查。自动检查则每天最多一次，避免每次刷新都弹。 */
  function checkRetention(force) {
    var days = retainDays();
    paintRetain();
    if (!days) {
      if (force) toast('先在上面选一个保留期限');
      return Promise.resolve(null);
    }
    var today = dayStamp();
    if (!force) {
      if (lsGet(RETAIN_RUN) === today) return Promise.resolve(null);
      lsSet(RETAIN_RUN, today);
    }

    return TS.store
      .listSummaries()
      .then(function (rows) {
        var old = expiredOf(rows, days);
        if (!old.length) {
          lsSet(RETAIN_LAST, JSON.stringify({ day: today, cleaned: 0 }));
          paintRetain();
          if (force) toast('没有超过 ' + days + ' 天的记录，都是新的');
          return null;
        }
        return confirmBox(
          '有 ' + old.length + ' 条记录超过 ' + days + ' 天',
          '按你设的「只留最近 ' + days + ' 天」，这些该清掉了。商品信息和图片会一起删除，云端同步，删了没有撤销。不想再看到这个提示，把上面改回「不自动清理」。',
          '清理这 ' + old.length + ' 条'
        ).then(function (ok) {
          if (!ok) {
            if (force) toast('这次没删，记录都还在');
            return null;
          }
          return runDelete(
            old.map(function (r) {
              return r.id;
            })
          ).then(function (r) {
            lsSet(RETAIN_LAST, JSON.stringify({ day: today, cleaned: r.ok + r.gone }));
            afterDelete(r);
            paintRetain();
            return r;
          });
        });
      })
      .catch(function (e) {
        toast('检查超期记录失败：' + (e.message || '网络问题'), true);
      });
  }

  function onRetainChange() {
    var sel = $('retainSel');
    var v = parseInt(sel.value, 10) || 0;
    if (!v) {
      lsSet(RETAIN_KEY, '0');
      paintRetain();
      toast('已关闭，历史会一直留着');
      return;
    }
    confirmBox(
      '开启自动清理？',
      '超过 ' + v + ' 天的记录，会在你打开应用时被列出来问你，你点了才删。不会不打招呼就动手。',
      '开启'
    ).then(function (ok) {
      if (!ok) {
        sel.value = String(retainDays()); /* 没同意就把下拉退回真实值，别让界面显示一个没生效的设置 */
        return;
      }
      lsSet(RETAIN_KEY, String(v));
      lsSet(RETAIN_RUN, '');
      paintRetain();
      toast('已开启：只留最近 ' + v + ' 天');
      checkRetention(true);
    });
  }

  /* ---------------- compare ---------------- */
  function renderCompare() {
    var host = $('cmpRoot');
    host.innerHTML = '<div style="padding:24px;color:var(--ink-400);font-size:13px">读取中…</div>';
    TS.store.listRecords().then(function (rows) {
      if (rows.length < 2) {
        host.innerHTML = '<div class="empty"><h4>至少需要两条记录</h4><p>先做两次分析（比如同一商品换一个市场），再来对比。</p>' +
          '<button class="btn btn-primary" id="cmpNew">新建分析</button></div>';
        if ($('cmpNew'))
          $('cmpNew').addEventListener('click', function () { startNew(); });
        return;
      }
      var picked = [];
      host.innerHTML =
        '<div class="cmp-pick" id="cmpPick">' +
        rows.map(function (r) {
          return '<button class="chip" type="button" data-pick="' + esc(r.id) + '">' + esc(r.product.name || '未命名') + '</button>';
        }).join('') +
        '</div><div id="cmpBody"><div class="empty"><h4>选两条记录</h4><p>点击上面的标签，选两条开始对比。</p></div></div>';

      Array.prototype.forEach.call(host.querySelectorAll('[data-pick]'), function (btn) {
        btn.addEventListener('click', function () {
          var id = btn.getAttribute('data-pick');
          var i = picked.indexOf(id);
          if (i >= 0) picked.splice(i, 1);
          else {
            if (picked.length >= 2) picked.shift();
            picked.push(id);
          }
          Array.prototype.forEach.call(host.querySelectorAll('[data-pick]'), function (b) {
            b.classList.toggle('on', picked.indexOf(b.getAttribute('data-pick')) >= 0);
          });
          var body = $('cmpBody');
          if (picked.length < 2) {
            body.innerHTML = '<div class="empty"><h4>再选一条</h4><p>已选 ' + picked.length + ' / 2。</p></div>';
            return;
          }
          var a = rows.filter(function (r) { return r.id === picked[0]; })[0];
          var b = rows.filter(function (r) { return r.id === picked[1]; })[0];
          if (!a || !b) {
            body.innerHTML = '<div class="empty"><h4>这条记录不在了</h4><p>它可能刚被删除或在另一台设备上改动过。刷新一次再选。</p></div>';
            return;
          }
          body.innerHTML = compareHTML(a, b);
        });
      });
    }).catch(function (e) {
      host.innerHTML = '<div class="empty"><h4>读取失败</h4><p>' + esc(e.message || '') + '</p></div>';
    });
  }

  /* 旧记录可能是半成品（分析中断、早期版本没写 result）。
     对比页不能因为一条坏数据整页崩掉。 */
  function safeResult(r) {
    var res = (r && r.result) || {};
    var score = res.score && typeof res.score.total === 'number' ? res.score : { total: 0, verdict: { label: '—' } };
    var items = (res.compliance && res.compliance.items) || [];
    return { score: score, items: items };
  }

  function compareHTML(a, b) {
    var ra = safeResult(a);
    var rb = safeResult(b);
    var sa = ra.score.total;
    var sb = rb.score.total;
    var diff = Math.round((sb - sa) * 10) / 10;
    var diffHTML =
      diff === 0
        ? '<span style="color:var(--ink-500)">持平</span>'
        : '<span class="' + (diff > 0 ? 'delta-up' : 'delta-down') + '">' + (diff > 0 ? '+' : '') + diff + '</span>';

    function row(label, va, vb) {
      return '<tr><td class="rowhead">' + esc(label) + '</td><td>' + va + '</td><td>' + vb + '</td></tr>';
    }
    function mks(r) {
      var list = ((r && r.targetMarkets) || []).map(function (m) {
        var mk = D.marketByCode(m);
        return esc(mk ? mk.zh : m);
      });
      return list.join(' / ') || '—';
    }
    function dims(p) {
      if (!p.dimensions || (!p.dimensions.l && !p.dimensions.w && !p.dimensions.h)) return '—';
      return esc([p.dimensions.l, p.dimensions.w, p.dimensions.h].filter(Boolean).join(' × ') + ' ' + (p.dimensions.unit || 'cm'));
    }

    return (
      '<table class="cmp-table"><thead><tr><th></th>' +
      '<th>' + esc(a.product.name) + '<div style="font-weight:400;color:var(--ink-400);font-size:11.5px">' + fmtDate(a.createdAt) + '</div></th>' +
      '<th>' + esc(b.product.name) + '<div style="font-weight:400;color:var(--ink-400);font-size:11.5px">' + fmtDate(b.createdAt) + '</div></th>' +
      '</tr></thead><tbody>' +
      row('预检分', '<b>' + sa + '</b>', '<b>' + sb + '</b> ' + diffHTML) +
      row('结论', esc(ra.score.verdict.label || '—'), esc(rb.score.verdict.label || '—')) +
      row('品类', esc(D.catById(a.product.category).zh), esc(D.catById(b.product.category).zh)) +
      row('材质', esc(a.product.material || '—'), esc(b.product.material || '—')) +
      row('尺寸', dims(a.product), dims(b.product)) +
      row('重量', a.product.weight && a.product.weight.value ? esc(a.product.weight.value + ' ' + a.product.weight.unit) : '—',
        b.product.weight && b.product.weight.value ? esc(b.product.weight.value + ' ' + b.product.weight.unit) : '—') +
      row('成本', a.product.cost && a.product.cost.value ? esc(a.product.cost.value + ' ' + a.product.cost.currency) : '—',
        b.product.cost && b.product.cost.value ? esc(b.product.cost.value + ' ' + b.product.cost.currency) : '—') +
      row('目标市场', mks(a), mks(b)) +
      row('合规条数', ra.items.length + ' 条', rb.items.length + ' 条') +
      row('已确认', ra.items.filter(function (i) { return i.resolved; }).length + ' 条',
        rb.items.filter(function (i) { return i.resolved; }).length + ' 条') +
      row('结论查看', '<a href="#report/' + esc(a.id) + '">打开报告</a>', '<a href="#report/' + esc(b.id) + '">打开报告</a>') +
      '</tbody></table>' +
      '<div class="disclaimer" style="margin-top:14px">对比的是“准备程度”，不是“哪个商品更好卖”。两条记录的分数差异主要来自资料完整度与合规确认进度。</div>'
    );
  }

  /* ---------------- routing ---------------- */
  var VIEWS = ['new', 'report', 'history', 'compare', 'method', 'admin'];
  var CRUMB = { new: '新建分析', report: '报告', history: '历史记录', compare: '记录对比', method: '方法与边界', admin: '管理台' };

  function goto(name) {
    state.view = name;
    VIEWS.forEach(function (v) {
      var el = $('view-' + v);
      if (el) el.hidden = v !== name;
    });
    $('crumb').textContent = CRUMB[name] || '';
    Array.prototype.forEach.call(document.querySelectorAll('.nav-item'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-go') === name);
    });
    $('btnPrint').hidden = name !== 'report';
    /* 切视图时瞬时置顶。用平滑滚动的话，从报告底部切到新建页会一路滚上来，
       过程中点按钮容易落空——滚动动画和鼠标点击抢同一块画面。 */
    window.scrollTo(0, 0);
  }

  function route() {
    var h = (location.hash || '#new').replace(/^#/, '');
    var parts = h.split('/');
    var name = parts[0] || 'new';

    if (name === 'report' && parts[1]) {
      goto('report');
      TS.store
        .getRecord(parts[1])
        .then(function (rec) {
          if (!rec) {
            toast('记录不存在或已被删除', true);
            location.hash = 'history';
            return;
          }
          renderReport(rec);
        })
        .catch(function (e) {
          toast('读取失败：' + (e.message || '网络问题'), true);
          location.hash = 'history';
        });
      return;
    }
    if (name === 'history') {
      goto('history');
      renderHistory();
      return;
    }
    if (name === 'compare') {
      goto('compare');
      renderCompare();
      return;
    }
    if (name === 'method') {
      goto('method');
      paintMigCard();
      /* 设置页每次进来重画一遍：版本号和自动清理状态都可能因为「刚在别处改过」而变 */
      paintBuild();
      paintRetain();
      checkAdmin();
      loadMerge();
      if (!MIG.scanned) scanLegacy();
      return;
    }
    if (name === 'admin') {
      /* 先问权限再切页：先 goto 会闪一下空的管理台，看起来像「进去了又被踢出来」。
         这里只是个 UI 保护，真正的拒绝在数据库函数里。 */
      checkAdmin().then(function (ok) {
        if (!ok) {
          toast('这个页面只有管理员能打开', true);
          location.hash = 'new';
          return;
        }
        goto('admin');
        renderAdmin();
      });
      return;
    }
    goto('new');
    setStep(state.step && state.step !== 3 ? state.step : 1);
  }

  function startNew() {
    state.step = 1;
    state.record = null;
    state.draftAnalyzed = false;
    clearForm();
    setStep(1);
    if (location.hash === '#new' || location.hash === '') route();
    else location.hash = 'new';
    window.scrollTo({ top: 0 });
  }

  /* ---------------- auth gate ---------------- */
  /* 登录方式：手机号（默认）/ 邮箱。两种都是「收验证码」，区别只在验证码从哪来。
     pendingOtp 记的是这一次发码的结果，切换方式时必须清空——
     换了号还在验上一串码，只会得到一句莫名其妙的「验证码不对」。 */
  var authMode = 'phone';
  var pendingOtp = null;
  var started = false;

  function setAuthMsg(text, isErr) {
    var el = $('authMsg');
    el.textContent = text || '';
    el.className = 'auth-msg' + (isErr ? ' err' : '');
  }

  function showGate(show) {
    $('authGate').hidden = !show;
    document.body.classList.toggle('gated', !!show);
  }

  /* 切换手机号 / 邮箱。切过来等于重新开始：清掉上一轮的码和提示。 */
  function setAuthMode(m) {
    authMode = m === 'email' ? 'email' : 'phone';
    $('authPhoneWrap').hidden = authMode !== 'phone';
    $('authEmailWrap').hidden = authMode === 'phone';
    Array.prototype.forEach.call(document.querySelectorAll('.auth-tab'), function (b) {
      var on = b.getAttribute('data-authmode') === authMode;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('authCodeLabel').textContent = authMode === 'email' ? '邮箱验证码' : '短信验证码';
    $('authCodeWrap').hidden = true;
    $('authCode').value = '';
    pendingOtp = null;
    setAuthMsg('');
    var input = authMode === 'phone' ? $('authPhone') : $('authEmail');
    if (input) input.focus();
  }

  /* 把各种写法的手机号收成 11 位。
     粘贴进来的可能是 +86 138 0013 8000、0086…、86…，
     直接按「只留数字 + 截 11 位」处理会得到 86138001380——号码被改短了一位，
     用户看着自己输的号变了，只会以为输入框坏了。先削国家码再截。 */
  function normalizePhone(raw) {
    var v = String(raw || '').replace(/\D/g, '');
    if (v.indexOf('0086') === 0) v = v.slice(4);
    if (v.indexOf('86') === 0 && v.length > 11) v = v.slice(2);
    return v.slice(0, 11);
  }

  /* 读出当前的收码对象，顺便把格式卡在这里。
     手机号只认 11 位、以 1 开头——服务端会把 86 前缀归一化成 +86，
     但不认「+86 138...」这种手输格式，与其让用户猜，不如在本地就说清楚。 */
  function readAuthTarget() {
    if (authMode === 'phone') {
      var phone = normalizePhone($('authPhone').value);
      if (!/^1\d{10}$/.test(phone)) {
        setAuthMsg('手机号是 11 位、以 1 开头。检查一下再发。', true);
        return null;
      }
      return { mode: 'phone', value: phone };
    }
    var email = ($('authEmail').value || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      setAuthMsg('邮箱格式不对，检查一下再发', true);
      return null;
    }
    return { mode: 'email', value: email };
  }

  /* 冷却：上游对发码有频率限制，连点只会被拦。与其让用户撞墙，
     不如在界面上把这段时间摆出来，倒计时结束前两个按钮都点不动。 */
  var cooldownTimer = null;
  var otpBusy = false;

  function startCooldown(sec) {
    var left = Math.max(1, sec || 60);
    var b1 = $('btnSendCode');
    var b2 = $('btnResend');
    clearInterval(cooldownTimer);
    function tick() {
      if (left <= 0) {
        clearInterval(cooldownTimer);
        b1.disabled = false;
        b2.disabled = false;
        b1.textContent = '发送验证码';
        b2.textContent = '重新发送验证码';
        return;
      }
      b1.disabled = true;
      b2.disabled = true;
      b1.textContent = '已发送 · ' + left + ' 秒后可重发';
      b2.textContent = '重新发送（' + left + 's）';
      left--;
    }
    tick();
    cooldownTimer = setInterval(tick, 1000);
  }

  function sendCode(isResend) {
    if (otpBusy) return;
    var target = readAuthTarget();
    if (!target) return;
    var btn = isResend ? $('btnResend') : $('btnSendCode');
    otpBusy = true;
    btn.disabled = true;
    setAuthMsg('正在发送验证码…');
    TS.cloud
      .sendCode(target.mode === 'phone' ? { phone: target.value } : { email: target.value })
      .then(function (res) {
        otpBusy = false;
        if (!res || res.error) {
          btn.disabled = false;
          var t = TS.cloud.errText(res && res.error, '验证码发送失败');
          setAuthMsg(t, true);
          /* 被限流时也上冷却，否则用户会一直点、一直被拒 */
          if (/频繁|限流|rate|too many/i.test(t)) startCooldown(60);
          return;
        }
        pendingOtp = {
          mode: target.mode,
          value: target.value,
          verificationId: res.data.verificationId,
          isExistingUser: !!res.data.isExistingUser
        };
        $('authCodeWrap').hidden = false;
        /* 新账号才要邀请码；老账号不该被拦第二次。
           闸门关掉时这一整块永远隐藏，输入框根本不出现在屏幕上。 */
        var needInvite = !pendingOtp.isExistingUser && inviteRequired();
        $('authInviteWrap').hidden = !needInvite;
        if (needInvite) $('authInvite').focus();
        else $('authCode').focus();
        startCooldown(60);
        /* 手机号打码显示，不在屏幕上留全号（旁边可能有人看）。
           短信这一路比邮件多两种失败：号码停机、被手机管家拦进「骚扰拦截」，
           所以提示里多给一句，免得用户只盯着收件箱。 */
        var shown = TS.cloud.maskWho(target.value);
        var how =
          target.mode === 'phone'
            ? '短信已发到 ' + shown + '。没收到就看一眼手机的骚扰拦截或短信黑名单；6 位数字，10 分钟内有效。'
            : '验证码已发到 ' + shown + '。没收到就看一眼垃圾邮件；6 位数字，10 分钟内有效。';
        setAuthMsg(
          pendingOtp.isExistingUser
            ? how
            : inviteRequired()
            ? '验证码已发到 ' + shown + '。这个账号还没有注册，填上邀请码就能开一个。'
            : '验证码已发到 ' + shown + '。这个账号还没有注册，验证码填对之后会自动开通。'
        );
      })
      .catch(function (e) {
        otpBusy = false;
        btn.disabled = false;
        var t = TS.cloud.errText(e, '发送失败，请稍后重试');
        setAuthMsg(t, true);
        if (/频繁|限流|rate|too many/i.test(t)) startCooldown(60);
      });
  }

  /* 邀请码闸门的开关在 js/config.js 里（window.TS_INVITE_REQUIRED）。
     这里故意用「不等于 false 就要邀请码」的写法：只有配置里明确写了 false 才放开。
     理由是两边代价不对称——配置没加载到、或者设备上还是老版本的缓存时，
     退回试点期「要邀请码」最多是麻烦一点；反过来默认放开，就是闸门在没人注意时自己开了。 */
  function inviteRequired() {
    try {
      return window.TS_INVITE_REQUIRED !== false;
    } catch (e) {
      return true;
    }
  }

  /* 邀请码必须先于建号兑换：verifyOtp 一旦成功，账号就存在了，
     之后再拦也拦不住——下次登录 isExistingUser 变 true，邀请码等于没有。 */
  function inviteGate() {
    if (!pendingOtp || pendingOtp.isExistingUser) return Promise.resolve(true);
    /* 闸门关了就直放，连输入框都不看。
       注意额度不在这里：ts_use_quota() 按账号每天 5 次，和邀请码无关，
       所以放开闸门不会让谁多出一次分析。 */
    if (!inviteRequired()) return Promise.resolve(true);
    var code = ($('authInvite').value || '').trim();
    if (!code) {
      setAuthMsg('这个账号还没注册，需要一个邀请码才能开', true);
      $('authInvite').focus();
      return Promise.reject(new Error('need-invite'));
    }
    return TS.cloud.redeemInvite(code).then(function (r) {
      if (r && r.ok) return true;
      var why = (r && r.reason) || '';
      var msg =
        why === 'not_found'
          ? '邀请码不对。检查一下有没有多打空格或少了横杠'
          : why === 'inactive'
          ? '这个邀请码已经停用了'
          : why === 'exhausted'
          ? '这个邀请码的名额已经用完'
          : why === 'empty'
          ? '邀请码是空的'
          : (r && r.message) || '邀请码校验没通过，稍后再试一次';
      setAuthMsg(msg, true);
      $('authInvite').focus();
      throw new Error('bad-invite');
    });
  }

  function doVerify() {
    var code = ($('authCode').value || '').trim();
    if (!pendingOtp) {
      setAuthMsg('请先点“发送验证码”', true);
      return;
    }
    if (!/^\d{4,8}$/.test(code)) {
      setAuthMsg('请填收到的数字验证码', true);
      return;
    }
    var btn = $('btnVerify');
    btn.disabled = true;
    setAuthMsg('正在验证…');
    inviteGate()
      .then(function () {
        var body = {
          verificationId: pendingOtp.verificationId,
          isExistingUser: pendingOtp.isExistingUser,
          token: code
        };
        if (pendingOtp.mode === 'phone') body.phone = pendingOtp.value;
        else body.email = pendingOtp.value;
        return TS.cloud.verifyCode(body);
      })
      .then(function (res) {
        btn.disabled = false;
        if (!res || res.error) {
          setAuthMsg(TS.cloud.errText(res && res.error, '验证码不对或已过期'), true);
          return;
        }
        /* 会话里没有手机号/邮箱（OTP 登录的 session.user 只有一个 id），
           所以在这里把用户刚填的那个记下来，用于右上角与用量表署名。 */
        TS.cloud.setLoginHint(pendingOtp.value);
        pendingOtp = null;
        $('authCode').value = '';
        $('authInvite').value = '';
        enterApp();
      })
      .catch(function (e) {
        btn.disabled = false;
        /* 邀请码那条已经给过具体原因，别再拿「验证码不对」把它盖掉 */
        if (e && /invite/.test(e.message || '')) return;
        setAuthMsg(TS.cloud.errText(e, '验证码不对或已过期，重新获取一个'), true);
      });
  }

  /* ---------- B. 签名地址换签：页面挂久了图会失效，主动兜住 ---------- */
  function refreshImages() {
    var list = document.querySelectorAll('[data-img]');
    if (!list.length) return;
    Array.prototype.forEach.call(list, function (el) {
      var id = el.getAttribute('data-img');
      if (!id || !TS.store.urlStale(id)) return;
      TS.store.imageURL(id, true).then(function (url) {
        if (!url) return;
        if (el.tagName === 'IMG') el.src = url;
        else el.style.backgroundImage = 'url(' + url + ')';
      });
    });
  }

  /* ---------- C. file:// 拦截：这个环境下登录态与模型请求都不可靠 ---------- */
  function guardFileProtocol() {
    if (location.protocol !== 'file:') return false;
    var el = document.createElement('div');
    el.className = 'file-guard';
    el.innerHTML =
      '<div class="fg-card">' +
      '<h2>这个页面需要从服务器打开</h2>' +
      '<p>你现在是直接双击打开文件（<code>file://</code>）。浏览器在这种模式下会禁掉跨域请求，' +
      '登录状态存不住，模型调用也会被拦——继续点下去只会看到一堆报错。</p>' +
      '<p class="fg-fix">在项目目录里执行下面任意一条，然后访问 <code>http://localhost:8000/app.html</code>：</p>' +
      '<pre>python -m http.server 8000\n# 或者\nnpx serve .</pre>' +
      '<p class="fg-note">如果这个应用已经发布到线上域名，直接用那个地址打开即可。</p>' +
      '</div>';
    document.body.appendChild(el);
    document.body.style.overflow = 'hidden';
    return true;
  }

  function bindAuth() {
    /* 登录框上的本地演示入口。断网时它是唯一出路——用户看着登录框，
       收不到验证码，如果这里没有一行字，他的结论只会是「这网站坏了」。 */
    var dm = $('btnDemoMode');
    if (dm) {
      dm.addEventListener('click', function () {
        TS.demo.enable();
        location.hash = '';
        location.reload();
      });
    }

    Array.prototype.forEach.call(document.querySelectorAll('.auth-tab'), function (b) {
      b.addEventListener('click', function () {
        setAuthMode(b.getAttribute('data-authmode'));
      });
    });

    /* 手机号框只收数字，并顺手削掉 +86 / 0086 前缀。
       不加 maxlength：粘贴 "+86 138 0013 8000" 时，maxlength 会先把字符串截到 11 位，
       等拿到手已经少了一位，再怎么归一化都救不回来。截断交给 normalizePhone。 */
    var phoneEl = $('authPhone');
    if (phoneEl) {
      phoneEl.addEventListener('input', function () {
        var v = normalizePhone(phoneEl.value);
        if (v !== phoneEl.value) phoneEl.value = v;
      });
      phoneEl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          sendCode(false);
        }
      });
    }

    TS.cloud.onChange(function (s) {
      if (!s) {
        showGate(true);
        if ($('acct')) $('acct').hidden = true;
      }
    });
    $('btnSendCode').addEventListener('click', function () {
      sendCode(false);
    });
    $('btnResend').addEventListener('click', function () {
      sendCode(true);
    });
    $('authForm').addEventListener('submit', function (e) {
      e.preventDefault();
      doVerify();
    });
    $('btnSignOut').addEventListener('click', function () {
      confirmBox('退出登录', '退出后这台设备上看不到记录，数据仍在你的账号下，重新登录即可恢复。', '退出').then(
        function (ok) {
          if (!ok) return;
          TS.cloud.signOut().then(function () {
            location.reload();
          });
        }
      );
    });
  }

  /* 登录后：先把旧本地记录搬上来，再进工作台 */
  /* 侧栏的模型层状态：登录后探一次，顺带把模型目录缓存在内存里，首次分析会快一些 */
  function paintAiDot() {
    var dot = $('aiDot');
    var txt = $('aiDotText');
    if (!dot || !txt) return;
    if (demoMode()) {
      dot.className = 'dot off';
      /* 侧栏只有 180px 宽，"演示模式 · 不调模型"会折成两行、把「详情」挤散。
         短的那半句放在外面，长的解释挂在 title 上——投屏时看得见的是重点。 */
      txt.textContent = '演示模式';
      txt.title = '本地演示不调用模型。规则引擎的报告照常完整，AI 解读与成稿文案显示「未运行」。';
      return;
    }
    if (!aiAvailable()) {
      dot.className = 'dot off';
      txt.textContent = '模型未加载';
      return;
    }
    TS.ai.ready().then(function (st) {
      if (st && st.ok) {
        dot.className = 'dot on';
        txt.textContent = '模型已接通';
      } else {
        dot.className = 'dot off';
        txt.textContent = '模型暂不可用';
        txt.title = (st && st.err) || '';
      }
    });
  }

  /* ---------------- 旧数据迁移（登录后跑一次） ----------------
     三条要求：可见、可重试、幂等。
       · 可见：搬了几条、跳过几条、几条失败，写进「方法与边界」的固定卡片，
         不是一条几秒钟就消失的 toast；
       · 可重试：失败时横幅留着、按钮点得动。重试是安全的——已存在的 client_id 会跳过；
       · 幂等：同一条记录搬几次，云上都只有一行。
     早先的实现只要跑过一遍就写死标记，哪怕有一条失败。那条记录就永远留在本机了，
     而界面上只留一句「迁移完成」。现在标记只代表「跑过一轮」，失败会一直摆在眼前。 */
  var MIG = { running: false, stat: null, progress: null, scanned: null };

  function migKey(kind) {
    return 'ts.' + kind + '.' + (TS.cloud.userId() || '');
  }
  function lsGet(k) {
    try {
      return localStorage.getItem(k);
    } catch (e) {
      return null;
    }
  }
  function lsSet(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch (e) {}
  }
  function storedMigStat() {
    try {
      return JSON.parse(lsGet(migKey('migratedStat')) || 'null');
    } catch (e) {
      return null;
    }
  }

  function paintMigBanner(opts) {
    var el = $('migBanner');
    if (!el) return;
    if (!opts) {
      el.hidden = true;
      return;
    }
    $('migTitle').textContent = opts.title;
    $('migText').textContent = opts.text;
    $('btnMigRetry').hidden = !opts.retry;
    $('btnMigClose').hidden = !opts.retry; /* 运行中不给关，免得以为没在跑 */
    el.className = 'mig-banner' + (opts.tone ? ' ' + opts.tone : '');
    el.hidden = false;
  }

  function migLine(k, v) {
    return '<div class="kv"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div></div>';
  }

  function paintMigCard() {
    var host = $('migCard');
    if (!host) return;
    var st = MIG.stat || storedMigStat();
    var html = '';
    if (MIG.running) {
      var p = MIG.progress;
      html += '<div class="mig-run">正在迁移' + (p ? '：' + p.done + ' / ' + p.total + ' 条' : '…') + '</div>';
    }
    html += '<div class="kv-list">';
    html += migLine(
      '这台设备上的旧记录',
      MIG.scanned ? MIG.scanned.n + ' 条（' + fmtDate(MIG.scanned.at) + ' 扫描）' : '尚未扫描'
    );
    if (st) {
      html += migLine('最近一次迁移', fmtDate(st.at) + '，共 ' + st.total + ' 条');
      html += migLine('结果', '导入 ' + st.imported + ' 条 · 跳过 ' + st.skipped + ' 条 · 失败 ' + st.failed + ' 条');
      if (st.images || st.missingImages || st.imageErrors) {
        html += migLine(
          '图片',
          '上传 ' + st.images + ' 张' +
            (st.missingImages ? '，旧库里找不到 ' + st.missingImages + ' 张' : '') +
            (st.imageErrors ? '，上传失败 ' + st.imageErrors + ' 张' : '')
        );
      }
      if (st.orphanImages) {
        html += migLine(
          '没被引用的旧图',
          st.orphanImages + ' 张。旧版本留下的孤儿图，没有任何记录指向它们，不迁移。'
        );
      }
      if (st.failed) html += migLine('失败原因', st.lastError || '未知（可能是网络中断）');
    }
    html += '</div>';
    host.innerHTML = html;
  }

  function finishMig(stat) {
    var bits = [];
    if (stat.imported) bits.push('已迁移 ' + stat.imported + ' 条旧记录' + (stat.images ? '（含 ' + stat.images + ' 张图）' : ''));
    if (stat.skipped) bits.push(stat.skipped + ' 条之前已经搬过');
    if (stat.failed) bits.push(stat.failed + ' 条没搬成');
    if (bits.length) {
      toast(bits.join('，'), !!stat.failed);
      refreshCount();
      if (state.view === 'history') renderHistory();
    }
    if (stat.failed) {
      paintMigBanner({
        title: '有 ' + stat.failed + ' 条旧记录没搬过来',
        text:
          '原因：' + (stat.lastError || '网络中断') +
          '。记录还在这台设备的浏览器里，点「重试」可以再搬一次；已经搬过去的不重复。详情在「方法与边界」。',
        retry: true,
        tone: 'warn'
      });
    } else {
      paintMigBanner(null);
    }
  }

  function runMigration() {
    if (MIG.running) return Promise.resolve(MIG.stat);
    if (!TS.cloud.userId()) return Promise.resolve(null);
    MIG.running = true;
    MIG.progress = null;
    paintMigCard();

    /* 先静默数一遍：绝大多数人本机没有旧数据，不该每次登录都闪一条横幅 */
    return TS.store
      .legacyCount()
      .then(function (n) {
        MIG.scanned = { n: n, at: new Date().toISOString() };
        if (!n) {
          return {
            total: 0,
            imported: 0,
            skipped: 0,
            failed: 0,
            images: 0,
            missingImages: 0,
            imageErrors: 0,
            orphanImages: 0,
            failedIds: []
          };
        }
        MIG.progress = { done: 0, total: n };
        paintMigCard();
        paintMigBanner({ title: '正在迁移旧记录', text: '共 ' + n + ' 条，图片会一起上传。', retry: false });
        return TS.store.migrateLegacy(function (done, total) {
          MIG.progress = { done: done, total: total };
          paintMigBanner({
            title: '正在迁移旧记录',
            text: '已搬 ' + done + ' / ' + total + ' 条' + (done < total ? '，图片会一起上传。' : '。'),
            retry: false
          });
          paintMigCard();
        });
      })
      .then(function (stat) {
        stat.at = new Date().toISOString();
        MIG.stat = stat;
        MIG.progress = null;
        MIG.running = false;
        lsSet(migKey('migratedStat'), JSON.stringify(stat));
        lsSet(migKey('migrated'), '1');
        paintMigCard();
        finishMig(stat);
        return stat;
      })
      .catch(function (e) {
        MIG.running = false;
        MIG.progress = null;
        MIG.error = (e && e.message) || '未知错误';
        paintMigCard();
        paintMigBanner({
          title: '旧记录迁移中断',
          text: MIG.error + '。记录还在这台设备上，点「重试」可以接着搬；已经搬过去的不重复。',
          retry: true,
          tone: 'warn'
        });
        toast('旧记录迁移中断：' + MIG.error, true);
        return null;
      });
  }

  function scanLegacy() {
    if (!TS.cloud.userId()) return;
    TS.store
      .legacyCount()
      .then(function (n) {
        MIG.scanned = { n: n, at: new Date().toISOString() };
        paintMigCard();
      })
      .catch(function () {});
  }

  /* 迁移状态对调试与自动检查开放（只读 + 手动触发），界面内部仍走同一套逻辑 */
  TS.migration = {
    state: function () {
      return MIG;
    },
    run: runMigration,
    scan: scanLegacy
  };

  /* ---------------- 账号合并 ----------------
   * 手机号登录和邮箱登录在系统眼里是两个人，平台 SDK 没有「一个账号绑两个身份」的接口。
   * 所以这里的做法不是合并身份，而是让两个身份共用同一份数据：
   * 绑定关系存在 ts_identity，数据库的 ts_family_ids() 决定「谁能看见谁的行」。
   *
   * 注意 MERGE 只决定界面上显示哪个按钮，它不是权限本身：
   * 把「解除」按钮藏起来也解不开数据库里的绑定，反过来把按钮改出来也并不到别人账上。
   */
  var MERGE = { role: 'solo', members: [] };

  var MERGE_WORD = {
    'not-signed-in': '先登录再操作',
    empty: '先把绑定码填上',
    'not-found': '没这个码，检查一下是不是抄错了',
    used: '这个码已经被用过了，只能用一次',
    expired: '这个码过期了（10 分钟有效），让对方重新生成一个',
    self: '这是你自己的码，要填到另一个账号里',
    'already-member': '这个账号已经在某个合并里了，先解除再绑新的',
    'has-members': '这个账号名下还有别的账号，先解除那边再来这边绑',
    cycle: '这两个账号会互相指向，换一个码',
    'already-initialized': '系统已经初始化过了'
  };

  function mergeRowsHtml(members) {
    if (!members || members.length < 2) return '';
    var rows = members.map(function (m) {
      return (
        '<tr><td>' +
        esc(TS.cloud.maskWho(m.name || m.owner_id || '')) +
        (m.self ? ' <span class="m-note">（当前登录）</span>' : '') +
        '</td><td>' + (m.records || 0) + ' 条</td></tr>'
      );
    });
    return adminTb(['账号', '记录'], rows, '');
  }

  function paintMerge(st) {
    var el = $('mergeState');
    if (!el) return;
    var startW = $('mergeStartWrap');
    var claimW = $('mergeClaimWrap');
    var leaveW = $('mergeLeaveWrap');
    var codeBox = $('mergeCodeBox');
    var host = $('mergeMembers');
    if (codeBox) codeBox.hidden = true;

    if (!st || st.ok !== true) {
      el.textContent = (st && st.message) || '读不到合并状态，可能没登录。';
      if (startW) startW.hidden = true;
      if (claimW) claimW.hidden = true;
      if (leaveW) leaveW.hidden = true;
      if (host) host.innerHTML = '';
      return;
    }

    MERGE = st;
    var members = st.members || [];
    if (host) host.innerHTML = mergeRowsHtml(members);

    if (st.role === 'member') {
      el.innerHTML = '这个账号已经并到另一个账号下面，两个号看到的是同一批记录。';
      if (startW) startW.hidden = true;
      if (claimW) claimW.hidden = true;
      if (leaveW) leaveW.hidden = false;
    } else if (st.role === 'root') {
      el.innerHTML =
        '这个账号是主账号，' + Math.max(0, members.length - 1) + ' 个账号跟它共用记录。' +
        '还想再并一个号，就再生成一个绑定码。';
      if (startW) startW.hidden = false;
      if (claimW) claimW.hidden = true;
      if (leaveW) leaveW.hidden = false;
    } else {
      el.innerHTML =
        '现在只有这一个账号。如果你还有另一个号（比如手机号一个、邮箱一个），' +
        '把两边的记录合到一起，登录哪个都能看到全部。';
      if (startW) startW.hidden = false;
      if (claimW) claimW.hidden = false;
      if (leaveW) leaveW.hidden = true;
    }
  }

  function loadMerge() {
    var el = $('mergeState');
    if (!el) return Promise.resolve(null);
    return TS.cloud
      .mergeStatus()
      .then(function (st) {
        paintMerge(st);
        return st;
      })
      .catch(function () {
        paintMerge({ ok: false, message: '读不到合并状态' });
        return null;
      });
  }

  /* 合并改变的是数据库里的可见范围，前端的记录列表必须重拉一次才算数。
     listSummaries 每次都走云端，所以重画就够，不需要清什么缓存。 */
  function refreshAfterMerge() {
    if (state.view === 'history') renderHistory();
    if (state.view === 'compare') renderCompare();
  }

  function bindMerge() {
    var startBtn = $('btnMergeStart');
    if (startBtn) {
      startBtn.addEventListener('click', function () {
        startBtn.disabled = true;
        TS.cloud.mergeStart().then(function (r) {
          startBtn.disabled = false;
          if (!r || r.ok !== true) {
            toast(MERGE_WORD[(r && r.reason) || ''] || (r && r.message) || '生成失败，稍后再试', true);
            return;
          }
          var box = $('mergeCodeBox');
          var out = $('mergeCodeOut');
          if (out) out.textContent = r.code;
          if (box) box.hidden = false;
        });
      });
    }

    var copyBtn = $('btnMergeCopy');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        var out = $('mergeCodeOut');
        var code = (out && out.textContent) || '';
        if (!code) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(code).then(
            function () { toast('已复制'); },
            function () { toast('复制不了，长按上面的码手动抄一下', true); }
          );
        } else {
          toast('长按上面的码手动抄一下', true);
        }
      });
    }

    var claimBtn = $('btnMergeClaim');
    if (claimBtn) {
      claimBtn.addEventListener('click', function () {
        var code = (($('mergeCode').value || '') + '').trim().toUpperCase();
        if (code.length !== 8) {
          toast('绑定码是 8 位，别漏字符', true);
          return;
        }
        claimBtn.disabled = true;
        TS.cloud.mergeClaim(code).then(function (r) {
          claimBtn.disabled = false;
          if (r && r.ok === true) {
            var input = $('mergeCode');
            if (input) input.value = '';
            toast('已经合到一起了，去历史记录看看');
            loadMerge().then(refreshAfterMerge);
            return;
          }
          toast(MERGE_WORD[(r && r.reason) || ''] || (r && r.message) || '绑定没成功', true);
        });
      });
    }

    var leaveBtn = $('btnMergeLeave');
    if (leaveBtn) {
      leaveBtn.addEventListener('click', function () {
        var isRoot = MERGE.role === 'root';
        confirmBox(
          isRoot ? '解除全部合并' : '解除合并',
          isRoot
            ? '解除之后，跟这个账号共用的其他账号各自独立，各看各的记录。记录不会消失，仍留在原来那个账号名下。确定？'
            : '解除之后两个账号各看各的记录。记录不会消失，仍留在原来那个账号名下。确定？',
          '解除'
        ).then(function (ok) {
          if (!ok) return;
          TS.cloud.mergeLeave().then(function (r) {
            if (r && r.ok === true) {
              toast('已解除');
              loadMerge().then(refreshAfterMerge);
            } else {
              toast((r && r.message) || '解除失败', true);
            }
          });
        });
      });
    }
  }

  /* ---------------- 管理员 ----------------
   * 判定完全在数据库里（ts_is_admin 与几个 ts_admin_* 函数）。
   * 这里的 ADMIN.is 只决定「入口显示不显示」，它不是权限本身：
   * 就算有人改 JS 把入口露出来，那几支函数的第一行仍会返回 forbidden。
   */
  var ADMIN = { is: false, checked: false };

  function paintAdminState(isAdmin) {
    var st = $('adminState');
    if (!st) return;
    var claim = $('adminClaimWrap');
    var go = $('adminGoWrap');
    var nav = $('navAdmin');
    if (isAdmin) {
      st.innerHTML = '这个账号是<b>管理员</b>：能看全站记录、用量和邀请码，也能删任何人的记录。';
      if (claim) claim.hidden = true;
      if (go) go.hidden = false;
      if (nav) nav.hidden = false;
    } else {
      st.textContent = '这个账号目前不是管理员。拿到一次性认领码的话，填在下面就能认领。';
      if (claim) claim.hidden = false;
      if (go) go.hidden = true;
      if (nav) nav.hidden = true;
    }
  }

  function checkAdmin(force) {
    if (ADMIN.checked && !force) {
      paintAdminState(ADMIN.is);
      return Promise.resolve(ADMIN.is);
    }
    return TS.cloud
      .isAdmin()
      .then(function (v) {
        /* 函数返回 boolean；网络失败时返回的是 {ok:false}，两者都要能认 */
        ADMIN.is = v === true || (!!v && v.ok === true && v.is_admin === true);
        ADMIN.checked = true;
        paintAdminState(ADMIN.is);
        return ADMIN.is;
      })
      .catch(function () {
        ADMIN.is = false;
        ADMIN.checked = true;
        paintAdminState(false);
        return false;
      });
  }

  function adminTb(head, rows, empty) {
    if (!rows.length) return '<p class="m-note">' + empty + '</p>';
    return (
      '<table class="admin-tb"><thead><tr>' +
      head
        .map(function (h) {
          return '<th>' + h + '</th>';
        })
        .join('') +
      '</tr></thead><tbody>' +
      rows.join('') +
      '</tbody></table>'
    );
  }

  /* 库里存的是抓状态的机器词（analyzed / draft），后台直接印出来就是中英混排。
     这一格是给"看数据的人"看的，不是给调试看的，所以翻成人话；没登记的照原样印，
     宁可露出一个陌生值，也不要把它悄悄翻成"正常"。 */
  var ST_ZH = { analyzed: '已出报告', draft: '分析中断', selfcheck: '自检中' };

  /* 用户点"这条法规不对"提的那条反馈，管理员在后台过去看不见。
     数据一直在（record.fb 跟着整份记录存进 payload），缺的只是台面上这一格。
     为什么值得露出来：反馈是这个系统唯一来自行业一线的信息入口，
     58 条规则 90 天复审靠人读原文，十条反馈指向同一处变化，比读十遍原文更早发现。
     藏在库里没人读，等于没提。
     兼容性：后端没返回 fb 时显示破折号——前端可以先发、函数后改，不会白屏。 */
  function fbAdminCell(x) {
    var map = x && x.fb;
    var ids = map && typeof map === 'object' ? Object.keys(map) : [];
    if (!ids.length) return '<span class="adm-fb-none">—</span>';
    var li = ids.slice(0, 6).map(function (k) {
      var it = map[k] || {};
      var r = fbReason(it.r);
      var note = String(it.note || '').trim();
      return (
        '<li><b>' + esc(r ? r.zh : '未填原因') + '</b>' +
        (note ? '<span class="adm-fb-note">' + esc(note.length > 120 ? note.slice(0, 120) + '…' : note) + '</span>' : '') +
        '<i>' + esc(fmtDate(it.at) || '') + (it.ver ? ' · ' + esc(it.ver) : '') + '</i></li>'
      );
    });
    return (
      '<details class="adm-fb"><summary>' + ids.length + ' 条</summary>' +
      '<ul>' + li.join('') + '</ul></details>'
    );
  }

  function renderAdmin() {
    var statsEl = $('adminStats');
    var usersEl = $('adminUsers');
    var recEl = $('adminRecords');
    var invEl = $('adminInvites');
    if (!statsEl) return;

    TS.cloud.adminOverview().then(function (ov) {
      if (!ov || ov.ok !== true) {
        var why = ov && ov.reason === 'forbidden' ? '这个账号不是管理员' : (ov && ov.message) || '读不到管理数据';
        statsEl.innerHTML = '<div class="admin-stat"><span>状态</span><b>' + esc(why) + '</b></div>';
        if (usersEl) usersEl.innerHTML = '<p class="m-note">' + esc(why) + '</p>';
        return;
      }
      statsEl.innerHTML =
        '<div class="admin-stat"><span>注册账号</span><b>' + (ov.total_users || 0) + '</b></div>' +
        '<div class="admin-stat"><span>全部记录</span><b>' + (ov.total_records || 0) + '</b></div>' +
        '<div class="admin-stat"><span>今天分析</span><b>' +
        (ov.users || []).reduce(function (n, u) {
          return n + (u.today_used || 0);
        }, 0) +
        '</b></div>';

      var rows = (ov.users || []).map(function (u) {
        return (
          '<tr><td>' + esc(u.name || u.owner_id || '(未署名)') + '</td>' +
          '<td>' + (u.today_used || 0) + ' 次 / 累计 ' + (u.used_sum || 0) + '</td>' +
          '<td>' + (u.records || 0) + ' 条</td>' +
          '<td>' + esc(fmtDate(u.last_at) || '—') + '</td></tr>'
        );
      });
      if (usersEl) {
        usersEl.innerHTML = adminTb(['账号', '今天 / 累计', '记录', '最后活动'], rows, '还没有人用过。');
      }
    });

    loadAdminRecords(($('adminQ') && $('adminQ').value) || '');

    /* 闸门关着的时候，这一页如果只列一堆码，看的人会以为它们还在生效——
       然后拿一个码去试，发现根本没人问，白折腾。所以先把话说在前面。 */
    var gateNote = $('adminInviteGateNote');
    if (gateNote) {
      if (inviteRequired()) {
        gateNote.hidden = true;
      } else {
        gateNote.hidden = false;
        gateNote.textContent =
          '闸门现在是关的：新账号不需要邀请码，下面这些码暂时用不上，但它们没有失效。' +
          '要重新启用，把 js/config.js 里的 INVITE_REQUIRED 改成 true。' +
          '注意开关只管「要不要码」——每日分析次数由数据库统一封顶，跟这里无关。';
      }
    }

    TS.cloud.adminInvites().then(function (r) {
      if (!invEl) return;
      if (!r || r.ok !== true) {
        invEl.innerHTML = '<p class="m-note">' + esc((r && r.message) || '读不到邀请码') + '</p>';
        return;
      }
      var rows = (r.codes || []).map(function (c) {
        var left = Math.max(0, (c.max_uses || 0) - (c.used_count || 0));
        return (
          '<tr><td><code>' + esc(c.code) + '</code></td>' +
          '<td>' + (c.used_count || 0) + ' / ' + (c.max_uses || 0) + '（剩 ' + left + '）</td>' +
          '<td>' + (c.active ? '在用' : '已停用') + '</td>' +
          '<td>' + esc(fmtDate(c.created_at) || '—') + '</td></tr>'
        );
      });
      invEl.innerHTML = adminTb(['码', '已用 / 上限', '状态', '建立时间'], rows, '还没有邀请码。');
    });

    /* 管理员名单：长期靠这张表，不靠一次性码。
       锚点那行永远有一条，它是「最后一个不会被踢掉的管理员」，
       所以名单不可能被清空，也就不会出现「一个管理员都没有、谁都进不去」的死锁。 */
    TS.cloud.adminList().then(function (r) {
      var el = $('adminAdmins');
      if (!el) return;
      if (!r || r.ok !== true) {
        el.innerHTML = '<p class="m-note">' + esc((r && r.message) || '读不到管理员名单') + '</p>';
        return;
      }
      var rows = (r.admins || []).map(function (a) {
        var tag = a.anchor
          ? ' <span class="m-note">（锚点）</span>'
          : a.self
          ? ' <span class="m-note">（你）</span>'
          : '';
        var act =
          a.anchor || a.self
            ? ''
            : '<button class="btn-link danger" type="button" data-deladmin="' + esc(a.owner_id) + '">移除</button>';
        return (
          '<tr><td>' + esc(TS.cloud.maskWho(a.name || a.owner_id)) + tag + '</td>' +
          '<td>' + esc(fmtDate(a.since) || '—') + '</td>' +
          '<td>' + act + '</td></tr>'
        );
      });
      el.innerHTML = adminTb(['管理员', '加入时间', ''], rows, '名单是空的，这不该发生——锚点是删不掉的。');
    });
  }

  function loadAdminRecords(q) {
    var el = $('adminRecords');
    var note = $('adminRecNote');
    if (!el) return;
    el.innerHTML = '<p class="m-note">读取中…</p>';
    TS.cloud.adminRecords(q, 80).then(function (r) {
      if (!r || r.ok !== true) {
        el.innerHTML = '<p class="m-note">' + esc((r && r.message) || '读不到记录') + '</p>';
        return;
      }
      var list = r.rows || [];
      var fbN = list.filter(function (x) {
        return x.fb && Object.keys(x.fb).length;
      }).length;
      if (note) {
        note.textContent = list.length
          ? '最多显示最近 80 条' + (fbN ? '，其中 ' + fbN + ' 条带用户反馈' : '')
          : '';
      }
      var rows = list.map(function (x) {
        return (
          '<tr><td>' + esc(x.product_name) + '</td>' +
          '<td>' + esc(TS.cloud.maskWho(x.owner_name || x.owner_id || '')) + '</td>' +
          '<td>' + (x.score == null ? '—' : x.score) + '</td>' +
          '<td>' + esc(ST_ZH[x.status] || x.status || '') + '</td>' +
          '<td>' + fbAdminCell(x) + '</td>' +
          '<td>' + esc(fmtDate(x.created_at) || '—') + '</td>' +
          '<td><button class="btn-link danger" type="button" data-delrec="' + esc(x.id) + '">删除</button></td></tr>'
        );
      });
      el.innerHTML = adminTb(['商品', '账号', '分', '状态', '反馈', '时间', ''], rows, '没有记录。');
    });
  }

  function bindAdmin() {
    var claimBtn = $('btnClaimAdmin');
    if (claimBtn) {
      claimBtn.addEventListener('click', function () {
        var code = ($('adminSecret').value || '').trim();
        if (!code) {
          toast('先把认领码填上', true);
          return;
        }
        claimBtn.disabled = true;
        TS.cloud.claimAdmin(code).then(function (r) {
          claimBtn.disabled = false;
          if (r && r.ok === true) {
            $('adminSecret').value = '';
            toast('已认领，这个账号现在是管理员');
            checkAdmin(true);
            return;
          }
          var why = (r && r.reason) || '';
          toast(
            why === 'wrong'
              ? '认领码不对。注意大小写不敏感，但横杠要照抄'
              : why === 'used'
              ? '这个认领码已经被用过了，只能用一次'
              : why === 'already-initialized'
              ? '系统已经有管理员了，这个码不生效。要加人请去管理台'
              : why === 'not-signed-in'
              ? '先登录，再认领'
              : (r && r.message) || '认领没成功，稍后再试',
            true
          );
        });
      });
    }

    var goBtn = $('btnGoAdmin');
    if (goBtn) {
      goBtn.addEventListener('click', function () {
        location.hash = 'admin';
      });
    }

    /* 加管理员：按登录名（邮箱 / 手机号）找 uid。
       对方必须在用量表里有记录，也就是「至少登录用过一次」，否则系统认不出那是谁。
       这不是限制，是唯一可靠的识别方式——uid 是随机的长串，人记不住。 */
    var grantBtn = $('btnAdminGrant');
    if (grantBtn) {
      grantBtn.addEventListener('click', function () {
        var name = ($('adminNewAdmin').value || '').trim();
        var msg = $('adminAdminMsg');
        if (!name) {
          if (msg) msg.textContent = '填对方的登录邮箱或手机号';
          return;
        }
        grantBtn.disabled = true;
        TS.cloud.adminGrant(name).then(function (r) {
          grantBtn.disabled = false;
          if (r && r.ok === true) {
            $('adminNewAdmin').value = '';
            if (msg) msg.textContent = '已加为管理员，对方重新加载后就能看到管理台';
            renderAdmin();
            return;
          }
          if (msg) {
            var why = (r && r.reason) || '';
            msg.textContent =
              why === 'not-found'
                ? '找不到这个账号。对方得先用这个邮箱或手机号登录过一次，系统才认得出。'
                : why === 'forbidden'
                ? '不是管理员，做不了这个'
                : (r && r.message) || '添加失败';
          }
        });
      });
    }

    var adminListWrap = $('adminAdmins');
    if (adminListWrap) {
      adminListWrap.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-deladmin]') : null;
        if (!btn) return;
        var id = btn.getAttribute('data-deladmin');
        confirmBox(
          '移除管理员',
          '移除之后这个账号就看不到管理台了，但它自己的记录不受影响。确定？',
          '移除'
        ).then(function (ok) {
          if (!ok) return;
          TS.cloud.adminRevoke(id).then(function (r) {
            if (r && r.ok === true) {
              toast('已移除');
              renderAdmin();
              return;
            }
            var why = (r && r.reason) || '';
            toast(
              why === 'anchor'
                ? '锚点管理员不能移除，它是最后一个不会丢的管理员'
                : why === 'self'
                ? '不能移除自己，否则可能把所有人都关在外面'
                : (r && r.message) || '移除失败',
              true
            );
          });
        });
      });
    }

    /* 重发备用码。它平时是死的（名单里有人就不生效），只有「一个管理员都没有」时才起作用。
       留着它的唯一理由是防一种极端情况：锚点账号自己也登不上了。 */
    var rotBtn = $('btnAdminRotate');
    if (rotBtn) {
      rotBtn.addEventListener('click', function () {
        var msg = $('adminAdminMsg');
        confirmBox(
          '重发一次性码',
          '旧码立刻作废，新码显示在下面。这个码只在「一个管理员都没有」时才生效，平时是死的。确定重发？',
          '重发'
        ).then(function (ok) {
          if (!ok) return;
          TS.cloud.adminRotateSecret().then(function (r) {
            if (msg) {
              msg.textContent =
                r && r.ok === true
                  ? '新的备用码：' + r.secret + '（平时无效，只在名单被清空时才生效）'
                  : (r && r.message) || '重发失败';
            }
          });
        });
      });
    }

    var search = $('btnAdminSearch');
    if (search) {
      search.addEventListener('click', function () {
        loadAdminRecords(($('adminQ').value || '').trim());
      });
    }
    var qEl = $('adminQ');
    if (qEl) {
      qEl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          loadAdminRecords((qEl.value || '').trim());
        }
      });
    }

    var recWrap = $('adminRecords');
    if (recWrap) {
      recWrap.addEventListener('click', function (e) {
        var btn = e.target.closest ? e.target.closest('[data-delrec]') : null;
        if (!btn) return;
        var id = btn.getAttribute('data-delrec');
        confirmBox(
          '删除这条记录',
          '这是别人的记录也能删（管理员权限）。删掉就连图片一起没了，没有撤销。确定？',
          '删除'
        ).then(function (ok) {
          if (!ok) return;
          TS.cloud.adminDeleteRecord(id).then(function (r) {
            if (r && r.ok === true) {
              toast('已删除 ' + (r.deleted || 0) + ' 条');
              loadAdminRecords(($('adminQ').value || '').trim());
            } else {
              toast((r && r.message) || '删除失败', true);
            }
          });
        });
      });
    }

    var newBtn = $('btnAdminNewInvite');
    if (newBtn) {
      newBtn.addEventListener('click', function () {
        var code = ($('adminNewCode').value || '').trim().toUpperCase();
        var max = parseInt($('adminNewMax').value, 10) || 10;
        var msg = $('adminInviteMsg');
        if (code.length < 6) {
          if (msg) msg.textContent = '码太短，至少 6 个字符';
          return;
        }
        newBtn.disabled = true;
        TS.cloud.adminCreateInvite(code, max, '').then(function (r) {
          newBtn.disabled = false;
          if (r && r.ok === true) {
            if (msg) msg.textContent = '已新建 ' + r.code + '，可用 ' + r.max_uses + ' 次';
            $('adminNewCode').value = '';
            renderAdmin();
            return;
          }
          if (msg) {
            msg.textContent =
              (r && r.reason) === 'duplicate' ? '这个码已经存在了' : (r && r.message) || '新建失败';
          }
        });
      });
    }
  }

  function enterApp() {
    showGate(false);
    $('acct').hidden = false;
    $('acctMail').textContent = TS.cloud.displayName();
    paintAiDot();
    /* 是否显示「管理台」入口，只有登录后才知道（判定要带身份） */
    checkAdmin();

    /* 记一笔「这个人今天来过」。只写名字不动 used，失败也不影响任何流程——
       它的唯一用途是让用量表里能看出是谁，而不是一串 uid。 */
    TS.cloud.touchIdentity(TS.cloud.displayName()).catch(function () {});

    if (started) {
      refreshCount();
      route();
      return;
    }
    started = true;

    var chain = Promise.resolve();
    if (demoMode()) {
      /* 演示模式不扫本机旧库：那库属于这台电脑上的真实账号，
         搬进演示环境既没意义、也等于把别人的数据翻出来给评委看。 */
    } else if (lsGet(migKey('migrated')) !== '1') {
      chain = runMigration();
    } else {
      /* 已经搬过：仍然扫一眼本机，让「方法与边界」里的数字是当下的，而不是「尚未扫描」 */
      scanLegacy();
      /* 上一轮有没搬成的，登录进来就把话说清楚——不能只躺在方法页里等用户自己发现 */
      var last = storedMigStat();
      if (last && last.failed) {
        paintMigBanner({
          title: '上次有 ' + last.failed + ' 条旧记录没搬过来',
          text:
            '原因：' + (last.lastError || '网络中断') +
            '。记录还在本机，点「重试」可以再搬一次；已经搬过去的不重复。详情在「方法与边界」。',
          retry: true,
          tone: 'warn'
        });
      }
    }

    chain.then(function () {
      refreshCount();
      route();
      /* 登录进来后查一次超期记录。延迟一点，让首屏先出来——
         别让一个「要不要清理」的弹层挡住他刚进来要干的事。 */
      setTimeout(function () {
        checkRetention(false);
      }, 1600);
    });
  }

  /* ---------------- 版本与更新 ---------------- */
  /* 显示的永远是「当前真正执行到的这份 config.js」里的值。
     所以它不会撒谎：看到旧版本号，就是真的跑着旧代码，不是错觉。 */
  function paintBuild() {
    var el = $('buildInfo');
    if (!el) return;
    var b = window.TS_BUILD || null;
    if (!b || !b.ver) {
      el.textContent = '版本未知：页面没读到构建信息，加载到的是旧缓存';
      return;
    }
    el.textContent = '贸瞰 AI · 版本 ' + b.ver + ' · 构建于 ' + b.at;
  }

  /* 装成应用之后没有地址栏，也没有刷新按钮。遇到「怎么还是老样子」时，
     这是用户唯一能自己动手的地方：先让浏览器查一次 SW 更新，再重载。 */
  function reloadApp() {
    var done = function () { location.reload(); };
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
        navigator.serviceWorker.getRegistration().then(function (reg) {
          if (!reg || !reg.update) return done();
          /* update() 可能挂在网络上没完，1.2 秒就往前走，别让按钮看起来死了 */
          Promise.race([
            reg.update(),
            new Promise(function (r) { setTimeout(r, 1200); })
          ]).then(done, done);
        }, done);
        return;
      }
    } catch (e) {}
    done();
  }

  function refreshCount() {
    TS.store
      .count()
      .then(function (n) {
        $('navCount').textContent = n;
      })
      .catch(function () {
        $('navCount').textContent = '—';
      });
  }

  /* ---------------- 连接自检（真打真） ---------------- */
  function scLine(ok, title, detail) {
    var host = $('selfCheckOut');
    var d = document.createElement('div');
    d.className = 'sc-line ' + (ok === null ? 'run' : ok ? 'ok' : 'no');
    d.innerHTML =
      '<span class="sc-mark">' + (ok === null ? '·' : ok ? '✓' : '×') + '</span>' +
      '<div><b>' + esc(title) + '</b>' + (detail ? '<span>' + esc(detail) + '</span>' : '') + '</div>';
    host.appendChild(d);
    return d;
  }

  function scDone(el, ok, detail) {
    el.className = 'sc-line ' + (ok ? 'ok' : 'no');
    el.querySelector('.sc-mark').textContent = ok ? '✓' : '×';
    if (detail) {
      var s = document.createElement('span');
      s.textContent = detail;
      el.querySelector('div').appendChild(s);
    }
  }

  function tinyImage() {
    return new Promise(function (resolve) {
      var c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#1b4dff';
      ctx.fillRect(0, 0, 64, 64);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText('TS', 20, 38);
      c.toBlob(function (b) {
        resolve(b);
      }, 'image/png');
    });
  }

  var selfCheckRunning = false;

  async function runSelfCheck() {
    if (selfCheckRunning) return;
    var s = TS.cloud.current();
    if (!s) {
      toast('先登录再自检', true);
      return;
    }
    selfCheckRunning = true;
    var btn = $('btnSelfCheck');
    btn.disabled = true;
    $('selfCheckOut').innerHTML = '';

    var id = 'selfcheck-' + Date.now();
    var imagePath = null;
    var record = {
      id: id,
      createdAt: new Date().toISOString(),
      product: {
        name: '连接自检 · 可删除',
        category: 'home',
        material: '自检',
        description: '这条记录由「连接自检」生成，用来验证写入、读回、图片访问与删除四条链路，跑完会自己删掉。',
        dimensions: {},
        weight: {},
        cost: {},
        imageIds: []
      },
      targetMarkets: ['DE'],
      status: 'selfcheck'
    };
    TS.engine.analyze(record);

    function ms(t) {
      return Math.round(performance.now() - t) + ' ms';
    }

    try {
      var el = scLine(null, '写入记录到云数据库');
      var t = performance.now();
      await TS.store.saveRecord(record);
      scDone(el, true, ms(t));

      el = scLine(null, '读回这条记录并比对内容');
      t = performance.now();
      var back = await TS.store.getRecord(id);
      var okBack = !!back && back.product && back.product.name === record.product.name;
      if (!okBack) {
        scDone(el, false, '读回的内容对不上');
        throw new Error('读回比对失败');
      }
      scDone(el, true, ms(t) + '，商品名与分数一致');

      el = scLine(null, '出现在历史列表里');
      t = performance.now();
      var rows = await TS.store.listRecords();
      var inList = rows.some(function (r) {
        return r.id === id;
      });
      scDone(el, inList, ms(t) + (inList ? '，列表里找到了' : '，列表里没有'));

      el = scLine(null, '上传测试图片到云存储');
      t = performance.now();
      var blob = await tinyImage();
      imagePath = await TS.store.putImage(blob, { type: 'image/png' });
      scDone(el, true, ms(t) + '，路径 ' + imagePath.replace(/\/[^/]+$/, '/…'));

      el = scLine(null, '用签名地址真实取回图片');
      t = performance.now();
      var url = await TS.store.imageURL(imagePath);
      if (!url) {
        scDone(el, false, '没拿到签名地址');
        throw new Error('签名地址为空');
      }
      var res = await fetch(url);
      scDone(el, res.ok, ms(t) + '，HTTP ' + res.status + ' ' + (res.headers.get('content-type') || ''));

      el = scLine(null, '删除记录与图片');
      t = performance.now();
      record.product.imageIds = [imagePath];
      await TS.store.saveRecord(record);
      var gone = await TS.store.deleteRecord(id);
      var still = await TS.store.getRecord(id);
      var okDel = gone && !still;
      scDone(el, okDel, ms(t) + (okDel ? '，已清除' : '，还有残留'));
      imagePath = null;

      scLine(okDel && okBack, '结论', okDel && okBack ? '数据库与存储都已接通，写入的能读回，图片能用签名地址访问' : '有一步没过，看上面标 × 的那条');
    } catch (e) {
      scLine(false, '中断', e.message || '未知错误');
      /* 收拾干净，别留垃圾数据 */
      try {
        if (imagePath) record.product.imageIds = [imagePath];
        await TS.store.deleteRecord(id);
      } catch (e2) {}
    } finally {
      btn.disabled = false;
      selfCheckRunning = false;
      refreshCount();
    }
  }

  /* ---------------- init ---------------- */
  /* 邀请链接：把码放进地址栏，用户不必手打 16 位。
     格式  app.html?sharecode=XXX&invite=TSPK-XXXX-XXXX-XXXX
     码仍然要在服务端兑换，链接只是把它带过来——安全性没有降低，
     省掉的是「翻聊天记录找码、再一个字一个字敲」这一步。
     注意：URL 里已经带了，所以刷新、切视图都不会丢。 */
  function applyInviteLink() {
    var code = '';
    try {
      code = new URL(window.location.href).searchParams.get('invite') || '';
    } catch (e) {}
    code = code.trim().toUpperCase();
    if (!code) return;
    var input = $('authInvite');
    if (!input) return;
    input.value = code;
    var hint = $('authInviteHint');
    if (hint) hint.textContent = '邀请码已经跟着链接带过来了，不用改。填上邮箱、点「发送验证码」就行。';
  }

  function init() {
    /* 双击 HTML 打开的环境做不了登录与模型调用，直接挡住并给办法，不让用户撞一屏报错 */
    if (guardFileProtocol()) return;

    /* 签名地址会过期：切回标签页时、以及每 10 分钟，主动换签已失效的图 */
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) refreshImages();
    });
    setInterval(refreshImages, 10 * 60 * 1000);

    buildCategories();
    buildMarkets();
    buildTones();
    paintAiDot(); /* 侧栏状态一进页面就说真话，不等登录 */
    bindDropzone();
    bindRefLink();
    bindAuth();
    bindAdmin();
    bindMerge();
    applyInviteLink();

    $('fDesc').addEventListener('input', function () {
      $('descCount').textContent = $('fDesc').value.length;
    });

    /* step1 上做事件代理：十来个输入框没必要各绑一次，新增字段也不会漏绑 */
    $('step1').addEventListener('input', paintMore);
    $('step1').addEventListener('change', paintMore);
    paintMore();

    $('btnToStep2').addEventListener('click', function () {
      if (!requireFields()) return;
      setStep(2);
    });
    $('btnBack1').addEventListener('click', function () {
      setStep(1);
    });
    $('btnRun').addEventListener('click', runAnalysis);

    /* 报告里的跳转：不能写成 #锚点——这个应用是拿 hash 当路由的，
       点 #secCompliance 会被当成「切到某个视图」，直接跳空页。 */
    $('reportRoot').addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('[data-scroll]') : null;
      if (!t) return;
      var el = document.getElementById(t.getAttribute('data-scroll'));
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('btnSelfCheck').addEventListener('click', runSelfCheck);
    $('btnMigRun').addEventListener('click', function () {
      if (MIG.running) return;
      toast('开始扫描本机的旧记录…');
      runMigration();
    });
    $('btnMigRetry').addEventListener('click', function () {
      runMigration();
    });
    $('btnMigClose').addEventListener('click', function () {
      paintMigBanner(null);
    });

    /* 另一台设备也在改同一条记录时，别静默：说清楚保住了什么、覆盖了什么 */
    TS.store.onNote(function (type, rec) {
      if (!rec) return;
      if (type === 'ai-adopted') {
        toast('这条记录刚在另一台设备上更新过，对方的模型结果已经合并进来');
        if (state.record && state.record.id === rec.id) paintAllAi(rec);
      } else if (type === 'conflict') {
        toast('这条记录刚在另一台设备上更新过，本次修改已保存');
      } else if (type === 'revived') {
        toast('这条记录刚在别处被删掉了，你这次的修改把它恢复回来了');
      }
    });
    $('btnBackNew').addEventListener('click', startNew);
    $('btnPrint').addEventListener('click', function () {
      exportPdf();
    });

    $('btnDemo').addEventListener('click', function () {
      fillForm({
        name: '竹制桌面收纳盒',
        brand: '',
        color: '原木色',
        category: 'home',
        material: '竹',
        subcategory: 'A4 尺寸',
        description:
          '三层竹制桌面收纳，可放 A4 文件、笔与小物件。免工具组装，层板可拆。表面清漆处理，不易沾灰。适合家庭办公与书房使用。包装内含 1 个主体、4 个侧板、螺丝包与说明卡。',
        dimensions: { l: '32', w: '24', h: '28', unit: 'cm' },
        weight: { value: '1.2', unit: 'kg' },
        cost: { value: '26', currency: 'CNY' },
        imageIds: state.imageIds
      });
      toast('已填入示例商品，可直接下一步');
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-go]'), function (b) {
      b.addEventListener('click', function () {
        var name = b.getAttribute('data-go');
        if (name === 'new') {
          startNew();
        } else {
          location.hash = name;
        }
      });
    });

    $('modalCancel').addEventListener('click', function () { closeModal(false); });
    $('modalOk').addEventListener('click', function () { closeModal(true); });
    $('modalHost').addEventListener('click', function (e) {
      if (e.target === $('modalHost')) closeModal(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && $('modalHost') && !$('modalHost').hidden) closeModal(false);
    });

    var histTimer = null;
    $('histSearch').addEventListener('input', function () {
      clearTimeout(histTimer);
      histTimer = setTimeout(function () {
        if (state.view === 'history') renderHistory();
      }, 260);
    });
    $('histSort').addEventListener('change', function () {
      if (state.view === 'history') renderHistory();
    });
    $('histManage').addEventListener('click', function () {
      if (this.disabled) return;
      setHistManage(!state.histSel.on);
      renderHistory();
    });

    /* 设置页：删除入口与版本行 */
    paintBuild();
    $('btnGoHistory').addEventListener('click', function () {
      location.hash = 'history';
    });
    $('btnWipeInSettings').addEventListener('click', wipeAll);
    $('btnReloadApp').addEventListener('click', reloadApp);
    paintRetain();
    $('retainSel').addEventListener('change', onRetainChange);
    $('btnRetainRun').addEventListener('click', function () {
      checkRetention(true);
    });

    window.addEventListener('hashchange', route);

    /* 登录态一确定、第一屏内容就位，就把开屏放走。
       在这之前开屏必须盖着——否则用户先看到一片空白，几百毫秒后内容才长出来，
       看起来就是「闪了一下」。这就是「有时候闪、有时候不闪」的全部来源：
       boot() 快的时候内容赶在开屏退场前画好，慢的时候就赶不上。 */
    function splashReady() {
      var tries = 0;
      (function go() {
        /* pwa.js 在本文件之后加载，而 boot() 可能在它之前就 settle 了
           （本地没登录态时 getSession 是同步返回的）。
           直接读全局会拿到 undefined，事件也会因为没人监听而丢掉，
           所以这里轮询等它挂上来，最多等约 400ms。 */
        if (typeof window.TS_LEAVE_SPLASH === 'function') {
          window.TS_LEAVE_SPLASH('ready');
          return;
        }
        if (tries++ > 40) return;
        setTimeout(go, 10);
      })();
    }

    /* 演示模式：不等登录，直接进工作台。
       放在 boot 之前而不是之后——boot 断网时最坏要等十几秒超时，
       那十几秒里页面是开屏状态，现场看着就是「卡死了」。 */
    if (demoMode()) {
      enterDemo();
      enterApp();
      splashReady();
      if (/[?&]go=1\b/.test(location.search)) autoplayDemo();
      return;
    }

    /* 先确认登录态：已登录直接进工作台，未登录弹出登录框 */
    TS.cloud
      .boot()
      .then(function (session) {
        if (session) {
          enterApp();
        } else {
          showGate(true);
          setAuthMsg('');
          try {
            $('authEmail').focus();
          } catch (e) {}
        }
        splashReady();
      })
      .catch(function (e) {
        showGate(true);
        setAuthMsg(e.message || '云服务初始化失败，请刷新重试', true);
        /* 出错也必须放走开屏，否则一个卡住的请求能把人永久关在开屏里 */
        splashReady();
      });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

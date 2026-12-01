/* TradeScope AI — 模型层（ai-v1）
 *
 * 定位：模型只做它擅长的三件事——读图、写市场解读、写母语文案。
 * 不做的事，一件都不许它碰：
 *   × 不生成法规条款、标准编号、认证要求  → 法规是 data.js 里的规则库，确定性、可追溯
 *   × 不生成市场规模、增长率、销量、价格   → 这些数字我们没有任何可靠来源，宁可空着
 *   × 不参与评分与定价计算                 → 那是纯函数，模型参与即不可复现
 *
 * 调用是 keyless 的（走应用自己的通道，前端不持有任何密钥），但仍必须节流：
 * 一次完整分析最多 1 次视觉 + 2×市场数 次文本，并发上限 2，失败只降级不重试到底。
 */
window.TS = window.TS || {};

(function (TS) {
  'use strict';

  var MODELS = null; /* 模型目录缓存 */
  var LAST_ERRORS = []; /* 最近几次调用失败的原样记录，仅供自检排错 */
  var VISION_MODEL = null;
  var TEXT_MODEL = null;

  var TIMEOUT_MS = 70000;
  var MAX_PARALLEL = 2;
  var running = 0;
  var waiting = [];

  /* ---------- 系统提示词：这份产品所有诚信承诺的落点 ---------- */
  var SYSTEM = [
    '你是 TradeScope AI 的商品出海分析引擎，使用者是中国的跨境电商卖家与外贸从业者。',
    '',
    '铁律（违反即视为失败输出）：',
    '1. 只输出被要求的结构，不写前言、不写“好的”“以下是”、不写 Markdown 代码块围栏。',
    '2. 绝不编造任何数字：市场规模、增速、销量、客单价、用户数、市占率一律不写。',
    '   必须有数字才能回答的问题，写进 unknowns，让使用者自己去查。',
    '3. 绝不引用法规条款号、标准编号、认证编号（如 CE、FDA、LFGB、REACH 附件XVII 之类）。',
    '   你没有资格确认它们的适用范围与现行版本，写了就是在害人。',
    '   需要提醒合规时，只描述“需要确认哪一类义务”，把具体条文留给规则库与官方渠道。',
    '4. 允许定性推理，但推理必须能被看出来是推理；不要用“通常”“一般来说”“众所周知”掩盖不确定。',
    '5. 信息不足时，把缺失项写进 unsure / unknowns，不要猜一个值填上去。',
    '6. 使用简体中文书写分析内容；被要求写目标市场语言时，才切换到该语言。'
  ].join('\n');

  /* ---------- 基础工具 ---------- */
  function pickModel(list) {
    /* 目录里有个 id 为 auto 的路由项，它也会标 supportsImages，但实际吞吐不稳定
       （实测读图返回非 JSON）。所以显式排除，只在没有其他模型时才兜底用它。 */
    var usable = (list || []).filter(function (m) {
      return m && m.disabled !== true && m.enabled !== false && m.id;
    });
    var explicit = usable.filter(function (m) {
      return m.id !== 'auto';
    });
    function pick(pref, needImage) {
      var pool = needImage
        ? explicit.filter(function (m) {
            return m.supportsImages === true;
          })
        : explicit;
      if (needImage && !pool.length) pool = usable; /* 退一步：auto 也标了读图能力 */
      for (var i = 0; i < pref.length; i++) {
        for (var j = 0; j < pool.length; j++) if (pool[j].id === pref[i]) return pool[j];
      }
      return pool[0] || null;
    }
    var VPREF = ['deepseek-v4-pro', 'deepseek-v4.1-flash', 'glm-5.3-flash', 'space-bunny'];
    var TPREF = ['deepseek-v4.1-flash', 'deepseek-v4-pro', 'glm-5.3-flash', 'hunyuan-chat'];
    return {
      all: explicit.length ? explicit : usable,
      vision: pick(VPREF, true),
      text: pick(TPREF, false)
    };
  }

  var readyPromise = null;
  function ready() {
    if (readyPromise) return readyPromise;
    readyPromise = TS.cloud
      .boot()
      .then(function () {
        return TS.cloud.client().llm.models.list();
      })
      .then(function (list) {
        MODELS = list || [];
        var p = pickModel(MODELS);
        VISION_MODEL = p.vision;
        TEXT_MODEL = p.text;
        return {
          ok: !!(p.text || p.vision),
          count: p.all.length,
          vision: p.vision ? p.vision.id : null,
          text: p.text ? p.text.id : null
        };
      })
      .catch(function (e) {
        MODELS = [];
        return { ok: false, count: 0, err: errText(e) };
      });
    return readyPromise;
  }

  function errText(e) {
    if (!e) return '模型未响应';
    var code = (e && e.error && e.error.code) || '';
    if (/^auth_/.test(code)) return '模型通道凭证无效（应用与通道不匹配）';
    if (/^quota_/.test(code)) return code === 'quota_rate_limited' ? '模型调用太频繁，稍等再试' : '模型额度已用完';
    if (/^request_/.test(code)) return '请求参数不被模型接受（' + code + '）';
    if (/^gateway_|^model_/.test(code)) return '模型服务暂时不可用';
    if (/^internal_/.test(code)) return '模型内部错误' + (e.requestId ? '（' + String(e.requestId).slice(0, 8) + '）' : '');
    return (e && e.message ? String(e.message).slice(0, 120) : '模型未响应');
  }

  /* 并发闸门：最多 2 路同时在跑，其余排队 */
  function gate(fn) {
    return new Promise(function (resolve, reject) {
      var task = function () {
        running++;
        Promise.resolve()
          .then(fn)
          .then(
            function (v) {
              running--;
              flush();
              resolve(v);
            },
            function (e) {
              running--;
              flush();
              reject(e);
            }
          );
      };
      if (running < MAX_PARALLEL) task();
      else waiting.push(task);
    });
  }
  function flush() {
    while (running < MAX_PARALLEL && waiting.length) waiting.shift()();
  }

  /* 一次流式调用，把 delta.content 拼成全量文本 */
  async function complete(opts) {
    var client = TS.cloud.client();
    var controller = new AbortController();
    var timer = setTimeout(function () {
      try {
        controller.abort();
      } catch (e) {}
    }, TIMEOUT_MS);
    var text = '';
    var finish = null;
    try {
      var stream = client.llm.chat.completions.create({
        model: opts.model,
        messages: [{ role: 'system', content: SYSTEM }].concat(opts.messages),
        stream: true,
        temperature: typeof opts.temperature === 'number' ? opts.temperature : 0.6,
        signal: controller.signal
      });
      for await (var chunk of stream) {
        var ch = chunk.choices && chunk.choices[0];
        var d = ch && ch.delta;
        if (d && d.content) text += d.content;
        if (ch && ch.finish_reason) finish = ch.finish_reason;
      }
      return { ok: true, text: text, finish: finish };
    } catch (e) {
      /* 留一份原始错误，便于在“连接自检”里定位问题；只保留最近 6 条 */
      try {
        LAST_ERRORS.unshift({
          at: new Date().toISOString(),
          model: opts.model,
          code: (e && e.error && e.error.code) || e.name || '',
          param: (e && e.error && e.error.param) || '',
          message: String((e && e.error && e.error.message) || (e && e.message) || '').slice(0, 300),
          status: e && e.status
        });
        LAST_ERRORS = LAST_ERRORS.slice(0, 6);
      } catch (ignore) {}
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /* 取 JSON：模型偶尔裹 ```json 或者带一句前言，这里剥掉再解析 */
  function parseJson(raw) {
    if (!raw) return null;
    var s = String(raw).trim();
    s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    var a = s.indexOf('{');
    var b = s.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    var body = s.slice(a, b + 1);
    try {
      return JSON.parse(body);
    } catch (e) {
      /* 常见毛病：尾逗号 */
      try {
        return JSON.parse(body.replace(/,\s*([}\]])/g, '$1'));
      } catch (e2) {
        return null;
      }
    }
  }

  /* 拿「能解析的 JSON」。
     模型偶发把 JSON 写坏——尾巴少一个括号、前面混进一句解释、被输出长度截断。
     以前的做法是直接抛错，用户看到的就是报告里多一块「没出来」。
     重试一次的成本，远低于一次演示现场的空洞；两次都不成才认输。 */
  function completeJson(opts) {
    function once(left) {
      return complete(opts).then(function (r) {
        var j = parseJson(r.text);
        if (j) return j;
        if (left > 0) return once(left - 1);
        return null;
      });
    }
    return once(1);
  }

  /* 数字断言扫描：模型嘴上答应了，仍可能漏出“增长 20%”。
     不删它的内容（那会篡改），而是给这块打一个“含数字断言·须核实”的标记。 */
  var STAT_PATTERNS = [
    /[约近超过]?\s*\d+(?:\.\d+)?\s*%/,
    /\d+(?:\.\d+)?\s*(?:亿|万|千万)\s*(?:美元|欧元|日元|雷亚尔|元|人|件|sku)/i,
    /(?:市场规模|市场容量|增速|增长率|复合增长|CAGR|市占率|渗透率)[^。；\n]{0,12}\d/i,
    /\d+(?:\.\d+)?\s*(?:billion|million|bn|mn)\b/i
  ];
  function scanStats(text) {
    if (!text) return [];
    var hits = [];
    STAT_PATTERNS.forEach(function (re) {
      var m = String(text).match(re);
      if (m) hits.push(m[0].trim());
    });
    return hits.slice(0, 3);
  }

  /* 把商品事实整理成给模型的最小事实包：只给已知，绝不给推测 */
  function facts(product, cat) {
    var f = {
      品名: product.name || '',
      类别: cat ? cat.zh : product.category || '',
      材质: product.material || '',
      颜色: product.color || '',
      用途或描述: (product.description || '').slice(0, 600),
      尺寸: product.dimensions && product.dimensions.l
        ? [product.dimensions.l, product.dimensions.w, product.dimensions.h].filter(Boolean).join('×') + (product.dimensions.unit || 'cm')
        : '',
      重量: product.weight && product.weight.value ? product.weight.value + (product.weight.unit || 'kg') : '',
      采购成本: product.cost && product.cost.value ? product.cost.value + ' ' + (product.cost.currency || 'CNY') : ''
    };
    /* 丢掉空字段，免得模型把空字符串当“已知” */
    Object.keys(f).forEach(function (k) {
      if (!f[k]) delete f[k];
    });
    return f;
  }

  /* ---------- 1. 读图 ---------- */
  function analyzeImage(dataUrl) {
    return gate(function () {
      return ready().then(function (st) {
        if (!st.vision) throw new Error('当前通道没有可读图的模型');
        return completeJson({
          model: st.vision,
          temperature: 0.3,
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: '看这张商品实拍图，判断它是什么、长什么样、大概做什么用。只依据图上能看见的东西。\n' + imagePromptAppend() },
                { type: 'image_url', image_url: { url: dataUrl } }
              ]
            }
          ]
        });
      }).then(function (j) {
        if (!j) throw new Error('模型返回格式异常（已重试一次）');
        return {
          ok: true,
          model: VISION_MODEL.id,
          data: {
            category: str(j.category),
            appearance: str(j.appearance),
            likelyUse: str(j.likelyUse),
            sellingPoints: arr(j.sellingPoints).slice(0, 5),
            unsure: arr(j.unsure).slice(0, 6)
          }
        };
      });
    });
  }

  /* 视觉识别用的提示词单独给一份更细的 system 追加说明 */
  function imagePromptAppend() {
    return [
      '',
      '本次任务：商品图识别。输出 JSON：',
      '{"category":"品类判断","appearance":"外观描述（形状/颜色/结构/表面处理）",',
      ' "likelyUse":"可能的用途",',
      ' "sellingPoints":["从图上看得到的卖点"],',
      ' "unsure":["图上判断不了、必须由卖家确认的属性"]}',
      'unsure 里必须包含：材质真伪、尺寸、承重、认证、是否含小零件这类图上看不出来的东西。'
    ].join('\n');
  }

  /* ---------- 2. 市场解读 ---------- */
  function marketRead(product, market, cat, ruleTitles) {
    return gate(function () {
      return ready().then(function (st) {
        if (!st.text) throw new Error('通道里没有可用文本模型');
        var payload = {
          商品: facts(product, cat),
          目标市场: { 代码: market.code, 国家: market.zh, 语言: market.langZh },
          规则库提示的合规关注点: (ruleTitles || []).slice(0, 8)
        };
        return completeJson({
          model: st.text,
          temperature: 0.5,
          messages: [
            {
              role: 'user',
              content:
                '以下是商品事实（只含卖家已填写的字段）与目标市场。做定性市场适配推理。\n\n' +
                JSON.stringify(payload, null, 1) +
                '\n\n输出 JSON，不要别的内容：\n' +
                '{"scenes":[{"t":"场景名","d":"1-2句具体描述"}],\n' +
                ' "demand":[{"t":"需求判断","d":"说明为什么这个市场需求/不缺这个"}],\n' +
                ' "competition":[{"t":"竞争结构判断","d":"说明竞争来自哪里"}],\n' +
                ' "improvements":["可执行的产品或包装改进项"],\n' +
                ' "unknowns":["必须由卖家核实、否则结论不成立的具体事项"]}\n\n' +
                'scenes/demand/competition 各 2-3 条，improvements 3-4 条，unknowns 2-4 条。\n' +
                '再次强调：任何数字、任何市场规模、任何法规条款号，都不许出现在输出里。'
            }
          ]
        });
      }).then(function (j) {
        if (!j) throw new Error('模型返回格式异常（已重试一次）');
        var read = {
          scenes: pairs(j.scenes).slice(0, 3),
          demand: pairs(j.demand).slice(0, 3),
          competition: pairs(j.competition).slice(0, 3),
          improvements: arr(j.improvements).slice(0, 5),
          unknowns: arr(j.unknowns).slice(0, 5)
        };
        read.statHits = scanStats(JSON.stringify(read));
        return { ok: true, model: TEXT_MODEL.id, data: read };
      });
    });
  }

  /* ---------- 3. 母语文案 ---------- */
  /* 调性：把 data.js 里的三档词库取成这一条记录、这一个市场要用的那一小份。
     为什么在前端就算好再喂给模型，而不是让模型自己"理解极简高端"：
     后者十次里有两次会返回同一段泛泛的形容词。给词、给禁词、给词序，才有可检验的差异。 */
  function toneOf(product, market) {
    var D = TS.DATA;
    var bt = D && product && product.tone ? D.toneById(product.tone) : null;
    if (!bt) return null;
    var lg = market.lang === 'pt-BR' ? 'pt' : market.lang;
    return {
      id: bt.id,
      zh: bt.zh,
      en: bt.en,
      guide: bt.guide,
      oneLine: bt.oneLine,
      order: bt.titleOrder,
      lex: (bt.lex[lg] || []).slice(),
      avoid: (bt.avoid[lg] || []).slice()
    };
  }

  function tonePrompt(tone, market) {
    if (!tone) {
      return ''; /* 旧记录没选调性：不硬塞一个，按市场习惯写就好 */
    }
    var s = [
      '',
      '【品牌调性】' + tone.zh + '（' + tone.en + '）· ' + tone.oneLine,
      '写法：' + tone.guide,
      '标题词序建议：' + tone.order
    ];
    if (tone.lex.length) {
      s.push('必须自然融入下列词库中的 2–3 个（用' + market.langZh + '原文，不要照抄英语）：' + tone.lex.join(' / '));
    }
    if (tone.avoid.length) {
      s.push('这一档要避开的词（不要出现在标题与卖点里）：' + tone.avoid.join(' / '));
    }
    s.push('调性只改措辞，不改事实：不许为了"显得高端/划算/专业"而编造材质、产地、认证、折扣、销量或性能等级。');
    return s.join('\n');
  }

  /* 调性落地检查：文案里到底有没有出现该档词库的词。
     只做提示，不改写内容——模型输出被我们偷偷改过，比它写得平庸更坏。
     检不出来时说"没检出"，不说"不合格"：这类词库本来就允许同义改写。 */
  function toneHits(l10n, tone) {
    if (!tone || !tone.lex.length || !l10n) return { n: 0, words: [] };
    var body = [l10n.title, l10n.description, (l10n.bullets || []).join(' ')].join(' ').toLowerCase();
    var hit = [];
    tone.lex.forEach(function (w) {
      if (w && body.indexOf(String(w).toLowerCase()) >= 0) hit.push(w);
    });
    return { n: hit.length, words: hit };
  }


  /* 语言一致性检测。模型有三种失败形态，必须分开抓：
     ① 中文残留：写德语时把正文留在中文（最早期的问题）
     ② 英文冒充：目标语言是德语/葡语，实际写的是英语——
        最容易漏，因为字面上"全是拉丁字母"，看着挺像回事。
        实测出现过的例子：目标德语，标题却是 "Bamboo Desktop Organizer 3-Tier"。
     ③ 日语写成纯汉字：没有假名的日语文案，多半是中文。
     检测只用来触发一次重写与一句提示，不改内容——篡改模型输出比标出来更坏。 */
  /* 精确词命中：要求前后都是空格。
     不能用 \b —— JS 的 \b 只认 ASCII 单词字符，越南语的 ơ / ạ、德语的 ü
     都被当成非单词字，导致「\bvà\b」这类写法永远匹配不上。 */
  function termHits(padded, list) {
    var n = 0;
    for (var i = 0; i < list.length; i++) {
      var w = ' ' + String(list[i]).toLowerCase() + ' ';
      var idx = 0;
      while ((idx = padded.indexOf(w, idx)) >= 0) {
        n++;
        idx += w.length - 1;
      }
    }
    return n;
  }

  /* 前缀命中：德语爱造复合词（Schreibtischorganizer、Lieferumfang），
     只匹配整词会漏掉一大半，所以长词只看词首。 */
  function termStarts(padded, list) {
    var words = padded.split(' ');
    var n = 0;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (!w) continue;
      if (list.some(function (p) { return w.indexOf(p) === 0; })) n++;
    }
    return n;
  }

  function l10nLangIssue(l10n, market) {
    if (!market || !l10n) return '';
    var body = [l10n.title, l10n.description, (l10n.bullets || []).join(' ')].join(' ');
    var lang = market.lang;
    var cjk = (body.match(/[\u4e00-\u9fff]/g) || []).length;
    var kana = (body.match(/[\u3040-\u30ff]/g) || []).length;

    if (lang === 'ja') {
      /* 日语标题里几乎一定会出现假名；纯汉字且量大，基本是中文 */
      if (kana === 0 && cjk >= 10) return '写成了中文，不是日语';
      return '';
    }
    if (lang === 'zh') return '';

    /* 韩语：谚文是硬指标——现代韩语文案里基本不出现汉字。
       谚文为 0 且有汉字 → 写成了中文；谚文与汉字都为 0 → 写成了英语。 */
    if (lang === 'ko') {
      var hangul = (body.match(/[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/g) || []).length;
      if (hangul === 0) return cjk >= 4 ? '写成了中文，不是韩语' : '没写成韩语，可能用了英语';
      /* 谚文够多也可能夹着成片汉字。韩语母语文案里基本不出现汉字，
         汉字占到两成以上就是没写干净——标题里出现「竹制收纳三层带抽屉」
         这种半汉半谚的写法，韩国消费者一眼看出是机翻。 */
      if (cjk >= 6 && cjk / (cjk + hangul) >= 0.2) return '正文里还留着中文';
      return '';
    }

    if (cjk >= 6) return '正文里还留着中文';

    if (lang === 'en') return ''; /* 英文目标，不用再判 */

    /* 压成「空格分隔、只留字母数字」的形态供特征词匹配。
       变音符号属于字母，必须保留（\u00c0-\u024f 覆盖 Latin-1 与扩展 A/B，
       \u1e00-\u1eff 覆盖越南语所在的 Latin Extended Additional），否则
       越南语和德语的词会被切成碎片，一个都认不出来。 */
    var padded =
      ' ' +
      body
        .toLowerCase()
        .replace(/[^0-9a-z\u00c0-\u024f\u1e00-\u1eff]+/g, ' ')
        .replace(/\s+/g, ' ') +
      ' ';

    /* 越南语：字母上带声调符号，但也有人写不打声调的版本，
       所以除了变音符号还要看特征词，两者都不够才判成写错。 */
    if (lang === 'vi') {
      var hasMark = (body.match(/[ăâđêôơư]/gi) || []).length;
      var hasTone = (body.match(/[\u1ea0-\u1ef9]/gi) || []).length;
      var viHits = termHits(padded, [
        'và', 'của', 'với', 'cho', 'không', 'có',
        'sản', 'phẩm', 'chất', 'liệu', 'kích', 'thước',
        'màu', 'sắc', 'bộ', 'hộp', 'dùng', 'trọng', 'lượng',
        /* 不打声调的写法（khong / chat lieu / kich thuoc）在非正式场景很常见，
           只认变音符号会把它误判成英语。这里补一组去声调的特征词，
           选的都是英语里不会独立出现的组合。 */
        'khong', 'cua', 'voi', 'hop',
        'san pham', 'chat lieu', 'kich thuoc', 'mau sac', 'trong luong',
        'lap rap', 'phu hop'
      ]);
      if (hasMark + hasTone < 3 && viHits < 3) return '不像越南语，可能写成了英语';
      return '';
    }

    /* 德/葡：拿特征词和英语词做对照。短词两头锁（否则 die/das 会命中
       diesel、database），长词只锁词首（复合词）。 */
    var enHits = termHits(padded, [
      'the', 'and', 'for', 'with', 'without', 'desktop', 'storage', 'drawer',
      'drawers', 'tier', 'tiers', 'free', 'assembly', 'weight', 'size',
      'office', 'home', 'bamboo', 'natural', 'sturdy', 'easy', 'small',
      'large', 'piece', 'pieces'
    ]);
    var SHORT =
      lang === 'de'
        ? ['der', 'die', 'das', 'und', 'für', 'mit', 'ohne', 'aus', 'von', 'im', 'auf', 'ein', 'eine', 'einen', 'nicht', 'auch', 'sowie']
        : ['para', 'com', 'sem', 'do', 'da', 'não', 'nao', 'em'];
    var LONG =
      lang === 'de'
        ? ['schreibtisch', 'ablage', 'bambus', 'gewicht', 'nutzung', 'montierbar', 'herausnehmbar', 'stabil', 'ordnung', 'büro', 'dokumente', 'stifte', 'kleinteile', 'oberfläche', 'etagen', 'böden', 'lieferumfang', 'seitenteile', 'aufbewahrung']
        : ['organizador', 'gavetas', 'bambu', 'montagem', 'ferramentas', 'escrit', 'documentos', 'canetas', 'pequenos', 'prateleiras', 'mesa'];
    var markHits = termHits(padded, SHORT) + termStarts(padded, LONG);

    if (markHits < 2 && enHits >= 3) return '用词更像英语，不像' + market.langZh;
    return '';
  }

  function runLocalize(model, product, market, cat, repairWhy, badTitle, tone) {
    var payload = { 商品: facts(product, cat), 目标市场: market.zh, 语言: market.langZh };
    var ask =
      (repairWhy
        ? '上一次的文案没通过检查：' + repairWhy + '。目标语言是' + market.langZh + '。\n' +
          (badTitle ? '上一版标题是「' + String(badTitle).slice(0, 60) + '」。\n' : '') +
          '这一次除了〔待填：…〕这类占位符，正文里不允许出现任何汉字，也不允许用英语顶替' + market.langZh + '。\n\n'
        : '') +
      '用' + market.langZh + '为目标市场写一份可直接粘贴到电商后台的商品文案。\n\n' +
      '商品事实（只有这些是真实的）：\n' + JSON.stringify(payload, null, 1) +
      tonePrompt(tone, market) +
      '\n\n输出 JSON：\n' +
      '{"title":"商品标题，不超过 60 个字符",\n' +
      ' "bullets":["4-5 条卖点，每条一句话"],\n' +
      ' "description":"3-5 句描述，突出使用场景",\n' +
      ' "keywords":["6-8 个搜索关键词"],\n' +
      ' "notes":["需要卖家补充或母语复核的地方"]}\n\n' +
      '硬约束：\n' +
      '· title / bullets / description / keywords 必须全部用' + market.langZh + '书写，不许用英语代替。\n' +
      '· 商品名称要译成' + market.langZh + '（例如英文的 Desktop Organizer 应写成对应的' + market.langZh + '词）。' +
      '只有品牌名才保留原文，其余英文词一律译掉。\n' +
      '· 材质名同样要译（bamboo → Bambus / bambú / 竹），不要留英文原词。\n' +
      '· 只能用上面给出的事实。缺失的属性（如尺寸、承重、材质等级）在文案里写成占位符 〔待填：属性名〕，不要猜。\n' +
      '· 不许出现任何认证或合规宣称（CE、FDA、LFGB、BPA-free、有机、食品级之类），除非上面明确写了。\n' +
      '· 不许出现“销量第一”“最畅销”这类无法证明的排名。\n' +
      '· 语气符合该市场电商习惯，不要直译中文营销腔。';

    return completeJson({
      model: model,
      temperature: repairWhy ? 0.5 : tone ? 0.55 : 0.8,
      messages: [{ role: 'user', content: ask }]
    }).then(function (j) {
      if (!j) throw new Error('模型返回格式异常（已重试一次）');
      var l10n = {
        title: str(j.title),
        bullets: arr(j.bullets).slice(0, 6),
        description: str(j.description),
        keywords: arr(j.keywords).slice(0, 10),
        notes: arr(j.notes).slice(0, 4)
      };
      l10n.statHits = scanStats(l10n.title + ' ' + l10n.description + ' ' + l10n.bullets.join(' '));
      return { ok: true, model: model, data: l10n };
    });
  }

  function localize(product, market, cat) {
    var tone = toneOf(product, market);
    return gate(function () {
      return ready()
        .then(function (st) {
          if (!st.text) throw new Error('通道里没有可用文本模型');
          return runLocalize(st.text, product, market, cat, '', '', tone).then(function (r) {
            var issue = l10nLangIssue(r.data, market);
            if (!issue) return r;
            /* 只修语言，不重新想内容；修不好就如实标出来，不假装它是对的 */
            return runLocalize(st.text, product, market, cat, issue, r.data.title, tone)
              .then(function (r2) {
                r2.repaired = true;
                r2.stillWrong = !!l10nLangIssue(r2.data, market);
                return r2;
              })
              .catch(function () {
                r.stillWrong = true;
                return r;
              });
          });
        })
        .then(function (r) {
          var th = toneHits(r.data, tone);
          return {
            ok: true,
            model: r.model,
            data: r.data,
            repaired: !!r.repaired,
            stillWrong: !!r.stillWrong,
            /* 调性是谁、命中几个词，都存进记录：以后要复盘"这句文案是不是按调性写的"，
               靠的是当时的证据，不是回忆。 */
            toneId: tone ? tone.id : '',
            toneHits: th.n,
            toneWords: th.words
          };
        });
    });
  }

  /* ---------- 4. 追问：在某一节结论上继续问 ----------
   * 这是整个产品里最容易翻车的地方：一个"能聊"的模型，用户会默认它说的都对。
   * 所以追问的护栏比生成更硬：
   *   · 只答这份报告里的这一节，超范围就直说超范围，不许自由发挥
   *   · 不背条款号、不复述法条原文——那种复述没法核实，且版本一变就错
   *   · 要给官方口径时，把报告里已经附上的官方链接指给用户，让他自己去看原文
   *   · 全文不超过 300 字：长回答会让人以为它查过资料，其实只是能说
   */
  var ASK_RULES = [
    '',
    '【本次任务：追问】使用者已经拿到一份出海预检报告，正在就其中一节提一个后续问题。',
    '要求：',
    '1. 只回答与这一节直接相关的内容。问题超出这一节或这份报告能支撑的范围，就明确说"这一点这份报告没有覆盖"，并告诉他该去问谁（官方机构、检测实验室、报关行、代理机构）。',
    '2. 不要复述法规条款号、标准编号、认证编号。需要引用官方口径时，只说"以报告里附的官方链接原文为准"，不要凭记忆复述条文。',
    '3. 不要写任何市场规模、增速、销量、价格、转化率数字。给出的步骤、清单、判断可以，数字不行。',
    '4. 给可执行的步骤就写清楚顺序（第一步做什么、第二步做什么），不要写"建议咨询专业人士"这种没有信息量的话。',
    '5. 全文不超过 300 字，简体中文，不写前言、不写"好的"，不用 Markdown 标题，可以用短横线列点。',
    '6. 你不确定的地方直接说不确定。这份报告的价值在于"标注不确定"，不在于"显得什么都知道"。'
  ].join('\n');

  /* 模型偶尔会裹引号或代码块。只做最小清理，不改写内容。 */
  function cleanAnswer(raw) {
    var t = String(raw || '').trim();
    t = t.replace(/^```[a-z]*\s*/i, '').replace(/```$/, '').trim();
    if (/^["“]/.test(t) && /["”]$/.test(t)) t = t.slice(1, -1).trim();
    return t;
  }

  /* history: [{ r:'u'|'a', t:'...' }]，只带最近 6 条，防上下文无限膨胀 */
  function ask(seed, question, history) {
    return gate(function () {
      return ready().then(function (st) {
        if (!st.text) throw new Error('通道里没有可用文本模型');
        var msgs = [];
        (history || [])
          .slice(-6)
          .forEach(function (m) {
            var t = String(m && m.t ? m.t : '').slice(0, 1200);
            if (!t) return;
            msgs.push({ role: m.r === 'u' ? 'user' : 'assistant', content: t });
          });
        msgs.push({
          role: 'user',
          content: '【这一节的内容（报告原文摘录）】\n' + String(seed || '').slice(0, 4000) +
            '\n\n【使用者的问题】\n' + String(question || '').slice(0, 800) + ASK_RULES
        });
        return complete({ model: st.text, temperature: 0.45, messages: msgs }).then(function (r) {
          var t = cleanAnswer(r.text);
          if (!t) throw new Error('模型这次没有返回内容');
          return { ok: true, text: t, model: TEXT_MODEL ? TEXT_MODEL.id : '' };
        });
      });
    });
  }

  /* ---------- 5. 看图预填（多模态入口） ----------
   * 这是需求里"上传图片自动提取参数"的落点。它做的是**建议**，不是替用户填表：
   * 模型从图上看得出的只有外观、可能的用途、可能的品类；材质真伪、尺寸、承重、
   * 认证，图上永远看不出来——所以那些一定进 unsure，界面必须原样显示。
   * 判断权在用户手里：每条建议都要他点一下才写进表单。
   */
  function prefill(dataUrl) {
    return analyzeImage(dataUrl).then(function (r) {
      var d = r.data || {};
      return {
        ok: true,
        model: r.model,
        category: d.category || '',
        appearance: d.appearance || '',
        likelyUse: d.likelyUse || '',
        points: d.sellingPoints || [],
        unsure: d.unsure || []
      };
    });
  }

  /* 换调性只重写一个市场：不重跑整条分析，也就不该再扣一次"分析次数"。
     这一点必须在界面上说清楚，否则用户会以为改个风格要花掉一次额度。 */
  function reLocalize(record, code) {
    var product = record.product || {};
    var market = TS.DATA.marketByCode(code);
    if (!market) return Promise.reject(new Error('没有这个市场：' + code));
    var cat = TS.DATA.catById(product.category);
    return localize(product, market, cat);
  }


  function str(v) {
    if (v === null || v === undefined) return '';
    return String(v).trim();
  }
  function arr(v) {
    if (!v) return [];
    if (!Array.isArray(v)) return [str(v)].filter(Boolean);
    return v
      .map(function (x) {
        return typeof x === 'string' ? x.trim() : x && (x.t || x.d) ? str(x.t || '') + (x.d ? '：' + str(x.d) : '') : '';
      })
      .filter(Boolean);
  }
  function pairs(v) {
    if (!Array.isArray(v)) return [];
    return v
      .map(function (x) {
        if (typeof x === 'string') return { t: x, d: '' };
        if (x && (x.t || x.title)) return { t: str(x.t || x.title), d: str(x.d || x.desc || x.description || '') };
        return null;
      })
      .filter(function (x) {
        return x && x.t;
      });
  }

  /* ---------- 总编排 ---------- */
  /* record.result.ai 结构：
   * { model, startedAt, finishedAt, total, done, failed,
   *   image:{status,data,err}, markets:{ DE:{read:{...}, l10n:{...}, err:'' } } }
   */
  function blankState(model, visionModel) {
    return {
      version: 'ai-v1',
      model: model || '',
      visionModel: visionModel || '',
      startedAt: new Date().toISOString(),
      finishedAt: '',
      total: 0,
      done: 0,
      failed: 0,
      image: { status: 'idle', data: null, err: '' },
      markets: {}
    };
  }

  /* onStep(key, status, payload)  key: 'image' | 'DE:read' | 'DE:l10n' | 'done'
     status: 'run' | 'ok' | 'fail' */
  function enrich(record, onStep) {
    var notify = typeof onStep === 'function' ? onStep : function () {};
    var product = record.product || {};
    var cat = TS.DATA ? TS.DATA.catById(product.category) : null;
    var markets = (record.targetMarkets || [])
      .map(function (c) {
        return TS.DATA.marketByCode(c);
      })
      .filter(Boolean);

    return ready().then(function (st) {
      var ai = blankState(st.text || '', st.vision || '');
      record.result = record.result || {};
      record.result.ai = ai;

      if (!st.ok) {
        ai.finishedAt = new Date().toISOString();
        notify('done', 'fail', { reason: '模型通道不可用：' + (st.err || '没有可用模型') });
        return ai;
      }

      var tasks = [];
      if ((product.imageIds || []).length) tasks.push('image');
      markets.forEach(function (m) {
        tasks.push(m.code + ':read');
        tasks.push(m.code + ':l10n');
      });
      ai.total = tasks.length;

      function mark(key, status, payload) {
        if (status === 'ok') ai.done++;
        else if (status === 'fail') {
          ai.failed++;
          ai.done++;
        }
        notify(key, status, payload || {});
      }

      var chain = Promise.resolve();

      /* 读图 */
      if ((product.imageIds || []).length) {
        chain = chain.then(function () {
          /* 先把状态置成 run，界面才能立刻显示“正在读图”，
             否则模型调用那十几秒里区块是空白的，用户以为卡住了 */
          ai.image = { status: 'run', data: null, err: '' };
          mark('image', 'run');
          return TS.store
            .imageForModel(product.imageIds[0])
            .then(function (url) {
              if (!url) throw new Error('图片读不到（可能已删除或签名地址失效）');
              return analyzeImage(url);
            })
            .then(function (r) {
              ai.image = { status: 'ok', data: r.data, err: '', model: r.model };
              mark('image', 'ok', r.data);
            })
            .catch(function (e) {
              ai.image = { status: 'fail', data: null, err: errText(e) };
              mark('image', 'fail', { err: ai.image.err });
            });
        });
      } else {
        ai.image = { status: 'skip', data: null, err: '没有上传图片，视觉识别未执行' };
      }

      /* 市场：每个市场 read 与 l10n 并行，市场之间串行（控制节奏，避免一次打满） */
      markets.forEach(function (m) {
        chain = chain.then(function () {
          ai.markets[m.code] = { read: null, l10n: null, err: '' };
          var rules = (record.result.markets || [])
            .filter(function (x) {
              return x.code === m.code;
            })[0];
          var titles = ((rules && rules.gates) || []).map(function (g) {
            return g.title;
          });

          mark(m.code + ':read', 'run');
          var pRead = marketRead(product, m, cat, titles)
            .then(function (r) {
              ai.markets[m.code].read = r.data;
              mark(m.code + ':read', 'ok', r.data);
            })
            .catch(function (e) {
              ai.markets[m.code].err = errText(e);
              mark(m.code + ':read', 'fail', { err: ai.markets[m.code].err });
            });

          mark(m.code + ':l10n', 'run');
          var pL10n = localize(product, m, cat)
            .then(function (r) {
              ai.markets[m.code].l10n = r.data;
              ai.markets[m.code].l10nRepaired = !!r.repaired;
              ai.markets[m.code].l10nWrong = !!r.stillWrong;
              /* 调性证据一并落库：报告上要显示"这一版是按哪一档写的、命中几个词"，
                 这些必须在生成当时就记下来，事后没法复原。 */
              ai.markets[m.code].toneId = r.toneId || '';
              ai.markets[m.code].toneHits = r.toneHits || 0;
              ai.markets[m.code].toneWords = r.toneWords || [];
              mark(m.code + ':l10n', 'ok', r.data);
            })
            .catch(function (e) {
              if (!ai.markets[m.code].err) ai.markets[m.code].err = errText(e);
              mark(m.code + ':l10n', 'fail', { err: errText(e) });
            });

          return Promise.all([pRead, pL10n]);
        });
      });

      return chain.then(function () {
        ai.finishedAt = new Date().toISOString();
        notify('done', 'ok', { done: ai.done, failed: ai.failed });
        return ai;
      });
    });
  }

  TS.ai = {
    ready: ready,
    enrich: enrich,
    analyzeImage: analyzeImage,
    prefill: prefill,
    ask: ask,
    reLocalize: reLocalize,
    complete: complete,
    scanStats: scanStats,
    errText: errText,
    toneOf: toneOf,
    toneHits: toneHits,
    modelInfo: function () {
      return {
        list: MODELS || [],
        vision: VISION_MODEL ? VISION_MODEL.id : null,
        text: TEXT_MODEL ? TEXT_MODEL.id : null
      };
    },
    /* 给测试用的原始提示词拼接（不改行为，只暴露给自检） */
    _system: SYSTEM,
    _askRules: ASK_RULES,
    _tonePrompt: tonePrompt,
    _parseJson: parseJson,
    _langIssue: l10nLangIssue,
    lastErrors: function () {
      return LAST_ERRORS.slice();
    }
  };
})(window.TS);

/* TradeScope AI — analysis engine (rules v1)
 *
 * 这一层不是 AI。它是可解释的规则引擎：法规库 + 品类×市场矩阵 + 打分公式。
 * 之所以把法规、评分、定价留在这一层而不是交给模型：
 * 这三件事必须确定、可复现——同一份输入每次得到同一个结果，每条结论都能追到一条规则。
 * 模型负责的是它真正擅长的三件事（读图、市场解读、母语文案），而不是替我们编一份像样的报告。
 * “编造一份看起来像 AI 输出的报告”比没有报告更坏。
 *
 * 规则引擎的好处是每个结论都能追到一条规则；坏处是它读不懂图片、也写不出母语文案。
 * 这两件事由 ai-v1 补齐，并在报告里单独成块、明确标注为推测。
 */
window.TS = window.TS || {};

(function (TS) {
  'use strict';

  var D = TS.DATA;
  var L = D.LEVEL;

  /* ---------- 关键词信号：从用户文字里读出来的品类风险 ---------- */
  var SIGNALS = [
    {
      key: 'kids',
      test: /儿童|宝宝|婴儿|幼儿|kids?|baby|child|toddler/i,
      label: '可能被判定为儿童向产品',
      level: L.TODO,
      risk: 'high',
      note: '儿童产品的合规等级完全不同（美国 CPSIA、欧盟 EN 71、日本 ST）。一旦被平台判定为儿童用品，而你没有 CPC / EN 71 报告，下架是必然结果。',
      action: '先确认目标年龄组：12 岁以下即进入儿童产品监管范围。'
    },
    {
      key: 'battery',
      test: /电池|充电|锂|battery|rechargeable|lithium/i,
      label: '含电池或充电结构',
      level: L.TODO,
      risk: 'high',
      note: '触发电池法规（德国 BattG、欧盟电池法）、运输限制（空运需 UN38.3）与部分市场的额外认证。',
      action: '确认电池类型（锂离子/锂金属/干电池）、容量与是否可拆卸，并索取 UN38.3 报告。'
    },
    {
      key: 'wireless',
      test: /无线|蓝牙|wifi|wi-fi|wireless|bluetooth|射频|RF/i,
      label: '含无线发射功能',
      level: L.TODO,
      risk: 'high',
      note: '无线功能需要单独认证：美国 FCC、欧盟 RED、日本技適、巴西 ANATEL。模块已认证不等于整机已认证。',
      action: '向工厂确认无线模块型号，并索取该模块已有的认证证书编号。'
    },
    {
      key: 'textile',
      test: /棉|涤纶|聚酯|羊毛|真丝|麻|cotton|polyester|wool|silk|linen/i,
      label: '纺织类材质',
      level: L.TODO,
      risk: 'mid',
      note: '纤维成分必须与实际一致，并按市场做成分标签；染料与整理剂需符合 REACH 等化学限制。',
      action: '确认各纤维百分比，并索取染料测试报告。'
    },
    {
      key: 'food',
      test: /餐|厨|杯|碗|壶|餐具|水杯|饭盒|food|tableware|cup|bottle|kitchen/i,
      label: '可能接触食品',
      level: L.TODO,
      risk: 'high',
      note: '食品接触材料是独立监管体系（欧盟 1935/2004、美国 FDA、日本食品衛生法、巴西 ANVISA），需要符合性声明与迁移测试。',
      action: '确认接触食物部分的材质，并索取食品级符合性声明。'
    },
    {
      key: 'skin',
      test: /膏|霜|精华|面膜|口红|洗发|沐浴|护肤|serum|cream|shampoo|skincare|cosmetic/i,
      label: '可能属于化妆品/个护',
      level: L.TODO,
      risk: 'high',
      note: '化妆品在现有六个市场全部是注册制，且宣称受严格限制；分类错误（化妆品 vs 医药部外品）会改变整条路径。',
      action: '先确定是普通化妆品还是功效型（医药部外品/OTC），再定注册路径。'
    },
    {
      key: 'electric',
      test: /电动|电器|电源|插头|电热|electric|power|plug|USB|voltage|电压/i,
      label: '涉电产品',
      level: L.INFER,
      risk: 'high',
      note: '涉电即触发电气安全法规（CE-LVD / PSE / INMETRO）与插头制式问题。',
      action: '确认额定电压与插头制式，确认是否随机附电源适配器。'
    }
  ];

  function detectSignals(text) {
    var hits = [];
    for (var i = 0; i < SIGNALS.length; i++) {
      var s = SIGNALS[i];
      if (s.test.test(text)) hits.push(s);
    }
    return hits;
  }

  function textOf(p) {
    return [p.name, p.description, p.material, p.subcategory]
      .filter(Boolean)
      .join(' ');
  }

  /* ---------- 合规条目汇总 ---------- */
  /* 报告落库时的规则库快照。三件事一起记：版本号、核验日、复审到期日。
     为什么非要落库：报告是会被翻出来复看的。三个月后法规改了，
     这份 PDF 里的结论还是三个月前的口径——不记版本，就没人说得清它过期没有。 */
  function rulesSnapshot() {
    var M = D.RULES_META;
    return {
      ver: M.ver,
      asof: M.asof,
      reviewBy: D.reviewDue(M.asof),
      count: M.ruleCount
    };
  }

  function complianceItems(record) {
    var markets = record.targetMarkets && record.targetMarkets.length ? record.targetMarkets : ['DE'];
    var cat = record.product.category || 'other';
    var items = [];
    var seen = {};

    markets.forEach(function (m, idx) {
      D.RULES.forEach(function (r) {
        if (r.market !== m && r.market !== '*') return;
        /* 跨市场规则只在第一个市场出一次，避免重复堆高风险条数 */
        if (r.market === '*' && idx > 0) return;
        if (r.cats.indexOf('*') < 0 && r.cats.indexOf(cat) < 0) return;
        var id = (r.market === '*' ? 'ALL' : m) + '_' + r.title;
        if (seen[id]) return;
        seen[id] = true;
        items.push({
          id: id,
          market: r.market === '*' ? '*' : m,
          title: r.title,
          cite: r.cite || '',
          detail: r.detail,
          action: r.action,
          risk: r.risk,
          level: r.level,
          /* 官方出处：从规则库原样带过来，不在这里重新拼。
             缺了就是缺了——界面会显示「未附官方链接」，不会拿一条像链接的字符串顶上。 */
          ref: r.ref || null,
          /* 生效时点与条目核验日：v2 只补了 5 条结构化日期，其余是 null。
             null 不是漏了，是「还没核实到」——界面会如实写成未结构化。 */
          eff: r.eff || null,
          asof: r.asof || '',
          resolved: false
        });
      });
    });

    /* 关键词触发的追加检查（不重复市场规则） */
    var signals = detectSignals(textOf(record.product));
    signals.forEach(function (s) {
      items.push({
        id: 'signal_' + s.key,
        market: '*',
        title: s.label,
        cite: '关键词触发',
        detail: s.note,
        action: s.action,
        risk: s.risk,
        level: s.level,
        resolved: false
      });
    });

    return { items: items, signals: signals };
  }

  function riskWeight(r) {
    return r === 'high' ? 3 : r === 'mid' ? 2 : 1;
  }

  /* ---------- 资料完整度 ---------- */
  function completeness(p) {
    var parts = [];
    /* key 是给界面用的：新建页把「名称 / 类别」摆在外面当必填，
       其余收进折叠区，所以折叠区的提示要能按 key 把自己那几项挑出来。 */
    function add(key, label, ok, weight, hint) {
      parts.push({ key: key, label: label, ok: !!ok, weight: weight, hint: hint });
    }
    add('name', '商品名称', p.name && p.name.trim().length >= 2, 4, '没有名称无法判断品类');
    add('category', '商品类别', !!p.category, 4, '类别决定整条合规路径');
    add('material', '材质', p.material && p.material.trim(), 4, '材质直接影响化学与标签法规');
    add('size', '尺寸', p.dimensions && (p.dimensions.l || p.dimensions.w || p.dimensions.h), 4, '尺寸影响物流与本地化文案');
    add('weight', '重量', p.weight && Number(p.weight.value) > 0, 4, '重量是运费与合规申报的必需项');
    add('cost', '采购成本', p.cost && Number(p.cost.value) > 0, 5, '没有成本无法做定价测算');
    add('desc', '商品描述', p.description && p.description.trim().length >= 20, 5, '描述太短，关键词与卖点都提取不出来');

    var got = 0;
    var max = 0;
    parts.forEach(function (x) {
      max += x.weight;
      if (x.ok) got += x.weight;
    });
    var score = (got / max) * 30;
    return {
      score: Math.round(score * 10) / 10,
      parts: parts,
      missing: parts.filter(function (x) {
        return !x.ok;
      })
    };
  }

  /* ---------- 本地化准备度 ---------- */
  function localizationReadiness(p) {
    var desc = (p.description || '').trim();
    var descScore = Math.min(8, (desc.length / 120) * 8);
    var nameScore = p.name ? Math.min(4, p.name.trim().length / 2) : 0;
    var kw = D.LOCALIZE && p.category ? true : false;
    var kwScore = kw ? 4 : 0;
    var imgScore = p.imageIds && p.imageIds.length ? 4 : 0;
    return {
      score: Math.round((descScore + nameScore + kwScore + imgScore) * 10) / 10,
      parts: [
        { label: '描述信息量（描述越具体，本地化骨架越可用）', score: Math.round(descScore * 10) / 10, max: 8, ok: descScore >= 5, hint: '描述太短，标题骨架里会有很多〔待填〕' },
        { label: '名称可读性', score: Math.round(nameScore * 10) / 10, max: 4, ok: nameScore >= 3 },
        { label: '品类词库覆盖', score: kwScore, max: 4, ok: kwScore > 0 },
        { label: '商品图片', score: imgScore, max: 4, ok: imgScore > 0, hint: imgScore ? '' : '没有图片，视觉与包装细节无法进入分析' }
      ]
    };
  }

  /* ---------- 市场匹配度 ---------- */
  function marketFit(record) {
    var cat = record.product.category || 'other';
    var row = D.FIT[cat] || D.FIT.other;
    var markets = record.targetMarkets && record.targetMarkets.length ? record.targetMarkets : ['DE'];
    var sum = 0;
    var per = [];
    markets.forEach(function (m) {
      var v = row[m] || 3;
      sum += v;
      per.push({ code: m, value: v });
    });
    var avg = sum / markets.length; /* 1–5 */
    return {
      score: Math.round((avg / 5) * 25 * 10) / 10,
      avg: Math.round(avg * 10) / 10,
      per: per
    };
  }

  /* ---------- 合规准备度 ---------- */
  function complianceReadiness(items) {
    var total = 0;
    var done = 0;
    items.forEach(function (it) {
      var w = riskWeight(it.risk);
      total += w;
      if (it.resolved) done += w;
    });
    var ratio = total ? done / total : 0;
    var high = items.filter(function (i) {
      return i.risk === 'high';
    }).length;
    return {
      score: Math.round(ratio * 25 * 10) / 10,
      resolvedCount: items.filter(function (i) {
        return i.resolved;
      }).length,
      totalCount: items.length,
      highCount: high
    };
  }

  function verdictOf(total) {
    if (total >= 85)
      return { key: 'go', label: '具备推进条件', desc: '资料与合规动作基本齐备，可以进入小批量试单。', color: 'fact' };
    if (total >= 70)
      return { key: 'test', label: '可小批量测试', desc: '主要障碍已识别，建议先用最小批量验证市场反馈。', color: 'fact' };
    if (total >= 50)
      return { key: 'hold', label: '需补齐再评估', desc: '关键信息或合规动作缺失，现在下单的风险高于收益。', color: 'infer' };
    return { key: 'stop', label: '不建议直接投入', desc: '基础信息缺口太大，任何结论都会是猜的。', color: 'todo' };
  }

  /* ---------- 评分总装 ---------- */
  function scoreOf(record) {
    var p = record.product;
    var comp = record.result && record.result.compliance ? record.result.compliance.items : [];
    var data = completeness(p);
    var loc = localizationReadiness(p);
    var fit = marketFit(record);
    var compReady = complianceReadiness(comp);
    var total =
      data.score + compReady.score + loc.score + fit.score;

    total = Math.round(total * 10) / 10;
    return {
      total: total,
      verdict: verdictOf(total),
      parts: [
        {
          key: 'data',
          label: '资料完整度',
          score: data.score,
          max: 30,
          note: data.missing.length ? '缺：' + data.missing.map(function (m) { return m.label; }).join('、') : '该填的都填了',
          detail: data.parts
        },
        {
          key: 'compliance',
          label: '合规准备度',
          score: compReady.score,
          max: 25,
          note: compReady.totalCount
            ? '已确认 ' + compReady.resolvedCount + ' / ' + compReady.totalCount + ' 项义务'
            : '尚未生成合规清单',
          extra: compReady
        },
        {
          key: 'localization',
          label: '本地化准备度',
          score: loc.score,
          max: 20,
          note: '描述与图片决定本地化骨架的可用度',
          detail: loc.parts
        },
        {
          key: 'fit',
          label: '品类×市场匹配',
          score: fit.score,
          max: 25,
          note: '按内置匹配矩阵推算，非实时市场数据',
          extra: fit
        }
      ]
    };
  }

  /* ---------- 标题骨架生成 ---------- */
  function titleDraft(record, marketCode) {
    var LZ = D.LOCALIZE[marketCode];
    if (!LZ) return { draft: '', pattern: '', filled: [] };
    var p = record.product;
    var m = D.marketByCode(marketCode);
    var dim = '';
    if (p.dimensions) {
      var d = p.dimensions;
      var unit = d.unit || (m && m.units.indexOf('英制') === 0 ? 'in' : 'cm');
      dim = [d.l, d.w, d.h].filter(Boolean).join(' × ') + ' ' + unit;
    }

    var slots = [];
    if (marketCode === 'DE') {
      slots = [
        { k: '品牌', v: p.brand || '' },
        { k: '产品类型', v: p.name || '' },
        { k: '材质', v: p.material || '' },
        { k: '尺寸', v: dim },
        { k: '核心功能', v: '' },
        { k: '颜色', v: p.color || '' }
      ];
    } else if (marketCode === 'US') {
      slots = [
        { k: '品牌', v: p.brand || '' },
        { k: '产品名', v: p.name || '' },
        { k: '核心利益', v: '' },
        { k: '尺寸/容量', v: dim },
        { k: '材质', v: p.material || '' },
        { k: '适配范围', v: '' }
      ];
    } else if (marketCode === 'BR') {
      slots = [
        { k: '品牌', v: p.brand || '' },
        { k: '产品名', v: p.name || '' },
        { k: '利益点', v: '' },
        { k: '尺寸', v: dim },
        { k: '材质', v: p.material || '' },
        { k: '电压/适配', v: '' }
      ];
    } else if (marketCode === 'KR') {
      /* 韩语标题的槽位顺序与 LOCALIZE.KR.pattern 一一对应。
         占位符本身也用韩语写——〔待填：제품명〕这种提示如果写成中文，
         用户会照抄进详情页，等于把中文留在了韩文标题里。 */
      slots = [
        { k: '브랜드', v: p.brand || '' },
        { k: '제품명', v: p.name || '' },
        { k: '특징', v: '' },
        { k: '크기', v: dim },
        { k: '소재', v: p.material || '' },
        { k: '색상', v: p.color || '' }
      ];
    } else if (marketCode === 'VN') {
      slots = [
        { k: 'Thương hiệu', v: p.brand || '' },
        { k: 'Tên sản phẩm', v: p.name || '' },
        { k: 'Đặc điểm', v: '' },
        { k: 'Kích thước', v: dim },
        { k: 'Chất liệu', v: p.material || '' }
      ];
    } else {
      slots = [
        { k: '商品名', v: p.name || '' },
        { k: '特征', v: '' },
        { k: '尺寸', v: dim },
        { k: '数量/容量', v: '' },
        { k: '素材', v: p.material || '' }
      ];
    }

    var draft = slots
      .map(function (s) {
        return s.v ? s.v : '〔待填：' + s.k + '〕';
      })
      .join(' ');
    return { draft: draft, pattern: LZ.pattern, slots: slots };
  }

  /* ---------- 待核实清单 ---------- */
  function nextSteps(record, items) {
    var steps = [];
    var high = items.filter(function (i) {
      return i.risk === 'high' && !i.resolved;
    });
    if (high.length) {
      steps.push({
        level: L.TODO,
        t: '先处理 ' + high.length + ' 项高风险的合规义务',
        d: '这些不是在“完善报告”，是决定能不能上架：' + high.slice(0, 4).map(function (i) { return i.title; }).join('、') + (high.length > 4 ? ' 等' : '') + '。'
      });
    }
    var p = record.product;
    if (!p.imageIds || !p.imageIds.length) {
      steps.push({ level: L.TODO, t: '补一张商品实拍图', d: '外观、包装、结构会改变合规判断（是否含小零件、是否儿童向），没有图这一项永远是未知。' });
    }
    if (!p.cost || !Number(p.cost.value)) {
      steps.push({ level: L.TODO, t: '补采购成本', d: '没有成本，定价测算与毛利判断都做不了，报告里这一段只能是空的。' });
    }
    steps.push({
      level: L.TODO,
      t: '在目标市场做一次商标检索',
      d: '这是本预检明确无法替你完成的动作。商品名与主视觉是否已被注册，只能以官方商标库结果为准。'
    });
    return steps;
  }

  /* ---------- 主入口 ---------- */
  function analyze(record) {
    var p = record.product;
    /* 只接受真实存在、且已经接进规则库的市场代码。
       两种都要挡：
         · 历史记录里拼错或已下线的代码 → 后面 D.marketByCode(code).zh 会抛错，整页白掉
         · soon 的规划市场（MX / CL）→ 它们没有规则、没有情报、没有 FIT 行，
           放进来就是一份空壳报告。宁可不生成，也不给一个看起来完整的假结论。 */
    var markets = (record.targetMarkets || []).filter(function (c) {
      var mk = D.marketByCode(c);
      return !!mk && !mk.soon;
    });

    /* 点名的市场全都还不能用（比如只点了墨西哥）——这里必须停下来。
       以前是静默退回 ['DE']，等于"你要墨西哥，我给你一份德国结论"：
       页面上一片完整的德国内容，用户很可能就这么拿去开会了。
       空白比错的东西安全，但最好的做法是说清楚为什么不能生成。 */
    var asked = (record.targetMarkets || []).filter(Boolean);
    if (asked.length && !markets.length) {
      var names = asked
        .map(function (c) {
          var mk = D.marketByCode(c);
          return mk ? mk.zh : String(c);
        })
        .join('、');
      record.targetMarkets = [];
      record.status = 'blocked';
      record.result = {
        engine: 'rules-v1',
        rules: rulesSnapshot(),
        generatedAt: new Date().toISOString(),
        blocked: {
          codes: asked.slice(),
          message:
            names +
            ' 还没有接入规则库（认证要求、税制口径、标签规则都还没核实），所以没有生成任何结论。' +
            '请改选已经支持的 ' +
            (D.usableMarkets ? D.usableMarkets().map(function (m) { return m.zh; }).join('、') : '首发市场') +
            '。'
        },
        recognition: { known: [], inferred: [], pending: [] },
        compliance: { items: [] },
        markets: []
      };
      return record;
    }

    if (!markets.length) markets = ['DE'];
    record.targetMarkets = markets;
    var comp = complianceItems(record);

    var recognition = {
      known: [],
      inferred: [],
      pending: []
    };

    function known(k, v) {
      if (v) recognition.known.push({ k: k, v: v });
    }
    known('商品名称', p.name);
    known('品类', D.catById(p.category).zh + ' / ' + D.catById(p.category).en);
    known('材质', p.material);
    known('品牌', p.brand);
    known('颜色', p.color);
    if (p.dimensions && (p.dimensions.l || p.dimensions.w || p.dimensions.h)) {
      known('尺寸', [p.dimensions.l, p.dimensions.w, p.dimensions.h].filter(Boolean).join(' × ') + ' ' + (p.dimensions.unit || 'cm'));
    }
    if (p.weight && p.weight.value) known('重量', p.weight.value + ' ' + (p.weight.unit || 'kg'));
    if (p.cost && p.cost.value) known('采购成本', p.cost.value + ' ' + (p.cost.currency || 'CNY'));
    /* 竞品链接：它是用户自己提供的输入，属于「已知」，但也仅此而已——
       我们只读了链接字符串，没有读页面。措辞上必须区分开。 */
    if (p.refLink) known('竞品链接（仅链接本身）', p.refLink);

    recognition.inferred.push({
      k: '使用场景',
      v: '按品类推断，该商品大概率属于「' + D.catById(p.category).zh + '」的典型购买场景。这是推理，不是观察到的事实。'
    });
    if (p.description && p.description.length > 20) {
      recognition.inferred.push({
        k: '卖点方向',
        v: '描述里出现了可被转化成卖点的信息，但“哪个卖点真能打动目标市场”必须由市场验证，不能由规则断定。'
      });
    }

    recognition.pending.push({
      k: '商品外观与结构',
      v: '规则层不判断图片内容。是否含小零件、是否有锐边、包装形态如何，只能来自模型层的读图结果或你自己的确认；两者都没有时，它就是未知。'
    });
    recognition.pending.push({
      k: '品类归属是否成立',
      v: '同一件商品，被判定为“家居用品”还是“儿童玩具”，合规要求差一个数量级。这一条必须由你确认。'
    });
    if (!p.material) {
      recognition.pending.push({ k: '材质真实性', v: '你没有填材质。供应商口述不等于检测报告。' });
    }

    var compSignals = comp.signals;

    var marketReports = markets.map(function (code) {
      var m = D.marketByCode(code);
      var intel = D.INTEL[code];
      var gates = comp.items.filter(function (i) {
        return i.market === code && i.risk === 'high';
      });
      var fitVal = (D.FIT[p.category] || D.FIT.other)[code] || 3;
      return {
        code: code,
        name: m.zh,
        nameEn: m.en,
        tagline: m.tagline,
        fit: fitVal,
        scenes: intel.scenes,
        demand: intel.demand,
        competition: intel.competition,
        gates: gates.map(function (g) {
          return { title: g.title, cite: g.cite, level: g.level };
        }),
        improvements: intel.improvements,
        localization: (function () {
          var lz = D.LOCALIZE[code];
          var draft = titleDraft(record, code);
          /* 调性只在用户选过的时候才有值。旧记录（v2 之前）没有 tone 字段，
             这里给 null，界面就显示「未指定调性」，而不是替他默认一个。 */
          var bt = p.tone ? D.toneById(p.tone) : null;
          var lgc = m.lang === 'pt-BR' ? 'pt' : m.lang;
          return {
            langZh: m.langZh,
            tone: lz.tone, /* 这个市场的母语语气（客观/热情/克制），与品牌调性不是一回事 */
            brandTone: bt
              ? {
                  id: bt.id,
                  zh: bt.zh,
                  en: bt.en,
                  oneLine: bt.oneLine,
                  guide: bt.guide,
                  order: bt.titleOrder,
                  words: (bt.lex[lgc] || []).slice()
                }
              : null,
            pattern: lz.pattern,
            example: lz.example,
            draft: draft.draft,
            keywords: lz.keywordSeeds[p.category] || lz.keywordSeeds.other,
            bullets: lz.bullets,
            pitfalls: lz.pitfalls
          };
        })()
      };
    });

    record.result = {
      engine: 'rules-v1',
      rules: rulesSnapshot(),
      generatedAt: new Date().toISOString(),
      recognition: recognition,
      signals: compSignals.map(function (s) {
        return { label: s.label, note: s.note, action: s.action, risk: s.risk };
      }),
      compliance: { items: comp.items },
      markets: marketReports
    };

    record.result.score = scoreOf(record);
    record.result.nextSteps = nextSteps(record, comp.items);
    record.status = 'analyzed';
    return record;
  }

  /* ---------- 定价测算：只做算术，不给市场报价 ---------- */
  function pricing(record, input) {
    var rawCost = record.product.cost && record.product.cost.value;
    var cost = Number(rawCost);
    /* 成本是这条公式唯一的真实输入。它缺失或不是数字时，算出来的价格
       会小得离谱（等于把头程当成本），比不给结果更误导。 */
    if (rawCost === '' || rawCost === undefined || rawCost === null || !isFinite(cost) || cost <= 0) {
      return {
        ok: false,
        noCost: true,
        message: '商品信息里没有有效的采购成本（要填数字，不含币种符号）。没有它，这条公式右边只剩头程，算出来的价格没有意义。'
      };
    }
    var freight = Number(input.freight) || 0;
    var commission = Number(input.commission) / 100 || 0;
    var tax = Number(input.tax) / 100 || 0;
    var returns = Number(input.returns) / 100 || 0;
    var margin = Number(input.margin) / 100 || 0;

    var landed = cost + freight;
    var denom = 1 - commission - tax - returns - margin;
    if (denom <= 0.05) {
      return {
        ok: false,
        message: '佣金、税费、退货损耗与目标毛利加起来已经接近或超过 100%，这个价格在任何市场都不成立。先砍掉其中一项。'
      };
    }
    var price = landed / denom;
    return {
      ok: true,
      landed: Math.round(landed * 100) / 100,
      price: Math.round(price * 100) / 100,
      breakdown: [
        { k: '到岸成本（采购 + 头程）', v: landed },
        { k: '平台佣金', v: Math.round(price * commission * 100) / 100 },
        { k: '税费', v: Math.round(price * tax * 100) / 100 },
        { k: '退货损耗预留', v: Math.round(price * returns * 100) / 100 },
        { k: '目标毛利', v: Math.round(price * margin * 100) / 100 }
      ],
      formula: '零售价 = 到岸成本 ÷ (1 − 佣金率 − 税率 − 退货率 − 目标毛利率)'
    };
  }

  TS.engine = {
    analyze: analyze,
    /* 界面上的「资料完整度 x/7」直接用它算，不另写一套——
       两套算法必然对不上，用户会看到「都填了却显示 6/7」。 */
    completeness: completeness,
    rescore: function (record) {
      record.result.score = scoreOf(record);
      return record.result.score;
    },
    pricing: pricing,
    detectSignals: detectSignals
  };
})(window.TS);

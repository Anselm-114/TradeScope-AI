/* TradeScope AI — knowledge base
 * 所有规则条目都带 level：fact 已核实（可核查的法规/制度名称） | infer 推测（推理与经验判断） | todo 待核实（必须由用户或第三方数据确认）
 * 本文件不存放任何未经核实的市场数字。
 */
window.TS = window.TS || {};

(function (TS) {
  'use strict';

  var LEVEL = { FACT: 'fact', INFER: 'infer', TODO: 'todo' };

  var EVIDENCE = {
    fact: { label: '已核实', hint: '来自你填写的内容，或可核查的法规/制度名称' },
    infer: { label: '推测', hint: '由规则与经验推导，未用实时数据验证' },
    todo: { label: '待核实', hint: '必须核对官方原文、平台后台或第三方数据后才能采信' }
  };

  var CATEGORIES = [
    { id: 'electronics', zh: '消费电子', en: 'Consumer Electronics', riskHint: '电气安全 + 无线合规，认证是最硬的门槛' },
    { id: 'apparel', zh: '服装纺织', en: 'Apparel & Textiles', riskHint: '纤维成分与标签法规严，化学物质限制多' },
    { id: 'home', zh: '家居家具', en: 'Home & Furniture', riskHint: '大件物流 + 阻燃/化学释放 + 包装责任' },
    { id: 'beauty', zh: '美妆个护', en: 'Beauty & Personal Care', riskHint: '注册制品类，宣称合规比配方更容易翻车' },
    { id: 'foodcontact', zh: '食品接触器具', en: 'Food Contact Articles', riskHint: '材质迁移限量，需符合性声明' },
    { id: 'toys', zh: '玩具婴童', en: 'Toys & Juvenile', riskHint: '全链条最严，年龄分级与化学测试缺一不可' },
    { id: 'outdoor', zh: '户外运动', en: 'Outdoor & Sports', riskHint: '承重/防护宣称要有测试支撑' },
    { id: 'autoparts', zh: '汽摩配件', en: 'Auto & Moto Parts', riskHint: '法规认证 + 车型适配数据，退货率高' },
    { id: 'stationery', zh: '文具办公', en: 'Stationery & Office', riskHint: '儿童向产品会拉高到玩具级要求' },
    { id: 'pet', zh: '宠物用品', en: 'Pet Supplies', riskHint: '接触类与非接触类要求差别大' },
    { id: 'other', zh: '其他品类', en: 'Other', riskHint: '需先做品类归属判断，再定合规路径' }
  ];

  var MARKETS = [
    {
      code: 'DE',
      zh: '德国',
      en: 'Germany',
      region: '欧洲 / EU',
      lang: 'de',
      langZh: '德语',
      currency: 'EUR',
      currencySym: '€',
      units: '公制（cm / kg / ℃）',
      channels: 'Amazon.de、OTTO、Kaufland、自建站',
      tagline: '规则最硬、也最奖励“老实做产品”的市场'
    },
    {
      code: 'US',
      zh: '美国',
      en: 'United States',
      region: '北美',
      lang: 'en',
      langZh: '英语（美式）',
      currency: 'USD',
      currencySym: '$',
      units: '英制 + 公制并列（in / lb / ℉）',
      channels: 'Amazon.com、Walmart、eBay、Shopify、TikTok Shop',
      tagline: '渠道最分散、退货最宽松、诉讼最活跃'
    },
    {
      code: 'BR',
      zh: '巴西',
      en: 'Brazil',
      region: '拉美',
      lang: 'pt-BR',
      langZh: '巴西葡萄牙语',
      currency: 'BRL',
      currencySym: 'R$',
      units: '公制（cm / kg）',
      channels: 'Mercado Livre、Shopee、Amazon.com.br',
      tagline: '分期付款决定转化，税与认证决定能不能上架'
    },
    {
      code: 'JP',
      zh: '日本',
      en: 'Japan',
      region: '东亚',
      lang: 'ja',
      langZh: '日语',
      currency: 'JPY',
      currencySym: '¥',
      units: '公制（cm / mm / g）',
      channels: 'Amazon.co.jp、楽天、Yahoo!ショッピング',
      tagline: '对细节与“安心感”的容忍度最低，复购最稳'
    },
    {
      code: 'KR',
      zh: '韩国',
      en: 'South Korea',
      region: '东亚',
      lang: 'ko',
      langZh: '韩语',
      currency: 'KRW',
      currencySym: '₩',
      units: '公制（cm / kg）',
      channels: 'Coupang、Naver Smart Store、11st、Gmarket',
      tagline: '平台高度集中，KC 认证与本地责任人是上架前提'
    },
    {
      code: 'VN',
      zh: '越南',
      en: 'Vietnam',
      region: '东南亚',
      lang: 'vi',
      langZh: '越南语',
      currency: 'VND',
      currencySym: '₫',
      units: '公制（cm / kg）',
      channels: 'Shopee、Lazada、TikTok Shop、Tiki',
      tagline: '增速快、价格敏感，CR 标志与越南语标签是硬门槛'
    },

    /* ---------- 规划中（不可选） ----------
     * 为什么先摆出来而不是等做完再上：拉美是这个产品路线图里真实的一段
     * （跨境卖家的下一个增量市场），用户有权知道「下一站是这里」。
     *
     * 但它们**不能被选中**，因为这边一条本地规则都没写：
     * 没有 NOM 认证的判断、没有 IVA 与清关口径、没有 FIT 矩阵行。
     * 让用户选一个空市场，等于用一份空壳报告骗他。所以：
     *   soon: true → 卡片置灰、不可点、引擎与路由都不接受
     * 也**不写上线日期**。没排期就写「规划中」，不编一个 2027 Q1 出来。
     */
    {
      code: 'MX',
      zh: '墨西哥',
      en: 'Mexico',
      region: '拉美 / LatAm',
      lang: 'es',
      langZh: '西班牙语（墨西哥）',
      currency: 'MXN',
      currencySym: 'MX$',
      units: '公制（cm / kg）',
      channels: 'Mercado Libre、Amazon.com.mx、Liverpool',
      tagline: 'NOM 认证与进口商登记是硬门槛，规则库尚未接入',
      soon: true
    },
    {
      code: 'CL',
      zh: '智利',
      en: 'Chile',
      region: '拉美 / LatAm',
      lang: 'es',
      langZh: '西班牙语（智利）',
      currency: 'CLP',
      currencySym: 'CLP$',
      units: '公制（cm / kg）',
      channels: 'Mercado Libre、Falabella、Paris.cl',
      tagline: '单一窗口与能效标签为主，规则库尚未接入',
      soon: true
    }
  ];

  /* ---------- 合规规则库 ----------
   * risk: high = 缺失即可能被下架/扣货/索赔；mid = 影响清关或渠道准入；low = 主要影响体验
   */
  var RULES = [
    /* ============ 德国 / 欧盟 ============ */
    {
      market: 'DE', cats: ['*'], risk: 'high', level: LEVEL.FACT,
      title: 'EU 通用产品安全条例 GPSR',
      cite: 'Regulation (EU) 2023/988，2024-12-13 起适用',
      eff: { from: '2024-12-13', kind: 'apply', note: '条例自该日起适用（第 51 条）；此前投放市场的产品另有过渡安排。' },
      detail: '在欧盟销售消费品须具备可追溯信息、风险评估、必要警示语，并指定欧盟境内的责任人（Responsible Person）。线上销售须在商品页面展示该责任人的名称与联系方式。',
      action: '在欧盟设立刻意代表或委托服务商担任责任人；把名称、地址、邮箱写进包装与详情页。'
    },
    {
      market: 'DE', cats: ['*'], risk: 'high', level: LEVEL.FACT,
      title: '德国包装法 VerpackG（LUCID 注册）',
      cite: 'VerpackG；LUCID 包装登记',
      detail: '把带包装的商品首次投放德国市场，须在 LUCID 登记并签订系统参与合同（dual system），按包装材质与重量申报。未注册会被平台直接下架。',
      action: '注册 LUCID 取得登记号 → 与一家 dual system 签约 → 在平台后台上传 LUCID 号。'
    },
    {
      market: 'DE', cats: ['electronics', 'toys', 'home', 'outdoor'], risk: 'high', level: LEVEL.FACT,
      title: '电气与电子设备法 ElektroG（WEEE）',
      cite: 'ElektroG / WEEE 2012/19/EU',
      detail: '电子电气设备须在 stiftung ear 登记，标注打叉垃圾桶标识，并承担回收责任。含电池产品另有电池法（BattG）义务。',
      action: '确认产品是否落入 ElektroG 品类 → 完成 ear 登记 → 包装与说明书加标识。'
    },
    {
      market: 'DE', cats: ['electronics', 'toys', 'outdoor'], risk: 'high', level: LEVEL.FACT,
      title: 'CE 标识（LVD / EMC / RED）',
      cite: 'LVD 2014/35/EU、EMC 2014/30/EU、RED 2014/53/EU',
      detail: '接入市电或带无线功能的产品须做对应指令的符合性评定，出具 EU 符合性声明（DoC）并加贴 CE。无无线功能不等于免检，EMC 仍适用。',
      action: '确认适用指令 → 委托实验室测试 → 出具 DoC → 说明书与包装加 CE。'
    },
    {
      market: 'DE', cats: ['electronics'], risk: 'high', level: LEVEL.FACT,
      title: 'RoHS 有害物质限制',
      cite: 'RoHS 2011/65/EU',
      detail: '限制铅、汞、镉、六价铬、多溴联苯等物质含量，需有供应链声明或检测报告支撑。',
      action: '向工厂索取 RoHS 检测报告与物料声明，确认有效期与型号一致。'
    },
    {
      market: 'DE', cats: ['apparel', 'toys', 'beauty', 'stationery'], risk: 'high', level: LEVEL.FACT,
      title: 'REACH 化学物质限制',
      cite: 'REACH (EC) 1907/2006 附录 XVII',
      detail: '纺织品、玩具、文具等须符合偶氮染料、邻苯二甲酸盐、镍释放等限制；高关注物质（SVHC）超限须通报。',
      action: '要求工厂提供 REACH 测试报告；对染料与涂层单独确认。'
    },
    {
      market: 'DE', cats: ['apparel'], risk: 'mid', level: LEVEL.FACT,
      title: '纺织品纤维标签',
      cite: 'Regulation (EU) No 1007/2011',
      detail: '纤维成分须按含量降序标注，仅允许法规列明的纤维名称；德语标签为德国市场常规要求。',
      action: '核对成分比例 → 按法规名称做德语洗水标 → 与实物一致。'
    },
    {
      market: 'DE', cats: ['toys'], risk: 'high', level: LEVEL.FACT,
      title: '玩具安全指令 + EN 71',
      cite: '2009/48/EC；EN 71 系列；EN 62115（电动玩具）',
      detail: '玩具须做机械物理、燃烧、迁移元素等测试，加贴 CE 并标注年龄警告。电动玩具另需电安全测试。',
      action: '确定适用年龄组 → 出 EN 71 全项报告 → 加 CE 与年龄标识。'
    },
    {
      market: 'DE', cats: ['beauty'], risk: 'high', level: LEVEL.FACT,
      title: '欧盟化妆品法规 + CPNP 通报',
      cite: 'Regulation (EC) 1223/2009',
      detail: '须指定欧盟境内责任人，产品在 CPNP 系统通报后才能上市；需有 PIF（产品信息文件）与安全评估报告。',
      action: '确认配方合规 → 指定责任人 → CPNP 通报 → 保留 PIF 备查。'
    },
    {
      market: 'DE', cats: ['foodcontact'], risk: 'high', level: LEVEL.FACT,
      title: '食品接触材料法规',
      cite: '(EC) 1935/2004；(EU) 10/2011（塑料）',
      detail: '须提供符合性声明（DoC），并按材质做迁移测试。陶瓷、玻璃、不锈钢、竹木各有适用规则。',
      action: '确认材质 → 做迁移测试 → 出具 DoC 交客户/平台备查。'
    },
    {
      market: 'DE', cats: ['home'], risk: 'mid', level: LEVEL.INFER,
      title: '家具化学释放与阻燃要求',
      detail: '欧盟层面对家具阻燃无统一强制标准，但部分成员国（如英国）有家具阻燃规定；甲醛、VOC 释放常被平台或大客户以自有标准要求。',
      action: '确认目的国是否有成员国级阻燃要求 → 索取甲醛/VOC 报告。'
    },
    {
      market: 'DE', cats: ['autoparts'], risk: 'mid', level: LEVEL.FACT,
      title: '汽配 ECE 认证与适配责任',
      cite: 'UNECE 法规（按部件类别）',
      detail: '灯具、后视镜、制动等安全相关部件需对应 ECE 认证并带 E 标志；非安全件主要是适配数据准确性责任。',
      action: '确认部件是否属 ECE 强制范围 → 索取证书 → 建立车型适配表。'
    },

    /* ============ 美国 ============ */
    {
      market: 'US', cats: ['*'], risk: 'mid', level: LEVEL.FACT,
      title: '加州 65 号提案（Prop 65）',
      cite: 'California Proposition 65',
      eff: { from: '1986-11', p: 'month', kind: 'pass', note: '1986 年 11 月公投通过（OEHHA 原文：enacted as a ballot initiative in November 1986）；警示义务随后分阶段生效。' },
      detail: '在加州销售的产品若含清单内化学物质且超过安全港水平，须给出警告标识。缺失警告是当地律所批量索赔的常见切入点。',
      action: '评估是否含清单物质 → 必要时加加州警告标签 → 保留评估记录。'
    },
    {
      market: 'US', cats: ['*'], risk: 'mid', level: LEVEL.FACT,
      title: '进口商记录与 HTS 归类',
      cite: '19 CFR；HTSUS',
      detail: '美国进口需有 Importer of Record（IOR）与 Bond，按 HTS 编码申报并缴税。归类错误会导致补税、罚款或查验滞留。',
      action: '确定 HTS 编码 → 落实 IOR 与 Bond → 与货代确认申报口径。'
    },
    {
      market: 'US', cats: ['*'], risk: 'mid', level: LEVEL.FACT,
      title: '州级包装延伸生产者责任（EPR）',
      cite: '加州 SB 54、俄勒冈、科罗拉多、缅因等州法',
      detail: '多个州已立法要求包装生产者加入 PRO 并付费，各州时间表与门槛不同，且仍在陆续生效。',
      action: '按销量最大的州逐一核对是否已触发注册义务；以各州官方页面为准。'
    },
    {
      market: 'US', cats: ['electronics', 'toys', 'outdoor'], risk: 'high', level: LEVEL.FACT,
      title: 'FCC 电磁兼容与无线认证',
      cite: 'FCC Part 15 / Part 18',
      detail: '含数字电路或无线发射的产品须做 FCC 认证（无线为 Certification，普通数字设备为 SDoC 或 Verification，视产品而定）。',
      action: '确认产品类别 → 委托 FCC 认可实验室 → 出具报告与标识。'
    },
    {
      market: 'US', cats: ['toys'], risk: 'high', level: LEVEL.FACT,
      title: 'CPSIA 与 ASTM F963',
      cite: 'CPSIA；16 CFR 1250（ASTM F963 强制化）',
      detail: '儿童产品须做第三方测试（CPC 证书）、追踪标签，铅与邻苯二甲酸盐限量严格；12 岁以下产品全部适用。',
      action: '判定是否“儿童产品” → 出 CPC → 加追踪标签（批次/产地/日期）。'
    },
    {
      market: 'US', cats: ['beauty'], risk: 'high', level: LEVEL.FACT,
      title: 'FDA 化妆品监管（MoCRA）',
      cite: 'MoCRA（2022 化妆品监管现代化法案）',
      detail: '须做设施注册与产品列名（listing），保留不良反应记录与安全实证；色素需用 FDA 许可色号。',
      action: '完成设施注册与产品列名 → 核对色号 → 建立不良反应记录流程。'
    },
    {
      market: 'US', cats: ['foodcontact'], risk: 'high', level: LEVEL.FACT,
      title: 'FDA 食品接触材料合规',
      cite: '21 CFR 174–190；FCN 制度',
      detail: '食品接触物质须为许可物质或已获 FCN，供应商需提供合规声明；否则不得上市。',
      action: '索取树脂/涂层合规声明 → 确认是否在许可清单内。'
    },
    {
      market: 'US', cats: ['apparel'], risk: 'mid', level: LEVEL.FACT,
      title: '纺织纤维标签与易燃性',
      cite: '16 CFR Part 303；16 CFR 1610',
      detail: '须标注纤维成分、产地、护理方式；服装面料须符合可燃性标准（一般服装为 Class 1）。',
      action: '核对成分与洗标 → 索取面料可燃性测试。'
    },
    {
      market: 'US', cats: ['electronics'], risk: 'mid', level: LEVEL.INFER,
      title: 'UL / ETL 与渠道准入',
      detail: 'UL 认证在联邦层面非强制，但大型渠道、保险与平台常作为准入条件；带电源适配器的产品尤其如此。',
      action: '确认目标渠道是否要求 NRTL 认证；如需，预留认证周期与费用。'
    },
    {
      market: 'US', cats: ['home'], risk: 'mid', level: LEVEL.FACT,
      title: '家具阻燃（加州 TB 117-2013）',
      cite: 'California TB 117-2013',
      detail: '软体家具填充材料须符合加州阻燃要求并标注；部分州跟进采用。',
      action: '确认是否为软体家具 → 索取 TB 117 报告 → 加标签。'
    },

    /* ============ 巴西 ============ */
    {
      market: 'BR', cats: ['*'], risk: 'high', level: LEVEL.FACT,
      title: '税制结构与 2026 税改过渡',
      cite: 'II / IPI / ICMS / PIS / COFINS；CBS 与 IBS 过渡安排',
      detail: '巴西税负层级多、州际 ICMS 规则复杂，2026 年起进入 CBS/IBS 过渡期，申报口径会连续变化。清关与定价必须按实际税负测算。',
      action: '让本地会计或报关行给出该 HS 编码的完整税负测算，不要用邻国经验估。'
    },
    {
      market: 'BR', cats: ['*'], risk: 'mid', level: LEVEL.FACT,
      title: '进口许可与 Anuência 前置同意',
      cite: 'Radar Siscomex；ANATEL / INMETRO / ANVISA 附随同意',
      detail: '部分品类在清关前需主管机构出具同意（anuência），没有前置同意会直接卡在海关。',
      action: '确认品类是否需 anuência → 提前向对应机构申请 → 交给报关行。'
    },
    {
      market: 'BR', cats: ['electronics'], risk: 'high', level: LEVEL.FACT,
      title: 'ANATEL  homologation（无线/电信）',
      cite: 'ANATEL Resolução（按产品类别）',
      detail: '任何带无线发射或连接电信网络的产品，须由巴西本地认证机构完成 homologation 并取得证书，否则禁止销售。',
      action: '委托巴西本地认证机构 → 完成测试与发证 → 加 ANATEL 标识。'
    },
    {
      market: 'BR', cats: ['electronics', 'home', 'toys', 'outdoor'], risk: 'high', level: LEVEL.FACT,
      title: 'INMETRO 强制性认证',
      cite: 'INMETRO Portaria（按品类）',
      detail: '玩具、部分电器、插头插座、电线等属强制认证范围，须有 INMETRO 注册号并在产品与包装上标注。',
      action: '确认品类是否在强制清单 → 走本地认证流程 → 包装加注册号。'
    },
    {
      market: 'BR', cats: ['beauty', 'foodcontact'], risk: 'high', level: LEVEL.FACT,
      title: 'ANVISA 注册/通报',
      cite: 'ANVISA RDC 系列（化妆品、食品接触）',
      detail: '化妆品、个人护理与食品接触材料归 ANVISA 管，需由巴西本地持证企业（进口商/注册持有人）完成注册或通报。',
      action: '找有 ANVISA 资质的本地进口商合作，确认由谁做持有人。'
    },
    {
      market: 'BR', cats: ['electronics', 'home', 'outdoor'], risk: 'high', level: LEVEL.INFER,
      title: '电压双制式 127V / 220V',
      detail: '巴西各州市电电压不统一（127V 与 220V 并存），插头为 N 型。未标注或不支持双电压是退货与差评的高频原因。',
      action: '明确写出电压范围（如 127/220V 自适应）与插头类型；包装正面标注。'
    },
    {
      market: 'BR', cats: ['apparel'], risk: 'mid', level: LEVEL.FACT,
      title: '纺织标签（INMETRO）',
      detail: '须标注纤维成分、产地、护理方式与 CNPJ（进口商信息）；葡语标注。',
      action: '确认 CNPJ 由谁提供 → 做葡语洗标。'
    },
    {
      market: 'BR', cats: ['*'], risk: 'mid', level: LEVEL.FACT,
      title: 'LGPD 个人数据保护',
      cite: 'Lei 13.709/2018（LGPD）',
      detail: '收集巴西消费者个人信息（下单、客服、营销）须有合法基础与隐私告知，跨境传输有额外要求。',
      action: '准备葡语隐私政策 → 明确数据存储与跨境传输路径。'
    },

    /* ============ 日本 ============ */
    {
      market: 'JP', cats: ['electronics'], risk: 'high', level: LEVEL.FACT,
      title: '電気用品安全法（PSE）',
      cite: '電気用品安全法（DENAN）',
      detail: '电气用品分“特定電気用品”（菱形 PSE，需第三方认证）与“特定電気用品以外”（圆形 PSE，自我声明）。分类错误等于无证销售。',
      action: '先判定菱形/圆形 → 菱形需日本登记检查机构认证 → 加 PSE 标识与事业者名。'
    },
    {
      market: 'JP', cats: ['electronics'], risk: 'high', level: LEVEL.FACT,
      title: '技適マーク（電波法）',
      cite: '電波法；総務省技術基準適合証明',
      detail: '带无线功能（Wi-Fi、蓝牙、RF）的产品须取得技適认证并标注技適マーク，否则属违法使用电波。',
      action: '确认无线模块是否已有技適 → 无则送日本认证机构。'
    },
    {
      market: 'JP', cats: ['apparel', 'home', 'stationery'], risk: 'mid', level: LEVEL.FACT,
      title: '家庭用品品質表示法',
      cite: '家庭用品品質表示法',
      detail: '纤维制品、部分日用品须按法定项目做日语品质标识（成分、尺寸、护理、制造者名）。',
      action: '确认品类是否在法定清单 → 按法定格式做日语标识。'
    },
    {
      market: 'JP', cats: ['foodcontact', 'toys'], risk: 'high', level: LEVEL.FACT,
      title: '食品衛生法（器具与容器包装）',
      cite: '食品衛生法；食品衛生法施行規則',
      detail: '接触食品的器具、容器须符合材质规格，部分材质需做迁移测试；婴幼儿接触类玩具也受此约束。',
      action: '确认材质规格 → 做迁移测试 → 保留记录。'
    },
    {
      market: 'JP', cats: ['beauty'], risk: 'high', level: LEVEL.FACT,
      title: '薬機法（化妆品 / 医药部外品）',
      cite: '医薬品医療機器等法',
      detail: '化妆品与医药部外品分类、宣称范围、制造销售业许可（製造販売業）均由薬機法约束。跨境直邮做化妆品，若无日本国内制造销售业者，合规路径需要专门设计。',
      action: '先定分类（化妆品 vs 医药部外品）→ 确认由谁持有製造販売業许可 → 再定宣称文案。'
    },
    {
      market: 'JP', cats: ['*'], risk: 'high', level: LEVEL.FACT,
      title: '景品表示法（宣称合规）',
      cite: '景品表示法（不当表示）',
      detail: '“最好”“第一”“效果显著”等宣称若无客观依据即属不当表示；优良好感（優良誤認）与有利誤認是主要风险点。',
      action: '逐条检查标题与卖点中的效果/排名/对比表述，删掉无法出示依据的部分。'
    },
    {
      market: 'JP', cats: ['toys'], risk: 'high', level: LEVEL.FACT,
      title: 'ST 标志（玩具安全）',
      cite: 'ST 基準（玩具安全基準）；食品衛生法',
      detail: 'ST 标志为日本玩具协会的自愿性认证，但主流渠道与消费者强烈期待；婴幼儿玩具另受食品衛生法约束。',
      action: '做 ST 测试（机械物理/化学）→ 加 ST 标志 → 标注适用年龄。'
    },
    {
      market: 'JP', cats: ['*'], risk: 'mid', level: LEVEL.FACT,
      title: '容器包装リサイクル法',
      cite: '容器包装に係る分別収集及び再商品化の促進等に関する法律',
      detail: '使用容器包装的事业者须承担再商品化费用，小额事业者有减免制度。',
      action: '估算包装材质与用量 → 判断是否属小额减免对象。'
    },
    {
      market: 'JP', cats: ['home', 'outdoor'], risk: 'mid', level: LEVEL.FACT,
      title: '消費生活用製品安全法（PSC）',
      cite: '消費生活用製品安全法',
      detail: '特定制品（如部分压力锅、打火机、婴儿床等）须符合技术基准并加 PSC 标识。',
      action: '确认是否落入特定制品清单 → 符合技术基准 → 加标识。'
    },

    /* ============ 韩国 ============ */
    {
      market: 'KR', cats: ['electronics', 'home', 'toys', 'outdoor', 'other'], risk: 'high', level: LEVEL.FACT,
      title: 'KC 安全认证（电气用品与生活用品）',
      cite: '전기용품 및 생활용품 안전관리법（电气用品与生活用品安全管理法），主管 KATS',
      detail: '受管产品按风险分三档：安全认证（测试＋工厂审查）、安全确认（仅测试）、供应商符合性确认（自测自存）。220V 交流供电的产品基本都进范围；交流 30V 或直流 42V 以下多数可豁免，但不是自动豁免，要按品目表核。境外制造商不能自己申请，必须由韩国进口商或授权代表持证。CB 报告可用（IEC 标准、同一工厂、按韩国 220V/60Hz），CE 报告不能替代。',
      action: '按现行品目表确认落哪一档 → 指定韩国持证主体 → 送样到 KATS 指定机构（KTL、KTC、KTR 等）→ 取得认证号 → 本体永久加贴 KC 标志与认证号。'
    },
    {
      market: 'KR', cats: ['*'], risk: 'high', level: LEVEL.FACT,
      title: '包装回收责任（EPR）',
      cite: '자원의 재활용 촉진에 관한 법률（资源回收促进法），执行机构 韩国环境公团 K-eco',
      detail: '包装受管的有四类：纸包、金属罐、玻璃瓶、合成树脂。有豁免门槛：制造商上年营收低于 10 亿韩元、进口商低于 3 亿韩元，或制造量不足 4 吨、进口量不足 1 吨，可免。流程是逐年申报：1 月底交回收计划，次年 4 月中交销售与进口实绩，4 月底交回收报告，7 月底收到分摊金通知、8 月底前缴。韩国有自己的体系，德国的 LUCID 号在这里无效。',
      action: '先算自己是否过豁免线 → 在 K-eco 系统提交回收计划 → 按材质与重量报实绩 → 保留缴纳凭证，平台审核会要。'
    },
    {
      market: 'KR', cats: ['toys', 'stationery', 'apparel'], risk: 'high', level: LEVEL.FACT,
      title: '儿童产品安全特别法',
      cite: '어린이제품 안전 특별법（儿童产品安全特别法），适用 13 岁以下',
      detail: '同样分三档，但落位不同：玩具、学习用品、婴儿纺织品、合成树脂儿童用品走安全确认（测试即可，证书 5 年）；儿童纺织品、儿童家具、儿童眼镜架、儿童雨伞走供应商符合性确认；儿童游乐设备、汽车安全座椅、儿童戏水设备走安全认证，要工厂审查。关键一点：CE 或美国的 CPC 一律不能替代，韩国不认外国证书。',
      action: '先按用途判是否属 13 岁以下儿童产品 → 查品目落哪一档 → 测试并保存报告 → KC 标志与韩文警示须永久印在本体，不能只贴包装。'
    },
    {
      market: 'KR', cats: ['foodcontact'], risk: 'high', level: LEVEL.FACT,
      title: '食品接触材料标准',
      cite: '식품위생법（食品卫生法）下的器具·容器·包装规格，收于韩国食品法典 식품공전',
      detail: '食品接触用器具、容器与包装须符合韩国食品法典的材质规格，部分材质要做迁移测试。材质跟欧盟一样也要按韩国口径重出文件，欧盟的迁移报告不直接采信。',
      action: '确认材质对应规格条目 → 委托检测 → 出具符合性文件 → 包装加韩文材质与使用条件（能否微波、耐温上限）。'
    },
    {
      market: 'KR', cats: ['beauty'], risk: 'high', level: LEVEL.FACT,
      title: '化妆品法：责任销售业者与品目报告',
      cite: '화장품법（化妆品法），主管 MFDS',
      detail: '最容易踩的坑是货能清关、不等于能卖：清关归关税厅，上市归食药处，两套法律。要卖必须先有一个在韩国注册的化妆品责任销售业者，还得配一名符合条件的责任销售管理人，不能兼职。每个品目上市前要向 MFDS 报告。带美白、抗皱、防晒、防脱、染烫宣称的属功能性化妆品，要事前审查，周期以月计。标签必须用韩文 ICID 标准名，禁用治疗、修复、抗炎这类医疗用语。',
      action: '先定韩国责任销售业者并完成登记 → 按宣称判是否功能性 → 完成品目报告 → 韩文标签按 ICID 名重做。'
    },
    {
      market: 'KR', cats: ['*'], risk: 'mid', level: LEVEL.FACT,
      title: '电商经营者信息公示',
      cite: '전자상거래 등에서의 소비자보호에 관한 법률（电子商务消费者保护法）',
      detail: '线上销售须公示经营者名称、地址、联系方式与营业执照信息，以及退换货条件与流程。缺这些不是体验问题，是可被举报的合规瑕疵。跨境卖家没有韩国主体时，这一栏通常由进口商或代运营方承担。',
      action: '在店铺首页与详情页补齐经营者信息与退换货政策，全部用韩文写，并与 KC 证书上的进口商名称保持一致。'
    },
    {
      market: 'KR', cats: ['*'], risk: 'mid', level: LEVEL.FACT,
      title: '韩文标示要求',
      cite: '표시·광고의 공정화에 관한 법률（标示广告公正化法）及各品类标示规定',
      detail: '进口商品通常需以韩文标注品名、材质、尺寸、产地、进口商信息与客服联系方式。只贴一张翻译贴纸盖住原文，抽检时容易被认定标示不合格；KC 标志与认证号要求印在本体而不是外箱。',
      action: '做完整韩文标签稿（含进口商与客服联系方式），与包装一并印刷，不要事后覆盖关键信息。'
    },
    {
      market: 'KR', cats: ['electronics', 'toys', 'outdoor'], risk: 'high', level: LEVEL.FACT,
      title: '锂离子电池安全与运输',
      cite: 'KC 体系下的 리튬이온전지 安全标准（KC 62133 系列）',
      detail: '含锂离子电池的产品，电池本身要过 KC 62133 系列；带无线功能另需 KC RF 与 EMC，这几套互不替代，外置电源适配器也要单独认证。运输环节受航空与海运危险品规则约束，UN38.3 不齐会被拒运。',
      action: '确认电芯与电池组已过 KC 62133 → 无线功能单独做 KC RF → 备 UN38.3 与 MSDS → 包装标电池信息。'
    },

    /* ============ 越南 ============ */
    {
      market: 'VN', cats: ['electronics', 'home', 'toys', 'outdoor', 'other'], risk: 'high', level: LEVEL.FACT,
      title: 'CR 合格标志',
      cite: 'Luật 05/2007/QH12（产品质量法，经 Luật 78/2025/QH15 修订）+ Nghị định 74/2018/NĐ-CP + Thông tư 02/2020/TT-BKHCN',
      detail: '现行法把产品按风险分低、中、高三档，中高风险必须做合格认证并加贴 CR。最常用的是方式 5（型式试验＋生产过程监督，证书最长 3 年）和方式 7（逐批检验，只对当批有效）。两个硬约束：测试必须在越南境内、获 ISO/IEC 17025 认可的实验室做；持证主体必须是越南境内组织，境外制造商不能自己持证，通常由进口商作为产品所有者申请。CB 报告能缩短差异测试，但不能直接换证。',
      action: '按 HS 编码确认品类与风险档 → 与越南进口商确认由谁持证 → 送样到越南认可实验室走方式 5 或 7 → 做合格公布 → 加贴 CR 标志（含证书号与机构缩写）。'
    },
    {
      market: 'VN', cats: ['*'], risk: 'high', level: LEVEL.FACT,
      title: '越南语商品标签',
      cite: 'Nghị định 43/2017/NĐ-CP，经 Nghị định 111/2021/NĐ-CP 修订（2022-02-15 生效）；细化文件 Thông tư 5/2019/TT-BKHCN',
      eff: { from: '2022-02-15', kind: 'force', note: '指 111/2021 号法令的修订生效日；原 43/2017 号法令另有时点。' },
      detail: '强制内容：品名、责任人（制造商与进口商）名称地址、原产地、数量、生产与保质日期（如适用）、技术参数、警示与使用说明。原产地不能随手写，须用 made in / manufactured in / origin / product of 之一加国家名，且国家名不得缩写；实在定不了原产地，要写最后加工环节（assembled at、packed at 等）。原标签是外语的，必须加越南语副标，副标信息要与原文一一对应。',
      action: '按 111 号法令的强制项做越南语标签稿 → 副标随货贴，不要到港再补 → 与进口商核对责任人地址是否与证书主体一致。'
    },
    {
      market: 'VN', cats: ['*'], risk: 'high', level: LEVEL.FACT,
      title: '包装回收责任（EPR）',
      cite: 'Luật Bảo vệ môi trường 2020 第 54 条 + Nghị định 08/2022/NĐ-CP',
      detail: '时间表是分批的：2024-01-01 起包装、电池、蓄电池、轮胎、润滑油；2025-01-01 起电气电子产品；2027-01-01 起车辆。包装强制回收率 10–22%，玻璃瓶 15%。有明确豁免线：上年销售收入低于 300 亿越盾（约 120 万美元）或进口总额低于 200 亿越盾（约 80 万美元）可免。履行方式二选一：自己组织回收，或向越南环境保护基金缴费。',
      action: '按上年营收或进口额判断是否过豁免线 → 在 epr.monre.gov.vn 注册申报 → 选自行回收或缴费 → 留凭证，平台与进口商会核。'
    },
    {
      market: 'VN', cats: ['foodcontact'], risk: 'high', level: LEVEL.FACT,
      title: '食品接触材料安全',
      cite: 'Nghị định 15/2018/NĐ-CP；技术法规 QCVN 12-1:2011/BYT（塑料）、12-2:2011/BYT（橡胶）、12-3:2011/BYT（金属）、12-4:2015/BYT（玻璃陶瓷）',
      detail: '这是自我公布制，不是审批制：按材质选对法规、做对检测项目，完成公布并把副本交省级管理机构，就能生产流通，责任全在自己身上。检测报告须在 12 个月有效期内，由指定或 ISO/IEC 17025 实验室出具，复合材质按各层分别评估。产品名称、原产地、成分一变，必须重新公布。2026 年一度提出改为登记公布，已被第 15/2026/NQ-CP 号决议暂停，现行程序不变。',
      action: '按主接触面材质选对应 QCVN → 送检（塑料重点看铅镉迁移与高锰酸钾消耗）→ 做自我公布并交副本 → 越南语标材质与使用条件。'
    },
    {
      market: 'VN', cats: ['beauty'], risk: 'high', level: LEVEL.FACT,
      title: '化妆品通报与越南责任人',
      cite: 'Nghị định 93/2016/NĐ-CP + Nghị định 155/2018/NĐ-CP；程序见 Thông tư 06/2011/TT-BYT（经 29/2020、34/2025/TT-BYT 修订）',
      detail: '越南是通报制不是审批制：材料合规、拿到 DAV 受理编号就能上市，不走注册审查。受理编号有效期 5 年，到期要重新通报，配方调整、换厂、换责任人也要做变更。硬门槛在主体：境外制造商不能自己报，必须由越南本地注册、且具备化妆品经营职能的实体作为责任人，授权书要公证并经越南使馆认证。',
      action: '选定越南责任主体并出授权书（公证＋使馆认证）→ 备 PIF 与配方 → 通过 NSW 系统向 DAV 通报 → 记下受理编号与到期日，进合规日历。'
    },
    {
      market: 'VN', cats: ['toys'], risk: 'high', level: LEVEL.FACT,
      title: '玩具：QCVN 3 与高风险目录',
      cite: 'QCVN 3:2019/BKHCN（随 Thông tư 09/2019/TT-BKHCN 颁布）；Thông tư 36/2026/TT-BKHCN 列入高风险（2026-07-01 生效）',
      eff: { from: '2026-07-01', kind: 'apply', note: '指被列入高风险目录后的合规时点（36/2026 号通知）；QCVN 3 技术法规本身更早。' },
      detail: '这一条 2026 年变了。玩具自 2026-07-01 起被列入高风险产品目录，不能再靠自我声明过关：必须由指定认证机构出符合性认证、完成合格公布、加贴 CR 标志，进口时还要接受国家质量查验。技术指标对标 ISO 8124 体系（TCVN 6238-1/-2/-3），管机械物理、燃烧、八种元素迁移、邻苯二甲酸酯与甲醛，电动玩具另加电气安全。证书有效期不超过 3 年。',
      action: '按 HS 编码确认落入高风险目录 → 送样到指定实验室做 TCVN 6238 系列 → 走方式 5 或 7 取证 → 合格公布后加贴 CR，越南语标签上的进口商须与证书主体一致。'
    },
    {
      market: 'VN', cats: ['electronics'], risk: 'mid', level: LEVEL.INFER,
      title: '能效标识（星级标签）',
      cite: '越南工贸部（MOIT）能效标识制度',
      detail: '部分家电与办公设备销售前需做能效自我声明并加贴星级能效标签，目录按品类分批强制：电饭煲自 2026-01-01 起强制，电磁炉 2027 年起强制。能效合规与 CR 是两套，不能互相替代。具体覆盖范围按现行目录核对。',
      action: '核对现行能效目录是否含本品类 → 做能效测试 → 完成声明并加贴星级标签。'
    },
    {
      market: 'VN', cats: ['*'], risk: 'mid', level: LEVEL.FACT,
      title: '电商经营者信息与售后义务',
      cite: 'Luật Bảo vệ quyền lợi người tiêu dùng 19/2023/QH15（2024-07-01 生效）及电商相关规定',
      eff: { from: '2024-07-01', kind: 'force', note: '19/2023/QH15 号消费者权益保护法生效日。' },
      detail: '线上销售需公示经营者身份、联系方式与退换货政策。2023 年消费者保护法生效后，对平台与跨境卖家的连带责任要求更实，跨境卖家通常需要越南本地主体或授权代表来接这一栏。',
      action: '补齐越南语经营者信息与售后条款 → 确认平台对跨境卖家的本地主体要求 → 与越南责任人信息保持一致。'
    },

    /* ============ 跨市场：知识产权 ============ */
    {
      market: '*', cats: ['*'], risk: 'high', level: LEVEL.TODO,
      title: '商标在先权利检索',
      detail: '这是本预检无法替你完成的动作。商品名、Logo、包装主视觉在目标市场是否已被注册，必须以官方商标库检索结果为准。',
      action: '在目标市场官方商标库（如 EUIPO、USPTO、INPI、JPO）做近似检索，或委托代理机构出具检索报告。'
    },
    {
      market: '*', cats: ['*'], risk: 'mid', level: LEVEL.TODO,
      title: '外观设计与专利风险',
      detail: '产品外形、结构、开模件可能触及他人在先的外观设计或实用新型。仅凭品类与描述无法判断。',
      action: '对核心外形做外观设计检索；代工产品要求工厂出具不侵权声明并留存设计来源。'
    },
    {
      market: '*', cats: ['*'], risk: 'mid', level: LEVEL.TODO,
      title: '平台知识产权投诉风险',
      detail: '即使法律上成立，平台投诉机制也可能先行下架。图片、文案、关键词是否使用了他人素材需要自查。',
      action: '自查主图与文案来源；保留原创拍摄与设计原始文件作为申诉证据。'
    }
  ];

  /* ---------- 官方参考链接（每一条合规义务都必须有） ----------
   * 为什么要单独一张表，而不是把 URL 写在每条规则里：
   *   1) 一张表能一眼看全「哪些条还缺链接」，缺了就是缺了，藏不住；
   *   2) 链接会失效、会改版，集中一处才好整批复核；
   *   3) data-v2 的构建测试直接读这张表，缺一条就红，不靠人记。
   *
   * 三条纪律（都是被现实逼出来的）：
   *   · 只给**发布机关自己的站点**或官方法定文本库。不引媒体、不引律所博客、
   *     不引"某货代整理"——那种链接看着能点，出事时一文不值。
   *   · 能给深链就给深链；给不出就退到机关首页，**不拼一个看起来很像的地址**。
   *     拼错的链接比没有链接更坏：它让人以为核过了。
   *   · check 记录的是**实测结果**，不是推测：
   *       ok          = 2026-11-27 从本机带浏览器 UA 实测 200/30x
   *       bot-blocked = 站点拒绝自动抓取（403 或对爬虫回 404），人工浏览器可开；
   *                     这种只给到机构首页，不给深链，因为深链没法核实
   *       portal      = 只到官方法定文本门户（越南各部委站当前网络不可直连），
   *                     按法规文号在站内检索原文
   * 界面上会如实显示这三种状态，不把"打不开"说成"打不开是因为你网络不好"。
   */
  var REF_ASOF = '2026-11-27';

  var REFS = {
    /* ===== 德国 / 欧盟 ===== */
    'DE|EU 通用产品安全条例 GPSR': ['欧盟官方公报 EUR-Lex', 'https://eur-lex.europa.eu/eli/reg/2023/988/oj', 'ok'],
    'DE|德国包装法 VerpackG（LUCID 注册）': ['德国包装登记中心 ZSVR（LUCID）', 'https://www.verpackungsregister.org/', 'ok'],
    'DE|电气与电子设备法 ElektroG（WEEE）': ['德国 ear 基金会（WEEE 登记）', 'https://www.stiftung-ear.de/', 'ok'],
    'DE|CE 标识（LVD / EMC / RED）': ['欧盟委员会 · CE marking', 'https://single-market-economy.ec.europa.eu/single-market/ce-marking_en', 'ok'],
    'DE|RoHS 有害物质限制': ['欧盟委员会 · RoHS', 'https://environment.ec.europa.eu/topics/waste-and-recycling/rohs-directive_en', 'ok'],
    'DE|REACH 化学物质限制': ['欧洲化学品管理局 ECHA', 'https://echa.europa.eu/', 'bot-blocked'],
    'DE|纺织品纤维标签': ['EUR-Lex · Regulation (EU) 1007/2011', 'https://eur-lex.europa.eu/eli/reg/2011/1007/oj', 'ok'],
    'DE|玩具安全指令 + EN 71': ['欧盟委员会 · Toy safety', 'https://single-market-economy.ec.europa.eu/sectors/toys/toys-safety_en', 'ok'],
    'DE|欧盟化妆品法规 + CPNP 通报': ['欧盟委员会 · Cosmetics', 'https://single-market-economy.ec.europa.eu/sectors/cosmetics/cosmetic-products-specific-topics_en', 'ok'],
    'DE|食品接触材料法规': ['欧盟委员会 · Food contact materials', 'https://food.ec.europa.eu/food-safety/chemical-safety/food-contact-materials_en', 'ok'],
    'DE|家具化学释放与阻燃要求': ['EUR-Lex · GPSR（一般产品安全的法律基础）', 'https://eur-lex.europa.eu/eli/reg/2023/988/oj', 'ok'],
    'DE|汽配 ECE 认证与适配责任': ['联合国欧洲经济委员会 UNECE · 车辆法规', 'https://unece.org/transport/vehicle-regulations', 'bot-blocked'],

    /* ===== 美国 ===== */
    'US|加州 65 号提案（Prop 65）': ['加州环境健康危害评估办公室 OEHHA', 'https://oehha.ca.gov/proposition-65', 'ok'],
    'US|进口商记录与 HTS 归类': ['美国海关与边境保护局 CBP', 'https://www.cbp.gov/trade', 'ok'],
    'US|州级包装延伸生产者责任（EPR）': ['美国环保署 EPA · 回收与 EPR', 'https://www.epa.gov/recycle', 'ok'],
    'US|FCC 电磁兼容与无线认证': ['美国联邦通信委员会 FCC', 'https://www.fcc.gov/', 'bot-blocked'],
    'US|CPSIA 与 ASTM F963': ['美国消费品安全委员会 CPSC', 'https://www.cpsc.gov/', 'bot-blocked'],
    'US|FDA 化妆品监管（MoCRA）': ['美国食品药品监督管理局 FDA', 'https://www.fda.gov/', 'bot-blocked'],
    'US|FDA 食品接触材料合规': ['美国食品药品监督管理局 FDA', 'https://www.fda.gov/', 'bot-blocked'],
    'US|纺织纤维标签与易燃性': ['美国联邦贸易委员会 FTC', 'https://www.ftc.gov/', 'bot-blocked'],
    'US|UL / ETL 与渠道准入': ['美国劳工部 OSHA · NRTL 认可实验室', 'https://www.osha.gov/', 'bot-blocked'],
    'US|家具阻燃（加州 TB 117-2013）': ['加州消防局 OSFM', 'https://osfm.fire.ca.gov/', 'bot-blocked'],

    /* ===== 巴西 ===== */
    'BR|税制结构与 2026 税改过渡': ['巴西联邦税务局 Receita Federal', 'https://www.gov.br/receitafederal/pt-br', 'ok'],
    'BR|进口许可与 Anuência 前置同意': ['巴西外贸单一窗口 Siscomex', 'https://www.gov.br/siscomex/pt-br', 'ok'],
    'BR|ANATEL  homologation（无线/电信）': ['巴西国家电信局 ANATEL', 'https://www.gov.br/anatel/pt-br', 'ok'],
    'BR|INMETRO 强制性认证': ['巴西国家计量、质量与技术研究院 INMETRO', 'https://www.gov.br/inmetro/pt-br', 'ok'],
    'BR|ANVISA 注册/通报': ['巴西国家卫生监督局 ANVISA', 'https://www.gov.br/anvisa/pt-br', 'ok'],
    'BR|电压双制式 127V / 220V': ['巴西电力监管局 ANEEL', 'https://www.gov.br/aneel/pt-br', 'ok'],
    'BR|纺织标签（INMETRO）': ['巴西国家计量、质量与技术研究院 INMETRO', 'https://www.gov.br/inmetro/pt-br', 'ok'],
    'BR|LGPD 个人数据保护': ['巴西国家数据保护局 ANPD', 'https://www.gov.br/anpd/pt-br', 'ok'],

    /* ===== 日本 ===== */
    'JP|電気用品安全法（PSE）': ['日本经济产业省 · 产品安全', 'https://www.meti.go.jp/english/policy/economy/consumer/product_safety/index.html', 'ok'],
    'JP|技適マーク（電波法）': ['日本总务省 · 电波利用', 'https://www.tele.soumu.go.jp/', 'bot-blocked'],
    'JP|家庭用品品質表示法': ['日本经济产业省 · 产品安全', 'https://www.meti.go.jp/english/policy/economy/consumer/product_safety/index.html', 'ok'],
    'JP|食品衛生法（器具与容器包装）': ['日本厚生劳动省 · 进口食品监视', 'https://www.mhlw.go.jp/english/topics/importedfoods/index.html', 'ok'],
    'JP|薬機法（化妆品 / 医药部外品）': ['日本厚生劳动省', 'https://www.mhlw.go.jp/english/', 'ok'],
    'JP|景品表示法（宣称合规）': ['日本消费者厅 · 表示规制', 'https://www.caa.go.jp/en/policy/representation/', 'ok'],
    'JP|ST 标志（玩具安全）': ['日本玩具协会', 'https://www.toys.or.jp/', 'ok'],
    'JP|容器包装リサイクル法': ['日本环境省 · 循环型社会', 'https://www.env.go.jp/recycle/', 'ok'],
    'JP|消費生活用製品安全法（PSC）': ['日本经济产业省 · 产品安全', 'https://www.meti.go.jp/product_safety/producer/', 'ok'],

    /* ===== 韩国 ===== */
    'KR|KC 安全认证（电气用品与生活用品）': ['韩国安全认证信息系统 SafetyKorea', 'https://www.safetykorea.kr/', 'ok'],
    'KR|包装回收责任（EPR）': ['韩国环境公团 KECO', 'https://www.keco.or.kr/', 'ok'],
    'KR|儿童产品安全特别法': ['韩国安全认证信息系统 SafetyKorea', 'https://www.safetykorea.kr/', 'ok'],
    'KR|食品接触材料标准': ['韩国食品医药品安全处 MFDS', 'https://www.mfds.go.kr/eng/index.do', 'ok'],
    'KR|化妆品法：责任销售业者与品目报告': ['韩国食品医药品安全处 MFDS', 'https://www.mfds.go.kr/eng/index.do', 'ok'],
    'KR|电商经营者信息公示': ['韩国公正交易委员会 KFTC', 'https://www.ftc.go.kr/eng/index.do', 'ok'],
    'KR|韩文标示要求': ['韩国国家技术标准院 KATS', 'https://www.kats.go.kr/', 'ok'],
    'KR|锂离子电池安全与运输': ['韩国安全认证信息系统 SafetyKorea', 'https://www.safetykorea.kr/', 'ok'],

    /* ===== 越南 =====
     * 这几个部委站（most / monre / moh / vfa）在当前网络下不可直连（实测超时或 502）。
     * 与其贴一个打不开的深链，不如给到政府法定文本门户——用户拿文号能自己检索原文。
     * 这不是降级，是把"我没法验证的东西"标出来。 */
    'VN|CR 合格标志': ['越南政府 · 法定文本门户', 'https://vanban.chinhphu.vn/', 'portal'],
    'VN|越南语商品标签': ['越南政府 · 法定文本门户', 'https://vanban.chinhphu.vn/', 'portal'],
    'VN|包装回收责任（EPR）': ['越南政府 · 法定文本门户', 'https://vanban.chinhphu.vn/', 'portal'],
    'VN|食品接触材料安全': ['越南政府 · 法定文本门户', 'https://vanban.chinhphu.vn/', 'portal'],
    'VN|化妆品通报与越南责任人': ['越南政府 · 法定文本门户', 'https://vanban.chinhphu.vn/', 'portal'],
    'VN|玩具：QCVN 3 与高风险目录': ['越南政府 · 法定文本门户', 'https://vanban.chinhphu.vn/', 'portal'],
    'VN|能效标识（星级标签）': ['越南工贸部 MOIT', 'https://www.moit.gov.vn/', 'ok'],
    'VN|电商经营者信息与售后义务': ['越南工贸部 MOIT', 'https://www.moit.gov.vn/', 'ok'],

    /* ===== 跨市场 ===== */
    '*|商标在先权利检索': ['WIPO 全球品牌数据库', 'https://www.wipo.int/branddb/en/', 'ok'],
    '*|外观设计与专利风险': ['WIPO 全球外观设计数据库', 'https://www.wipo.int/designdb/en/', 'ok'],
    '*|平台知识产权投诉风险': ['Amazon Brand Registry（平台官方申诉入口）', 'https://brandservices.amazon.com/', 'ok']
  };

  /* 把链接挂回规则上。缺一条不静默跳过：控制台点名，构建测试也会红。
     线上不靠这个 console 兜底，它只是给接手的人一条线索。 */
  var REF_MISSING = [];
  (function attachRefs() {
    RULES.forEach(function (r) {
      var hit = REFS[r.market + '|' + r.title];
      if (!hit) {
        REF_MISSING.push(r.market + '|' + r.title);
        return;
      }
      r.ref = { org: hit[0], url: hit[1], check: hit[2] };
      /* 条目级核验日：链接、条号、适用类目是同一天一起核对过的。
         报告要能回答「这份结论是什么时候的」，只能靠这个字段。 */
      r.asof = REF_ASOF;
    });
    if (REF_MISSING.length && typeof console !== 'undefined' && console.warn) {
      console.warn('[TradeScope] 这些合规条目没有官方参考链接：\n' + REF_MISSING.join('\n'));
    }
  })();


  /* ---------- 规则库版本与复审周期 ----------
   * 为什么单独有一份 meta：'rules-v1' 这个字符串原先散在 engine.js（两处）、
   * app.js、xlsx.js 里。改数据不改字符串，报告上就还写着旧版本——
   * 「可追溯」的第一处漏点就在这儿。现在版本只认这一份，报告落库时抄进 result.rules。
   *
   * reviewDays = 90 不是拍的：德国包装法与电气法按年修，欧盟 GPSR 的授权法案与
   * 实施细则滚动出，美国 Prop 65 的化学物质清单一年至少四批（OEHHA 按季度开会）。
   * 90 天能保证任何一条不会拖过两个季度没人看。
   *
   * 复审到期日到了会怎样：报告顶部出现一条黄色横幅（见 app.js 的 rulesBannerHTML）。
   * 那不是把报告标成「错的」——它只是「该复核了」，两件事不能混。 */
  var RULES_META = {
    ver: 'r2026.11.27.1',
    asof: REF_ASOF,
    reviewDays: 90,
    ruleCount: RULES.length
  };

  /* 复审到期日：asof + reviewDays。按 UTC 算，免得时区把日期挪一天。 */
  function reviewDue(from) {
    var d = new Date((from || RULES_META.asof) + 'T00:00:00Z');
    if (isNaN(d.getTime())) return '';
    d.setUTCDate(d.getUTCDate() + RULES_META.reviewDays);
    return d.toISOString().slice(0, 10);
  }

  /* 生效时点不是一个日期：欧盟法规有公布、生效、适用三个时点，还常带过渡期。
     所以 eff 带 kind，界面上写「2024-12-13 起适用」而不是笼统的「生效」。
     没核到的就是 null——宁可显示「未结构化」，也不把记忆里的日期填进去。 */
  var EFF_KIND = { apply: '起适用', force: '生效', pass: '通过' };

  function effText(eff) {
    if (!eff || !eff.from) return '';
    return eff.from + ' ' + (EFF_KIND[eff.kind] || '生效');
  }

  /* 覆盖率：给界面一句实话——58 条里几条真能指到日期，几条只能回到原文。 */
  function effCoverage() {
    var dated = RULES.filter(function (r) {
      return !!(r.eff && r.eff.from);
    });
    var cited = RULES.filter(function (r) {
      return !!r.cite;
    });
    return {
      total: RULES.length,
      dated: dated.length,
      uncited: RULES.length - cited.length,
      asof: REF_ASOF
    };
  }

  /* ---------- 市场情报（全部为定性判断，不含未经核实的数字） ---------- */
  var INTEL = {
    DE: {
      scenes: [
        { level: LEVEL.INFER, t: '替换型购买占主导', d: '消费者更常因“旧的坏了/不好用”而买，而不是冲动尝鲜；因此耐久、可维修、有备件比新奇更重要。' },
        { level: LEVEL.INFER, t: '周末 DIY 与家庭工具场景', d: '工具、园艺、家居改造类有明显的周末使用场景，说明书清晰度直接影响评价。' },
        { level: LEVEL.INFER, t: '环保与包装减量进入购买决策', d: '可回收材质、无过度包装会被写进评论；反过来，过度包装是差评来源。' },
        { level: LEVEL.INFER, t: '冬季与能源相关品类季节性强', d: '取暖、保温、节能类需求集中在秋冬，备货节奏比价格更关键。' }
      ],
      demand: [
        { level: LEVEL.INFER, t: '中价位段最拥挤', d: '本地品牌占据中高端，跨境卖家集中在入门到中端区间，纯低价很难建立信任。' },
        { level: LEVEL.TODO, t: '品类进口规模与增速', d: '需要以目的国官方统计或第三方数据核实，本预检不提供估算值。' },
        { level: LEVEL.TODO, t: '目标平台该类目的实际转化与广告成本', d: '需在平台后台或第三方工具中取数，不能凭经验外推。' }
      ],
      competition: [
        { level: LEVEL.INFER, t: '渠道集中，比价透明', d: '单一平台权重高，价格与评论高度可见，同质化产品会被迅速压价。' },
        { level: LEVEL.INFER, t: '合规成本本身就是护城河', d: '包装注册、责任人、认证这一套成本，会替你把一批不认真的卖家挡在外面。' }
      ],
      improvements: [
        '把“可维修/有备件”做成卖点，而不是只讲参数。',
        '说明书做德语本地版，而不是英文说明书加一张翻译纸。',
        '包装做减量设计，同时满足 LUCID 申报口径。',
        '详情页明确写出欧盟责任人信息，减少平台审核来回。'
      ]
    },
    US: {
      scenes: [
        { level: LEVEL.INFER, t: '一次买齐与订阅复购', d: '便利性优先，套装、补充装、订阅模式的接受度高。' },
        { level: LEVEL.INFER, t: '车库、庭院、户外的使用场景', d: '工具、户外、汽车周边有稳定的家庭使用场景，尺寸与承重必须写清。' },
        { level: LEVEL.INFER, t: 'Q4 礼物季高度集中', d: '全年利润常在第四季度兑现，备货与广告节奏要按此排。' },
        { level: LEVEL.INFER, t: '大件家具的自行组装（RTA）', d: '组装说明与配件完整性是评价的核心，缺件一次就是一颗一星。' }
      ],
      demand: [
        { level: LEVEL.INFER, t: '评论与品牌权重高于价格', d: '新品冷启动依赖评论积累，纯低价难以撬动自然流量。' },
        { level: LEVEL.TODO, t: '品类进口规模与关税口径', d: '需按 HTS 编码查官方统计与实际税率，本预检不给估值。' },
        { level: LEVEL.TODO, t: '各州 EPR 触发门槛', d: '各州规则与生效时间不同，须逐个核对官方页面。' }
      ],
      competition: [
        { level: LEVEL.INFER, t: '渠道分散但流量集中', d: '平台多、独立站可行，但获客成本高，广告效率决定生死。' },
        { level: LEVEL.INFER, t: '退货宽松是隐性成本', d: '免费退货近似默认，退货率必须提前算进定价。' }
      ],
      improvements: [
        '单位统一给出英制与公制两套，避免因单位误购退货。',
        '把“是否含电池/是否需组装/适配车型”写在标题附近，减少客服量。',
        '准备美国境内退货地址，否则退货成本会吞掉利润。',
        '宣称禁用“FDA approved”，改为注册/列名等准确表述。'
      ]
    },
    BR: {
      scenes: [
        { level: LEVEL.INFER, t: '分期付款驱动转化', d: '消费者习惯按分期数比较月供，“12x sem juros”这类信息会直接影响下单，定价要按分期手续费倒算。' },
        { level: LEVEL.INFER, t: '社媒与网红带货权重高', d: 'Instagram、WhatsApp、TikTok 的种草链路比搜索更短，客服也常在 WhatsApp 完成。' },
        { level: LEVEL.INFER, t: '物流时效长，本地仓影响转化', d: '跨境直邮时效长，是否有本地库存（Full 等）会显著改变消费者预期。' },
        { level: LEVEL.INFER, t: '配件与美妆的高频复购', d: '手机配件、美妆个护属高频类目，但也是认证与假货监管的重点。' }
      ],
      demand: [
        { level: LEVEL.INFER, t: '价格敏感 + 品质期待同时上升', d: '纯低价能起量但复购差，中价位带若有明确卖点更容易站稳。' },
        { level: LEVEL.TODO, t: '品类进口额与州际税负差异', d: '需按 NCM 编码与目的地州核实，税负测算必须由本地会计出具。' },
        { level: LEVEL.TODO, t: '平台佣金与仓储费结构', d: '需以平台官方费率表为准，不能沿用其他市场经验。' }
      ],
      competition: [
        { level: LEVEL.INFER, t: '单一平台主导，价格战激烈', d: '头部平台权重极高，同款比价几乎是即时的。' },
        { level: LEVEL.INFER, t: '合规是筛子，不是门槛线', d: 'ANATEL / INMETRO / ANVISA 缺失不是罚款问题，是根本进不去。' }
      ],
      improvements: [
        '标题与主图写清电压与插头类型（N 型）。',
        '把分期数写进主图文案，而不是只写总价。',
        '葡语用巴西用法，别用欧洲葡语，否则一眼是外来卖家。',
        '客服走 WhatsApp，并给出葡语的响应时间承诺。'
      ]
    },
    KR: {
      scenes: [
        { level: LEVEL.INFER, t: '平台集中，次日达成默认预期', d: '头部平台把快速配送做成标配，跨境直邮的时效劣势会被直接比较。是否有本地库存，对转化影响比价格更大。' },
        { level: LEVEL.INFER, t: '搜索加评价的双轮驱动', d: '搜索入口权重高，商品页的评价数量与实拍图质量直接影响点击；新链接冷启动比欧美更依赖评价积累。' },
        { level: LEVEL.INFER, t: '小户型与单人家庭的收纳需求', d: '居住面积偏小的结构长期存在，收纳、折叠、多功能类产品的使用场景明确，尺寸写清就能减少退货。' },
        { level: LEVEL.INFER, t: '节日送礼集中在下半年与儿童节', d: '送礼场景集中，包装完成度与礼品属性会改变定价空间；备货节奏比日常款更关键。' }
      ],
      demand: [
        { level: LEVEL.INFER, t: '认证齐全度决定能否上架', d: 'KC 与本地责任人是准入前提，不是加分项。资质不全的链接连曝光机会都没有。' },
        { level: LEVEL.TODO, t: '品类进口规模与关税口径', d: '需按 HSK 编码查韩国官方贸易统计与实际税率，本预检不提供估算值。' },
        { level: LEVEL.TODO, t: '平台佣金与广告成本', d: '需以平台官方费率表与后台实际数据为准，不能沿用其他市场经验。' }
      ],
      competition: [
        { level: LEVEL.INFER, t: '本土品牌与低价跨境货两极', d: '中价位带最挤，纯低价难建立信任，纯高端又缺品牌背书。' },
        { level: LEVEL.INFER, t: '合规成本本身就是筛子', d: 'KC、EPR、本地责任人这一套成本，会替你把一批不认真的卖家挡在外面。' }
      ],
      improvements: [
        '把 KC 认证号与进口商信息写进详情页，这比任何“品质保证”都有效。',
        '标题与详情页全部用韩语，不要中英混写。',
        '尺寸给实测厘米并配对比图，别只给 S/M/L。',
        '写清韩文客服的响应时间，韩国消费者对回复速度敏感。'
      ]
    },
    VN: {
      scenes: [
        { level: LEVEL.INFER, t: '短视频与直播带货链路短', d: '社媒种草到下单的路径比搜索更短，主图与短视频的前三秒决定转化，详情页长文的作用相对弱。' },
        { level: LEVEL.INFER, t: '到手价敏感，运费与优惠券影响决策', d: '消费者习惯比较含运费的总价，标价低但运费高的链接会被直接跳过。' },
        { level: LEVEL.INFER, t: '高温高湿影响材质与包装', d: '材质耐候性与包装防潮是真实使用场景，也是差评来源，需要在描述里正面回应。' },
        { level: LEVEL.INFER, t: '年轻人口结构，接受新品类较快', d: '对新奇品类的尝试意愿较高，但复购取决于实际品质与售后响应。' }
      ],
      demand: [
        { level: LEVEL.INFER, t: 'CR 标志与越南语标签是准入门槛', d: '这两项不齐，货可能进不来或上不了架，谈运营没有意义。' },
        { level: LEVEL.TODO, t: '品类进口规模与增速', d: '需以越南官方统计或第三方数据核实，本预检不提供估算值。' },
        { level: LEVEL.TODO, t: '各平台佣金与跨境物流成本', d: '需按平台现行费率与实际物流报价测算，不同线路差异很大。' }
      ],
      competition: [
        { level: LEVEL.INFER, t: '低价竞争激烈，同款比价快', d: '同质化产品会被迅速压价，差异化要靠规格、套装或售后而不是文案。' },
        { level: LEVEL.INFER, t: '本地卖家有物流优势', d: '跨境卖家在时效上处于劣势，通常需要靠价格带或品类差异切入。' }
      ],
      improvements: [
        '先把越南语标签与 CR 标志办齐，再谈运营——顺序反了会白花钱。',
        '价格展示含运费，或明确写出运费政策，越南消费者比的是到手价。',
        '主图直接标注尺寸与材质，减少“和想象不一样”的退货。',
        '客服走平台内聊天或 Zalo，回复速度写进店铺说明。'
      ]
    },
    JP: {
      scenes: [
        { level: LEVEL.INFER, t: '精细化与小容量偏好', d: '收纳、单人份、易操作的接受度高，体积与重量描述要精确到毫米与克。' },
        { level: LEVEL.INFER, t: '礼品与季节限定', d: '包装体面度与季节限定是真实需求，但过度包装与环保趋势在拉扯。' },
        { level: LEVEL.INFER, t: '对缺陷的低容忍', d: '一次瑕疵就可能失去复购，包装防护与出厂抽检要按更高标准做。' },
        { level: LEVEL.INFER, t: '老龄化与单人家庭', d: '易开包装、大字说明、免工具安装，都是可被明确表达的卖点。' }
      ],
      demand: [
        { level: LEVEL.INFER, t: '信任优先于价格', d: '本地品牌忠诚度高，跨境卖家靠“说明清楚、售后可靠”建立信任，而不是靠低价。' },
        { level: LEVEL.TODO, t: '品类进口统计与渠道费率', d: '需以日本官方统计与平台费率表核实，本预检不给估值。' },
        { level: LEVEL.TODO, t: '是否需要日本国内管理者', d: '部分品类（如化妆品、电器）对境内责任主体有明确要求，须逐项确认。' }
      ],
      competition: [
        { level: LEVEL.INFER, t: '三平台格局稳定', d: '头部平台流量集中，评论与“安心感”决定转化，价格战空间小。' },
        { level: LEVEL.INFER, t: '宣称合规比产品本身更容易出错', d: '景品表示法与薬機法对效果宣称极敏感，文案越激进风险越大。' }
      ],
      improvements: [
        '尺寸给到 mm 级，重量给到 g 级。',
        '说明书做日语版，敬体、步骤化、配图示。',
        '标题按“商品名 + 特征 + 尺寸 + 数量”排列，别堆关键词。',
        '把所有效果类宣称改成可验证的规格表述。'
      ]
    }
  };

  /* ---------- 本地化规则 ---------- */
  var LOCALIZE = {
    DE: {
      tone: '客观、信息密度高、少形容词。德语消费者把夸张当成不可信。',
      pattern: '[Marke] [Produktart] – [Material] – [Maß] – [Kernfunktion] – [Farbe]',
      fields: ['品牌', '产品类型', '材质', '尺寸', '核心功能', '颜色'],
      example: 'Beispiel: [Marke] Aufbewahrungsbox – Bambus – 30 × 20 × 15 cm – stapelbar – natur',
      keywordSeeds: {
        electronics: ['Elektronik', 'Ladegerät', 'Kabel', 'wasserdicht', 'wiederaufladbar'],
        apparel: ['Baumwolle', 'Passform', 'Größe', 'atmungsaktiv', 'waschmaschinenfest'],
        home: ['Aufbewahrung', 'stapelbar', 'Massivholz', 'Montage', 'Wohnzimmer'],
        beauty: ['Pflegeset', 'hautverträglich', 'parfümfrei', 'Reiseset'],
        foodcontact: ['Lebensmittelecht', 'spülmaschinenfest', 'Edelstahl', 'Bambus'],
        toys: ['Spielzeug', 'pädagogisch', 'ab 3 Jahren', 'Holz', 'CE-gekennzeichnet'],
        outdoor: ['Outdoor', 'wetterfest', 'Traglast', 'Camping', 'zusammenklappbar'],
        autoparts: ['Kfz-Zubehör', 'passend für', 'Montageanleitung', 'ECE-geprüft'],
        stationery: ['Bürobedarf', 'Notizbuch', 'nachfüllbar', 'A4'],
        pet: ['Haustier', 'Kratzbaum', 'spülmaschinenfest', 'rutschfest'],
        other: ['Produkt', 'Material', 'Maß', 'Farbe']
      },
      bullets: ['材质与工艺', '精确尺寸与重量', '适用场景', '包装内含物', '保养/清洁方式', '欧盟责任人信息'],
      pitfalls: [
        '把英文营销词直接翻成德语（“Premium Quality”）→ 无信息量，反而降低信任',
        '使用“umweltfreundlich / klimaneutral”等环保宣称 → 需有依据，否则属误导（UWG 环境宣称规则）',
        '标题堆感叹号与全大写 → 德语市场视为低质信号',
        '只给英制单位 → 必须给公制'
      ]
    },
    US: {
      tone: '直接、利益点前置（benefit-first），一句话说清解决什么问题。',
      pattern: '[Brand] [Product] – [Key Benefit] – [Size/Capacity] – [Material] – [Compatibility]',
      fields: ['品牌', '产品名', '核心利益', '尺寸/容量', '材质', '适配范围'],
      example: 'Example: [Brand] Storage Bin – Keeps Closets Tidy – 12 × 8 × 6 in – BPA-Free Plastic',
      keywordSeeds: {
        electronics: ['charger', 'USB-C', 'fast charging', 'waterproof', 'wireless'],
        apparel: ['cotton', 'fit', 'breathable', 'machine washable', 'unisex'],
        home: ['storage', 'stackable', 'solid wood', 'assembly', 'organizer'],
        beauty: ['skincare set', 'fragrance-free', 'travel size', 'dermatologist tested'],
        foodcontact: ['food grade', 'dishwasher safe', 'stainless steel', 'BPA free'],
        toys: ['toy', 'educational', 'ages 3+', 'wooden', 'CPC certified'],
        outdoor: ['outdoor', 'weather resistant', 'load capacity', 'camping', 'foldable'],
        autoparts: ['replacement', 'fits', 'installation guide', 'OEM'],
        stationery: ['notebook', 'refillable', 'office', 'letter size'],
        pet: ['pet', 'scratch resistant', 'dishwasher safe', 'non-slip'],
        other: ['product', 'material', 'size', 'color']
      },
      bullets: ['核心利益一句话', '规格（英制 + 公制）', '适用与不适用场景', '包装内含物', '保修/售后政策', '加州警告（如适用）'],
      pitfalls: [
        '只写公制 → 美国消费者对英寸/磅更敏感，两组都给',
        '写“FDA approved” → 属违规表述，应为 registered / listed',
        '遗漏 Prop 65 警告 → 是当地批量索赔的常见切入点',
        '标题里塞满关键词导致可读性下降 → 平台会压制'
      ]
    },
    BR: {
      tone: '热情、口语化，强调“划算”和“省心”，把分期与包邮说清。',
      pattern: '[Marca] [Produto] – [Benefício] – [Tamanho] – [Material] – [Voltagem/Compatibilidade]',
      fields: ['品牌', '产品名', '利益点', '尺寸', '材质', '电压/适配'],
      example: 'Exemplo: [Marca] Organizador – Mantém tudo no lugar – 30 × 20 cm – Plástico reforçado',
      keywordSeeds: {
        electronics: ['carregador', 'USB-C', 'bivolt', 'à prova d’água', 'sem fio'],
        apparel: ['algodão', 'caimento', 'leve', 'lavável', 'tamanho'],
        home: ['organizador', 'empilhável', 'madeira', 'montagem', 'cozinha'],
        beauty: ['kit skincare', 'sem perfume', 'tamanho viagem', 'hidratante'],
        foodcontact: ['grau alimentício', 'lava-louças', 'inox', 'livre de BPA'],
        toys: ['brinquedo', 'educativo', 'a partir de 3 anos', 'INMETRO'],
        outdoor: ['camping', 'resistente à água', 'capacidade', 'dobrável'],
        autoparts: ['peça automotiva', 'compatível com', 'instalação'],
        stationery: ['caderno', 'escritório', 'recarregável', 'A4'],
        pet: ['pet', 'antiderrapante', 'lavável', 'resistente'],
        other: ['produto', 'material', 'tamanho', 'cor']
      },
      bullets: ['利益点（省钱/省心/好用）', '分期数（parcelamento）', '电压与插头（如适用）', '尺寸与重量', '包装内含物', '本地售后与 CNPJ'],
      pitfalls: [
        '用欧洲葡语 → 巴西消费者一眼识别为外来卖家',
        '不写电压 → 127V/220V 混用导致退货',
        '只写总价不写分期 → 转化直接受影响',
        '用英语词汇混写 → 显得不专业'
      ]
    },
    JP: {
      tone: '礼貌、精确、克制。规格写清，效果少说。',
      pattern: '[商品名] [特徴] [サイズ] [数量/容量] [素材]',
      fields: ['商品名', '特征', '尺寸', '数量/容量', '素材'],
      example: '例：[商品名] 収納ボックス 積み重ね可能 30×20×15cm 1個 竹製',
      keywordSeeds: {
        electronics: ['充電器', 'USB-C', '急速充電', '防水', 'ワイヤレス'],
        apparel: ['コットン', '吸湿速乾', '洗濯機可', 'サイズ', '日本サイズ'],
        home: ['収納', '積み重ね', '天然木', '組み立て', 'キッチン'],
        beauty: ['スキンケア', '無香料', 'トラベルサイズ', '敏感肌'],
        foodcontact: ['食品衛生法対応', '食洗機対応', 'ステンレス', '竹製'],
        toys: ['おもちゃ', '知育', '3歳以上', '木製', 'ST基準'],
        outdoor: ['アウトドア', '防水', '耐荷重', 'キャンプ', '折りたたみ'],
        autoparts: ['車用品', '適合車種', '取付説明書'],
        stationery: ['ノート', 'オフィス', '詰め替え', 'A4'],
        pet: ['ペット用品', '滑り止め', '洗える', '耐久性'],
        other: ['商品', '素材', 'サイズ', 'カラー']
      },
      bullets: ['商品仕様（mm / g 単位）', '使用シーン', 'セット内容', 'お手入れ方法', '保証とサポート', '輸入者・製造販売業者情報'],
      pitfalls: [
        '效果类宣称（美白・治す・必ず痩せる）→ 触及薬機法，直接下架风险',
        '用“最高”“No.1” → 景品表示法上的不当表示，需有客观依据',
        '尺寸只写 cm 不写 mm → 精度不足引发退货',
        '标题堆关键词而非按“商品名+特徴+サイズ”排列'
      ]
    },
    KR: {
      tone: '规格与功能写清，语气克制。韩语标题习惯“关键词 + 规格”排列，但要有序，堆砌会显得廉价。',
      pattern: '[브랜드] [제품명] [특징] [크기] [소재] [색상]',
      fields: ['品牌', '产品名', '特征', '尺寸', '材质', '颜色'],
      example: '예: [브랜드] 수납함 3단 스택형 30×20×15cm 대나무 원목색',
      keywordSeeds: {
        electronics: ['충전기', 'USB-C', '고속충전', '방수', '무선'],
        apparel: ['코튼', '흡습속건', '세탁기 사용 가능', '사이즈', '한국 사이즈'],
        home: ['수납', '스택형', '원목', '조립', '주방'],
        beauty: ['스킨케어', '무향료', '트래블 사이즈', '민감성 피부'],
        foodcontact: ['식품용', '식기세척기 사용 가능', '스테인리스', '대나무'],
        toys: ['장난감', '교육용', '3세 이상', '목재', 'KC 인증'],
        outdoor: ['아웃도어', '방수', '하중', '캠핑', '접이식'],
        autoparts: ['자동차 용품', '차종 적합', '설치 설명서'],
        stationery: ['노트', '사무용품', '리필', 'A4'],
        pet: ['반려동물', '미끄럼 방지', '세탁 가능', '내구성'],
        other: ['상품', '소재', '크기', '색상']
      },
      bullets: ['제품 사양（cm / g 单位）', '사용 장면', '구성품', '관리 및 세척 방법', '보증과 고객 지원', '수입자 정보와 KC 인증 번호'],
      pitfalls: [
        '没有 KC 认证号却大写“安全”“品质保证” → 平台审核直接驳回，这类宣称在韩国是要有凭证的',
        '尺寸只写 S/M/L 不写实测厘米 → 韩国的尺码表与国内不同，退货率会明显上去',
        '用“최고”“1위”这类最高级表达 → 표시광고법 下的不当表示，需有客观依据',
        '残留中文或英文标题 → 韩国消费者一眼识别为跨境卖家，点击率直接掉'
      ]
    },
    VN: {
      tone: '直接、实用信息前置。越南语标题偏“品名 + 关键参数 + 适用场景”，重复关键词会被平台降权。',
      pattern: '[Thương hiệu] [Tên sản phẩm] [Đặc điểm] [Kích thước] [Chất liệu]',
      fields: ['品牌', '产品名', '特征', '尺寸', '材质'],
      example: 'Ví dụ: [Thương hiệu] Hộp đựng đồ 3 tầng 30×20×15cm tre tự nhiên',
      keywordSeeds: {
        electronics: ['sạc', 'USB-C', 'sạc nhanh', 'chống nước', 'không dây'],
        apparel: ['cotton', 'thoáng khí', 'giặt máy', 'kích thước', 'form rộng'],
        home: ['lưu trữ', 'xếp chồng', 'gỗ tự nhiên', 'lắp ráp', 'nhà bếp'],
        beauty: ['chăm sóc da', 'không hương liệu', 'cỡ du lịch', 'da nhạy cảm'],
        foodcontact: ['an toàn thực phẩm', 'rửa máy', 'inox', 'tre'],
        toys: ['đồ chơi', 'giáo dục', 'trên 3 tuổi', 'gỗ', 'chứng nhận hợp quy'],
        outdoor: ['ngoài trời', 'chống nước', 'tải trọng', 'cắm trại', 'gấp gọn'],
        autoparts: ['phụ tùng ô tô', 'tương thích', 'hướng dẫn lắp đặt'],
        stationery: ['sổ tay', 'văn phòng phẩm', 'có thể thay ruột', 'A4'],
        pet: ['thú cưng', 'chống trượt', 'giặt được', 'độ bền'],
        other: ['sản phẩm', 'chất liệu', 'kích thước', 'màu sắc']
      },
      bullets: ['Thông số sản phẩm（cm / g）', 'Tình huống sử dụng', 'Bộ sản phẩm gồm', 'Cách vệ sinh', 'Bảo hành và hỗ trợ', 'Thông tin nhà nhập khẩu và dấu hợp quy'],
      pitfalls: [
        '没有越南语标签（tem phụ）→ 海关与平台都会拦，这不是运营问题',
        '用英语或中文代替越南语 → 转化率会直接崩，且不符合标签规定',
        '尺寸与重量不写单位 → 越南消费者按到手实物判断，退货成本高',
        '用“tốt nhất”“số 1”这类绝对化表达 → 触及广告规定，需有依据'
      ]
    }

  };

  /* ---------- 品牌调性（文案生成的三档口径） ----------
   * 一件东西在德国卖"扎实"，在巴西卖"划算"，在极客群里卖"参数"——
   * 同一份事实，三套词。这不是让人选个滤镜，是把「说给谁听」显式化。
   *
   * 为什么每档都带 lex（必用词库）和 avoid（禁词）：
   *   只写"语气高端一点"这种话，模型会把它理解成"多加两个形容词"，
   *   出来的还是同一段文案。给词、给禁词，才有可检验的差异。
   *
   * 为什么不给日语/韩语/越南语也写一整套长词库：
   *   我对这三种语言的营销语感没有把握到"可以当规范"的程度。
   *   每档只给 3–4 个我有把握的词，其余交给模型 + 母语复核提示。
   *   宁可少给，不给错词——错词会让卖家在母语市场一眼被看成机翻。
   *
   * 硬边界（三档都一样）：不许编折扣数字、不许编销量排名、不许写"军工级/航天级"
   * 这种没有测试支撑的等级词。调性改变的是措辞，不是事实。
   */
  var TONES = [
    {
      id: 'premium',
      zh: '极简高端风',
      en: 'Minimal Premium',
      oneLine: '少词、留白，只讲材质与工艺',
      guide:
        '短句优先，一句话只承载一个信息；形容词最多两个；先材质与工艺，后功能。' +
        '不写价格、折扣、销量、排名、限时。整体克制，靠具体名词建立质感，不靠感叹号。',
      titleOrder: '材质/工艺 → 品类 → 关键规格',
      lex: {
        en: ['handcrafted', 'solid wood', 'precision-machined', 'weighted', 'understated', 'considered'],
        de: ['handgefertigt', 'Massivholz', 'präzise verarbeitet', 'zurückhaltend', 'durchdacht'],
        pt: ['feito à mão', 'madeira maciça', 'acabamento preciso', 'discreto', 'design pensado'],
        es: ['hecho a mano', 'madera maciza', 'acabado preciso', 'sobrio', 'diseño cuidado'],
        ja: ['上質', '無垢材', '丁寧な仕上げ', '控えめ'],
        ko: ['프리미엄', '천연 원목', '정교한 마감', '간결한'],
        vi: ['cao cấp', 'nguyên khối', 'hoàn thiện tinh xảo', 'tối giản']
      },
      avoid: {
        en: ['cheap', 'bargain', 'best seller', 'hot sale', 'discount'],
        de: ['günstig', 'Schnäppchen', 'Bestseller'],
        pt: ['barato', 'promoção', 'mais vendido'],
        es: ['barato', 'oferta', 'más vendido'],
        ja: ['激安', 'セール', '売れ筋'],
        ko: ['초특가', '할인', '베스트'],
        vi: ['giá rẻ', 'khuyến mãi', 'bán chạy']
      }
    },
    {
      id: 'value',
      zh: '性价比促销风',
      en: 'Value & Promotion',
      oneLine: '把"划算"说清，用装量与单价，不靠喊',
      guide:
        '一句话里先给利益点（省钱、省事、多件装），再给规格；允许用"多件装""单位成本更低""日常价"这类说法。' +
        '但没有真实折扣就不许写折扣数字，没有活动就不许写"限时"。不写"史上最低""全网最便宜"。',
      titleOrder: '品类 + 装量/数量 → 利益点 → 关键规格',
      lex: {
        en: ['value pack', 'multi-pack', 'cost per unit', 'everyday price', 'refill', 'bundle'],
        de: ['Vorteilspack', 'Mehrfachpack', 'Stückpreis', 'Alltagspreis', 'Nachfüllpack'],
        pt: ['kit econômico', 'leve mais', 'preço por unidade', 'refil', 'combo'],
        es: ['pack ahorro', 'multipack', 'precio por unidad', 'recarga', 'combo'],
        ja: ['お得', 'まとめ買い', 'セット', '詰め替え'],
        ko: ['가성비', '실속', '대용량', '리필'],
        vi: ['tiết kiệm', 'combo', 'giá tốt', 'mua nhiều']
      },
      avoid: {
        en: ['luxury', 'artisanal', 'collector'],
        de: ['Luxus', 'Manufaktur'],
        pt: ['luxo', 'artesanal'],
        es: ['lujo', 'artesanal'],
        ja: ['高級', '職人'],
        ko: ['명품', '장인'],
        vi: ['xa xỉ', 'thủ công']
      }
    },
    {
      id: 'geek',
      zh: '极客科技风',
      en: 'Spec-Driven',
      oneLine: '参数前置，写数字能验证的部分',
      guide:
        '先给可测量的规格（尺寸、重量、材质标号、接口、承重），再讲场景；用词精确，不用"超强""顶级"。' +
        '没有实测数据就不写性能结论。可以说"可测量""可复现"，不许写"军工级""航天级""实验室级"。',
      titleOrder: '品类 → 关键参数 → 兼容/场景',
      lex: {
        en: ['spec', 'tolerance', 'load-rated', 'compatible with', 'measured', 'modular'],
        de: ['Spezifikation', 'Toleranz', 'Traglast', 'kompatibel', 'messbar'],
        pt: ['especificação', 'tolerância', 'capacidade', 'compatível', 'modular'],
        es: ['especificación', 'tolerancia', 'capacidad de carga', 'compatible', 'modular'],
        ja: ['仕様', '寸法', '耐荷重', '対応'],
        ko: ['스펙', '치수', '하중', '호환'],
        vi: ['thông số', 'kích thước', 'tải trọng', 'tương thích']
      },
      avoid: {
        en: ['military-grade', 'aerospace-grade', 'unbeatable'],
        de: ['Militärqualität', 'unschlagbar'],
        pt: ['grau militar', 'imbatível'],
        es: ['grado militar', 'invencible'],
        ja: ['ミリタリー級', '最強'],
        ko: ['밀리터리급', '최강'],
        vi: ['chuẩn quân đội', 'vô địch']
      }
    }
  ];

  function toneById(id) {
    for (var i = 0; i < TONES.length; i++) if (TONES[i].id === id) return TONES[i];
    return null;
  }

  /* ---------- 品类 × 市场 匹配度（1–5，规则推断，非市场数据） ---------- */
  var FIT = {
    electronics: { DE: 4, US: 5, BR: 3, JP: 4, KR: 4, VN: 3 },
    apparel: { DE: 3, US: 4, BR: 4, JP: 3, KR: 3, VN: 4 },
    home: { DE: 4, US: 5, BR: 3, JP: 3, KR: 3, VN: 3 },
    beauty: { DE: 3, US: 4, BR: 5, JP: 3, KR: 3, VN: 4 },
    foodcontact: { DE: 4, US: 4, BR: 3, JP: 4, KR: 4, VN: 3 },
    toys: { DE: 3, US: 4, BR: 3, JP: 3, KR: 3, VN: 3 },
    outdoor: { DE: 4, US: 5, BR: 3, JP: 3, KR: 3, VN: 3 },
    autoparts: { DE: 3, US: 5, BR: 5, JP: 3, KR: 3, VN: 4 },
    stationery: { DE: 3, US: 3, BR: 4, JP: 4, KR: 4, VN: 4 },
    pet: { DE: 4, US: 5, BR: 3, JP: 4, KR: 4, VN: 3 },
    other: { DE: 3, US: 3, BR: 3, JP: 3, KR: 3, VN: 3 },
  };

  TS.DATA = {
    LEVEL: LEVEL,
    EVIDENCE: EVIDENCE,
    CATEGORIES: CATEGORIES,
    MARKETS: MARKETS,
    RULES: RULES,
    INTEL: INTEL,
    LOCALIZE: LOCALIZE,
    FIT: FIT,
    TONES: TONES,
    REF_ASOF: REF_ASOF,
    RULES_META: RULES_META,
    reviewDue: reviewDue,
    effText: effText,
    effCoverage: effCoverage,
    toneById: toneById,
    refMissing: function () {
      return REF_MISSING.slice();
    },
    catById: function (id) {
      for (var i = 0; i < CATEGORIES.length; i++) if (CATEGORIES[i].id === id) return CATEGORIES[i];
      return CATEGORIES[CATEGORIES.length - 1];
    },
    /* 只有能出结论的市场才允许被选中。soon 的那些连引擎都不该见到——
       让一个没有规则库的代码流进引擎，出来就是一份空壳报告。 */
    usableMarkets: function () {
      return MARKETS.filter(function (m) {
        return !m.soon;
      });
    },
    soonMarkets: function () {
      return MARKETS.filter(function (m) {
        return !!m.soon;
      });
    },
    marketByCode: function (code) {
      for (var i = 0; i < MARKETS.length; i++) if (MARKETS[i].code === code) return MARKETS[i];
      return null;
    }
  };
})(window.TS);

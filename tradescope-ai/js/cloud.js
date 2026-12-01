/* TradeScope AI — 云服务接入层（Auth + Database + Storage 共用同一个 client）
 *
 * 设计要点：
 * 1. 只初始化一个 client，四个模块共用。身份由 SDK 自己带到 database / storage，
 *    业务代码里不要手传 token、owner_id、用户 id。
 * 2. SDK 优先从本地 vendor/ 加载（大陆网络访问 jsdelivr 经常失败），
 *    本地缺失时才回落到 CDN，不把运行时的成败押在第三方 CDN 上。
 * 3. endpoint / publishableKey 只来自开通云服务时下发的 publicConfig，
 *    不从 location 推断、不写死成别的域名。
 */
window.TS = window.TS || {};

(function (TS) {
  'use strict';

  /* 开通云服务时下发的 publicConfig（可公开，不含任何密钥） */
  var CONFIG = {
    endpoint: 'https://tradescope-ai.app.workbuddy.host',
    oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
    publishableKey: 'wbpk_dLYgPfkpn8eRQ1QC3fE6Ka_3QJ8svwqDtTxoLAe26BotZwIAdFaFwkP'
  };

  var CDN_FALLBACK =
    'https://cdn.jsdelivr.net/npm/@tencent-ai/workbuddy-cloud-sdk@dev/lib/index.global.js';

  var client = null;
  var session = null;
  var listeners = [];
  var lastWho = ''; /* 登录时填的手机号/邮箱，只用于显示「是谁」——见 setLoginHint */

  /* 手机号打码：13800138000 → 138****8000。
     邮箱原样返回（它本来就不是私密号码，而且用户要靠它认出是哪个账号）。
     owner_name、右上角、管理页都用这一份，避免同一个人在三处显示成三种样子。 */
  function maskWho(s) {
    if (!s) return '';
    if (String(s).indexOf('@') > -1) return String(s);
    var d = String(s).replace(/[^\d]/g, '');
    if (d.length === 11) return d.slice(0, 3) + '****' + d.slice(7);
    return String(s);
  }

  /* ------------------------------------------------------------------
     云存储的跨域坑（2026-11 实测，不是猜测）
     ----------------------------------------------------------------
     网关 /storage 路由的 Access-Control-Allow-Headers 只放行
     authorization / content-type / x-wb-webapp-access-key，
     但 storage-js 每次请求都会多带两个：
       · x-client-info: storage-js/2.x   —— 每个请求都带
       · x-upsert: false                 —— 每次上传都带
     这两个头不在白名单里，preflight 就被判不合格，浏览器直接掐掉真实请求
     （ERR_FAILED → "Failed to fetch"）。

     排查时最容易走错的地方：同样一次 POST，在浏览器外用 Node 发，
     multipart、裸二进制、12KB 还是 12 字节，全部 200。所以这不是服务端
     不接受上传，纯粹是浏览器侧的 CORS 头校验，而且报错完全看不出原因。

     这两个头都不参与鉴权（一个是遥测标识，一个是 upsert 开关，默认 false
     与我们的行为一致——每张图都用新路径，不需要覆盖）。所以在请求离开
     浏览器之前摘掉它们。范围严格限定在 /.cloud/storage/，不碰数据库。
     ------------------------------------------------------------------ */
  (function stripStorageBlockedHeaders() {
    if (typeof window.fetch !== 'function') return;
    var raw = window.fetch;
    if (raw.__tsStripped) return;

    /* 网关 preflight 白名单之外的请求头，都会让整次请求失败 */
    var BLOCKED = ['x-client-info', 'x-upsert'];

    function clean(obj) {
      var copy = {};
      Object.keys(obj).forEach(function (k) {
        if (BLOCKED.indexOf(k.toLowerCase()) < 0) copy[k] = obj[k];
      });
      return copy;
    }

    function patched(input, init) {
      var url = typeof input === 'string' ? input : input && input.url ? input.url : '';
      if (url && url.indexOf('/.cloud/storage/') >= 0 && init && init.headers) {
        var h = init.headers;
        try {
          if (typeof Headers !== 'undefined' && h instanceof Headers) {
            BLOCKED.forEach(function (k) {
              h.delete(k);
            });
          } else if (Object.prototype.toString.call(h) === '[object Array]') {
            init.headers = h.filter(function (pair) {
              return BLOCKED.indexOf(String(pair[0]).toLowerCase()) < 0;
            });
          } else {
            init.headers = clean(h);
          }
        } catch (e) {
          /* 摘头失败不阻断请求，让服务端去判定 */
        }
      }
      return raw.call(this, input, init);
    }
    patched.__tsStripped = true;
    window.fetch = patched;
  })();

  function hasSdk() {
    return !!(window.WorkBuddyCloud && typeof window.WorkBuddyCloud.createWorkBuddyCloud === 'function');
  }

  /* SDK 兜底加载：本地 vendor 没起来时才走 CDN */
  function ensureSdk() {
    if (hasSdk()) return Promise.resolve(true);
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('云服务组件加载超时。请检查网络后刷新页面。'));
      }, 10000);
      s.src = CDN_FALLBACK;
      s.onload = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        hasSdk() ? resolve(true) : reject(new Error('云服务组件加载异常，请刷新页面重试。'));
      };
      s.onerror = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(new Error('云服务组件加载失败（本地与 CDN 都不可用）。请检查网络后刷新。'));
      };
      document.head.appendChild(s);
    });
  }

  function clientOf() {
    if (client) return client;
    if (!hasSdk()) throw new Error('云服务组件未就绪');
    client = window.WorkBuddyCloud.createWorkBuddyCloud({
      endpoint: CONFIG.endpoint,
      oauthRelayBaseUrl: CONFIG.oauthRelayBaseUrl,
      publishableKey: CONFIG.publishableKey
    });
    return client;
  }

  /* 把 SDK 的稳定错误类别翻成人话；程序判断一律看 kind，message 只用来兜底 */
  function errText(err, fallback) {
    if (!err) return fallback || '未知错误';
    var kind = err.kind || '';
    var msg = err.message || '';

    /* 先按已知具体情形识别：上游的 RPC 原文夹带 Go 格式化残片，绝不能直出 */

    /* 邮箱验证码有三个坑，用户从报错里看不出来，所以逐条说清楚：
       1. 码与「这一次发码」绑定，重新发送会让上一封的码作废；
       2. 码 10 分钟过期；
       3. 新用户验码通过后还要再建一次账号，那一步失败跟码无关。
       这三件事原来都被压成“验证码不对”，新用户会陷在死循环里。 */
    if (/verification code does not match/i.test(msg)) {
      return '这串码对不上。最常见的原因是它来自更早的那封邮件——重新发送会让上一封的码立即作废，请用最新一封里的码；也可能是超过 10 分钟了。点“重新发送”拿一个最新的。';
    }
    if (/code.*expired|expired.*code/i.test(msg)) {
      return '验证码已过期（10 分钟有效）。点“重新发送”拿一个新的。';
    }
    if (/already.*(regist|exist)|user.*already|account.*exist/i.test(msg)) {
      return '这个邮箱已经注册过了，但这次没能直接登进去。刷新页面后再走一次登录；如果一直这样，停在这里别反复试，告诉我。';
    }
    if (/verification.*token|signup|sign.?up/i.test(msg)) {
      return '验证码是对的，但建账号那一步被服务端拒了。这不是你输错了，刷新后重试一次；仍然不行就告诉我，我去查服务端。';
    }
    if (/invalid.*verification/i.test(msg)) {
      return '验证码没有被接受。点“重新发送”拿一个最新的再填。';
    }
    if (/too many|rate.?limit|429/i.test(msg)) return '请求太频繁，等一分钟再试';
    /* 数据库侧的英文原文不能直出：用户看不懂，还会以为是自己在输入框里填错了 */
    if (/row-level security|permission denied|42501/i.test(msg)) {
      return '服务端拒绝了这次写入：这条数据不属于当前账号，或登录已经过期。刷新后重新登录再试';
    }
    if (/duplicate key|unique constraint|23505/i.test(msg)) return '这条记录已经存在，已改为更新';
    if (/value too long|payload|request entity too large|\b413\b/i.test(msg)) {
      return '这条数据体积太大，服务端没收。图片或描述可以再精简一点';
    }
    if (/invalid input syntax|22p02|23502|null value/i.test(msg)) {
      return '数据格式不对，服务端没收（可能是某个字段类型不匹配）。刷新后重试，仍然不行就告诉我';
    }
    if (/invalid.*email|email.*(invalid|not valid)/i.test(msg)) return '这个邮箱不被接受，换一个常用邮箱试试';
    if (/failed to fetch|networkerror|load failed/i.test(msg)) {
      return '请求被中断：多半是没登录时访问了受保护的文件，或网络/CORS 被拦。刷新后重新登录再试';
    }
    if (err.name === 'CloudStoragePathError') return msg;
    if (err.name === 'StorageApiError' && /403|denied|permission/i.test(msg)) return '没有权限操作这个文件';

    /* 再看稳定类别 */
    if (kind === 'unauthenticated') return '登录已失效，请重新登录';
    if (kind === 'permission-denied') return '没有权限访问这条数据（可能不属于当前账号）';
    if (kind === 'not-found') return '数据不存在，可能已被删除';
    if (kind === 'credits-exhausted') return '云资源额度已用完，数据读写暂时不可用';
    if (kind === 'rate-limited') return '操作太频繁，请稍等几秒再试';
    if (kind === 'backend-unavailable') return '云服务暂时不可用，稍后重试';
    if (kind === 'network') return '网络不通：可能是离线、DNS 或跨域被拦。检查网络后重试';

    /* 兜底：宁可给一句人话，也不要把 RPC 报错原样抛给用户 */
    if (!msg || /%!\(|rpc error|invalidargument|desc =/i.test(msg)) return fallback || '操作没成功，请重试';
    return msg || fallback || '操作失败';
  }

  function setSession(s) {
    session = s || null;
    listeners.forEach(function (fn) {
      try {
        fn(session);
      } catch (e) {}
    });
  }

  /* 首次拿到登录态；同时订阅后续变化（含其他标签页登出） */
  var booted = null;
  function boot() {
    if (booted) return booted;
    booted = ensureSdk()
      .then(function () {
        var c = clientOf();
        try {
          c.auth.onAuthStateChange(function (event, s) {
            setSession(s);
          });
        } catch (e) {}
        return c.auth.getSession();
      })
      .then(function (res) {
        if (res && res.error) {
          setSession(null);
          return null;
        }
        setSession(res && res.data ? res.data : null);
        return session;
      })
      .catch(function () {
        setSession(null);
        return null;
      });
    return booted;
  }

  function reqSession() {
    return boot().then(function () {
      return session;
    });
  }

  /* rpc 的返回可能是裸对象，也可能被网关包成单元素数组，标量（boolean）同样可能被包。
     统一在这里拆一层，业务代码就不用每处都写 Array.isArray。
     失败一律折成 { ok:false, message }，不让上层拿 undefined 去判断。 */
  function rpcJson(name, args) {
    return boot()
      .then(function () {
        return clientOf()
          .database.rpc(name, args)
          .then(function (res) {
            if (res && res.error) {
              return { ok: false, reason: 'error', message: errText(res.error, '服务端没有响应这次操作') };
            }
            var d = res && res.data;
            if (Object.prototype.toString.call(d) === '[object Array]') d = d[0];
            return d;
          });
      })
      .catch(function (e) {
        return { ok: false, reason: 'error', message: errText(e, '网络不通，这次操作没发出去') };
      });
  }

  var cloud = {
    CONFIG: CONFIG,
    ensureSdk: ensureSdk,
    client: clientOf,
    errText: errText,

    boot: boot,
    session: reqSession,
    current: function () {
      return session;
    },
    signedIn: function () {
      return !!session;
    },
    onChange: function (fn) {
      listeners.push(fn);
      if (session) fn(session);
      return function () {
        listeners = listeners.filter(function (x) {
          return x !== fn;
        });
      };
    },

    /* ---- 验证码登录（手机号 / 邮箱同一套流程，无需密码） ----
     * 传字符串时按有没有 @ 自动分流：有 @ 走邮箱，没有就走手机号（11 位国内号）。
     * 也可以直接传 { phone } 或 { email }。
     */
    sendCode: function (target) {
      var p;
      if (typeof target === 'string') {
        p = target.indexOf('@') > -1 ? { email: target } : { phone: target };
      } else {
        p = target || {};
      }
      return boot().then(function () {
        return clientOf().auth.sendOtp(p);
      });
    },
    verifyCode: function (p) {
      var body = {
        verificationId: p.verificationId,
        isExistingUser: !!p.isExistingUser,
        token: p.token
      };
      if (p.phone) body.phone = p.phone;
      else body.email = p.email;
      return boot().then(function () {
        return clientOf()
          .auth.verifyOtp(body)
          .then(function (res) {
            if (res && res.data) setSession(res.data);
            return res;
          });
      });
    },
    signOut: function () {
      return boot().then(function () {
        return clientOf()
          .auth.signOut()
          .then(function (res) {
            setSession(null);
            return res;
          });
      });
    },

    /* ---- 邀请码与每日额度 ----
     * 两张表都不让前端直接读写：
     *   · ts_invite 的 SELECT 权限已收回，前端拿不到码表——否则所有人都能看到所有码；
     *   · 每日上限写死在 ts_use_quota() 里，不从客户端传参。传参就能被改，限额等于没有。
     * 两个函数都返回 JSON：{ ok, reason, used, limit, left, day }。
     * rpc 的返回可能是裸对象，也可能被网关包成单元素数组，两种都兜住。
     */
    redeemInvite: function (code) {
      return boot().then(function () {
        return clientOf()
          .database.rpc('ts_redeem_invite', { p_code: code })
          .then(function (res) {
            if (res && res.error) {
              return { ok: false, reason: 'error', message: errText(res.error, '邀请码校验失败') };
            }
            var d = res && res.data;
            if (Object.prototype.toString.call(d) === '[object Array]') d = d[0];
            return d || { ok: false, reason: 'error' };
          });
      });
    },
    useQuota: function () {
      return boot().then(function () {
        return clientOf()
          .database.rpc('ts_use_quota')
          .then(function (res) {
            if (res && res.error) {
              return { ok: false, reason: 'error', message: errText(res.error, '额度检查失败') };
            }
            var d = res && res.data;
            if (Object.prototype.toString.call(d) === '[object Array]') d = d[0];
            return d || { ok: false, reason: 'error' };
          });
      });
    },

    /* 把「今天这个人来过」记进用量表。只写名字，不动 used——
       额度只由 ts_use_quota() 扣，这里多扣一次等于白送一次。
       用途是让人能看出「谁在用」，而不是一串 uid。失败不影响任何流程。 */
    touchIdentity: function (name) {
      return boot().then(function () {
        return clientOf().database.rpc('ts_touch_identity', { p_name: name || '' });
      });
    },

    /* ---- 管理员 ----
     * 判定和全部跨用户查询都在数据库函数里做，前端只负责显示。
     * 为什么不在前端判断：前端的「是不是管理员」只是一句 if，改一行 JS 就绕过去了；
     * 真正的门在那几个 SECURITY DEFINER 函数的第一行（不是管理员就直接返回 forbidden）。
     * 所以这里所有调用都返回 jsonb，前端一律先看 ok 字段。
     */
    isAdmin: function () {
      return rpcJson('ts_is_admin');
    },
    claimAdmin: function (secret) {
      return rpcJson('ts_admin_claim', { p_secret: secret || '' });
    },
    adminOverview: function () {
      return rpcJson('ts_admin_overview');
    },
    adminRecords: function (q, limit) {
      return rpcJson('ts_admin_records', { p_q: q || '', p_limit: limit || 50 });
    },
    adminDeleteRecord: function (id) {
      return rpcJson('ts_admin_delete_record', { p_id: id });
    },
    adminInvites: function () {
      return rpcJson('ts_admin_invites');
    },
    adminCreateInvite: function (code, max, note) {
      return rpcJson('ts_admin_create_invite', { p_code: code || '', p_max: max || 10, p_note: note || '' });
    },

    adminList: function () {
      return rpcJson('ts_admin_list');
    },
    adminGrant: function (name) {
      return rpcJson('ts_admin_grant_by_name', { p_name: name || '' });
    },
    adminRevoke: function (ownerId) {
      return rpcJson('ts_admin_revoke', { p_owner_id: ownerId || '' });
    },
    adminRotateSecret: function () {
      return rpcJson('ts_admin_rotate_secret');
    },

    /* ---- 账号合并 ----
     * 手机号登录和邮箱登录在系统眼里是两个人（平台 SDK 没有「一个账号绑两个身份」的接口），
     * 所以这里的做法不是合并身份，而是让两个身份共享同一份数据：
     * ts_identity 记「谁属于谁」，数据库权限按 ts_family_ids() 放行。
     *
     * 关键在于：**前端所有查询一行都没改**。改的是行级权限那几条策略，
     * 查 ts_records 时只要 owner_id 落在这个家庭里就可见。
     * 这也是为什么这个功能必须先改数据库、后改界面——反过来的话，界面做完了数据还是各看各的。
     */
    mergeStatus: function () {
      return rpcJson('ts_merge_status');
    },
    mergeStart: function () {
      return rpcJson('ts_merge_start');
    },
    mergeClaim: function (code) {
      return rpcJson('ts_merge_claim', { p_code: code || '' });
    },
    mergeLeave: function () {
      return rpcJson('ts_merge_leave');
    },

    db: function () {
      return clientOf().database;
    },
    storage: function () {
      return clientOf().storage;
    },
    userId: function () {
      return (session && session.user && session.user.id) || '';
    },
    /* 验证码登录拿到的 session.user 里没有 name / email / phone
       （SDK 文档明说：provider 没给就没有，不能编一个）。
       但右上角和用量表都需要认出「是谁」，所以把用户登录时填的那个手机号/邮箱记在本地，
       按 uid 分键存一份，刷新后还能读到。它不是身份凭证，只用来显示。
       手机号在显示时打码：138****8000。存全文是因为他自己要看得出是哪个号，
       但写进 owner_name 给人看的地方一律用打码后的。 */
    setLoginHint: function (who) {
      if (!who) return;
      lastWho = who;
      try {
        var uid = cloud.userId();
        if (uid) localStorage.setItem('ts.who.' + uid, who);
      } catch (e) {}
    },
    maskWho: maskWho,
    displayName: function () {
      if (!session || !session.user) return '';
      if (!lastWho) {
        try {
          var uid = session.user.id;
          if (uid) lastWho = localStorage.getItem('ts.who.' + uid) || localStorage.getItem('ts.email.' + uid) || '';
        } catch (e) {}
      }
      return maskWho(lastWho || session.user.name || session.user.phone || session.user.email) || '已登录用户';
    }
  };

  TS.cloud = cloud;
})(window.TS);

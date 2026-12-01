/* TradeScope AI — 云端持久化层
 *
 * 一个商品一次分析 = ts_records 里的一行；payload 存完整快照，索引列供历史列表使用。
 * 图片存云存储 users/<uid>/products/...，记录里保存对象路径，显示时换签名地址。
 *
 * 三条硬规则：
 * 1. 不传 owner_id —— 表用 DEFAULT auth.uid() 填，RLS 用 WITH CHECK 兜底。
 * 2. 任何写操作失败都要抛出去，不能静默吞掉（否则用户以为存上了）。
 * 3. 登录前不碰数据库与存储，由上层弹登录框。
 */
window.TS = window.TS || {};

(function (TS) {
  'use strict';

  var TABLE = 'ts_records';
  var URL_TTL = 3600;

  var urlCache = {}; /* path -> { url, exp } */
  var thumbCache = {}; /* path -> dataURL（旧版本地图，仅迁移期用） */
  var knownUpdated = Object.create(null); /* recordId -> 我们上次读到/写下的 updated_at */
  var noteListeners = [];

  /* 「还有多久算快过期」：默认 TTL 下是 10 分钟，短 TTL 下按比例缩短 */
  function urlStaleWindow() {
    return Math.min(600, Math.max(30, Math.round(URL_TTL * 0.2))) * 1000;
  }

  /* 从签名地址里读出真实到期时间（毫秒），读不到返回 0。
     token 是标准 JWT，payload 段有 exp（Unix 秒）。为什么要读：
     URL_TTL 只是我们「请求」的有效期，服务端可以封顶或改短。一旦真实有效期比我们以为的短，
     缓存就会活得比地址久 → 用户看到一张空白图，而我这边「缓存命中」一切正常，找不到原因。 */
  function urlExpiry(url) {
    try {
      var m = /[?&]token=([^&]+)/.exec(String(url || ''));
      if (!m) return 0;
      var seg = decodeURIComponent(m[1]).split('.')[1];
      if (!seg) return 0;
      var b64 = seg.replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      var payload = JSON.parse(atob(b64));
      var exp = Number(payload && payload.exp);
      return exp > 0 ? exp * 1000 : 0;
    } catch (e) {
      return 0;
    }
  }

  function uid(prefix) {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function unwrap(res, fallback) {
    if (res && res.error) {
      var e = new Error(TS.cloud.errText(res.error, fallback));
      e.kind = res.error.kind;
      throw e;
    }
    return res ? res.data : null;
  }

  function noSession() {
    var e = new Error('请先登录再操作');
    e.kind = 'unauthenticated';
    return e;
  }

  var ready = TS.cloud.boot().then(function () {
    return 'cloud';
  });

  function withSession(fn) {
    return ready.then(function () {
      if (!TS.cloud.userId()) throw noSession();
      return fn();
    });
  }

  /* blob -> 缩图 -> dataURL。
     给模型看图不需要原图：768px 长边足够判断品类、外观、结构，
     但把 base64 体积压到 100KB 上下，既快也不容易被网关拒绝。 */
  function shrinkToDataUrl(blob, maxEdge, quality) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          var scale = Math.min(1, maxEdge / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * scale));
          var ch = Math.max(1, Math.round(h * scale));
          var cv = document.createElement('canvas');
          cv.width = cw;
          cv.height = ch;
          var ctx = cv.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          URL.revokeObjectURL(url);
          resolve(cv.toDataURL('image/jpeg', quality || 0.82));
        } catch (e) {
          URL.revokeObjectURL(url);
          reject(e);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('这张图解码失败，换一张试试'));
      };
      img.src = url;
    });
  }

  /* ---------------- 行 <-> 记录 ---------------- */

  function toRow(record) {
    var p = record.product || {};
    var score = record.result && record.result.score ? record.result.score : null;
    var images = p.imageIds || [];
    return {
      client_id: record.id,
      product_name: (p.name || '未命名商品').slice(0, 200),
      category: p.category || null,
      markets: record.targetMarkets || [],
      score: score && typeof score.total === 'number' ? Math.round(score.total) : null,
      verdict: score && score.verdict ? score.verdict.label : null,
      status: record.status || 'analyzed',
      cover_path: images.length ? images[0] : null,
      payload: record,
      updated_at: new Date().toISOString()
    };
  }

  function fromRow(row) {
    var rec = row.payload || {};
    rec.id = row.client_id;
    rec.createdAt = row.created_at || rec.createdAt;
    rec.updatedAt = row.updated_at || rec.updatedAt;
    /* 记下「这一版是谁写的」，下次保存时用它判断别处有没有动过 */
    if (row.updated_at) knownUpdated[rec.id] = row.updated_at;
    return rec;
  }

  /* ---------------- 多设备并发 ----------------
   * 两个人（或两台设备）同时编辑同一条记录时，谁最后写谁的内容留下。
   * 但有一类数据不能这样丢：模型结果。它要跑十几秒到几十秒，
   * 被一次「顺手勾个合规项」无声盖掉，代价远高于改错一个字。
   * 所以规则定成这样：
   *   · 用户填的东西（商品信息、合规勾选、市场）—— 最后一次操作说了算；
   *   · 模型结果 —— 谁的完成时间更晚、完成的块更多，就用谁的。
   * 只并模型块，不去猜用户的意图：没有逐字段时间戳时，
   * 「对方勾了、我取消了」和「对方取消了、我勾了」长得一模一样，猜错就是撤回用户的操作。
   */
  function aiStamp(ai) {
    if (!ai) return -1;
    var t = Date.parse(ai.finishedAt || '') || 0;
    return t;
  }

  function adoptRemoteAi(record, remotePayload) {
    var ra = remotePayload && remotePayload.result && remotePayload.result.ai;
    if (!ra) return false;
    var la = record.result && record.result.ai;
    /* 本机正在跑：这时的 ai 是「进行中的草稿」，别拿旧结果盖它 */
    if (la && !la.finishedAt && !la.interrupted) return false;
    var rT = aiStamp(ra);
    var lT = aiStamp(la);
    var rN = ra.total || 0;
    var lN = la ? la.total || 0 : 0;
    if (rT > lT || (rT === lT && rN > lN)) {
      record.result = record.result || {};
      record.result.ai = ra;
      return true;
    }
    return false;
  }

  /* ---------------- 记录 ---------------- */

  /* 同一条记录的写必须排队。
     saveRecord 是「先 update，命中 0 行再 insert」的两段式：两次并发写会双双
     update 到 0 行、双双 insert，第二条撞 (owner_id, client_id) 唯一约束。
     模型结果回写、勾选合规项、定价输入都会触发保存，撞上的概率不低。 */
  var writeChains = Object.create(null);
  function serialize(key, fn) {
    var prev = writeChains[key] || Promise.resolve();
    var run = prev.then(fn, fn); /* 前一次失败不能堵住后面的写 */
    var tail = run.then(
      function () {},
      function () {}
    );
    writeChains[key] = tail;
    tail.then(function () {
      if (writeChains[key] === tail) delete writeChains[key];
    });
    return run;
  }

  /* 写库时发现的「另一台设备也在动这条记录」的提示。界面把它翻成一句人话，
     不做成静默处理：用户有权知道自己的勾选有没有被别人盖过。 */
  function note(type, record) {
    noteListeners.forEach(function (fn) {
      try {
        fn(type, record);
      } catch (e) {}
    });
  }

  var store = {
    ready: ready,
    mode: function () {
      return 'cloud';
    },

    /* 订阅「保存时发现了另一台设备」的提示：'ai-adopted' / 'conflict' / 'revived' */
    onNote: function (fn) {
      noteListeners.push(fn);
      return function () {
        noteListeners = noteListeners.filter(function (x) {
          return x !== fn;
        });
      };
    },

    /* 仅供测试与调试：缩短签名有效期，用来真实验证「地址过期 → 自动换签」这段路 */
    setUrlTTL: function (sec) {
      URL_TTL = Math.max(1, Number(sec) || 3600);
      urlCache = {};
      return URL_TTL;
    },

    saveRecord: function (record) {
      /* prev 是这一版内容载入时的 updated_at：只读一次时间戳，就能知道
         我们手里的副本是不是已经落后于云端。空值 = 这条是本机新建的。 */
      var prev = knownUpdated[record.id] || record.updatedAt || '';
      /* 服务端回给我们的 updated_at。表上有触发器，真正落库的时间由服务器写，
         跟我们本机的时钟可能差几百毫秒——所以「我上次写到哪儿」要以它为准。 */
      var lastStamp = '';
      record.updatedAt = new Date().toISOString();
      if (!record.createdAt) record.createdAt = record.updatedAt;

      return serialize(record.id, function () {
        return withSession(function () {
          var db = TS.cloud.db();

          function write(rec) {
            return db
              .from(TABLE)
              .update(toRow(rec))
              .eq('client_id', rec.id)
              .select('client_id,updated_at')
              .then(function (res) {
                var rows = unwrap(res, '保存失败') || [];
                if (rows.length) {
                  lastStamp = rows[0].updated_at || '';
                  return rec;
                }
                return insertOrFix(rec);
              });
          }

          function insertOrFix(rec) {
            var ins = toRow(rec);
            ins.created_at = rec.createdAt;
            ins.owner_name = TS.cloud.displayName() || null;
            return db
              .from(TABLE)
              .insert(ins)
              .select('client_id,updated_at')
              .then(function (res2) {
                var back = unwrap(res2, '保存失败') || [];
                /* 插入被唯一约束挡回来说明别处已经写过一次，结果其实是对的，
                   不该让用户看到一条「保存失败」。再 update 一次即可。 */
                if (back.length) {
                  lastStamp = back[0].updated_at || '';
                  return rec;
                }
                return db
                  .from(TABLE)
                  .update(toRow(rec))
                  .eq('client_id', rec.id)
                  .select('client_id,updated_at')
                  .then(function (res3) {
                    var fixed = unwrap(res3, '保存失败') || [];
                    lastStamp = (fixed[0] && fixed[0].updated_at) || '';
                    return rec;
                  });
              });
          }

          if (!prev) return write(record);

          /* 只取时间戳（一列、几十字节），不把整条 payload 拉回来 */
          return db
            .from(TABLE)
            .select('client_id,updated_at')
            .eq('client_id', record.id)
            .maybeSingle()
            .then(function (res) {
              var row = unwrap(res, '读取记录失败');
              if (!row) {
                /* 别处删掉了：不拦着用户保存，但要说清楚这条是被谁弄回来的 */
                note('revived', record);
                return write(record);
              }
              /* prev 与 row.updated_at 都来自服务端，两边是同一把尺子，
                 所以 250 毫秒的余量只用来吸收时间戳精度，不再需要「1 秒以内算同步」。 */
              var gap = (Date.parse(row.updated_at) || 0) - (Date.parse(prev) || 0);
              if (gap <= 250) return write(record);
              /* 别处改过：只把模型结果并过来，用户填的东西仍以本次操作为准 */
              return db
                .from(TABLE)
                .select('payload')
                .eq('client_id', record.id)
                .maybeSingle()
                .then(function (res2) {
                  var full = unwrap(res2, '读取记录失败');
                  if (full && adoptRemoteAi(record, full.payload)) note('ai-adopted', record);
                  else note('conflict', record);
                  return write(record);
                })
                .catch(function () {
                  return write(record);
                });
            })
            .catch(function () {
              /* 读时间戳失败就不做判断，按原来的路径写——保存不能因为这个被挡 */
              return write(record);
            });
        });
      }).then(function (rec) {
        /* 以服务端落库时间作为「我这一版」的基准，下次保存才知道别人有没有动过 */
        knownUpdated[rec.id] = lastStamp || rec.updatedAt;
        return rec;
      });
    },

    getRecord: function (id) {
      return withSession(function () {
        return TS.cloud
          .db()
          .from(TABLE)
          .select('client_id,payload,created_at,updated_at')
          .eq('client_id', id)
          .maybeSingle()
          .then(function (res) {
            var row = unwrap(res, '读取记录失败');
            return row ? fromRow(row) : null;
          });
      });
    },

    /* 历史列表只需要几个索引列。整条 payload 现在含模型结果（每市场两段文本），
       一次拉 200 条会到几 MB，列表页首屏会明显变慢——所以列表走这个轻查询。 */
    listSummaries: function () {
      return withSession(function () {
        return TS.cloud
          .db()
          .from(TABLE)
          .select('client_id,product_name,category,markets,score,verdict,status,cover_path,created_at,updated_at')
          .order('created_at', { ascending: false })
          .limit(300)
          .then(function (res) {
            var rows = unwrap(res, '读取历史失败') || [];
            return rows.map(function (r) {
              return {
                id: r.client_id,
                createdAt: r.created_at,
                updatedAt: r.updated_at,
                product: {
                  name: r.product_name,
                  category: r.category,
                  imageIds: r.cover_path ? [r.cover_path] : []
                },
                targetMarkets: r.markets || [],
                status: r.status,
                summary: true,
                result: {
                  score: {
                    total: typeof r.score === 'number' ? r.score : 0,
                    verdict: { label: r.verdict || '' }
                  }
                }
              };
            });
          });
      });
    },

    listRecords: function () {
      return withSession(function () {
        return TS.cloud
          .db()
          .from(TABLE)
          .select('client_id,payload,created_at,updated_at,score')
          .order('created_at', { ascending: false })
          .limit(60)
          .then(function (res) {
            var rows = unwrap(res, '读取历史失败') || [];
            return rows.map(fromRow);
          });
      });
    },

    deleteRecord: function (id) {
      return withSession(function () {
        return store
          .getRecord(id)
          .then(function (rec) {
            var images = (rec && rec.product && rec.product.imageIds) || [];
            return images.length ? store.deleteImages(images) : null;
          })
          .then(function () {
            return TS.cloud
              .db()
              .from(TABLE)
              .delete()
              .eq('client_id', id)
              .select('client_id')
              .then(function (res) {
                var rows = unwrap(res, '删除失败') || [];
                return rows.length > 0;
              });
          });
      });
    },

    count: function () {
      return withSession(function () {
        return TS.cloud
          .db()
          .from(TABLE)
          .select('client_id', { count: 'exact', head: true })
          .then(function (res) {
            if (res && res.error) throw new Error(TS.cloud.errText(res.error, '统计失败'));
            /* 网关回不回 count 不由我们定。没回就退一步数轻列表，
               宁可多打一次请求，也别让侧栏挂一个不知道对错的数字。 */
            if (res && typeof res.count === 'number') return res.count;
            return store.listSummaries().then(function (rows) {
              return rows.length;
            });
          });
      });
    },

    /* 清空全部时只要 id。用 listSummaries 会带上索引列、exportAll 会带完整 payload，
       记录一多就是几 MB——为了删而先下载一遍，在慢网下等于把删除拖成两次大传输。 */
    listIds: function () {
      return withSession(function () {
        return TS.cloud
          .db()
          .from(TABLE)
          .select('client_id')
          .order('created_at', { ascending: false })
          .limit(2000)
          .then(function (res) {
            return (unwrap(res, '读取记录失败') || []).map(function (r) {
              return r.client_id;
            });
          });
      });
    },

    /* ---------------- 图片（云存储） ---------------- */
    putImage: function (blob, meta) {
      return withSession(function () {
        var type = (meta && meta.type) || blob.type || 'image/jpeg';
        var ext = type.indexOf('png') >= 0 ? 'png' : type.indexOf('webp') >= 0 ? 'webp' : 'jpg';
        var day = new Date().toISOString().slice(0, 10);
        var path = TS.cloud.storage().userPath(
          TS.cloud.userId(),
          'products/' + day + '/' + uid('img_') + '.' + ext
        );
        return TS.cloud
          .storage()
          .upload(path, blob, {
            contentType: type,
            cacheControl: '3600'
          })
          .then(function (res) {
            unwrap(res, '图片上传失败');
            return path;
          });
      });
    },

    /* 兼容旧接口：返回可直接放进 <img> 的地址 */
    getImage: function (id) {
      if (!id) return Promise.resolve(null);
      return store.imageURL(id).then(function (url) {
        return url ? { id: id, url: url } : null;
      });
    },

    deleteImage: function (id) {
      if (!id) return Promise.resolve(false);
      if (id.indexOf('users/') !== 0) return Promise.resolve(true); /* 旧本地图，忽略 */
      return withSession(function () {
        return TS.cloud
          .storage()
          .remove([id])
          .then(function (res) {
            unwrap(res, '图片删除失败');
            delete urlCache[id];
            return true;
          });
      }).catch(function () {
        return false;
      });
    },

    deleteImages: function (ids) {
      var list = (ids || []).filter(function (x) {
        return x && x.indexOf('users/') === 0;
      });
      if (!list.length) return Promise.resolve(true);
      return withSession(function () {
        return TS.cloud
          .storage()
          .remove(list)
          .then(function (res) {
            unwrap(res, '图片删除失败');
            return true;
          });
      }).catch(function () {
        return false;
      });
    },

    imageURL: function (id, force) {
      if (!id) return Promise.resolve('');
      if (id.indexOf('users/') !== 0) {
        /* 迁移期的旧本地图 */
        return legacyImageURL(id);
      }
      var hit = urlCache[id];
      if (!force && hit && hit.exp > Date.now()) return Promise.resolve(hit.url);
      return TS.cloud
        .storage()
        .createSignedUrl(id, URL_TTL)
        .then(function (res) {
          var data = unwrap(res, '图片地址获取失败');
          var url = (data && data.signedUrl) || '';
          if (url) {
            /* 以 token 里的 exp 为准；读不到才退回「按请求的 TTL 估算」。
               until = 服务端真实到期，exp = 我们不再复用的时刻（提前 margin 秒换签）。 */
            var real = urlExpiry(url);
            var born = Date.now();
            var ttl = real ? Math.max(1, Math.round((real - born) / 1000)) : URL_TTL;
            var until = real || born + ttl * 1000;
            var margin = Math.min(120, Math.max(1, Math.round(ttl * 0.2))) * 1000;
            urlCache[id] = { url: url, born: born, ttl: ttl, until: until, exp: until - margin };
          }
          return url;
        })
        .catch(function () {
          return '';
        });
    },

    /* 签名地址快到期了吗。界面用它决定要不要主动换签——
       1 小时 TTL 是服务端给的，页面挂久了图会变空白，这是必须兜住的。 */
    urlStale: function (id) {
      if (!id || id.indexOf('users/') !== 0) return false;
      var hit = urlCache[id];
      if (!hit) return true;
      /* 窗口按这条地址的真实有效期算，不按全局常量——服务端给 60 秒时，
         用 600 秒的窗口会让它从签发那一刻起就永远「快过期」，每 10 分钟白换一次。 */
      var win = hit.ttl ? Math.min(600, Math.max(30, Math.round(hit.ttl * 0.2))) * 1000 : urlStaleWindow();
      return hit.exp - Date.now() < win;
    },

    /* 仅供测试与调试：读出缓存里这条地址的真实有效期（秒），用来验证
       「我们以为的 TTL」和「服务端签发的 TTL」是不是同一个数 */
    urlTTLOf: function (id) {
      var hit = urlCache[id || ''];
      return hit ? hit.ttl : 0;
    },

    /* 给模型用的图：走 SDK 的 download 拿到 blob，再缩到 768px 转 dataURL。
       不用 fetch(签名地址) 是为了不赌跨域；签名地址只留给 <img> 显示。
       模型服务需要的是能直接读的字节，超大会拖慢甚至被拒。 */
    imageForModel: function (id) {
      if (!id) return Promise.resolve('');
      if (id.indexOf('users/') !== 0) return legacyImageURL(id);
      return withSession(function () {
        return TS.cloud
          .storage()
          .download(id)
          .then(function (res) {
            var blob = unwrap(res, '图片读取失败');
            if (!blob) throw new Error('图片内容是空的');
            return shrinkToDataUrl(blob, 768, 0.82);
          });
      });
    },

    exportAll: function () {
      /* 导出要全量，不能跟着列表页的 60 条上限走 */
      return withSession(function () {
        return TS.cloud
          .db()
          .from(TABLE)
          .select('client_id,payload,created_at,updated_at')
          .order('created_at', { ascending: false })
          .limit(2000)
          .then(function (res) {
            return (unwrap(res, '导出失败') || []).map(fromRow);
          });
      }).then(function (rows) {
        return {
          schema: 'tradescope.export/v1',
          exportedAt: new Date().toISOString(),
          storage: 'cloud',
          owner: TS.cloud.displayName(),
          records: rows
        };
      });
    }
  };

  /* ---------------- 旧版本地数据（只读，用于一次性迁移） ---------------- */

  var legacyReady = null;
  var LEGACY_DB = 'tradescope';
  var LEGACY_STORES = ['records', 'images'];

  /* 打开旧库时要特别小心两件事：
     1. 版本号不能写死。旧版本代码已经不在手上，写死 1 的话，只要用户那个库
        不是 1 版（哪怕只差一个版本），open 就抛 VersionError，迁移会静默归零——
        数据明明还在，用户以为搬过去了，下次还得再搬。
        所以第一次不带版本打开，跟随库的真实版本。
     2. 迁移是只读的。只有「库是这一次新建的」才补空表，已有的库一律不碰。
     另外挂上 onversionchange 主动断开，免得以后升级这个库被我们卡住。 */
  function openLegacyDB() {
    if (legacyReady) return legacyReady;
    legacyReady = new Promise(function (resolve) {
      if (!window.indexedDB) return resolve(null);
      var settled = false;
      var timer = setTimeout(function () {
        settle(null);
      }, 4000);

      function settle(db) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(db || null);
      }

      function ask(version, onFail) {
        var req;
        try {
          req = version ? indexedDB.open(LEGACY_DB, version) : indexedDB.open(LEGACY_DB);
        } catch (e) {
          return onFail();
        }
        req.onblocked = function () {
          /* 另一个标签页攥着更旧版本的连接：这次放弃，下次登录再迁 */
          settle(null);
        };
        req.onupgradeneeded = function (e) {
          if (e.oldVersion) return;
          var db = e.target.result;
          LEGACY_STORES.forEach(function (n) {
            if (!db.objectStoreNames.contains(n)) db.createObjectStore(n, { keyPath: 'id' });
          });
        };
        req.onsuccess = function () {
          var db = req.result;
          db.onversionchange = function () {
            try {
              db.close();
            } catch (e) {}
          };
          settle(db);
        };
        req.onerror = function () {
          onFail();
        };
      }

      ask(null, function () {
        ask(1, function () {
          settle(null);
        });
      });
    });
    return legacyReady;
  }

  function legacyGetAll(storeName) {
    return openLegacyDB().then(function (db) {
      if (!db) return [];
      return new Promise(function (resolve) {
        try {
          var s = db.transaction(storeName, 'readonly').objectStore(storeName);
          var r = s.getAll();
          r.onsuccess = function () {
            resolve(r.result || []);
          };
          r.onerror = function () {
            resolve([]);
          };
        } catch (e) {
          resolve([]);
        }
      });
    });
  }

  function lsRecords() {
    try {
      var raw = localStorage.getItem('ts.records');
      return raw ? JSON.parse(raw) || [] : [];
    } catch (e) {
      return [];
    }
  }

  function lsImages() {
    try {
      var raw = localStorage.getItem('ts.images');
      return raw ? JSON.parse(raw) || {} : {};
    } catch (e) {
      return {};
    }
  }

  function dataURLToBlob(dataURL) {
    var parts = String(dataURL).split(',');
    var mime = /data:([^;]+)/.exec(parts[0]);
    var bin = atob(parts[1] || '');
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: (mime && mime[1]) || 'image/jpeg' });
  }

  function legacyImageURL(id) {
    if (thumbCache[id]) return Promise.resolve(thumbCache[id]);
    return legacyGetAll('images').then(function (rows) {
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].id === id && rows[i].blob) {
          var u = URL.createObjectURL(rows[i].blob);
          thumbCache[id] = u;
          return u;
        }
      }
      var imgs = lsImages();
      if (imgs[id] && imgs[id].dataURL) {
        thumbCache[id] = imgs[id].dataURL;
        return thumbCache[id];
      }
      return '';
    });
  }

  function legacyRecords() {
    return Promise.all([legacyGetAll('records'), Promise.resolve(lsRecords())]).then(function (both) {
      var seen = {};
      var out = [];
      both[0].concat(both[1]).forEach(function (r) {
        if (r && r.id && !seen[r.id]) {
          seen[r.id] = true;
          out.push(r);
        }
      });
      return out;
    });
  }

  /* 旧库里一共有多少张图（含没有被任何记录引用的孤儿图）。
     用来回答一个用户会问的问题：搬完之后，哪些东西没跟过来。 */
  function countLegacyImages() {
    return Promise.all([legacyGetAll('images'), Promise.resolve(lsImages())]).then(function (both) {
      var ids = {};
      (both[0] || []).forEach(function (r) {
        if (r && r.id) ids[r.id] = true;
      });
      Object.keys(both[1] || {}).forEach(function (k) {
        ids[k] = true;
      });
      return Object.keys(ids).length;
    });
  }

  /* 把旧版本地记录搬到云端：图片先上传，成功后整条写入。
   * 幂等：已存在的 client_id 直接跳过（所以失败重试是安全的）。
   * onProgress(done, total) 让界面能显示「搬到第几条」，而不是干等一条 toast。 */
  function migrateLegacy(onProgress) {
    var tick = typeof onProgress === 'function' ? onProgress : function () {};
    return withSession(function () {
      return legacyRecords().then(function (rows) {
        var stat = {
          total: rows.length,
          imported: 0,
          skipped: 0,
          failed: 0,
          images: 0,
          missingImages: 0,
          imageErrors: 0,
          orphanImages: 0,
          failedIds: []
        };
        if (!rows.length) return stat;

        return Promise.all([
          TS.cloud
            .db()
            .from(TABLE)
            .select('client_id')
            .then(function (res) {
              return unwrap(res, '') || [];
            }),
          countLegacyImages()
        ]).then(function (both) {
          var existing = {};
          both[0].forEach(function (r) {
            existing[r.client_id] = true;
          });
          var referenced = {};
          var done = 0;
          function step() {
            done++;
            try {
              tick(done, stat.total);
            } catch (e) {}
          }

          return rows
            .reduce(function (chain, rec) {
              return chain.then(function () {
                if (existing[rec.id]) {
                  /* 已经在云端：它的图也早传过了，算作「被引用」，不然孤儿图会多算 */
                  ((rec.product && rec.product.imageIds) || []).forEach(function (x) {
                    referenced[x] = true;
                  });
                  stat.skipped++;
                  step();
                  return null;
                }
                var images = (rec.product && rec.product.imageIds) || [];
                images.forEach(function (x) {
                  referenced[x] = true;
                });
                var uploaded = [];
                return images
                  .reduce(function (c2, imgId) {
                    return c2
                      .then(function () {
                        return resolveLegacyImage(imgId);
                      })
                      .then(function (blob) {
                        if (!blob) {
                          stat.missingImages++;
                          return null;
                        }
                        return store.putImage(blob).then(function (path) {
                          uploaded.push(path);
                          stat.images++;
                        });
                      })
                      .catch(function () {
                        /* 单张图失败不阻断整条记录，宁可留下文字部分 */
                        stat.imageErrors++;
                      });
                  }, Promise.resolve())
                  .then(function () {
                    if (rec.product) rec.product.imageIds = uploaded;
                    rec.migratedFrom = 'local';
                    return store.saveRecord(rec);
                  })
                  .then(function () {
                    stat.imported++;
                    existing[rec.id] = true;
                    step();
                  })
                  .catch(function (e) {
                    stat.failed++;
                    stat.failedIds.push(rec.id);
                    stat.lastError = (e && e.message) || '未知错误';
                    step();
                  });
              });
            }, Promise.resolve())
            .then(function () {
              /* 旧库里存在、但没有任何记录引用的图：搬不过去，如实计数 */
              stat.orphanImages = Math.max(0, both[1] - Object.keys(referenced).length);
              return stat;
            });
        });
      });
    });
  }

  function resolveLegacyImage(id) {
    if (!id) return Promise.resolve(null);
    return legacyGetAll('images').then(function (rows) {
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].id === id) {
          if (rows[i].blob) return rows[i].blob;
          if (rows[i].dataURL) return dataURLToBlob(rows[i].dataURL);
        }
      }
      var imgs = lsImages();
      if (imgs[id] && imgs[id].dataURL) return dataURLToBlob(imgs[id].dataURL);
      return null;
    });
  }

  store.migrateLegacy = migrateLegacy;
  store.legacyCount = function () {
    return legacyRecords().then(function (r) {
      return r.length;
    });
  };

  /* ================= 图片压缩（与云端无关，逻辑不变） ================= */
  var media = {
    MAX_INPUT: 12 * 1024 * 1024,
    ACCEPT: ['image/jpeg', 'image/png', 'image/webp'],

    validate: function (file) {
      if (!file) return '没有选择文件';
      if (media.ACCEPT.indexOf(file.type) < 0) return '只支持 JPG / PNG / WEBP 格式';
      if (file.size > media.MAX_INPUT) return '图片超过 12MB，请先压缩或换一张';
      return null;
    },

    compress: function (file, maxDim) {
      maxDim = maxDim || 1400;
      return new Promise(function (resolve, reject) {
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          var scale = Math.min(1, maxDim / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * scale));
          var ch = Math.max(1, Math.round(h * scale));
          var canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          URL.revokeObjectURL(url);
          canvas.toBlob(
            function (blob) {
              if (!blob) {
                reject(new Error('图片处理失败，请换一张试试'));
                return;
              }
              resolve({ blob: blob, width: cw, height: ch });
            },
            'image/jpeg',
            0.85
          );
        };
        img.onerror = function () {
          URL.revokeObjectURL(url);
          reject(new Error('这张图片无法读取，可能已损坏'));
        };
        img.src = url;
      });
    }
  };

  TS.store = store;
  TS.media = media;
  TS.uid = uid;
})(window.TS);

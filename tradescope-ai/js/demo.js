/* TradeScope AI — 本地演示模式（demo）
 *
 * 为什么需要这一个文件
 * ------------------------------------------------------------------
 * 正式流程的头两关都依赖网络：`TS.cloud.boot()` 确认登录态、`store` 把记录写进云端。
 * 网络一断，boot 会安静地返回 null，页面弹出登录框；而登录要收验证码，收不到就停在第一屏。
 * 现场演示最怕的正是这个——不是功能坏了，是根本进不去。
 *
 * 所以这里做的事只有两件：**跳过登录判断**、**把数据层换成内存 + localStorage**。
 * 业务逻辑一行都没动：报告还是 engine.js 算的、还是 app.js 那套渲染、PDF/Excel 还是原来的导出。
 * 这一点很重要——如果演示模式另起一套渲染，那它演示的就不是这个产品了。
 *
 * 三条硬边界（别顺手改掉）
 * ------------------------------------------------------------------
 * 1. **不调用模型。** 演示模式下 aiAvailable() 为假，报告里那些 AI 段落显示「未运行」，
 *    不会出现任何预置的假文案。理由：这是外贸合规工具，编一段看起来很像的德国包装法解读，
 *    比演示卡住危险得多。模型没跑就说没跑。
 * 2. **不写云端。** 所有写入落在本机 localStorage，界面上明写「不保存到云端」。
 *    避免有人拿演示模式的数据当成正式记录。
 * 3. **入口必须显眼地说出代价。** 登录框上那个入口写的是「没有网络？用本地演示」，
 *    后面跟一句「不登录、不调用模型、数据只存在这台设备上」。真实用户看到这句就不会误入。
 *
 * 怎么进
 * ------------------------------------------------------------------
 *   app.html?demo=1        直接进（比赛现场把这条链接存成书签/二维码）
 *   登录框底部文字入口      断网时才看得见出路
 *
 * 为什么用 sessionStorage 记标记而不是 localStorage：刷新不该掉出去（演示中途按 F5 很常见），
 * 但关掉标签页就该恢复正式流程——否则这台电脑下次被别人用，会在不知情的情况下进演示模式。
 */
(function () {
  'use strict';

  var TS = (window.TS = window.TS || {});

  var REC_KEY = 'ts.demo.records'; // 记录（数组，按 createdAt 倒序）
  var FLAG = 'ts.demo.on'; // sessionStorage 标记
  var IMG_PREFIX = 'demo-img-'; // 演示图 id 前缀，故意不带 users/ —— 那是云端路径的形状

  /* 图片只放内存：演示用的图是当场拖进去的，关掉就该没了。
     存 localStorage 要么转 base64 撑爆配额，要么存 blob 得用 IndexedDB，
     为了一个演示场景不值得。 */
  var imgMem = {};

  function lsGet(key, dflt) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) || dflt : dflt;
    } catch (e) {
      return dflt;
    }
  }

  function lsSet(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
      return true;
    } catch (e) {
      /* 配额满了不能静默：演示时用户会以为存上了，刷新后全没了。 */
      return false;
    }
  }

  function uid(p) {
    return p + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  function clone(o) {
    try {
      return JSON.parse(JSON.stringify(o));
    } catch (e) {
      return o;
    }
  }

  /* 是否处于演示模式。
     URL 上带 demo=1 就当场开（并记住），或者本会话里已经开过。 */
  function on() {
    try {
      if (/[?&]demo=1\b/.test(location.search)) {
        try {
          sessionStorage.setItem(FLAG, '1');
        } catch (e) {}
        return true;
      }
      return sessionStorage.getItem(FLAG) === '1';
    } catch (e) {
      return false;
    }
  }

  function enable() {
    try {
      sessionStorage.setItem(FLAG, '1');
    } catch (e) {}
  }

  /* 退出演示：清标记，不动已存的演示数据（下次进来还在，方便他反复准备）。 */
  function disable() {
    try {
      sessionStorage.removeItem(FLAG);
    } catch (e) {}
  }

  /* ---------------- 数据层适配器 ----------------
   * 签名与返回值必须与 js/store.js 逐个对齐。对不齐的症状很隐蔽：
   * 页面不报错，只是历史列表空一格、或者导出少一张表——演示时才发现就晚了。
   */
  function makeStore() {
    function all() {
      var arr = lsGet(REC_KEY, []);
      return Array.isArray(arr) ? arr : [];
    }

    function persist(arr) {
      return lsSet(REC_KEY, arr);
    }

    function find(id) {
      var arr = all();
      for (var i = 0; i < arr.length; i++) {
        if (arr[i] && arr[i].id === id) return arr[i];
      }
      return null;
    }

    var store = {
      ready: Promise.resolve(),
      mode: function () {
        return 'demo';
      },
      onNote: function () {
        return function () {};
      },
      setUrlTTL: function () {
        return 3600;
      },

      /* 保存：整条覆盖。不做云端那套多设备合并——演示只有一个设备，
         把合并逻辑抄过来只会多一个出错的地方。 */
      saveRecord: function (record) {
        return Promise.resolve().then(function () {
          if (!record || !record.id) throw new Error('记录没有 id');
          var arr = all();
          var now = new Date().toISOString();
          record.updatedAt = now;
          if (!record.createdAt) record.createdAt = now;
          var hit = -1;
          for (var i = 0; i < arr.length; i++) {
            if (arr[i] && arr[i].id === record.id) {
              hit = i;
              break;
            }
          }
          var copy = clone(record);
          if (hit >= 0) arr[hit] = copy;
          else arr.unshift(copy);
          if (!persist(arr)) throw new Error('本机存储已满，这次没存上');
          return record;
        });
      },

      getRecord: function (id) {
        return Promise.resolve(clone(find(id)));
      },

      /* 列表只给索引字段：与云端实现保持一致（那边是一条轻查询），
         这样历史页的渲染代码不需要为演示模式分支。 */
      listSummaries: function () {
        return Promise.resolve(
          all()
            .slice(0, 300)
            .map(function (r) {
              var p = r.product || {};
              var sc = (r.result && r.result.score) || null;
              var imgs = p.imageIds || [];
              return {
                id: r.id,
                createdAt: r.createdAt,
                updatedAt: r.updatedAt,
                product: {
                  name: p.name || '未命名商品',
                  category: p.category || '',
                  imageIds: imgs.length ? [imgs[0]] : []
                },
                targetMarkets: r.targetMarkets || [],
                status: r.status || 'analyzed',
                summary: true,
                result: {
                  score: {
                    total: sc && typeof sc.total === 'number' ? sc.total : 0,
                    verdict: { label: (sc && sc.verdict && sc.verdict.label) || '' }
                  }
                }
              };
            })
        );
      },

      listRecords: function () {
        return Promise.resolve(all().slice(0, 60).map(clone));
      },

      deleteRecord: function (id) {
        return Promise.resolve().then(function () {
          var arr = all().filter(function (r) {
            return r && r.id !== id;
          });
          persist(arr);
          return true;
        });
      },

      count: function () {
        return Promise.resolve(all().length);
      },

      listIds: function () {
        return Promise.resolve(
          all()
            .slice(0, 2000)
            .map(function (r) {
              return r.id;
            })
        );
      },

      /* ---------------- 图片 ---------------- */
      putImage: function (blob, meta) {
        return Promise.resolve().then(function () {
          if (!blob) throw new Error('没有图片内容');
          var id = uid(IMG_PREFIX);
          var url = URL.createObjectURL(blob);
          imgMem[id] = { blob: blob, url: url, type: (meta && meta.type) || blob.type || 'image/jpeg' };
          return id;
        });
      },

      getImage: function (id) {
        return store.imageURL(id).then(function (url) {
          return url ? { id: id, url: url } : null;
        });
      },

      deleteImage: function (id) {
        return Promise.resolve().then(function () {
          var hit = imgMem[id];
          if (hit && hit.url) {
            try {
              URL.revokeObjectURL(hit.url);
            } catch (e) {}
          }
          delete imgMem[id];
          return true;
        });
      },

      deleteImages: function (ids) {
        return Promise.all(
          (ids || []).map(function (id) {
            return store.deleteImage(id);
          })
        ).then(function () {
          return true;
        });
      },

      imageURL: function (id) {
        if (!id) return Promise.resolve('');
        var hit = imgMem[id];
        if (hit && hit.url) return Promise.resolve(hit.url);
        /* 刷新后内存图会丢（blob 没持久化）。这里不假装有图，
           返回空串让界面走占位样式——比挂一个坏链接好。 */
        return Promise.resolve('');
      },

      urlStale: function () {
        return Promise.resolve(false);
      },

      urlTTLOf: function () {
        return 0;
      },

      /* 给模型看图用的 base64。演示模式不调模型，但这个方法仍要存在：
         app.js 的「看图预填」按钮会先走到这里，缺失会抛 TypeError。 */
      imageForModel: function (id) {
        var hit = imgMem[id];
        if (!hit || !hit.blob) return Promise.reject(new Error('这张图已不在内存里'));
        return new Promise(function (resolve, reject) {
          var fr = new FileReader();
          fr.onload = function () {
            resolve(fr.result);
          };
          fr.onerror = function () {
            reject(new Error('读不出这张图'));
          };
          fr.readAsDataURL(hit.blob);
        });
      },

      exportAll: function () {
        return Promise.resolve(all().map(clone));
      }
    };

    return store;
  }

  /* 清空演示数据。放在这个文件里而不是 app.js：它只跟演示有关，
     混进主控制器会让「清空全部」那个既有功能看起来有两个入口。 */
  function clear() {
    lsSet(REC_KEY, []);
    Object.keys(imgMem).forEach(function (id) {
      try {
        URL.revokeObjectURL(imgMem[id].url);
      } catch (e) {}
      delete imgMem[id];
    });
  }

  function count() {
    return all_len();
  }

  function all_len() {
    var arr = lsGet(REC_KEY, []);
    return Array.isArray(arr) ? arr.length : 0;
  }

  TS.demo = {
    on: on,
    enable: enable,
    disable: disable,
    makeStore: makeStore,
    clear: clear,
    count: count,
    REC_KEY: REC_KEY
  };
})();

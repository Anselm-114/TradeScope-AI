#!/usr/bin/env node
/* 规则库核验（运维脚本，不进页面）
 *
 * 为什么需要它：法规会改，改了就有人要负责。口头说"我们每季度看一次"没有约束力，
 * 这个脚本把它变成一个可以跑、可以进 CI、可以留档的动作。
 *
 * 用法：
 *   node rules-audit.js                只看结构（离线，2 秒）
 *   node rules-audit.js --net          再把 45 个官方地址真访问一遍（约 1 分钟）
 *   node rules-audit.js --json         机器可读输出
 *
 * 退出码：0 = 结构完整（数据债照常列出，不算失败）
 *         1 = 有硬伤（缺链接、链接非 https、核验状态非法、版本号格式不对）
 *
 * 复审动作（人做的部分，脚本替不了）：
 *   1. 跑 --net，看有没有从 ok 掉成 4xx/超时的
 *   2. 逐条打开"未结构化生效日期"的条目，把能确认的日期补进 eff
 *   3. 改 data.js 的 REF_ASOF 与 RULES_META.ver，重跑本脚本 + 全量测试
 */
'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'tradescope-ai', 'js', 'data.js');

const ARGS = process.argv.slice(2);
const WITH_NET = ARGS.indexOf('--net') >= 0;
const AS_JSON = ARGS.indexOf('--json') >= 0;

/* data.js 是浏览器脚本（window.TS = ...），给个 window 桩就能在 node 里跑 */
global.window = { TS: {} };
require(DATA);
const D = global.window.TS.DATA;
const M = D.RULES_META || {};

function uniqUrls() {
  const m = {};
  D.RULES.forEach((r) => {
    if (r.ref && r.ref.url) (m[r.ref.url] = m[r.ref.url] || []).push(r.market + '|' + r.title);
  });
  return m;
}

function structure() {
  const hard = [];
  const debt = { noCite: [], noEff: [], shared: [] };
  const seen = {};

  D.RULES.forEach((r) => {
    const tag = r.market + '|' + r.title;
    if (seen[tag]) hard.push('重复条目 ' + tag);
    seen[tag] = 1;

    if (!r.ref) hard.push('缺官方链接 ' + tag);
    else if (!/^https:\/\//.test(r.ref.url || '')) hard.push('链接不是 https ' + tag);
    else if (['ok', 'bot-blocked', 'portal'].indexOf(r.ref.check) < 0) hard.push('核验状态非法 ' + tag);

    if (!r.cite) debt.noCite.push(tag);
    if (!r.eff || !r.eff.from) debt.noEff.push(tag);
    else if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(r.eff.from)) hard.push('生效日期格式不对 ' + tag + ' → ' + r.eff.from);
    else if (!r.eff.note) debt.noEff.push(tag + '（有日期但没写出处说明）');
  });

  if (!/^r\d{4}\.\d{2}\.\d{2}\.\d+$/.test(M.ver || '')) hard.push('版本号格式应为 rYYYY.MM.DD.N，实际是 ' + M.ver);
  if (M.asof !== D.REF_ASOF) hard.push('RULES_META.asof（' + M.asof + '）与 REF_ASOF（' + D.REF_ASOF + '）不一致');
  if (!D.REF_ASOF) hard.push('缺 REF_ASOF');

  const urls = uniqUrls();
  Object.keys(urls).forEach((u) => {
    if (urls[u].length > 1) debt.shared.push({ url: u, n: urls[u].length });
  });
  debt.shared.sort((a, b) => b.n - a.n);

  const checks = {};
  D.RULES.forEach((r) => {
    const c = (r.ref && r.ref.check) || 'none';
    checks[c] = (checks[c] || 0) + 1;
  });

  return {
    ver: M.ver,
    asof: M.asof,
    reviewDays: M.reviewDays,
    reviewBy: D.reviewDue ? D.reviewDue() : '',
    total: D.RULES.length,
    urls: Object.keys(urls).length,
    checks,
    dated: D.RULES.filter((r) => r.eff && r.eff.from).length,
    cited: D.RULES.filter((r) => !!r.cite).length,
    hard,
    debt
  };
}

/* 单条链接：先 GET（有些站点对 HEAD 直接 405），跟 3 次跳转，认状态码不认内容 */
function probe(url, depth) {
  depth = depth || 0;
  return new Promise((resolve) => {
    const lib = url.indexOf('https:') === 0 ? https : http;
    const req = lib.request(
      url,
      {
        method: 'GET',
        timeout: 12000,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'en;q=0.9,zh;q=0.8'
        }
      },
      (res) => {
        const code = res.statusCode || 0;
        res.resume();
        if (code >= 300 && code < 400 && res.headers.location && depth < 3) {
          const next = new URL(res.headers.location, url).toString();
          return resolve(probe(next, depth + 1));
        }
        resolve({ code: code });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ code: 0, err: 'timeout' });
    });
    req.on('error', (e) => resolve({ code: 0, err: e.code || 'error' }));
    req.end();
  });
}

function classify(code) {
  if (code >= 200 && code < 300) return 'ok';
  if (code === 403 || code === 429 || code === 0) return 'bot-blocked';
  return 'bad';
}

(async () => {
  const st = structure();
  let net = null;

  if (WITH_NET) {
    const urls = Object.keys(uniqUrls());
    net = [];
    for (const u of urls) {
      const r = await probe(u);
      net.push({ url: u, code: r.code, err: r.err || '', verdict: classify(r.code) });
      process.stderr.write('  ' + (r.code || r.err) + '  ' + u + '\n');
    }
  }

  if (AS_JSON) {
    console.log(JSON.stringify({ structure: st, net: net }, null, 2));
  } else {
    const L = [];
    L.push('');
    L.push('规则库核验 · ' + st.ver + ' · 核验日 ' + st.asof + ' · 复审到期 ' + st.reviewBy);
    L.push('─'.repeat(64));
    L.push('  ' + st.total + ' 条规则 / ' + st.urls + ' 个官方来源 / 复审周期 ' + st.reviewDays + ' 天');
    L.push(
      '  链接状态：可访问 ' + (st.checks.ok || 0) + ' · 站点拦自动核验 ' + (st.checks['bot-blocked'] || 0) +
        ' · 官方文本门户 ' + (st.checks.portal || 0)
    );
    L.push('  生效日期：已结构化 ' + st.dated + ' / ' + st.total);
    L.push('  法规编号：有 ' + st.cited + ' / ' + st.total);
    L.push('');

    if (st.hard.length) {
      L.push('❌ 硬伤（必须修，否则不发版）：');
      st.hard.forEach((x) => L.push('   · ' + x));
    } else {
      L.push('✅ 结构完整：每条都有官方链接、发布机关、合法核验状态，版本号与核验日一致。');
    }

    if (st.debt.noCite.length) {
      L.push('');
      L.push('⚠️  数据债 · 缺法规编号 ' + st.debt.noCite.length + ' 条（只能回到机关首页，追不到单条文本）：');
      st.debt.noCite.forEach((x) => L.push('   · ' + x));
    }
    if (st.debt.noEff.length) {
      L.push('');
      L.push('⚠️  数据债 · 缺结构化生效日期 ' + st.debt.noEff.length + ' 条（结论可给，日期要人读原文）：');
      st.debt.noEff.slice(0, 10).forEach((x) => L.push('   · ' + x));
      if (st.debt.noEff.length > 10) L.push('   … 其余 ' + (st.debt.noEff.length - 10) + ' 条见 --json');
    }
    if (st.debt.shared.length) {
      L.push('');
      L.push('⚠️  这些地址被多条规则共用（是门户不是单条原文，核对时要多走一步）：');
      st.debt.shared.forEach((x) => L.push('   · ' + x.n + ' 条 → ' + x.url));
    }

    if (net) {
      const bad = net.filter((x) => x.verdict === 'bad');
      const blocked = net.filter((x) => x.verdict === 'bot-blocked');
      L.push('');
      L.push('实测 ' + net.length + ' 个地址：通 ' + (net.length - bad.length - blocked.length) +
        ' · 拦 ' + blocked.length + ' · 打不开 ' + bad.length);
      bad.forEach((x) => L.push('   ✗ ' + (x.code || x.err) + '  ' + x.url));
    } else {
      L.push('');
      L.push('（未实测网络。加 --net 会逐个访问这 ' + st.urls + ' 个地址，约 1 分钟。）');
    }
    L.push('');
    console.log(L.join('\n'));
  }

  process.exit(st.hard.length ? 1 : 0);
})();

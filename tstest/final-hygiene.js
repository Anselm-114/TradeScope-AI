/* 定稿前的清理，四处改动的守门测试。
 *
 * 这四件事的共同点：改错了不会报错，只会静静地把东西漏出去或让手机闪两下，
 * 平时看页面完全正常。所以必须有机器盯着。
 *
 *   一、发布目录里不能有内部文件（交接说明、tools、脚本）
 *   二、分享卡：og / twitter 标签齐全，图片真实存在且真是 1200×630
 *   三、不被搜索引擎收录：robots.txt + meta robots
 *   四、平台判断要认鸿蒙
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');

const ROOT = 'D:/workbuddy/2026-11-24-12-29-42/tradescope-ai';
const PORT = 8123;
const BASE = 'http://127.0.0.1:' + PORT;
const Q = '?sharecode=PF545XQTIW';

let pass = 0;
const fail = [];
function chk(name, ok, detail) {
  if (ok) {
    pass++;
    console.log('  ✓ ' + name);
  } else {
    fail.push(name + (detail ? '  ← ' + detail : ''));
    console.log('  ✗ ' + name + (detail ? '  ← ' + detail : ''));
  }
}

function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else acc.push(path.relative(ROOT, p).replace(/\\/g, '/'));
  }
  return acc;
}

function get(urlPath) {
  return new Promise((resolve, reject) => {
    http.get(BASE + urlPath, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, buf: Buffer.concat(chunks), headers: res.headers }));
    }).on('error', reject);
  });
}

(async () => {
  console.log('\n== 一、发布目录里不能有内部文件 ==');
  const files = walk(ROOT);
  /* 白名单而不是黑名单：以后有人往目录里丢 .sql、.env、备份包，也会被这条抓住。
     robots.txt 是给搜索引擎看的，本来就该公开，所以 .txt 在白名单里。 */
  const OK_EXT = ['.html', '.css', '.js', '.json', '.png', '.svg', '.ico', '.txt', '.webmanifest', '.md'];
  const bad = files.filter((f) => !OK_EXT.includes(path.extname(f).toLowerCase()));
  chk('目录里没有白名单之外的文件类型', bad.length === 0, bad.join(', '));

  /* 这里是这一轮踩到的真坑，写清楚，别让下一个人重犯：
     把 README.md 和 tools/ 移出目录、重新部署之后，线上那两个地址**仍然是 200**，
     内容一字未变（78406B 原文）。实测加随机参数绕缓存也一样，而随便编一个路径
     返回的是 404——所以不是缓存，是平台按增量同步，删掉的文件不会从服务器消失。
     既然删不掉，就只能用同名文件覆盖成无害内容。
     于是断言从「文件必须不存在」改成「若存在，必须小且干净」。 */
  const PLACEHOLDER = [
    { f: 'README.md', max: 400 },
    { f: 'tools/sync-sharecode.js', max: 400 },
  ];
  for (const p of PLACEHOLDER) {
    const full = path.join(ROOT, p.f);
    if (!fs.existsSync(full)) {
      /* 没这个文件最好——那说明哪天平台支持真删除了，可以直接删 */
      chk(p.f + '：不存在（最干净）', true);
      continue;
    }
    const size = fs.statSync(full).size;
    const body = fs.readFileSync(full, 'utf8');
    chk(p.f + '：存在但是占位（<' + p.max + 'B）', size < p.max, size + 'B');
    /* 占位文件本身也不能藏着内部信息。这几类是交接文档里真正要命的东西：
       表结构、权限函数、成本、账号。命中任何一条都算没搬干净。 */
    const LEAK = /ts_family_ids|SECURITY DEFINER|service_role|SUPABASE_SERVICE|rls|row level security|password|@gmail|2125\d{15}/i;
    chk(p.f + '：占位内容里没有内部信息', !LEAK.test(body), (body.match(LEAK) || [''])[0]);
  }

  /* 顺手守一条容易疏忽的：目录里不能有备份、日志、压缩包 */
  chk('没有备份/日志/压缩包', !files.some((f) => /\.(bak|log|zip|rar|7z|tmp|orig)$/i.test(f)));

  console.log('\n== 二、分享卡 ==');
  const ogImg = path.join(ROOT, 'icons/og-cover.png');
  chk('封面图存在', fs.existsSync(ogImg));
  if (fs.existsSync(ogImg)) {
    /* 直接读 PNG 头里的宽高，不依赖任何图像库 */
    const b = fs.readFileSync(ogImg);
    const w = b.readUInt32BE(16);
    const h = b.readUInt32BE(20);
    chk('封面图是 1200×630（OG 通用尺寸）', w === 1200 && h === 630, w + '×' + h);
    chk('封面图不是纯色（有内容）', b.length > 8000, b.length + 'B');
  }
  const r = await get('/icons/og-cover.png' + Q);
  chk('封面图能通过网关取到（200）', r.status === 200, String(r.status));

  for (const page of ['index.html', 'app.html']) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    const has = (re) => re.test(html);
    chk(page + ' 有 og:title', has(/property="og:title"\s+content="[^"]{4,}"/));
    chk(page + ' 有 og:description', has(/property="og:description"\s+content="[^"]{10,}"/));
    chk(page + ' 有 og:image', has(/property="og:image"\s+content="https:\/\/[^"]+og-cover\.png/));
    chk(page + ' og:image 带 sharecode（否则抓取器过不了网关）', has(/og:image"\s+content="[^"]+og-cover\.png\?[^"]*sharecode=/));
    chk(page + ' 声明了图宽高（部分平台靠它排版）', has(/og:image:width"\s+content="1200"/) && has(/og:image:height"\s+content="630"/));
    chk(page + ' 有 twitter:card summary_large_image', has(/twitter:card"\s+content="summary_large_image"/));
    chk(page + ' 有 description（搜索结果与分享摘要都用它）', has(/name="description"\s+content="[^"]{10,}"/));
  }

  console.log('\n== 三、不被搜索引擎收录 ==');
  const rob = path.join(ROOT, 'robots.txt');
  chk('根目录有 robots.txt', fs.existsSync(rob));
  if (fs.existsSync(rob)) {
    const t = fs.readFileSync(rob, 'utf8');
    chk('robots.txt 禁止全站抓取', /User-agent:\s*\*[\s\S]*?Disallow:\s*\/\s*$/m.test(t) || /Disallow:\s*\/\r?\n/.test(t));
    chk('robots.txt 没写 Allow: /（自相矛盾）', !/^\s*Allow:\s*\/\s*$/m.test(t));
  }
  for (const page of ['index.html', 'app.html']) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    chk(page + ' 有 meta robots noindex', /name="robots"\s+content="[^"]*noindex/.test(html));
  }

  console.log('\n== 四、平台判断要认鸿蒙 ==');
  for (const page of ['index.html', 'app.html']) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    const m = html.match(/var mobileOs\s*=\s*\/([^/]+)\/i/);
    chk(page + ' 有独立的移动平台判断', !!m, m ? m[1] : '没找到');
    if (m) {
      chk(page + ' 判断含 Android', /Android/.test(m[1]));
      chk(page + ' 判断含 HarmonyOS', /HarmonyOS/.test(m[1]));
      chk(page + ' 判断含 OpenHarmony（鸿蒙 NEXT 的 UA 写的是这个）', /OpenHarmony/.test(m[1]));
    }
    chk(page + ' has-system-splash 挂在「独立窗口 + 移动系统」上', /sa\s*&&\s*\(ios\s*\|\|\s*mobileOs\)/.test(html));
  }
  /* 这条最要紧：不能退回「所有独立窗口都让位」——那会把 Windows 桌面应用的开屏也删了，
     用户看到的就是「黑完直接进」。上一轮的错就是这里。 */
  const css = fs.readFileSync(path.join(ROOT, 'css/tokens.css'), 'utf8');
  chk('CSS 没用 display-mode 一刀切', !/@media[^{]*\(display-mode:\s*standalone\)[^{]*\{[^}]*\.splash/.test(css));
  chk('CSS 让位规则挂在 .has-system-splash 上', /\.has-system-splash\s+\.splash\s*\{[^}]*display:\s*none/.test(css));

  console.log('\n== 五、反向验证：把 og:image 删掉，上面必须变红 ==');
  const bak = path.join(ROOT, 'index.html');
  const orig = fs.readFileSync(bak, 'utf8');
  try {
    fs.writeFileSync(bak, orig.replace(/(<meta property="og:image"[^>]*>\s*)/, ''));
    const now = fs.readFileSync(bak, 'utf8');
    chk('注入确实改动到了文件', now !== orig);
    chk('注入后 og:image 的断言会失败（证明它测的是真东西）', !/property="og:image"\s+content=/.test(now));
  } finally {
    fs.writeFileSync(bak, orig);
    chk('index.html 已还原（字节一致）', Buffer.compare(Buffer.from(orig), fs.readFileSync(bak)) === 0);
  }

  console.log('\n结果：' + pass + ' 通过 / ' + fail.length + ' 失败');
  if (fail.length) {
    console.log('\n失败项：');
    fail.forEach((f) => console.log('  - ' + f));
  }
  process.exit(fail.length ? 1 : 0);
})();

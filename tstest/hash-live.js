/* 线上文件指纹核对（2026-11-28）
 *
 * 为什么要有这一支：发布后我说过"逐字节比对"，但当时实际比的是**字节数**（文件大小）。
 * 大小相同不等于内容相同（同长度的不同内容照样骗过）。这条要更硬：
 * 对每个文件取 md5，本地与线上逐一比指纹。
 *
 * 只比大小会漏的那种情况：上传时某处字符被替换、换行被归一化、文件被截断后又补齐。
 * md5 不同就说明线上跑的不是我测过的那份字节。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BASE = 'https://tradescope-ai.app.workbuddy.host';
const CODE = 'PF545XQTIW';
const ROOT = path.join(__dirname, '../tradescope-ai');

function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git') continue;
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');

(async () => {
  const files = walk(ROOT, []).filter((f) => !/\.genie$/.test(f));
  let same = 0;
  const diff = [];
  const missing = [];

  for (const f of files) {
    const rel = path.relative(ROOT, f).split(path.sep).join('/');
    const local = fs.readFileSync(f);
    let res;
    try {
      res = await fetch(BASE + '/' + rel + '?sharecode=' + CODE + '&cb=' + Date.now(), { cache: 'no-store' });
    } catch (e) {
      missing.push(rel + ' (fetch error: ' + e.message + ')');
      continue;
    }
    if (res.status !== 200) { missing.push(rel + ' http=' + res.status); continue; }
    const live = Buffer.from(await res.arrayBuffer());
    if (md5(live) === md5(local)) same++;
    else diff.push(rel + '  local=' + local.length + 'B  live=' + live.length + 'B');
  }

  console.log('文件总数 ' + files.length + '：指纹一致 ' + same + '，内容不同 ' + diff.length + '，取不到 ' + missing.length);
  diff.slice(0, 12).forEach((d) => console.log('  DIFF ' + d));
  missing.slice(0, 12).forEach((d) => console.log('  MISS ' + d));
  process.exit(diff.length || missing.length ? 1 : 0);
})().catch((e) => { console.error('崩了：', e.message); process.exit(2); });

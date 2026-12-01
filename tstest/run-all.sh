#!/bin/bash
cd "D:/workbuddy/2026-11-24-12-29-42/tstest"

# 这一套里九成脚本都打 127.0.0.1:8123。服务没起的时候它们不是「报错退出」，
# 而是一片 ERR_CONNECTION_REFUSED，看起来像刚改的代码把页面搞挂了。
# 所以没起就自己起一个，跑完收掉；已经在跑（比如手动起的）就不动它。
SRV=""
if ! curl -s -o /dev/null --max-time 2 "http://127.0.0.1:8123/index.html"; then
  node serve.js 8123 > /dev/null 2>&1 &
  SRV=$!
  sleep 1
  echo "(本地服务没在跑，已临时启动 :8123)"
fi
trap '[ -n "$SRV" ] && kill $SRV 2>/dev/null' EXIT

FAILED=""
# v2-* 是 2026-11-27 这一轮加的六个套：refs(溯源) tone(调性) qa(追问) xlsx(导出)
# soon(拉美占位) input(链接/看图)。它们不在这个列表里的时候，"全量通过"是假的。
for f in flow audit empty edge pdf pdf2 pdf-build a4-layout-parity invite-link simplify lang kr-vn android-steps pwa pwa3 vis-del retain view-free cache-update smoke-login phone-login admin merge icon splash-gate splash-continuity standalone-open sw-nav-cache pwa-sw-update ios-startup-image final-hygiene invite-open v2-refs v2-tone v2-qa v2-xlsx v2-soon v2-input v2-pdf-page v2-rules v2-feedback v2-demo; do
  if [ ! -f "$f.js" ]; then echo "缺 $f.js，跳过"; continue; fi
  out=$(node "$f.js" 2>&1)
  code=$?
  line=$(echo "$out" | grep -E "通过|失败|✓|✗" | tail -1)
  echo "[$f] exit=$code  $line"
  if [ $code -ne 0 ]; then
    FAILED="$FAILED $f"
    # 2026-11-26 加：原来失败只留一行摘要，脚本中途崩掉时那行是空的，
    # 事后完全不知道崩在哪。现在把完整输出落盘，下一次复现不用重跑整轮。
    echo "$out" > "fail-$f.log"
    echo "      ↳ 完整输出已存 fail-$f.log，末 12 行："
    echo "$out" | tail -12 | sed 's/^/         /'
  fi
done
echo "----"
echo "失败脚本：${FAILED:-无}"

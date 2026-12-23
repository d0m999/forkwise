#!/bin/bash
# 控制组和双行反例都会保留失败状态。
set -eu
umask 077
cd "$(dirname "$0")"
work=$(python3 lab.py init)
echo "实验目录 $work"
trap 'python3 lab.py close "$work" || exit 1' EXIT
python3 adaptive-bridge.py "$work"
python3 lab.py build "$work" A built
target="$work/A/frontend/tests"
cp viewport-fit.ts viewport-dock.ts adaptive-height.ts adaptive-scroll.ts adaptive-tools.ts "$target/"
sed -n '/^function observe()/,/^}/p' viewport-check.ts | sed '1s/^/export /' > "$target/adaptive-observe.ts"
cp adaptive-check.ts "$target/adaptive.spec.ts"
# 复用已安装的正式包类型。fixture 从 lib/index.js 深路径导入，直接执行 tsc 无法找到包根声明。
work="$work" bash -e geometry-verify.sh tests/adaptive.spec.ts
evidence="../../backend/artifacts/${work##*/}"
result=0
phases=(wide narrow)
if [ "${1:-}" = --wide-only ]; then phases=(wide); fi
for phase in "${phases[@]}"; do
  pattern='wide'
  if [ "$phase" = narrow ]; then pattern='fixed-|early-|yield-|coordinated'; fi
  if [ "${1:-}" = --candidate ]; then
    pattern='wideAuto-'
    if [ "$phase" = narrow ]; then pattern='coordinated'; fi
  fi
  python3 lab.py test "$work" A "$phase" 'tests/adaptive.spec.ts$' --grep "$pattern" || result=1
  python3 viewport-caret.py "$evidence/A-$phase" > "$evidence/caret-$phase.json" || result=1
done
exit "$result"

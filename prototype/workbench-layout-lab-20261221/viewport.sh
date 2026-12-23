#!/bin/bash
# 控制组和双行反例都会保留失败状态。
set -eu
umask 077
cd "$(dirname "$0")"
work=$(python3 lab.py init)
echo "实验目录 $work"
trap 'python3 lab.py close "$work" || exit 1' EXIT
python3 viewport-bridge.py "$work"
python3 lab.py build "$work" A built
target="$work/A/frontend/tests"
cp narrow-fit.ts viewport-fit.ts viewport-dock.ts "$target/"
cp viewport-check.ts "$target/viewport.spec.ts"
# 复用已安装的正式包类型。fixture 从 lib/index.js 深路径导入，直接执行 tsc 无法找到包根声明。
work="$work" bash -e geometry-verify.sh tests/viewport.spec.ts
evidence="../../backend/artifacts/${work##*/}"
result=0
python3 lab.py test "$work" A final 'tests/viewport.spec.ts$' || result=1
python3 viewport-caret.py "$evidence/A-final" > "$evidence/caret.json"
exit "$result"

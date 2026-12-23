#!/bin/bash
# 分阶段复跑，每个副本在退出时检查回收。任意断言失败都以非零退出。
set -eu
umask 077
cd "$(dirname "$0")"
mode=${1:?base, overlay, dispatch or motion}
case "$mode" in base|overlay) bridge=adaptive-bridge.py;; dispatch|motion) bridge="$mode-bridge.py";; *) exit 2;; esac
work=$(python3 lab.py init)
echo "实验目录 $work"
trap 'python3 lab.py close "$work" || exit 1' EXIT
python3 "$bridge" "$work"
python3 lab.py build "$work" A built
python3 layer-check.py "$work" "$mode"
work="$work" bash -e geometry-verify.sh tests/layer.spec.ts
evidence="../../backend/artifacts/${work##*/}"
result=0
python3 lab.py test "$work" A "$mode" 'tests/layer.spec.ts$' --grep "${2:-coordinated|wideAuto|gestures}" || result=1
python3 viewport-caret.py "$evidence/A-$mode" > "$evidence/caret.json" || result=1
if [[ "$mode" == motion && -z "${2:-}" ]]; then
  python3 lab.py test "$work" A neighbors 'tests/canvas-creation-toolbar.spec.ts$' --grep 'Q 锁定|锁定.*从键盘激活|锁定矩形编辑|工具锁定时|工具栏换行后|边缘自动滚动在框选|英文建卡按钮保留完整|选卡后横滚创作栏|固定分栏退出矩形' || result=1
fi
exit "$result"

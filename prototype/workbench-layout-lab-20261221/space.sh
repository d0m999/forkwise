#!/bin/bash
# Each mode uses a disposable build with its own resources and real UI input.
set -eu
umask 077
cd "$(dirname "$0")"
mode=${1:-space}
case "$mode" in
  control) bridge=motion-bridge.py; filter='regions-|coordinated-.*-en';;
  space) bridge=space-bridge.py; filter='regions-|coordinated|wideAuto|gestures';;
  *) exit 2;;
esac
work=$(python3 lab.py init)
trap 'python3 lab.py close "$work" || exit 1' EXIT
echo "实验目录 $work"
python3 "$bridge" "$work"
python3 lab.py build "$work" A built
python3 space-check.py "$work" "$mode"
work="$work" bash -e geometry-verify.sh tests/layer.spec.ts
evidence="../../backend/artifacts/${work##*/}"
result=0
python3 lab.py test "$work" A "$mode" 'tests/layer.spec.ts$' --grep "${2:-$filter}" || result=1
python3 viewport-caret.py "$evidence/A-$mode" > "$evidence/caret.json" || result=1
if [[ "$mode" == space && -z "${2:-}" ]]; then
  python3 lab.py test "$work" A neighbors 'tests/(board-layout|workspace-chat-layout|project-navigation)\.spec.ts$' \
    --grep 'board-layout.spec.ts|旧宽度按可用空间|聊天宽度与主动模式|800/960 双断点|缩窄时显示最近操作区|项目导航键盘在项目间循环|保持展开时常用样式|30 个研究只滚动项目列表|保持展开时在页签按 Esc' || result=1
fi
exit "$result"

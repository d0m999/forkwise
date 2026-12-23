#!/bin/bash
# Dedicated temporary build. The control must report its detected defects.
set -eu
umask 077
cd "$(dirname "$0")"
mode=${1:-joint}
case "$mode" in
  control|joint) ;;
  *) exit 2;;
esac
work=$(python3 lab.py init)
trap 'python3 lab.py close "$work" || exit 1' EXIT
echo "实验目录 $work"
python3 space-bridge.py "$work"
python3 lab.py build "$work" A built
python3 space-check.py "$work" space
cp joint-fit.ts joint-probe.ts "$work/A/frontend/tests/"
cp joint-check.ts "$work/A/frontend/tests/joint.spec.ts"
work="$work" bash -e geometry-verify.sh tests/joint.spec.ts
evidence="../../backend/artifacts/${work##*/}"
result=0
python3 lab.py test "$work" A "$mode" 'tests/joint.spec.ts$' --grep "$mode-" || result=1
if [[ "$mode" == joint ]]; then
  python3 lab.py test "$work" A neighbors 'tests/(board-navigation|board-layout|workspace-chat-layout|project-navigation|layer)\.spec.ts$' \
    --grep '原卡回执未到|board-layout.spec.ts|旧宽度按可用空间|聊天宽度与主动模式|800/960 双断点|缩窄时显示最近操作区|项目导航键盘在项目间循环|保持展开时常用样式|30 个研究只滚动项目列表|保持展开时在页签按 Esc|gestures|regions-' || result=1
fi
exit "$result"

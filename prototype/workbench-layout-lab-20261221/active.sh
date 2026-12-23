#!/bin/bash
# 新建独占根，以相同构建对比上轮 V3 和本轮原型。严格保留同时可见性及旧反例。
set -eu
umask 077
cd "$(dirname "$0")"
work=$(python3 lab.py init)
trap 'python3 lab.py close "$work" || exit 1' EXIT
echo "实验根 $work"
evidence="$PWD/../../backend/artifacts/${work##*/}"
python3 geometry-bridge.py "$work"
python3 lab.py build "$work" A built
for m in compact-check compact-fit compact-focus priority-check priority-fit priority-wide priority-entry return-fit series-tools-fit; do
  python3 "$m.py" "$work"
done
python3 priority-check.py "$work" portals
python3 series-check.py "$work" return series-negative series-tools series-stress series-middle
work="$work" bash -e geometry-verify.sh
python3 active-check.py "$work"
rc=0
probe() {
  label=$1
  spec=$2
  shift 2
  python3 lab.py test "$work" A "$label" "tests/$spec.spec.ts$" "$@" || rc=1
}
probe ref-mixed series-mixed
probe ref-hold series-hold --grep joint-touch-
probe ref-stress series-stress --grep joint-
probe ref-passive active-target
python3 active-fit.py "$work"
(cd "$work/A/frontend/tests"; shasum -a 256 *.ts) > "$evidence/c.sha256"
bash series-type.sh "$work" tests/active-{nav,scroll,pointer,hold,target,mixed,stress}.spec.ts tests/{series-stable,return,series-negative,priority,priority-resize}.spec.ts
probe c-nav active-nav
probe c-scroll active-scroll
probe c-mixed active-mixed
probe c-hold active-hold --grep joint-touch-
probe c-target active-target
probe c-stress active-stress --grep joint-
probe c-return return --grep joint-
probe c-intent series-negative --grep joint-fine-
probe c-journey series-stable --grep joint-
probe c-resize priority-resize --grep joint-
probe c-priority priority --grep joint-
probe c-pointer active-pointer
(cd "$work/A/frontend/tests"; shasum -a 256 -c "$evidence/c.sha256") > "$evidence/c-final.log"
python3 active-summary.py "$evidence" ref > "$evidence/ref.json"
python3 active-summary.py "$evidence" c > "$evidence/c.json" || rc=1
exit "$rc"

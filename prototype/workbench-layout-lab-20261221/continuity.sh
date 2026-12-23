#!/bin/bash
# 测试注入保持隔离。上一轮对照故障单独记录，候选两项分别验收。
set -eu
umask 077
cd "$(dirname "$0")"/../..
source prototype/workbench-layout-lab-20261221/prepare-series.sh
prepare_progressive
python3 "$L/shared-fit.py" "$D"
python3 "$L/shared-check.py" "$D" sweep context focus width selection corner
bash "$L/series-type.sh" "$D" tests/shared-{sweep,context,focus,width,selection,corner}.spec.ts
mkdir "$D/shared"
cp "$D"/A/frontend/tests/{joint,space,overlay,viewport}-fit.ts "$D/shared/"
(cd "$D/A/frontend/tests"; shasum -a 256 *.ts) > "$E/base.sha256"
python3 "$L/continuity-check.py" "$D" focus card press edit; bash "$L/series-type.sh" "$D" tests/continuity-focus.spec.ts tests/continuity-card.spec.ts tests/continuity-press.spec.ts tests/continuity-edit.spec.ts
rc=0
for n in focus card; do
  python3 "$L/lab.py" test "$D" A "ref-$n" "tests/continuity-$n.spec.ts$" || echo "保留 $n 对照失败"
done
python3 "$L/lab.py" test "$D" A control-press 'tests/continuity-press.spec.ts$' || echo '保留触控误触对照'
python3 "$L/lab.py" test "$D" A control-edit 'tests/continuity-edit.spec.ts$' || rc=1
python3 "$L/continuity-stress.py" "$D"
cp "$L/continuity-fit.py" "$E/final-fit.py.txt"
python3 "$L/continuity-fit.py" "$D"
(cd "$D/A/frontend/tests";shasum -a 256 *.ts) > "$E/final.sha256"
bash "$L/series-type.sh" "$D" tests/continuity-{card,focus,press,edit}.spec.ts
bash "$L/series-type.sh" "$D" tests/{stable,continuity-stress,active-mixed,active-target,geometry-narrow,shared-focus,shared-context,shared-sweep,progressive-edge,progressive-transition,frequent-neighbors,shared-corner,frequent-create,progressive-panel}.spec.ts
python3 "$L/lab.py" test "$D" A final-press 'tests/continuity-press.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-card 'tests/continuity-card.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-focus 'tests/continuity-focus.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-edit 'tests/continuity-edit.spec.ts$' || rc=1
test "$rc" = 0 || exit 1
python3 "$L/lab.py" test "$D" A final-journey 'tests/stable.spec.ts$' --grep 'joint-' || rc=1
python3 "$L/lab.py" test "$D" A final-menu 'tests/continuity-stress.spec.ts$' --grep 'joint-' || rc=1
python3 "$L/lab.py" test "$D" A final-mixed 'tests/active-mixed.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-target 'tests/active-target.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-geometry 'tests/geometry-narrow.spec.ts$' --grep 'joint-' || rc=1
python3 "$L/lab.py" test "$D" A final-sweep 'tests/shared-sweep.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-shared-focus 'tests/shared-focus.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-corner 'tests/shared-corner.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-context 'tests/shared-context.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-transition 'tests/progressive-transition.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-create 'tests/frequent-create.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-neighbors 'tests/frequent-neighbors.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-edge 'tests/progressive-edge.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-panel 'tests/progressive-panel.spec.ts$' || rc=1
F="$PWD/$E"
(cd "$D/A/frontend/tests"; shasum -a 256 -c "$F/final.sha256") > "$E/final-hashes.log"
python3 "$L/stable-summary.py" "$E/A-final-journey" > "$E/journey.json"
python3 "$L/geometry-summary.py" "$E/A-final-geometry" candidate > "$E/geometry.json"
python3 "$L/continuity-summary.py" "$E" > "$E/summary.json"
exit "$rc"

#!/bin/bash
# 复跑时使用同一临时根。全部候选检查均从当前生成器执行，旧失败以独立标签记录。
set -eu
umask 077
cd "$(dirname "$0")"/../..
source prototype/workbench-layout-lab-20261221/prepare-series.sh
prepare_progressive
python3 "$L/shared-check.py" "$D" sweep context focus width
bash "$L/series-type.sh" "$D" tests/shared-{sweep,context,focus,width}.spec.ts
rc=0
python3 "$L/lab.py" test "$D" A before-cost 'tests/frequent-cost.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A before-sweep 'tests/shared-sweep.spec.ts$' || rc=1
for g in focus context; do
  python3 "$L/lab.py" test "$D" A "before-$g" "tests/shared-$g.spec.ts$" || echo '对照失败，保留实际命中供复核'
done
cp "$L/shared-fit.py" "$E/final-fit.py.txt"; python3 "$L/shared-fit.py" "$D"; (cd "$D/A/frontend/tests"; shasum -a 256 *.ts) > "$E/final.sha256"; bash "$L/series-type.sh" "$D" tests/shared-{sweep,context,focus,width}.spec.ts
python3 "$L/lab.py" test "$D" A final-sweep 'tests/shared-sweep.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-width 'tests/shared-width.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-context 'tests/shared-context.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-focus 'tests/shared-focus.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-neighbors 'tests/frequent-neighbors.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-state 'tests/extreme-state.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-menu 'tests/extreme-menu.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-cost 'tests/frequent-cost.spec.ts$' || rc=1
F="$PWD/$E";(cd "$D/A/frontend/tests"; shasum -a 256 -c "$F/final.sha256") > "$E/final-hashes.log"
python3 "$L/shared-check.py" "$D" selection
bash "$L/series-type.sh" "$D" tests/shared-selection.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 *.ts) > "$E/complete.sha256"
python3 "$L/lab.py" test "$D" A final-selection 'tests/shared-selection.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-transition 'tests/progressive-transition.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-notice 'tests/progressive-notice.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A after-hint 'tests/frequent-hint.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-repeat 'tests/frequent-repeat.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-actions 'tests/frequent-actions.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-create 'tests/frequent-create.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-panel 'tests/progressive-panel.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-zoom 'tests/extreme-zoom.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-matrix 'tests/extreme-matrix.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-reselect 'tests/multiview-reselect.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-manual 'tests/multiview-intent.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-target 'tests/active-target.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-mixed 'tests/active-mixed.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-edge 'tests/progressive-edge.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-empty 'tests/progressive-empty.spec.ts$' || rc=1
F="$PWD/$E"
(cd "$D/A/frontend/tests"; shasum -a 256 -c "$F/complete.sha256") > "$E/complete-hashes.log"
python3 "$L/shared-check.py" "$D" corner
bash "$L/series-type.sh" "$D" tests/shared-corner.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 shared-corner.spec.ts) > "$E/corner.sha256"
python3 "$L/lab.py" test "$D" A final-corner 'tests/shared-corner.spec.ts$' || rc=1
F="$PWD/$E"
cat "$E/complete.sha256" "$E/corner.sha256" > "$E/candidate.sha256"
(cd "$D/A/frontend/tests"; shasum -a 256 -c "$F/candidate.sha256") > "$E/end-hashes.log"
python3 "$L/shared-summary.py" "$E" > "$E/summary.json" || rc=1
exit "$rc"

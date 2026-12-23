#!/bin/bash
# 同一构建分别复测横滚对照和当前候选。基线的视野差异单独报告。
set -eu
umask 077
cd "$(dirname "$0")"/../..
source prototype/workbench-layout-lab-20261221/prepare-series.sh
python3 "$L/frequent-check.py" "$D" cost hint
bash "$L/series-type.sh" "$D" tests/frequent-{cost,hint}.spec.ts
python3 "$L/lab.py" test "$D" A ref-tight 'tests/extreme-tight.spec.ts$'
rc=0
python3 "$L/lab.py" test "$D" A baseline 'tests/frequent-cost.spec.ts$' || rc=$?
echo "baseline exit $rc"
python3 "$L/lab.py" test "$D" A before-hint 'tests/frequent-hint.spec.ts$' || echo '横滚对照的提示未通过'
cp "$L/frequent-fit.py" "$E/final-fit.py.txt"
python3 "$L/frequent-fit.py" "$D"
python3 "$L/frequent-check.py" "$D" cost panel actions create repeat
bash "$L/series-type.sh" "$D" tests/frequent-{cost,panel,actions,create,neighbors,repeat}.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 *.ts) > "$E/final.sha256"
final=0
python3 "$L/lab.py" test "$D" A final-cost 'tests/frequent-cost.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A final-repeat 'tests/frequent-repeat.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A final-actions 'tests/frequent-actions.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A final-create 'tests/frequent-create.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A final-state 'tests/extreme-state.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A final-panel 'tests/frequent-panel.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A final-menu 'tests/extreme-menu.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A final-zoom 'tests/extreme-zoom.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A final-matrix 'tests/extreme-matrix.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A final-neighbors 'tests/frequent-neighbors.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A final-reselect 'tests/multiview-reselect.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A final-manual 'tests/multiview-intent.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A final-target 'tests/active-target.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A final-mixed 'tests/active-mixed.spec.ts$' || final=1
python3 "$L/lab.py" test "$D" A after-hint 'tests/frequent-hint.spec.ts$' || final=1
F="$PWD/$E"
(cd "$D/A/frontend/tests"; shasum -a 256 -c "$F/final.sha256") > "$E/final-hashes.log"
python3 "$L/frequent-summary.py" "$E" "$E" > "$E/summary.json" || final=1
echo "对照、候选与原始验收记录保留在 $E"
exit "$final"

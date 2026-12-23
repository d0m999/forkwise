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
echo "基线退出码： $rc"
python3 "$L/lab.py" test "$D" A before-hint 'tests/frequent-hint.spec.ts$' || echo '横滚对照的提示未通过'
cp "$L/frequent-fit.py" "$E/final-fit.py.txt"
python3 "$L/frequent-fit.py" "$D"
python3 "$L/frequent-check.py" "$D" cost panel actions create repeat
bash "$L/series-type.sh" "$D" tests/frequent-{cost,panel,actions,create,neighbors,repeat}.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 *.ts) > "$E/final.sha256"
rc=0
run_final cost frequent-cost
run_final repeat frequent-repeat
run_final actions frequent-actions
run_final create frequent-create
run_final state extreme-state
run_final panel frequent-panel
run_final menu extreme-menu
run_final zoom extreme-zoom
run_final matrix extreme-matrix
run_final neighbors frequent-neighbors
run_final reselect multiview-reselect
run_final manual multiview-intent
run_final target active-target
run_final mixed active-mixed
python3 "$L/lab.py" test "$D" A after-hint 'tests/frequent-hint.spec.ts$' || rc=1
F="$PWD/$E"
(cd "$D/A/frontend/tests"; shasum -a 256 -c "$F/final.sha256") > "$E/final-hashes.log"
python3 "$L/frequent-summary.py" "$E" "$E" > "$E/summary.json" || rc=1
echo "对照、候选与原始验收记录保留在 $E"
exit "$rc"

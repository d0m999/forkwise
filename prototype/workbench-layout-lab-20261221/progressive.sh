#!/bin/bash
# 复跑时使用同一临时根。全部候选检查均从当前生成器执行，旧失败以独立标签记录。
set -eu
umask 077
cd "$(dirname "$0")"/../..
source prototype/workbench-layout-lab-20261221/prepare-series.sh
prepare_frequent

bash "$L/series-type.sh" "$D" tests/frequent-{cost,panel,actions,hint,create,repeat,neighbors}.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 *.ts) > "$E/control.sha256"
python3 "$L/progressive-check.py" "$D" notice
bash "$L/series-type.sh" "$D" tests/progressive-notice.spec.ts
python3 "$L/lab.py" test "$D" A before-cost 'tests/frequent-cost.spec.ts$'
python3 "$L/lab.py" test "$D" A before-hint 'tests/frequent-hint.spec.ts$' || echo '保留对照失败'
python3 "$L/lab.py" test "$D" A before-notice 'tests/progressive-notice.spec.ts$' || echo '保留对照失败'
cp "$L/progressive-fit.py" "$E/final-fit.py.txt"
python3 "$L/progressive-fit.py" "$D"
python3 "$L/progressive-check.py" "$D" notice panel edge transition
bash "$L/series-type.sh" "$D" tests/progressive-{notice,panel,edge,transition,empty}.spec.ts tests/frequent-{cost,hint,actions,create,repeat,neighbors}.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 *.ts) > "$E/final.sha256"
rc=0
run_final transition progressive-transition
run_final notice progressive-notice
python3 "$L/lab.py" test "$D" A after-hint 'tests/frequent-hint.spec.ts$' || rc=1
run_final cost frequent-cost
run_final repeat frequent-repeat
run_final actions frequent-actions
run_final create frequent-create
run_final state extreme-state
run_final panel progressive-panel
run_final menu extreme-menu
run_final zoom extreme-zoom
run_final matrix extreme-matrix
run_final neighbors frequent-neighbors
run_final reselect multiview-reselect
run_final manual multiview-intent
run_final target active-target
run_final mixed active-mixed
run_final edge progressive-edge
run_final empty progressive-empty
F="$PWD/$E"
(cd "$D/A/frontend/tests"; shasum -a 256 -c "$F/final.sha256") > "$E/final-hashes.log"
python3 "$L/progressive-summary.py" "$E" > "$E/summary.json" || rc=1
exit "$rc"

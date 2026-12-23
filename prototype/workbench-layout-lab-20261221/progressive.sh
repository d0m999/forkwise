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
python3 "$L/lab.py" test "$D" A final-transition 'tests/progressive-transition.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-notice 'tests/progressive-notice.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A after-hint 'tests/frequent-hint.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-cost 'tests/frequent-cost.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-repeat 'tests/frequent-repeat.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-actions 'tests/frequent-actions.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-create 'tests/frequent-create.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-state 'tests/extreme-state.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-panel 'tests/progressive-panel.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-menu 'tests/extreme-menu.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-zoom 'tests/extreme-zoom.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-matrix 'tests/extreme-matrix.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-neighbors 'tests/frequent-neighbors.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-reselect 'tests/multiview-reselect.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-manual 'tests/multiview-intent.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-target 'tests/active-target.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-mixed 'tests/active-mixed.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-edge 'tests/progressive-edge.spec.ts$' || rc=1
python3 "$L/lab.py" test "$D" A final-empty 'tests/progressive-empty.spec.ts$' || rc=1
F="$PWD/$E"
(cd "$D/A/frontend/tests"; shasum -a 256 -c "$F/final.sha256") > "$E/final-hashes.log"
python3 "$L/progressive-summary.py" "$E" > "$E/summary.json" || rc=1
exit "$rc"

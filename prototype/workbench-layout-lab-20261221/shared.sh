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
run_final sweep shared-sweep
run_final width shared-width
run_final context shared-context
run_final focus shared-focus
run_final neighbors frequent-neighbors
run_final state extreme-state
run_final menu extreme-menu
run_final cost frequent-cost
F="$PWD/$E";(cd "$D/A/frontend/tests"; shasum -a 256 -c "$F/final.sha256") > "$E/final-hashes.log"
python3 "$L/shared-check.py" "$D" selection
bash "$L/series-type.sh" "$D" tests/shared-selection.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 *.ts) > "$E/complete.sha256"
run_final selection shared-selection
run_final transition progressive-transition
run_final notice progressive-notice
python3 "$L/lab.py" test "$D" A after-hint 'tests/frequent-hint.spec.ts$' || rc=1
run_final repeat frequent-repeat
run_final actions frequent-actions
run_final create frequent-create
run_final panel progressive-panel
run_final zoom extreme-zoom
run_final matrix extreme-matrix
run_final reselect multiview-reselect
run_final manual multiview-intent
run_final target active-target
run_final mixed active-mixed
run_final edge progressive-edge
run_final empty progressive-empty
F="$PWD/$E"
(cd "$D/A/frontend/tests"; shasum -a 256 -c "$F/complete.sha256") > "$E/complete-hashes.log"
python3 "$L/shared-check.py" "$D" corner
bash "$L/series-type.sh" "$D" tests/shared-corner.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 shared-corner.spec.ts) > "$E/corner.sha256"
run_final corner shared-corner
F="$PWD/$E"
cat "$E/complete.sha256" "$E/corner.sha256" > "$E/candidate.sha256"
(cd "$D/A/frontend/tests"; shasum -a 256 -c "$F/candidate.sha256") > "$E/end-hashes.log"
python3 "$L/shared-summary.py" "$E" > "$E/summary.json" || rc=1
exit "$rc"

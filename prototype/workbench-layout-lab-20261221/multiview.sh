#!/bin/bash
# 在一次性副本复跑旧对照及本轮候选，保留所有原生失败。
set -eu
umask 077
cd "$(dirname "$0")"/../..
source prototype/workbench-layout-lab-20261221/prepare-control.sh
rc=0
probe() {
  local label=$1 spec=$2
  shift 2
  python3 "$L/lab.py" test "$D" A "$label" "tests/$spec.spec.ts$" "$@" || rc=1
}
probe ref-target active-target
probe ref-return return --grep joint-
python3 "$L/active-summary.py" "$E" ref > "$E/ref.json"
python3 "$L/multiview-check.py" "$D"
probe control-matrix multiview
probe control-intent multiview-intent
probe control-reselect multiview-reselect
python3 "$L/multiview-summary.py" "$E" control > "$E/control.json"
python3 "$L/multiview-check.py" "$D"
python3 "$L/multiview-fit.py" "$D"
bash "$L/series-type.sh" "$D" tests/multiview{,-intent,-reselect}.spec.ts tests/active-{target,mixed,stress,hold}.spec.ts tests/{series-stable,return,series-negative}.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 *.ts) > "$E/final.sha256"
probe final-manual multiview-intent
probe final-matrix multiview
probe final-reselect multiview-reselect
probe final-target active-target
probe final-mixed active-mixed
python3 "$L/multiview-boundary.py" "$D"
bash "$L/series-type.sh" "$D" tests/multiview-boundary.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 multiview-boundary.spec.ts) > "$E/boundary.sha256"
probe final-boundary multiview-boundary
probe final-journey series-stable --grep joint-
probe final-return return --grep joint-
probe final-intent series-negative --grep joint-fine-
probe final-hold active-hold --grep joint-touch-
probe final-stress active-stress --grep joint-
python3 "$L/multiview-suspend.py" "$D"
python3 "$L/multiview-compare.py" "$D"
bash "$L/series-type.sh" "$D" tests/multiview-{suspend,base,resume}.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 suspend-fit.ts multiview-{suspend,base,resume}.spec.ts) > "$E/diag.sha256"
probe diag-base multiview-base
probe diag-resume multiview-resume
probe diag-suspend multiview-suspend
python3 "$L/multiview-cross.py" "$E" > "$E/cross.json" || rc=1
fingerprints="$PWD/$E"
(cd "$D/A/frontend/tests"; shasum -a 256 -c "$fingerprints"/{final,boundary,diag}.sha256) > "$E/final-hashes.log"
python3 "$L/multiview-summary.py" "$E" final > "$E/final.json" || rc=1
exit "$rc"

#!/bin/bash
# 同一服务包，先运行历史反例，再单独核验隔离候选。对照的失败须保留。
set -eu
umask 077
cd "$(dirname "$0")"/../..
source prototype/workbench-layout-lab-20261221/prepare-control.sh
source "$L/prepare-extreme.sh"
rc=0
probe(){
  local label=$1 spec=$2
  shift 2
  python3 "$L/lab.py" test "$D" A "$label" "tests/$spec.spec.ts$" "$@" || rc=1
}
probe ref-base multiview-base
probe ref-limit multiview-suspend
cp "$D/base/suspend-fit.ts" "$D/A/frontend/tests/joint-fit.ts"
python3 "$L/extreme-check.py" "$D" limit zoom reach
probe reference extreme-limit
probe reference-zoom extreme-zoom
probe reference-reach extreme-reach
python3 "$L/extreme-summary.py" "$E" ref > "$E/ref.json"
prepare_extreme final
probe final-limit extreme-limit
probe final-menu extreme-menu
probe final-zoom extreme-zoom
probe final-reach extreme-reach
probe final-matrix extreme-matrix
probe final-manual multiview-intent
probe final-reselect multiview-reselect
probe final-target active-target
probe final-mixed active-mixed
probe final-tight extreme-tight
probe final-hold active-hold --grep joint-touch-
probe final-stress active-stress --grep joint-
probe final-return return --grep joint-
prepare_extreme_state
probe final-state extreme-state
F="$PWD/$E"
(cd "$D/A/frontend/tests"; shasum -a 256 -c "$F"/{final,tight,state}.sha256) > "$E/final-hashes.log"
python3 "$L/extreme-summary.py" "$E" final > "$E/final.json" || rc=1
python3 "$L/extreme-geometry.py" "$E" > "$E/geometry.json" || rc=1
python3 "$L/extreme-regression.py" "$E" > "$E/regression.json" || rc=1
exit "$rc"

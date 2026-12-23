#!/bin/bash
# 同一服务包，先运行历史反例，再单独核验隔离候选。对照的失败须保留。
set -eu
umask 077
cd "$(dirname "$0")"/../..
source prototype/workbench-layout-lab-20261221/prepare-control.sh
python3 "$L/multiview-check.py" "$D"
python3 "$L/multiview-fit.py" "$D"
python3 "$L/multiview-boundary.py" "$D"
python3 "$L/multiview-suspend.py" "$D"
python3 "$L/multiview-compare.py" "$D"
bash "$L/series-type.sh" "$D" tests/multiview-{suspend,base,resume}.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 suspend-fit.ts multiview-{suspend,base,resume}.spec.ts) > "$E/diag.sha256"
mkdir "$D/base"
cp "$D/A/frontend/tests/"{suspend,viewport,space,overlay,joint}-fit.ts "$D/base/"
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
python3 "$L/extreme-fit.py" "$D"
python3 "$L/extreme-check.py" "$D" limit reach zoom menu
bash "$L/series-type.sh" "$D" tests/extreme-{limit,reach,zoom,menu,matrix}.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 *.ts) > "$E/final.sha256"
python3 - "$D" "$L" <<'PY'
from pathlib import Path
import sys,runpy,os
w,l=map(Path,sys.argv[1:])
ctx=runpy.run_path(str(l/'active-check.py'))
reg,tests=ctx['reg'],ctx['tests']
p=tests/'extreme-tight.spec.ts'
if os.path.lexists(p):reg(p)
s=reg(tests/'extreme-reach.spec.ts').read_text()
a='[[900,360],[820,450],[641,719],[1280,420]]'
assert s.count(a)==1
p.write_text(s.replace(a,'[[800,481],[521,481]]'))
PY
bash "$L/series-type.sh" "$D" tests/extreme-tight.spec.ts tests/active-{stress,hold,target,mixed}.spec.ts tests/{multiview-intent,multiview-reselect,return}.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 extreme-tight.spec.ts) > "$E/tight.sha256"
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
python3 "$L/extreme-state.py" "$D"
bash "$L/series-type.sh" "$D" tests/extreme-state.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 extreme-state.spec.ts) > "$E/state.sha256"
probe final-state extreme-state
F="$PWD/$E"
(cd "$D/A/frontend/tests"; shasum -a 256 -c "$F"/{final,tight,state}.sha256) > "$E/final-hashes.log"
python3 "$L/extreme-summary.py" "$E" final > "$E/final.json" || rc=1
python3 "$L/extreme-geometry.py" "$E" > "$E/geometry.json" || rc=1
python3 "$L/extreme-regression.py" "$E" > "$E/regression.json" || rc=1
exit "$rc"

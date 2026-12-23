# 从仓库根目录 source。只准备本轮所需的对照，后续候选沿用同一构建和退出清理。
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
python3 "$L/extreme-fit.py" "$D"
python3 "$L/extreme-check.py" "$D" limit reach zoom menu
bash "$L/series-type.sh" "$D" tests/extreme-{limit,reach,zoom,menu,matrix}.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 *.ts) > "$E/reference.sha256"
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
python3 "$L/extreme-state.py" "$D"
bash "$L/series-type.sh" "$D" tests/extreme-state.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 extreme-state.spec.ts) > "$E/state.sha256"
mkdir "$D/previous"; cp "$D"/A/frontend/tests/{joint,space,viewport,overlay}-fit.ts "$D/previous/"

prepare_frequent() {
  python3 "$L/frequent-fit.py" "$D"
  python3 "$L/frequent-check.py" "$D" cost panel actions hint create repeat
  cp "$L"/*.spec.ts "$D/A/frontend/tests/"
  mkdir "$D/frequent"; cp "$D/A/frontend/tests/"{joint,space,viewport,overlay}-fit.ts "$D/frequent/"
}

prepare_progressive() {
  prepare_frequent
  cp "$L/progressive-fit.py" "$E/control-fit.py.txt"
  python3 "$L/progressive-fit.py" "$D"
  python3 "$L/progressive-check.py" "$D" notice panel edge transition
  bash "$L/series-type.sh" "$D" tests/progressive-{notice,panel,edge,transition,empty}.spec.ts tests/frequent-{cost,hint,actions,create,repeat,neighbors}.spec.ts
  (cd "$D/A/frontend/tests"; shasum -a 256 *.ts) > "$E/control.sha256"
  mkdir "$D/progressive"; cp "$D/A/frontend/tests/"{joint,space,viewport,overlay}-fit.ts "$D/progressive/"
}

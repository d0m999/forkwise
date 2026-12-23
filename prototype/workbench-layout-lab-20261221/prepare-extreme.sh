# 由连续复跑及极限空间对照共用。冻结每阶段输入后再启动对应验证。
python3 "$L/multiview-check.py" "$D"
python3 "$L/multiview-fit.py" "$D"
python3 "$L/multiview-boundary.py" "$D"
python3 "$L/multiview-suspend.py" "$D"
python3 "$L/multiview-compare.py" "$D"
bash "$L/series-type.sh" "$D" tests/multiview-{suspend,base,resume}.spec.ts
(cd "$D/A/frontend/tests"; shasum -a 256 suspend-fit.ts multiview-{suspend,base,resume}.spec.ts) > "$E/diag.sha256"
mkdir "$D/base"
cp "$D/A/frontend/tests/"{suspend,viewport,space,overlay,joint}-fit.ts "$D/base/"

prepare_extreme() {
  python3 "$L/extreme-fit.py" "$D"
  python3 "$L/extreme-check.py" "$D" limit reach zoom menu
  bash "$L/series-type.sh" "$D" tests/extreme-{limit,reach,zoom,menu,matrix}.spec.ts
  (cd "$D/A/frontend/tests"; shasum -a 256 *.ts) > "$E/$1.sha256"
python3 - "$D" "$L" <<'PY'
from pathlib import Path
import sys,runpy,os
w,l=map(Path,sys.argv[1:])
sys.path.insert(0, str(l))
ctx=runpy.run_path(str(l/'active-check.py'))
reg,tests=ctx['reg'],ctx['tests']
p=tests/'extreme-tight.spec.ts'
if os.path.lexists(p):reg(p)
s=reg(tests/'extreme-reach.spec.ts').read_text()
a='[[900,360],[820,450],[641,719],[1280,420]]'
if s.count(a)!=1:sys.exit('紧凑尺寸对照模板已变化')
p.write_text(s.replace(a,'[[800,481],[521,481]]'))
PY
  bash "$L/series-type.sh" "$D" tests/extreme-tight.spec.ts tests/active-{stress,hold,target,mixed}.spec.ts tests/{multiview-intent,multiview-reselect,return}.spec.ts
  (cd "$D/A/frontend/tests"; shasum -a 256 extreme-tight.spec.ts) > "$E/tight.sha256"
}

prepare_extreme_state() {
  python3 "$L/extreme-state.py" "$D"
  bash "$L/series-type.sh" "$D" tests/extreme-state.spec.ts
  (cd "$D/A/frontend/tests"; shasum -a 256 extreme-state.spec.ts) > "$E/state.sha256"
}

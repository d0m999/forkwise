# 从仓库根目录 source。只准备本轮所需的对照，后续候选沿用同一构建和退出清理。
source prototype/workbench-layout-lab-20261221/prepare-control.sh
source "$L/prepare-extreme.sh"
prepare_extreme reference
prepare_extreme_state
mkdir "$D/previous"; cp "$D"/A/frontend/tests/{joint,space,viewport,overlay}-fit.ts "$D/previous/"

# 候选失败累计到调用者的 rc，仍按原顺序收集其余证据。各阶段对照单独处理。
run_final() {
  local label=$1 spec=$2
  shift 2
  python3 "$L/lab.py" test "$D" A "final-$label" "tests/$spec.spec.ts$" "$@" || rc=1
}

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

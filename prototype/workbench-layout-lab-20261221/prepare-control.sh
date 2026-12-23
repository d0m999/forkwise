# 由五个对照实验在仓库根目录 source；临时根及退出清理归调用脚本。
L=prototype/workbench-layout-lab-20261221
D=$(python3 "$L/lab.py" init)
trap 'python3 "$L/lab.py" close "$D" || exit 1' EXIT
E="backend/artifacts/${D##*/}"
echo "$E"
python3 "$L/geometry-bridge.py" "$D"
python3 "$L/lab.py" build "$D" A built
for m in compact-check compact-fit compact-focus priority-check priority-fit priority-wide priority-entry return-fit series-tools-fit; do python3 "$L/$m.py" "$D"; done
python3 "$L/priority-check.py" "$D" portals
python3 "$L/series-check.py" "$D" return series-negative series-tools series-stress series-middle
(cd "$L"; work="$D" bash -e geometry-verify.sh)
python3 "$L/active-check.py" "$D"
python3 "$L/active-fit.py" "$D"
mkdir "$D/control"
cp "$D"/A/frontend/tests/{joint-fit,viewport-fit,space-fit,overlay-fit}.ts "$D/control/"

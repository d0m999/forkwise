#!/bin/bash
# 在新隔离根依序执行，保留每个失败并继续其余独立检查。非零表示存在未通过项。
set -eu
umask 077
cd "$(dirname "$0")"
work=$(python3 lab.py init)
trap 'python3 lab.py close "$work" || exit 1' EXIT
echo "实验根 $work"
evidence="../../backend/artifacts/${work##*/}"
python3 geometry-bridge.py "$work"
python3 lab.py build "$work" A built
for m in compact-check compact-fit compact-focus priority-check priority-fit priority-wide priority-entry return-fit; do
  python3 "$m.py" "$work"
done
python3 priority-check.py "$work" portals
python3 series-check.py "$work" return series-negative
work="$work" bash -e geometry-verify.sh
rc=0
probe() {
  label=$1
  spec=$2
  shift 2
  python3 lab.py test "$work" A "$label" "tests/$spec.spec.ts$" "$@" || rc=1
}
probe one-b return --grep joint-
probe one-b-intent series-negative --grep joint-fine-
probe two-timing timing
probe two-ack canvas-creation-toolbar --grep '文字退出保存期间'
probe two-repeat '(timing|canvas-creation-toolbar)' --grep '编辑交接|文字退出保存期间' --repeat-each=3
probe two-board board-navigation --grep '原卡回执未到|列表换卡后重试|迟到的卡片身份回执'
probe two-recovery 'canvas-text(-review)?' --grep '删除ACK在途|恢复记录写失败|组合输入中仅一次Esc|合成IME在虚拟计时|编辑文字点击其他卡片'
probe three-near '(canvas-card-attachments|canvas-connector-create|board-navigation)' --grep '已有普通卡从更多菜单|画布长附件名|写字板能添加第一个附件|附件写入等待确认|从一个卡片拖到另一个卡片|卡片四边连接入口|基础形状可通过真实连线|独立文字可通过真实连线|独立图片可通过真实连线|创建反向普通连线|形成几何闭环|当前卡重复选择保留滚动'
probe three-cycle canvas-connector-create --grep '几何闭环'
probe three-loop-b series-loop
probe three-mixed-b series-mixed
python3 series-check.py "$work" series-tools
probe four-reference series-tools --grep joint-
python3 series-tools-fit.py "$work"
probe four-c-pointer compact-pointer --grep joint-
probe four-c series-tools --grep joint-
probe four-c-key compact --grep joint-
python3 series-check.py "$work" series-stress series-middle
(cd "$work/A/frontend/tests"; shasum -a 256 *.ts) > "$evidence/five.sha256"
probe five-journey stable --grep joint-
probe five-geometry geometry-narrow --grep joint-
probe five-priority priority --grep joint-
probe five-resize priority-resize --grep joint-
probe five-return return --grep joint-
probe five-mixed series-mixed
probe five-stress series-stress --grep joint-
probe five-ninth series-stable --grep joint-fine-
probe five-ninth-geometry series-geometry-narrow --grep joint-fine-
probe five-middle series-middle --grep joint-
probe five-hold series-hold --grep joint-touch-
python3 geometry-summary.py "$evidence/A-five-geometry" candidate > "$evidence/geometry.json" || rc=1
python3 stable-summary.py "$evidence/A-five-journey" > "$evidence/journey.json" || rc=1
python3 series-summary.py "$evidence" > "$evidence/series.json" || rc=1
bash series-type.sh "$work" tests/{stable,geometry-narrow,priority,priority-resize,return,series-stress,series-hold,series-middle,series-mixed,series-stable,series-geometry-narrow,series-loop,series-tools,timing,series-negative,compact,compact-pointer}.spec.ts || rc=1
manifest="$PWD/$evidence/five.sha256"
(cd "$work/A/frontend/tests"; shasum -a 256 -c "$manifest") > "$evidence/checksums.log" || rc=1
exit "$rc"

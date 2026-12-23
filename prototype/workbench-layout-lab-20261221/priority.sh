#!/bin/bash
# Run each variant in a new owned copy. Preserve failures and clean the temporary workspace.
set -eu
umask 077
cd "$(dirname "$0")"
mode=${1:-candidate}
case "$mode" in reference|narrow|wide|candidate) ;; *) exit 2;; esac
work=$(python3 lab.py init)
trap 'python3 lab.py close "$work" || exit 1' EXIT
echo "实验根 $work"
evidence="../../backend/artifacts/${work##*/}"
python3 geometry-bridge.py "$work"
python3 lab.py build "$work" A built
python3 compact-check.py "$work"
python3 compact-fit.py "$work"
python3 compact-focus.py "$work"
python3 priority-check.py "$work"
if [ "$mode" != reference ]; then python3 priority-fit.py "$work"; fi
python3 priority-check.py "$work" portals
case "$mode" in wide|candidate) python3 priority-wide.py "$work";; esac
if [ "$mode" = candidate ]; then python3 priority-entry.py "$work"; fi
for file in geometry-verify.sh priority-verify.sh compact-verify.sh; do work="$work" bash -e "$file"; done
(cd "$work/A/frontend/tests"; shasum -a 256 priority*.spec.ts compact*.ts geometry*.ts stable*.ts space-fit.ts viewport-fit.ts joint-fit.ts overlay-fit.ts adaptive-tools.ts) > "$evidence/frozen.sha256"
rc=0
run_probe() {
  python3 lab.py test "$work" A "$1" "tests/$2.spec.ts$" --grep "${3:-joint-}" || rc=1
}
if [ "$mode" = reference ]; then
  run_probe control priority
else
  run_probe priority priority
  run_probe resize priority-resize
  run_probe portals priority-portals
  run_probe menu compact-menu
  run_probe edges compact-edges
  run_probe gestures compact-pointer
  run_probe keyboard compact
  run_probe focus compact-focus joint-touch-
  run_probe geometry geometry-narrow
  run_probe journey stable
  python3 geometry-summary.py "$evidence/A-geometry" candidate > "$evidence/geometry.json" || rc=1
  python3 stable-summary.py "$evidence/A-journey" > "$evidence/journey.json" || rc=1
  python3 compact-summary.py "$evidence" > "$evidence/compact.json" || rc=1
  python3 priority-summary.py "$evidence" --all > "$evidence/priority.json" || rc=1
fi
exit "$rc"

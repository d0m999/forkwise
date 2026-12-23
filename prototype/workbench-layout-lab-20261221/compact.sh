#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")"
mode=${1:-candidate}
case "$mode" in reference|candidate) ;; *) exit 2;; esac
work=$(python3 lab.py init)
trap 'python3 lab.py close "$work" || exit 1' EXIT
echo "实验根 $work"
evidence="../../backend/artifacts/${work##*/}"
python3 geometry-bridge.py "$work"
python3 lab.py build "$work" A built
python3 compact-check.py "$work"
if [ "$mode" = candidate ]; then
  python3 compact-fit.py "$work"
  python3 compact-focus.py "$work"
fi
work="$work" bash -e geometry-verify.sh
work="$work" bash -e compact-verify.sh
(cd "$work/A/frontend/tests"; shasum -a 256 compact*.ts geometry*.ts stable*.ts space-fit.ts viewport-fit.ts joint-fit.ts overlay-fit.ts adaptive-tools.ts) > "$evidence/$mode.sha256"
rc=0
run_probe() {
  python3 lab.py test "$work" A "$1" "tests/$2.spec.ts$" --grep "${3:-joint-}" || rc=1
}
run_probe keyboard compact
run_probe edges compact-edges
run_probe menu compact-menu
if [ "$mode" = candidate ]; then
  run_probe gestures compact-pointer
  run_probe focus compact-focus joint-touch-
  run_probe geometry geometry-narrow
  python3 geometry-summary.py "$evidence/A-geometry" candidate > "$evidence/geometry.json" || rc=1
  run_probe journey stable
  python3 stable-summary.py "$evidence/A-journey" > "$evidence/journey.json" || rc=1
  python3 compact-summary.py "$evidence" > "$evidence/compact.json" || rc=1
fi
exit "$rc"

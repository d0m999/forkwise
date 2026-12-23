#!/bin/bash
# Control runs retain negative tests and propagate the nonzero status.
set -eu
umask 077
cd "$(dirname "$0")"
mode=${1:-candidate}
case "$mode" in
  reference) bridge=space-bridge.py;;
  synced|candidate) bridge=geometry-bridge.py;;
  eligibility) bridge=geometry-diagnostic.py;;
  *) exit 2;;
esac
work=$(python3 lab.py init)
trap 'python3 lab.py close "$work" || exit 1' EXIT
echo "实验根 $work"
evidence="../../backend/artifacts/${work##*/}"
python3 "$bridge" "$work"
python3 lab.py build "$work" A built
if [ "$mode" = eligibility ]; then
  python3 geometry-eligibility.py "$work"
else
  python3 geometry-check.py "$work"
  if [ "$mode" = candidate ]; then python3 geometry-space.py "$work"; fi
fi
work="$work" bash -e geometry-verify.sh
work="$work" bash -e geometry-drag.sh
(cd "$work/A/frontend/tests"; shasum -a 256 geometry*.ts stable*.ts space-fit.ts viewport-fit.ts joint-fit.ts) > "$evidence/$mode.sha256"
rc=0
if [ "$mode" = candidate ]; then
  python3 lab.py test "$work" A candidate 'tests/geometry-narrow.spec.ts$' || rc=1
  python3 geometry-summary.py "$evidence/A-candidate" candidate > "$evidence/geometry.json" || rc=1
  python3 lab.py test "$work" A journey 'tests/stable.spec.ts$' || rc=1
elif [ "$mode" = eligibility ]; then
  python3 lab.py test "$work" A eligibility 'tests/geometry.spec.ts$' || rc=1
  python3 geometry-summary.py "$evidence/A-eligibility" eligibility > "$evidence/geometry.json" || rc=1
else
  python3 lab.py test "$work" A original 'tests/stable.spec.ts$' --grep joint-touch-en || rc=1
  python3 lab.py test "$work" A probe 'tests/geometry.spec.ts$' || rc=1
  python3 geometry-summary.py "$evidence/A-probe" > "$evidence/geometry.json" || rc=1
  python3 lab.py test "$work" A drag 'tests/geometry-drag.spec.ts$' || rc=1
fi
if [ "$mode" = synced ]; then
  python3 lab.py test "$work" A neighbors 'tests/canvas-connector-(create|cancel|geometry|accessibility|targets|projection).spec.ts$' || rc=1
fi
exit "$rc"

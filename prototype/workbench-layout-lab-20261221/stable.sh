#!/bin/bash
# One disposable build, same journey and instrumentation in both arms.
set -eu
umask 077
cd "$(dirname "$0")"
mode=${1:-unified}
case "$mode" in
  baseline|unified) ;;
  *) exit 2;;
esac
work=$(python3 lab.py init)
trap 'python3 lab.py close "$work" || exit 1' EXIT
echo "实验目录 $work"
python3 space-bridge.py "$work"
python3 lab.py build "$work" A built
case "${2:-run}" in
  run) label="$mode"; filter='joint-'; python3 stable-check.py "$work" "$mode";;
  film) label="film-$mode"; filter='joint-'; python3 stable-check.py "$work" "$mode";;
  trace) label="trace-$mode"; filter='joint-fine-zh'; python3 stable-trace.py "$work" "$mode";;
  *) exit 2;;
esac
work="$work" bash -e geometry-verify.sh tests/stable.spec.ts
evidence="../../backend/artifacts/${work##*/}"
python3 lab.py test "$work" A "$label" 'tests/stable.spec.ts$' --grep "$filter"

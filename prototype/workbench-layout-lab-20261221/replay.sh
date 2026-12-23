#!/bin/bash
# 在当前工作区取样。预期的失败也保留非零退出码，所有组都结束后再汇总。
set -eu
umask 077
cd "$(dirname "$0")"
labdir=$(python3 lab.py init)
out="$(cd ../../backend/artifacts && pwd)/${labdir##*/}"
echo "证据 $out"
trap 'python3 lab.py close "$labdir" || exit 1' EXIT
python3 lab.py deps "$labdir"
result=0
for g in A B C B0; do
  python3 lab.py build "$labdir" "$g" built
  if [ "$g" = B0 ]; then
    python3 lab.py test "$labdir" "$g" geom 'tests/layout.spec.ts$' || result=1
    python3 lab.py test "$labdir" "$g" inspect 'tests/limits.spec.ts$' 'tests/actions.spec.ts:65' || result=1
    continue
  fi
  bash checks.sh "$labdir" "$g" layout || result=1
  bash checks.sh "$labdir" "$g" behavior || result=1
  python3 lab.py test "$labdir" "$g" limits 'tests/limits.spec.ts$' || result=1
  python3 lab.py test "$labdir" "$g" edge 'tests/edge.spec.ts$' || result=1
  python3 lab.py test "$labdir" "$g" repeat 'tests/actions.spec.ts:65' 'tests/actions.spec.ts:54' 'tests/timing.spec.ts' --grep '实拖|Tab 可以|before|after' --repeat-each=3 --workers=1 || result=1
done
python3 report.py "$out"
exit "$result"

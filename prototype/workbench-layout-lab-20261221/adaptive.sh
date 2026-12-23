#!/bin/bash
# 控制组和双行反例都会保留失败状态。
set -eu
umask 077
cd "$(dirname "$0")"
work=$(python3 lab.py init)
echo "实验目录 $work"
trap 'python3 lab.py close "$work"' EXIT
python3 adaptive-bridge.py "$work"
python3 lab.py build "$work" A built
target="$work/A/frontend/tests"
cp viewport-fit.ts viewport-dock.ts adaptive-height.ts adaptive-scroll.ts adaptive-tools.ts "$target/"
sed -n '/^function observe()/,/^}/p' viewport-check.ts | sed '1s/^/export /' > "$target/adaptive-observe.ts"
cp adaptive-check.ts "$target/adaptive.spec.ts"
# 复用已安装的正式包类型。fixture 从 lib/index.js 深路径导入，直接执行 tsc 无法找到包根声明。
cat > "$work/A/backend/adaptive-sqlite.d.ts" <<'TS'
declare module '*/better-sqlite3/lib/index.js' {
  import Database = require('better-sqlite3');
  export = Database;
}
TS
(cd "$work/A/frontend" && HOME="$work/home" TMPDIR="$work/tmp" node node_modules/typescript/bin/tsc \
  --strict --target ES2023 --module esnext --moduleResolution bundler --jsx react-jsx --noEmit --skipLibCheck \
  --verbatimModuleSyntax --noUncheckedIndexedAccess --exactOptionalPropertyTypes tests/adaptive.spec.ts ../backend/adaptive-sqlite.d.ts)
evidence="../../backend/artifacts/${work##*/}"
python3 - "$work" "$evidence" <<'PYCODE'
from pathlib import Path
import hashlib, json, stat, sys
work, evidence = map(Path, sys.argv[1:])
runtime = work / 'A/backend/dist/workspace'
actual = {}
for path in sorted(runtime.rglob('*')):
    mode = path.lstat().st_mode
    if stat.S_ISDIR(mode):
        continue
    assert stat.S_ISREG(mode) and path.lstat().st_nlink == 1
    actual[str(path.relative_to(runtime))] = hashlib.sha256(path.read_bytes()).hexdigest()
expected = json.loads((evidence / 'A-built/dist.json').read_text())
assert {k: v['sha256'] for k,v in expected.items()} == {k:v for k,v in actual.items() if k!='build-info.json'}
assert json.loads((runtime/'build-info.json').read_text()) == json.loads((evidence/'A-built/build.json').read_text())
(evidence / 'served.json').write_text(json.dumps(actual, indent=2)+'\n')
PYCODE
echo "strict tsc OK" | tee "$evidence/strict.log"
result=0
phases=(wide narrow)
if [ "${1:-}" = --wide-only ]; then phases=(wide); fi
for phase in "${phases[@]}"; do
  pattern='wide'
  if [ "$phase" = narrow ]; then pattern='fixed-|early-|yield-|coordinated'; fi
  if [ "${1:-}" = --candidate ]; then
    pattern='wideAuto-'
    if [ "$phase" = narrow ]; then pattern='coordinated'; fi
  fi
  python3 lab.py test "$work" A "$phase" 'tests/adaptive.spec.ts$' --grep "$pattern" || result=1
  python3 viewport-caret.py "$evidence/A-$phase" > "$evidence/caret-$phase.json" || result=1
done
exit "$result"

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
trap 'python3 lab.py close "$work"' EXIT
echo "实验目录 $work"
python3 space-bridge.py "$work"
python3 lab.py build "$work" A built
case "${2:-run}" in
  run) label="$mode"; filter='joint-'; python3 stable-check.py "$work" "$mode";;
  film) label="film-$mode"; filter='joint-'; python3 stable-check.py "$work" "$mode";;
  trace) label="trace-$mode"; filter='joint-fine-zh'; python3 stable-trace.py "$work" "$mode";;
  *) exit 2;;
esac
cat > "$work/A/backend/adaptive-sqlite.d.ts" <<'TS'
declare module '*/better-sqlite3/lib/index.js' {
  import Database = require('better-sqlite3');
  export = Database;
}
TS
(cd "$work/A/frontend" && HOME="$work/home" TMPDIR="$work/tmp" node node_modules/typescript/bin/tsc \
  --strict --target ES2023 --module esnext --moduleResolution bundler --jsx react-jsx --noEmit --skipLibCheck \
  --verbatimModuleSyntax --noUncheckedIndexedAccess --exactOptionalPropertyTypes tests/stable.spec.ts ../backend/adaptive-sqlite.d.ts)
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
python3 lab.py test "$work" A "$label" 'tests/stable.spec.ts$' --grep "$filter"

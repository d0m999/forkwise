#!/bin/bash
# 分阶段复跑，每个副本在退出时检查回收。任意断言失败都以非零退出。
set -eu
umask 077
cd "$(dirname "$0")"
mode=${1:?base, overlay, dispatch or motion}
case "$mode" in base|overlay) bridge=adaptive-bridge.py;; dispatch|motion) bridge="$mode-bridge.py";; *) exit 2;; esac
work=$(python3 lab.py init)
echo "实验目录 $work"
trap 'python3 lab.py close "$work"' EXIT
python3 "$bridge" "$work"
python3 lab.py build "$work" A built
python3 layer-check.py "$work" "$mode"
cat > "$work/A/backend/adaptive-sqlite.d.ts" <<'TS'
declare module '*/better-sqlite3/lib/index.js' {
  import Database = require('better-sqlite3');
  export = Database;
}
TS
(cd "$work/A/frontend" && HOME="$work/home" TMPDIR="$work/tmp" node node_modules/typescript/bin/tsc \
  --strict --target ES2023 --module esnext --moduleResolution bundler --jsx react-jsx --noEmit --skipLibCheck \
  --verbatimModuleSyntax --noUncheckedIndexedAccess --exactOptionalPropertyTypes tests/layer.spec.ts ../backend/adaptive-sqlite.d.ts)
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
python3 lab.py test "$work" A "$mode" 'tests/layer.spec.ts$' --grep "${2:-coordinated|wideAuto|gestures}" || result=1
python3 viewport-caret.py "$evidence/A-$mode" > "$evidence/caret.json" || result=1
if [[ "$mode" == motion && -z "${2:-}" ]]; then
  python3 lab.py test "$work" A neighbors 'tests/canvas-creation-toolbar.spec.ts$' --grep 'Q 锁定|锁定.*从键盘激活|锁定矩形编辑|工具锁定时|工具栏换行后|边缘自动滚动在框选|英文建卡按钮保留完整|选卡后横滚创作栏|固定分栏退出矩形' || result=1
fi
exit "$result"

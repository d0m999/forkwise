#!/bin/bash
# Dedicated temporary build. The control must report its detected defects.
set -eu
umask 077
cd "$(dirname "$0")"
mode=${1:-joint}
case "$mode" in
  control|joint) ;;
  *) exit 2;;
esac
work=$(python3 lab.py init)
trap 'python3 lab.py close "$work"' EXIT
echo "实验目录 $work"
python3 space-bridge.py "$work"
python3 lab.py build "$work" A built
python3 space-check.py "$work" space
cp joint-fit.ts joint-probe.ts "$work/A/frontend/tests/"
cp joint-check.ts "$work/A/frontend/tests/joint.spec.ts"
cat > "$work/A/backend/adaptive-sqlite.d.ts" <<'TS'
declare module '*/better-sqlite3/lib/index.js' {
  import Database = require('better-sqlite3');
  export = Database;
}
TS
(cd "$work/A/frontend" && HOME="$work/home" TMPDIR="$work/tmp" node node_modules/typescript/bin/tsc \
  --strict --target ES2023 --module esnext --moduleResolution bundler --jsx react-jsx --noEmit --skipLibCheck \
  --verbatimModuleSyntax --noUncheckedIndexedAccess --exactOptionalPropertyTypes tests/joint.spec.ts ../backend/adaptive-sqlite.d.ts)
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
python3 lab.py test "$work" A "$mode" 'tests/joint.spec.ts$' --grep "$mode-" || result=1
if [[ "$mode" == joint ]]; then
  python3 lab.py test "$work" A neighbors 'tests/(board-navigation|board-layout|workspace-chat-layout|project-navigation|layer)\.spec.ts$' \
    --grep '原卡回执未到|board-layout.spec.ts|旧宽度按可用空间|聊天宽度与主动模式|800/960 双断点|缩窄时显示最近操作区|项目导航键盘在项目间循环|保持展开时常用样式|30 个研究只滚动项目列表|保持展开时在页签按 Esc|gestures|regions-' || result=1
fi
exit "$result"

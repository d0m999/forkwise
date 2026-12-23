set -eu
if [ "$#" -eq 0 ]; then
  set -- tests/geometry.spec.ts tests/geometry-narrow.spec.ts tests/stable.spec.ts
fi
declaration=adaptive-sqlite.d.ts
if [ "$1" = tests/viewport.spec.ts ]; then declaration=viewport-sqlite.d.ts; fi
cat > "$work/A/backend/$declaration" <<'TS'
declare module '*/better-sqlite3/lib/index.js' {
  import Database = require('better-sqlite3');
  export = Database;
}
TS
(cd "$work/A/frontend" && HOME="$work/home" TMPDIR="$work/tmp" node node_modules/typescript/bin/tsc \
  --strict --target ES2023 --module esnext --moduleResolution bundler --jsx react-jsx --noEmit --skipLibCheck \
  --verbatimModuleSyntax --noUncheckedIndexedAccess --exactOptionalPropertyTypes "$@" "../backend/$declaration")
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
    if not stat.S_ISREG(mode) or path.lstat().st_nlink != 1:
        raise ValueError(f'构建产物不是独立普通文件：{path}')
    actual[str(path.relative_to(runtime))] = hashlib.sha256(path.read_bytes()).hexdigest()
expected = json.loads((evidence / 'A-built/dist.json').read_text())
if {k: v['sha256'] for k,v in expected.items()} != {k:v for k,v in actual.items() if k!='build-info.json'}:
    sys.exit('服务目录与前端构建产物不一致')
if json.loads((runtime/'build-info.json').read_text()) != json.loads((evidence/'A-built/build.json').read_text()):
    sys.exit('服务目录的构建信息不一致')
(evidence / 'served.json').write_text(json.dumps(actual, indent=2)+'\n')
PYCODE
echo "严格类型检查通过" | tee "$evidence/strict.log"

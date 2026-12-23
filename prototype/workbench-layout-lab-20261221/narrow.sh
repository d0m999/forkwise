#!/bin/bash
# 对照保持原有断言并记录失败。最终状态还须核对标题与菜单遮挡。
set -eu
umask 077
cd "$(dirname "$0")"
work=$(python3 lab.py init)
echo "实验目录 $work"
trap 'python3 lab.py close "$work" || exit 1' EXIT
python3 lab.py build "$work" A built
target="$work/A/frontend/tests"
sed -n '/^function measure()/,/^}/p' layout.spec.ts | sed '1s/^/export /' >"$target/narrow-measure.ts"
cp narrow-fit.ts "$target/"
cp narrow-check.ts "$target/narrow.spec.ts"
# 复用已安装的正式包类型。fixture 从 lib/index.js 深路径导入，直接执行 tsc 无法找到包根声明。
cat > "$work/A/backend/narrow-sqlite.d.ts" <<'TS'
declare module '*/better-sqlite3/lib/index.js' {
  import Database = require('better-sqlite3');
  export = Database;
}
TS
(cd "$work/A/frontend" && HOME="$work/home" TMPDIR="$work/tmp" node node_modules/typescript/bin/tsc \
  --strict --target ES2023 --module esnext --moduleResolution bundler --jsx react-jsx --noEmit --skipLibCheck \
  --verbatimModuleSyntax --noUncheckedIndexedAccess --exactOptionalPropertyTypes tests/narrow.spec.ts ../backend/narrow-sqlite.d.ts)
result=0
python3 lab.py test "$work" A baseline 'tests/limits.spec.ts$' 'tests/edge.spec.ts$' 'tests/timing.spec.ts$' || result=1
python3 lab.py test "$work" A final 'tests/narrow.spec.ts$' || result=1
exit "$result"

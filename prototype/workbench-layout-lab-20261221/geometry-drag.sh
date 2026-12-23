set -eu
cp geometry-drag.ts "$work/A/frontend/tests/geometry-drag.spec.ts"
(cd "$work/A/frontend" && HOME="$work/home" TMPDIR="$work/tmp" node node_modules/typescript/bin/tsc \
  --strict --target ES2023 --module esnext --moduleResolution bundler --jsx react-jsx --noEmit --skipLibCheck \
  --verbatimModuleSyntax --noUncheckedIndexedAccess --exactOptionalPropertyTypes tests/geometry-drag.spec.ts ../backend/adaptive-sqlite.d.ts)

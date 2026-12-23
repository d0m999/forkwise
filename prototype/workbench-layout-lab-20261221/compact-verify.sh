set -eu
extra=
if [ -f "$work/A/frontend/tests/compact-focus.spec.ts" ]; then extra=tests/compact-focus.spec.ts; fi
(cd "$work/A/frontend" && HOME="$work/home" TMPDIR="$work/tmp" node node_modules/typescript/bin/tsc \
  --strict --target ES2023 --module esnext --moduleResolution bundler --jsx react-jsx --noEmit --skipLibCheck \
  --verbatimModuleSyntax --noUncheckedIndexedAccess --exactOptionalPropertyTypes tests/compact.spec.ts tests/compact-pointer.spec.ts tests/compact-edges.spec.ts tests/compact-menu.spec.ts ${extra:+"$extra"} tests/geometry-narrow.spec.ts tests/stable.spec.ts ../backend/adaptive-sqlite.d.ts)

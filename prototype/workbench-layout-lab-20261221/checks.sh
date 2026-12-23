#!/bin/bash
# 三组沿用相同真实入口与现有回归用例。Playwright 文件筛选使用正则。
set -eu
cd "$(dirname "$0")"
dir=$1
group=$2
case "$3" in
 layout)
   exec python3 lab.py test "$dir" "$group" geom 'layout.spec.ts' ;;
 behavior)
   exec python3 lab.py test "$dir" "$group" behavior 'tests/actions.spec.ts$' 'tests/timing.spec.ts$' canvas-quick-tools.spec.ts:4 board-navigation.spec.ts:3 canvas-creation-toolbar.spec.ts:911 canvas-creation-toolbar.spec.ts:1071 canvas-creation-toolbar.spec.ts:1196 canvas-creation-toolbar.spec.ts:1365 canvas-creation-toolbar.spec.ts:1387 canvas-creation-toolbar.spec.ts:1418 canvas-creation-toolbar.spec.ts:1443 canvas-container-copy.spec.ts:5 canvas-text-review.spec.ts:952 ;;
esac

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
    exec python3 lab.py test "$dir" "$group" behavior --test-list "$PWD/behavior.txt" "${@:4}" ;;
  *) echo "未知检查类型：$3" >&2; exit 1 ;;
esac

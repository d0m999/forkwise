"""复跑入口回归：不接触原型的锁文件，不下载依赖。"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

lab = Path(__file__).resolve().parent


class PreparationTest(unittest.TestCase):
    def test_continuity_inputs_before_first_browser_run(self):
        # 运行原入口的构建、生成与类型检查；在首次启动浏览器前核对输入并走原退出清理。
        run = subprocess.run(['bash', '-c', r'''
            python3() {
                if [[ $1 == */lab.py && ${2:-} == test ]]; then
                    local tests="$D/A/frontend/tests"
                    for file in series-stress.spec.ts multiview-boundary.spec.ts suspend-fit.ts continuity-press.spec.ts; do
                        test -s "$tests/$file" || exit 1
                    done
                    test -s "$D/A/backend/dist/workspace/build-info.json" || exit 1
                    echo "联合复跑输入已就绪"
                    exit 0
                fi
                command python3 "$@"
            }
            source "$0"
        ''', lab / 'continuity.sh'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        self.assertEqual(run.returncode, 0, run.stdout)
        self.assertIn('联合复跑输入已就绪', run.stdout)

    def test_missing_lock_stops_before_npm(self):
        with tempfile.TemporaryDirectory() as repo, tempfile.TemporaryDirectory(
            dir='/private/tmp', prefix='fw-layout-'
        ) as work:
            root = Path(repo).resolve()
            source = root / 'prototype' / lab.name
            source.mkdir(parents=True)
            shutil.copy(lab / 'lab.py', source)
            shutil.copy(lab / 'package.json', source)
            base = Path(work)
            (base / 'C').mkdir()
            (base / 'owner.json').write_text(json.dumps(dict(root=str(root), uid=os.getuid(), id=base.name)))
            (root / 'backend/artifacts' / base.name).mkdir(parents=True)
            npm = root / 'npm'
            npm.write_text('#!/bin/sh\necho "$@" > invoked\nexit 1\n')
            npm.chmod(0o700)
            run = subprocess.run([sys.executable, source / 'lab.py', 'deps', base],
                                 env={**os.environ, 'PATH': str(root)}, capture_output=True, text=True)
            self.assertNotEqual(run.returncode, 0)
            self.assertFalse((base / 'C/invoked').exists())
            self.assertFalse((source / 'package-lock.json').exists())
            self.assertIn('package-lock.json', run.stderr)


if __name__ == '__main__':
    unittest.main()

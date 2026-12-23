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
    def test_summary_cannot_drop_checks_or_interruptions(self):
        from playwright_counts import playwright_counts
        self.assertEqual(playwright_counts('  1 interrupted\n  2 passed (3.0s)\n'), {'interrupted': 1, 'passed': 2})
        self.assertEqual(playwright_counts('  2 passed (3.0s)\n  1 error was not a part of any test, see above for details\n'),
                         {'passed': 2, 'errors': 1})
        self.assertEqual(playwright_counts('  2 passed (3.0s)\n实验进程退出码：1\n'), {'passed': 2, 'exitCode': 1})
        self.assertEqual(playwright_counts('  2 failed\n实验进程退出码：1\n'), {'failed': 2})
        for code in (-9, 130):
            self.assertEqual(playwright_counts(f'  2 failed\n实验进程退出码：{code}\n'), {'failed': 2, 'exitCode': code})
        result = subprocess.run([sys.executable, '-O', lab / 'continuity-summary.py'], capture_output=True, text=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('关闭 Python 优化模式', result.stderr)

    def test_progressive_summary_rejects_incomplete_controls(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            logs = {
                'before-cost': '  2 passed (1.0s)\n实验进程退出码：0\n',
                'before-hint': '  2 failed\n实验进程退出码：1\n',
                'before-notice': '  2 failed\n实验进程退出码：1\n',
            }
            for group, text in logs.items():
                batch = root / ('A-' + group)
                batch.mkdir()
                (batch / 'lab.json').write_text('{"playwright_counts.py": {}}')
                (batch / 'tests.log').write_text(text)
            for group, invalid in (
                ('before-cost', '  1 passed (1.0s)\n实验进程退出码：0\n'),
                ('before-hint', '  2 failed\n实验进程退出码：130\n'),
                ('before-hint', '    Error: worker process exited unexpectedly (code=null, signal=SIGKILL)\n'
                                '  2 failed\n实验进程退出码：1\n'),
                ('before-notice', '  2 failed\n实验进程退出码：-9\n'),
                ('before-notice', '  2 failed\n'),
            ):
                with self.subTest(group=group, log=invalid):
                    path = root / ('A-' + group) / 'tests.log'
                    path.write_text(invalid)
                    result = subprocess.run([sys.executable, lab / 'progressive-summary.py', root],
                                            capture_output=True, text=True)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(f'对照批次终态异常：{group}', result.stderr)
                    path.write_text(logs[group])

            # 主进程与两项失败计数都正常，但触控只写完第一个画面。
            notices = ['place-800', 'lock-800', 'place-521', 'place-820', 'place-900', 'place-641', 'place-1280']
            for device, keys in [('fine', notices), ('touch', notices[:1])]:
                path = root / 'A-before-notice' / f'mixed-{device}-zh.jsonl'
                path.write_text(''.join(json.dumps({'stage': 'notice', 'data': {'key': key}}) + '\n' for key in keys))
            result = subprocess.run([sys.executable, lab / 'progressive-summary.py', root],
                                    capture_output=True, text=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('对照采样不完整：before-notice touch', result.stderr)

    def test_behavior_collection_detects_renamed_case(self):
        work = Path(subprocess.check_output([sys.executable, lab / 'lab.py', 'init'], text=True).strip())
        try:
            def collect(group):
                return subprocess.run(['bash', lab / 'checks.sh', work, group, 'behavior', '--list'],
                                      capture_output=True, text=True)
            complete = collect('A')
            self.assertEqual(complete.returncode, 0, complete.stdout + complete.stderr)
            inputs = json.loads((lab.parents[1] / 'backend/artifacts' / work.name / 'A-behavior/lab.json').read_text())
            self.assertIn('lab_guard.py', inputs)
            self.assertIn('playwright_counts.py', inputs)
            self.assertFalse(any('__pycache__' in Path(name).parts for name in inputs))
            spec = work / 'B/frontend/tests/canvas-creation-toolbar.spec.ts'
            spec.write_text(spec.read_text().replace('文字退出保存期间选卡片', '改名后的测试'))
            incomplete = collect('B')
            self.assertNotEqual(incomplete.returncode, 0)
            self.assertIn('21/22', incomplete.stderr)
            self.assertIn('文字退出保存期间选卡片', incomplete.stderr)
        finally:
            subprocess.run([sys.executable, lab / 'lab.py', 'close', work], check=True)

    def test_series_types_ready_before_first_browser_run(self):
        run = subprocess.run(['bash', '-c', r'''
            python3() {
                if [[ $1 == lab.py && ${2:-} == test ]]; then
                    bash series-type.sh "$work" tests/return.spec.ts tests/series-negative.spec.ts || exit 1
                    echo "五项复跑类型检查已就绪"
                    exit 0
                fi
                command python3 "$@"
            }
            source "$0"
        ''', lab / 'series.sh'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        self.assertEqual(run.returncode, 0, run.stdout)
        self.assertIn('五项复跑类型检查已就绪', run.stdout)

    def test_cleanup_rejects_optimized_python_and_unowned_directory(self):
        with tempfile.TemporaryDirectory(dir='/private/tmp', prefix='fw-layout-') as folder:
            sentinel = Path(folder) / '保留'
            sentinel.touch()
            for flags in (['-O'], []):
                run = subprocess.run([sys.executable, *flags, lab / 'lab.py', 'close', folder],
                                     capture_output=True, text=True)
                self.assertNotEqual(run.returncode, 0)
                self.assertTrue(sentinel.exists())
            self.assertIn('owner.json', run.stderr)

    def test_transform_rejects_other_checkout(self):
        with tempfile.TemporaryDirectory() as folder:
            frontend = Path(folder).resolve() / 'B/frontend'
            src = frontend / 'src'
            src.mkdir(parents=True)
            for name in ('main.tsx', 'canvas-toolbar.css'):
                shutil.copy(lab.parents[1] / 'frontend/src' / name, src)
            result = subprocess.run([sys.executable, lab / 'regions.py', frontend], capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse((src / 'regions.ts').exists())
            self.assertEqual((src / 'main.tsx').read_bytes(), (lab.parents[1] / 'frontend/src/main.tsx').read_bytes())

    def test_first_run_without_artifacts_or_codex_and_failed_copy(self):
        with tempfile.TemporaryDirectory() as repo:
            root = Path(repo).resolve()
            source = root / 'prototype' / lab.name
            source.mkdir(parents=True)
            shutil.copy(lab / 'lab.py', source)
            for helper in ('lab_guard.py', 'layout-projects.ts', 'layout-gesture.ts'):
                shutil.copy(lab / helper, source)
            tools = root / 'bin'
            tools.mkdir()
            for tool in ('git', 'node', 'npm', 'python3'):
                (tools / tool).symlink_to(shutil.which(tool))
            for side in ('frontend', 'backend'):
                (root / side).mkdir()
                (root / side / 'package.json').write_text('{}')
            (root / 'frontend/tests').mkdir()
            (root / 'frontend/tests/example.ts').touch()
            for args in (['init', '-q'], ['add', 'frontend', 'backend'],
                         ['-c', 'user.name=fixture', '-c', 'user.email=test@localhost', 'commit', '-qm', 'fixture']):
                subprocess.run(['git', *args], cwd=root, check=True)
            cmd = [sys.executable, source / 'lab.py']
            env = dict(os.environ, PATH=str(tools))
            start = subprocess.run([*cmd, 'init'], env=env, text=True, capture_output=True)
            self.assertEqual(start.returncode, 0, start.stderr)
            work = Path(start.stdout.strip())
            log = root / 'backend/artifacts' / work.name / 'A-test/resources.jsonl'
            log.parent.mkdir()
            log.write_text(json.dumps(dict(event='allocate-directory', directory=str(work / 'tmp/example'))) + '\n')
            blocked = subprocess.run([*cmd, 'close', work], env=env, text=True, capture_output=True)
            self.assertNotEqual(blocked.returncode, 0)
            self.assertIn('回收回执不完整', blocked.stderr)
            self.assertTrue(work.exists())
            log.unlink()
            report = log.with_name('tests.log')
            report.write_text('  1 passed (1.0s)\n')
            missing = subprocess.run([*cmd, 'close', work], env=env, text=True, capture_output=True)
            self.assertNotEqual(missing.returncode, 0)
            self.assertIn('缺少浏览器批次的资源回执', missing.stderr)
            self.assertTrue(work.exists())
            other = log.parents[1] / 'A-other/resources.jsonl'
            other.parent.mkdir()
            other.with_name('tests.log').write_text(report.read_text())
            # 两批各有一次分配，第一批的回收误写进了第二批。合计数量仍正确。
            first, second = str(work / 'tmp/first'), str(work / 'tmp/second')
            log.write_text(json.dumps(dict(event='allocate-directory', directory=first)) + '\n' +
                           json.dumps(dict(event='server-spawn', pid=10000000)) + '\n')
            other.write_text('\n'.join(map(json.dumps, [
                dict(event='allocate-directory', directory=second), dict(event='server-spawn', pid=10000001),
                dict(event='directory-reclaimed', directory=first), dict(event='server-closed', pid=10000000),
                dict(event='directory-reclaimed', directory=second), dict(event='server-closed', pid=10000001),
            ])))
            mixed = subprocess.run([*cmd, 'close', work], env=env, text=True, capture_output=True)
            self.assertNotEqual(mixed.returncode, 0)
            self.assertIn('回收回执不完整', mixed.stderr)
            self.assertTrue(work.exists())
            other.unlink()
            other.with_name('tests.log').unlink()
            log.unlink()
            report.unlink()
            subprocess.run([*cmd, 'close', work], env=env, check=True)
            self.assertFalse(work.exists())
            # 跟踪的输入被移除时，复制必须中止，未完成初始化的临时根也要收回。
            (root / 'frontend/package.json').unlink()
            failed = subprocess.run([*cmd, 'init'], env=env, text=True, capture_output=True)
            self.assertNotEqual(failed.returncode, 0)
            self.assertIn('frontend/package.json', failed.stderr)
            for entry in (root / 'backend/artifacts').iterdir():
                self.assertFalse((Path('/private/tmp') / entry.name).exists())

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
            shutil.copy(lab / 'lab_guard.py', source)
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

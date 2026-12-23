"""将优先级收纳接入已安装 compact-fit 的隔离调度器。"""
import json
import os
from pathlib import Path
from runpy import run_path
import stat
import sys

lab = Path(__file__).resolve().parent
bridge = run_path(str(lab / 'geometry-bridge.py'))
regular, change = bridge['regular'], bridge['change']
work = Path(sys.argv[1])
if work.parent != Path('/private/tmp') or not work.name.startswith('fw-layout-'):
    raise ValueError(work)
tests = work / 'A/frontend/tests'
for folder in (work, work / 'A', tests.parent, tests):
    entry = folder.lstat()
    if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.getuid():
        raise ValueError(folder)
if json.loads(regular(work / 'owner.json').read_text()) != dict(root=str(lab.parents[1]), uid=os.getuid(), id=work.name):
    raise ValueError('实验目录归属不符')

joint = regular(tests / 'joint-fit.ts')
source = change(joint.read_text(), '    await page.evaluate(installCompact);',
                '    await page.evaluate(installCompact);\n    await page.evaluate(installPriority);')
source = change(source, '    window.stableOverlay();',
                '    window.placePriorityMenu();\n    window.stableOverlay();')
joint.write_text(source + '\n' + regular(lab / 'priority-fit.ts').read_text())

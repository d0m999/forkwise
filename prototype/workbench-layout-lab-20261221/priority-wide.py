"""仅叠加到 priority-fit 安装完成的临时副本。"""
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
source = change(joint.read_text(), '    await page.evaluate(installPriority);',
                '    await page.evaluate(installPriority);\n    await page.evaluate(installPriorityWide);')
source = change(source, "    if (!menu || !workspace.hasAttribute('data-lab-coordinated')) return;",
                """    if (!menu) return;
    const compact = workspace.hasAttribute('data-lab-coordinated');
    window.avoidWideNavigation(menu, compact);
    if (!compact) return;""")
joint.write_text(source + '\n' + regular(lab / 'priority-wide.ts').read_text())

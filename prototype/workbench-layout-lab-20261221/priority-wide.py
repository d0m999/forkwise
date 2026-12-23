"""仅叠加到 priority-fit 安装完成的临时副本。"""
from pathlib import Path
from runpy import run_path
import sys

lab = Path(__file__).resolve().parent
bridge = run_path(str(lab / 'geometry-bridge.py'))
regular, change = bridge['regular'], bridge['change']
work = Path(sys.argv[1])
tests = work / 'A/frontend/tests'
bridge['check_workspace'](work, tests)

joint = regular(tests / 'joint-fit.ts')
source = change(joint.read_text(), '    await page.evaluate(installPriority);',
                '    await page.evaluate(installPriority);\n    await page.evaluate(installPriorityWide);')
source = change(source, "    if (!menu || !workspace.hasAttribute('data-lab-coordinated')) return;",
                """    if (!menu) return;
    const compact = workspace.hasAttribute('data-lab-coordinated');
    window.avoidWideNavigation(menu, compact);
    if (!compact) return;""")
joint.write_text(source + '\n' + regular(lab / 'priority-wide.ts').read_text())

"""将优先级收纳接入已安装 compact-fit 的隔离调度器。"""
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
source = change(joint.read_text(), '    await page.evaluate(installCompact);',
                '    await page.evaluate(installCompact);\n    await page.evaluate(installPriority);')
source = change(source, '    window.stableOverlay();',
                '    window.placePriorityMenu();\n    window.stableOverlay();')
joint.write_text(source + '\n' + regular(lab / 'priority-fit.ts').read_text())

"""在 C 第二版隔离副本上接入窄屏收纳实验。"""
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
if 'window.cardActionsBox' not in regular(tests / 'viewport-fit.ts').read_text():
    raise ValueError('请先生成 geometry-space 副本')

joint, tools, overlay = [regular(tests / (name + '.ts')) for name in ('joint-fit', 'adaptive-tools', 'overlay-fit')]
source = change(joint.read_text(), '    const space = await page.evaluate(installSpaceFit);',
                '    await page.evaluate(installCompact);\n    const space = await page.evaluate(installSpaceFit);')
source = change(source, '.workspace[data-lab-yield] .card-actions.card-floating:not(',
                '.workspace[data-lab-coordinated] .card-actions.card-floating:not(')
# 空画布安装入口仍为 400 × 481。后续导航与工具使用同一个窄屏条件。
size = 'width >= 400 && width <= 432 && height >= 480 && height <= 520'
source = change(source, 'onCanvas && width === 400 && height === 481', 'onCanvas && ' + size)
space = regular(tests / 'space-fit.ts')
allocation = change(space.read_text(), 'bounds.width === 400 && bounds.height === 481',
                    "workspace.hasAttribute('data-joint-short')")
# 将两行标题已有的底栏样式用于同一窄屏上的单行标题，保留真实的换行状态和调度。
adaptive = change(tools.read_text(), '.workspace[data-lab-yield] {', '.workspace[data-lab-coordinated] {')
adaptive = change(adaptive, 'canvas.clientWidth !== 400 || canvas.clientHeight !== 481',
                  "!workspace.hasAttribute('data-joint-short')")
adaptive = change(adaptive, '.workspace[data-lab-coordinated][data-lab-yield] {',
                  '.workspace[data-lab-coordinated] {')
adaptive = change(adaptive, '.workspace[data-lab-coordinated]:not([data-lab-yield]) .canvas-dock-stack .canvas-tool-hint',
                  '.workspace[data-lab-coordinated] .canvas-dock-stack .canvas-tool-hint:not([data-lab-placement])')
layers = change(overlay.read_text(), "for (const line of range.getClientRects()) reserve(line, 'text:' + el.className);",
                """const gap = workspace.hasAttribute('data-lab-coordinated') && el.closest('.title-button') ? 4 : 0;
      for (const line of range.getClientRects()) {
        reserve({ left: line.left - gap, top: line.top - gap, right: line.right + gap, bottom: line.bottom + gap },
          'text:' + el.className);
      }""")
joint.write_text(source + '\n' + regular(lab / 'compact-fit.ts').read_text())
space.write_text(allocation)
tools.write_text(adaptive)
overlay.write_text(layers)

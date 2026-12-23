"""在 priority-entry 隔离样本中，让原有避障求解器优先尝试往返前的视野。"""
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
if 'rows.push(...entries)' not in regular(tests / 'space-fit.ts').read_text():
    raise ValueError('请先安装 priority-entry')

joint, view = [regular(tests / (name + '.ts')) for name in ('joint-fit', 'viewport-fit')]
source = change(joint.read_text(), "      let previousLocate = '';", """      let previousLocate = '';
      type View = { x: number; y: number; zoom: number };
      const camera = (window as typeof window & { __viewportLab: { getViewport(): View } }).__viewportLab;
      let lastSubject = '';
      let wasHome = false;
      let trip: { origin: View; expected: View } | undefined;""")
source = change(source, '        const key = JSON.stringify(state);', """        // 只在首次离开原尺寸时取坐标。菜单焦点、提示和工具栏横滚不改变研究对象。
        const home = state.width === 400 && state.height === 481;
        const subject = coordinate && visible && selected && !board && !locate && title &&
          workspace.hasAttribute('data-agent-chat-open') && workspace.querySelector('.nav-heading [aria-pressed=true]')
          ? JSON.stringify([card!.closest('.react-flow__node')?.getAttribute('data-id'), state.editing,
              title instanceof HTMLTextAreaElement ? title.value : title.textContent])
          : '';
        const key = JSON.stringify(state);
        // 视野写入先触发同尺寸的布局通知，稍后才完成 setViewport。
        // 只在下一次布局决策时对比上次已完成的定位，避免把自己的通知当作用户平移。
        const current = camera.getViewport();
        const moved = trip && key !== previous && (current.x !== trip.expected.x ||
          current.y !== trip.expected.y || current.zoom !== trip.expected.zoom);
        if (!subject || subject !== lastSubject || moved) {
          trip = undefined;
        } else if (wasHome && !home) {
          trip = { origin: current, expected: current };
        }
        const preferred = home && !wasHome ? trip?.origin : undefined;
        if (home) trip = undefined;
        wasHome = home;
        lastSubject = subject;""")
source = change(source, "          log.push({ trigger, ...state, decision: accepted ? 'pan' : 'rejected', tier: 'nav-right',",
                """          if (trip && accepted) trip.expected = flow.getViewport();
          log.push({ trigger, ...state, decision: accepted ? 'pan' : 'rejected', tier: 'nav-right',""")
source = change(source, '        const result = await fit();', """        const result = await fit(undefined, preferred);
        if (trip && result.decision === 'pan') trip.expected = result.after;""")
source = change(source, 'log.push({ trigger, ...state, ...result });',
                'log.push({ trigger, ...state, preferred, origin: trip?.origin, moved, ...result });')
source = change(source, "          card = undefined;\n          singleHeight = 0;", """          card = undefined;
          trip = undefined;
          lastSubject = '';
          singleHeight = 0;""")

solver = change(view.read_text(), 'function fitTitle(placeholder?: HTMLElement)',
                'function fitTitle(placeholder?: HTMLElement, preferred?: { x: number; y: number; zoom: number })')
solver = change(solver, '    const ys = new Set([0, minY, maxY]);', """    const ys = new Set([0, minY, maxY]);
    // 原位必须通过现有四边入口、标题、分隔条与画布边界检查。无可用原位时仍选最近合法位移。
    const restore = margin && preferred?.zoom === before.zoom
      ? { dx: preferred.x - before.x, dy: preferred.y - before.y } : undefined;
    if (restore) {
      xs.add(restore.dx);
      ys.add(restore.dy);
    }""")
solver = change(solver, '        const distance = dx * dx + dy * dy;',
                '        const distance = restore && dx === restore.dx && dy === restore.dy ? -1 : dx * dx + dy * dy;')
joint.write_text(source)
view.write_text(solver)

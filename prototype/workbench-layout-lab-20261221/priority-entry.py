"""在 priority-wide 之后，仅为宽窗恢复样本分配直连按钮的空间。"""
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
if 'await page.evaluate(installPriorityWide);' not in regular(tests / 'joint-fit.ts').read_text():
    raise ValueError('请先安装 priority-wide')

space = regular(tests / 'space-fit.ts')
source = change(space.read_text(), '    const measured = new Map([...headers, ...limits, ...rows].map(',
                """    // 仅覆盖从窄屏回到有导航与对话的双栏样本。直连按钮与工具共用实测和缓存键。
    const wideCard = bounds.width === 1040 && bounds.height === 900 && chat && !board &&
      canvas?.querySelector<HTMLElement>('.react-flow__node.selected .thought-card[data-lab-auto-title]');
    const entries = wideCard ? all('.connector-entry[data-direct-entry=true]') : [];
    const measured = new Map([...headers, ...limits, ...rows, ...entries].map(""")
source = change(source, '    const occupied = rows.filter(',
                """    // 只在原有定位已把卡面送到导航右侧后让位。以未受本轮约束的导航为基准，
    // 不用收窄后的宽度反推下轮边界，也不把恢复前仍在左边的卡当作导航障碍。
    if (wideCard && wideCard.getBoundingClientRect().left >= original.right) rows.push(...entries);
    const occupied = rows.filter(""")
space.write_text(source)

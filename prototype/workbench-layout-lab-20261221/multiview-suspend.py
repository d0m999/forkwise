"""单变量对照。保留同卡被模态项目导航暂时遮挡前的基准，原 V3 不变。"""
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
source = regular(tests / 'joint-fit.ts').read_text()
if "decision: 'partial'" not in regular(tests / 'viewport-fit.ts').read_text():
    raise ValueError('请在多卡 V3 安装后运行')

source = change(source, '      let pending: HTMLElement | undefined;', """      let suspended = false;
      const interrupt = (event: Event) => {
        if (!suspended || !event.isTrusted) return;
        suspended = false;
        trip = undefined;
      };
      for (const type of ['pointerdown', 'wheel', 'keydown', 'beforeinput'])
        window.addEventListener(type, interrupt, true);
      let pending: HTMLElement | undefined;""")
source = change(source, """        if (!visible || !selected || !title || !coordinate || (board && !locate)) {
          trip = undefined;""", """        if (!visible || !selected || !title || !coordinate || (board && !locate)) {
          // 仅在项目导航使画布 inert 时暂停；对象变化、主动输入和其他隐藏原因仍断开。
          suspended = !visible && !!canvas.closest('[inert]') && !!panel?.matches('[aria-modal=true]') &&
            coordinate && !board && selected && !!id && !!title && trip?.subject === subject;
          if (!suspended) trip = undefined;""")
source = change(source, '          multiLog.push({ ...state, decision: \'skipped\', reason, trigger });',
                """          multiLog.push({ ...state, decision: 'skipped', reason, trigger, suspended, origin: trip?.origin });""")
source = change(source, '        const box = card!.getBoundingClientRect(); window.layoutStats.viewport++;',
                """        suspended = false;
        const box = card!.getBoundingClientRect(); window.layoutStats.viewport++;""")
dest = tests / 'suspend-fit.ts'
if os.path.lexists(dest):
    regular(dest)
dest.write_text(source)

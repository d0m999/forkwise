"""在同一候选另测手势后直接按 Enter，保留原 Tab 路径。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
import json, os, stat, sys
lab = Path(__file__).resolve().parent
work = Path(sys.argv[1])
assert work.parent == Path('/private/tmp') and work.name.startswith('fw-layout-')
tests = work/'A/frontend/tests'
for d in (work, work/'A', tests.parent, tests):
    assert stat.S_ISDIR(d.lstat().st_mode) and d.lstat().st_uid == os.getuid()
owner = work/'owner.json'
src = tests/'compact-pointer.spec.ts'
assert all(stat.S_ISREG(p.lstat().st_mode) for p in [owner,src])
assert json.loads(owner.read_text()) == dict(root=str(lab.parents[1]),uid=os.getuid(),id=work.name)
code = src.read_text()
anchor = '            if(hidden.length){'
assert code.count(anchor) == 1
with (tests/'compact-focus.spec.ts').open('x') as out:
    out.write(code.replace(anchor,anchor+"""
              await shot('hidden-'+lines);
              await page.keyboard.press('Enter');await settle();
              const menu=page.getByRole('menu');
              const opened=await menu.isVisible();
              await shot('enter-'+lines);
              const after=await inspect();
              save('enter',{lines,hidden,opened,box:await menu.count()?await menu.boundingBox():null,
                trigger:after.panes[i]!.buttons.at(-1),scroll:after.panes[i]!.scroll});
              if(opened)await page.keyboard.press('Escape');
              await settle();
              const back=await inspect();
              save('escape',{lines,trigger:back.panes[i]!.buttons.at(-1),scroll:back.panes[i]!.scroll});
              await shot('escape-'+lines);"""))

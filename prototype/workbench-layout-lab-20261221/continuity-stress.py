"""给原联合压力的途经采样增加焦点归属与当前卡核对，保留原检测。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import sys,runpy,os
from pathlib import Path
lab=Path(__file__).resolve().parent
ctx=runpy.run_path(str(lab/'active-check.py'))
reg,tests=ctx['reg'],ctx['tests']
s=reg(tests/'active-stress.spec.ts').read_text()
marker="return {audit:auditPopup('quick'),"
hook="save('stress-open',{lines,cycle,transit,open,quiet});"
assert s.count(marker)==s.count(hook)==1
s=s.replace(marker,"""const all=document.querySelectorAll('.canvas-snapshot-menu [role=menuitem]');
            const last=all.length===4&&document.activeElement===all[3];
            return {last,audit:auditPopup('quick'),""").replace(hook,hook+"""
            for(const f of [...transit,open,quiet]){
              expect.soft(f.last,'菜单末项持焦').toBe(true);
              expect.soft(f.audit.owner,'当前卡归属').toBe(prior.cards[0]!.item);
              expect.soft(f.audit.selected,'选区归属').toBe(prior.cards[0]!.item);
              expect.soft(f.menu,'菜单命中').toEqual(Array(4).fill(true));
              expect.soft(f.quick,'快捷栏命中').toEqual(Array(5).fill(true));
              expect.soft(f.card,'当前标题和四边入口').toEqual(Array(5).fill(true));
            }""")
dst=tests/'continuity-stress.spec.ts'
if os.path.lexists(dst):reg(dst)
dst.write_text(s)

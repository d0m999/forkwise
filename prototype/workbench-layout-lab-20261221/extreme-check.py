"""独立于分配器的 DOM 测量和实际输入。保留原来的严格跨区用例。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import os,sys,runpy
from pathlib import Path
lab=Path(__file__).resolve().parent
ctx=runpy.run_path(str(lab/'active-check.py'))
reg,tests=ctx['reg'],ctx['tests']
src=reg(tests/'multiview-boundary.spec.ts').read_text()
head=src[:src.index('      const path:Size[]=')]
end=src[src.index('      const end=await workspace.state();'):]
head=head.replace('160000','220000')+reg(lab/'extreme-audit.ts').read_text()
for mode in sys.argv[2:]:
    dst=tests/('extreme-'+mode+'.spec.ts')
    if os.path.lexists(dst):reg(dst)
    part=reg(lab/('extreme-'+mode+'.ts')).read_text()
    gesture="import {scrollToolbar} from './layout-gesture';\n" if mode=='reach' else ''
    dst.write_text(gesture+head+part+end+(reg(lab/'active-audit.ts').read_text() if mode=='menu' else ''))
# 完整保留上轮多尺寸路径，在放大和回程后补查工具。
s=reg(tests/'multiview.spec.ts').read_text()
s=s.replace("      await route('wide'",reg(lab/'extreme-audit.ts').read_text()+"\n      await route('wide'")
for key,hook in [('large',"const enlarged=await sample('large',undefined,true);"),('huge',"const huge=await sample('huge',undefined,true);"),('recovery',"await sample('recovery',huge,true);")]:
    assert s.count(hook)==1
    s=s.replace(hook,hook+"await audit('tools-"+key+"');")
dst=tests/'extreme-matrix.spec.ts'
if os.path.lexists(dst):reg(dst)
dst.write_text(s)

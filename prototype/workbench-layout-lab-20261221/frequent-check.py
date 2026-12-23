"""在一次性工作台中复用上轮双卡、导航、命中及取证逻辑。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import os,runpy,sys
from pathlib import Path
lab=Path(__file__).resolve().parent
c=runpy.run_path(str(lab/'active-check.py'))
reg,tests=c['reg'],c['tests']
src=reg(tests/'extreme-state.spec.ts').read_text()
head="import {scrollToolbar} from './layout-gesture';\n"+src[:src.index('      const path:Size[]=')].replace('220000','260000')
head=head.replace('return {groups,projects,modal:',"""const more=document.querySelector<HTMLButtonElement>('[data-frequent-more]');
        return {more:more?{...button(more),open:more.getAttribute('aria-expanded')==='true'}:null,groups,projects,modal:""")
assert 'const more=' in head
end=src[src.index('      const end=await workspace.state();'):]
for mode in sys.argv[2:]:
    dst=tests/('frequent-'+mode+'.spec.ts')
    if os.path.lexists(dst):reg(dst)
    part=reg(lab/('frequent-'+mode+'.ts')).read_text()
    dst.write_text(head+reg(lab/'frequent-common.ts').read_text()+part+(end[end.index('    } finally {'):] if mode=='create' else end))
# 创作栏改为披露按钮，独立验证。相邻四组沿用原横滚和双向 Tab 路径。
if 'panel' in sys.argv:
    dst=tests/'frequent-neighbors.spec.ts'
    if os.path.lexists(dst):reg(dst)
    body=reg(lab/'extreme-reach.ts').read_text()
    body=body.replace('[[900,360]', '[[800,481],[521,481],[900,360]').replace(
        'const n=counts[i]!', 'if(i===0)continue;const n=counts[i]!')
    assert 'if(i===0)continue' in body
    dst.write_text(head+body+end)

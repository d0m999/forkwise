"""在相同候选上逐尺寸对比原生和 ARIA 状态。原冻结测试不覆盖。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import os,sys,runpy
from pathlib import Path
lab=Path(__file__).resolve().parent
ctx=runpy.run_path(str(lab/'active-check.py'))
reg,tests=ctx['reg'],ctx['tests']
src=reg(tests/'extreme-limit.spec.ts').read_text()
assert src.count('disabled:b.disabled,pressed:')==src.count('[b.label,b.disabled,b.pressed]')==1
src=src.replace('disabled:b.disabled,pressed:',"""disabled:b.disabled,aria:b.getAttribute('aria-disabled'),
            effective:!!b.closest('[aria-disabled=true],:disabled,[inert]'),pressed:""")
src=src.replace('[b.label,b.disabled,b.pressed]','[b.label,b.disabled,b.aria,b.effective,b.pressed]')
src=src.replace('b.ok&&!b.disabled','b.ok&&!b.effective')
dest=tests/'extreme-state.spec.ts'
if os.path.lexists(dest):reg(dest)
dest.write_text(src)

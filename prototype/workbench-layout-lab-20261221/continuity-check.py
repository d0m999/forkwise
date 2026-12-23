"""从同一双卡样本生成独立探针，正式代码和原探针保持原样。"""
from pathlib import Path
import runpy,sys,os
lab=Path(__file__).resolve().parent
ctx=runpy.run_path(str(lab/'active-check.py'))
reg,tests=ctx['reg'],ctx['tests']
src=reg(tests/'frequent-cost.spec.ts').read_text()
head=src[:src.index('      for(const s of sizes){')]
tail=src[src.index("      save('writes',writes);"):]
for mode in sys.argv[2:]:
    target=tests/('continuity-'+mode+'.spec.ts')
    if os.path.lexists(target):reg(target)
    body=reg(lab/('continuity-'+mode+'.ts')).read_text()
    target.write_text(head+body+(tail[tail.index("    } finally {"):] if mode=="edit" else tail))

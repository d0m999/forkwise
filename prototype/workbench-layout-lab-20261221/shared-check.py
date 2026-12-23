"""只在本次临时根中复用合成双卡及真实工具栏测量。"""
from pathlib import Path
import runpy,sys,os
lab=Path(__file__).resolve().parent
ctx=runpy.run_path(str(lab/'active-check.py'))
reg,tests=ctx['reg'],ctx['tests']
src=reg(tests/'frequent-cost.spec.ts').read_text()
head=src[:src.index('      for(const s of sizes){')]
tail=src[src.index("      save('writes',writes);"):]
for mode in sys.argv[2:]:
    target=tests/('shared-'+mode+'.spec.ts')
    if os.path.lexists(target):reg(target)
    body=reg(lab/('shared-'+mode+'.ts')).read_text()
    target.write_text(head+body+(tail[tail.index('      const end='):] if mode=='context' else tail))

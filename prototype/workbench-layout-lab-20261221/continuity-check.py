"""从同一双卡样本生成独立探针，正式代码和原探针保持原样。"""
from pathlib import Path
import runpy,sys,os
lab=Path(__file__).resolve().parent
bridge=runpy.run_path(str(lab/'geometry-bridge.py'))
reg=bridge['regular']
tests,head,tail=bridge['frequent_template'](Path(sys.argv[1]))
for mode in sys.argv[2:]:
    target=tests/('continuity-'+mode+'.spec.ts')
    if os.path.lexists(target):reg(target)
    body=reg(lab/('continuity-'+mode+'.ts')).read_text()
    target.write_text(head+body+(tail[tail.index("    } finally {"):] if mode=="edit" else tail))

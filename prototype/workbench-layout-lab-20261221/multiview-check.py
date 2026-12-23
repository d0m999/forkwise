"""从原双卡用例派生探针，原测试与应用文件保持不变。"""
from pathlib import Path
import os,sys,runpy
lab=Path(__file__).resolve().parent
ctx=runpy.run_path(str(lab/'active-check.py'))
reg,tests=ctx['reg'],ctx['tests']
source=reg(lab/'series-mixed.spec.ts').read_text()
prefix=source[:source.index("      await activate(node(beta).getByRole('button', { name: '编辑正文'")]
tail=source[source.index("    } finally {"):]
extra=reg(lab/'multiview.ts').read_text()
dest=tests/'multiview.spec.ts'
if os.path.lexists(dest): reg(dest)
dest.write_text(prefix.replace('固定导航与对话下切换首卡和有正文附件的第二卡','多卡视野往返与主动操作').replace('90000','160000')+extra+tail)
# 单独保存最初的窄窗取消选择与重新点按，避免其阻塞其他尺寸测量。
for key,entry in [('reselect','reselect'),('intent','manual')]:
    dst=tests/('multiview-'+key+'.spec.ts')
    if os.path.lexists(dst):reg(dst)
    part=extra[:extra.index("      await route('wide'")]
    branch=reg(lab/'multiview-extra.ts').read_text().split('// 分支')[int(key=='intent')]
    dst.write_text(prefix.replace('固定导航与对话下切换首卡和有正文附件的第二卡',entry)+part+branch+tail)

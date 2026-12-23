"""Build a separate journey from the same unified prototype through undo. Leave the full regression intact."""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
import runpy,sys
lab=Path(__file__).resolve().parent
template_parts=runpy.run_path(str(lab/'geometry-bridge.py'))['template_parts']
tests=runpy.run_path(str(lab/'stable-check.py'), init_globals={'mode':'unified'})['tests']
s=(tests/'stable.spec.ts').read_text()
start="        const blank=await page.evaluate"
end="      }finally{\n        releaseTitle();"
head,tail=template_parts(s,start,end)
s=head+(lab/'geometry-actions.ts').read_text()+tail
s=s.replace("        await page.keyboard.press('Escape');\n        await waitSaved(label,59)", "        await monitor.start('finish-short');await page.keyboard.press('Escape');\n        await waitSaved(label,59)")
p=(tests/'stable-probe.ts').read_text()
assert p.count('  const w=window as any, frames')==p.count('frames.push({at:clock(),feedback,')==1
p=p.replace('  const w=window as any, frames',(lab/'geometry-probe.ts').read_text()+'\n  const w=window as any, frames')
p=p.replace('frames.push({at:clock(),feedback,',"""frames.push({geo:state==='visible'&&node&&t?measureCard(node,t):null,at:clock(),feedback,""")
(tests/'geometry-monitor.ts').write_text(p)
(tests/'geometry.spec.ts').write_text(s.replace("from './stable-probe'","from './geometry-monitor'"))
extended=s.replace("        await monitor.stop();","        await monitor.stop();\n"+(lab/'geometry-narrow.ts').read_text())
assert extended!=s
(tests/'geometry-narrow.spec.ts').write_text(extended.replace("from './stable-probe'","from './geometry-monitor'"))

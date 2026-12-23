"""Generate a separate compact layout journey without changing previous assertions."""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
import sys,runpy
lab=Path(__file__).resolve().parent
work=Path(sys.argv[1])
geometry=runpy.run_path(str(lab/'geometry-check.py'))
tests,template_parts=geometry['tests'],geometry['template_parts']
runpy.run_path(str(lab/'geometry-space.py'))
p=tests/'geometry.spec.ts'
s=p.read_text()
cut="        await sweep(page,touch,save,shot);"
end="      }finally{\n        releaseTitle();"
head,tail=template_parts(s,cut,end)
s=head+(lab/'compact-actions.ts').read_text()+tail
(tests/'compact.spec.ts').write_text(s)
a='          for(const [index,group] of start.panes.entries()){'
b='        };\n        await round(2);'
head,tail=template_parts(s,a,b)
for name in ('pointer','edges','menu'):
    (tests/f'compact-{name}.spec.ts').write_text(head+(lab/f'compact-{name}.ts').read_text()+tail)

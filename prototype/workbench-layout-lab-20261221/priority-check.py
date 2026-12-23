"""Use the existing compact fixture, and run the same independent probes on both layouts."""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import sys,runpy
from pathlib import Path
lab=Path(__file__).resolve().parent
work=Path(sys.argv[1])
bridge=runpy.run_path(str(lab/'geometry-bridge.py'))
regular=bridge['regular']
tests=work/'A/frontend/tests'
bridge['check_workspace'](work,tests)
s=regular(tests/'compact-menu.spec.ts').read_text()
a='          const more=page.locator'
b='        };\n        await round(2);'
head,tail=bridge['template_parts'](s,a,b)
variants={'-portals':'portals'} if sys.argv[2:]==['portals'] else {'':'actions','-resize':'resize'}
for suffix,part in variants.items():
    with (tests/f'priority{suffix}.spec.ts').open('x') as out:
        out.write(head+regular(lab/f'priority-{part}.ts').read_text()+tail)

"""Use the existing compact fixture, and run the same independent probes on both layouts."""
import lab_guard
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

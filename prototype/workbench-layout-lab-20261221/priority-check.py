"""Use the existing compact fixture, and run the same independent probes on both layouts."""
import json,os,stat,sys,runpy
from pathlib import Path
lab=Path(__file__).resolve().parent
work=Path(sys.argv[1])
regular=runpy.run_path(str(lab/'geometry-bridge.py'))['regular']
tests=work/'A/frontend/tests'
assert work.parent==Path('/private/tmp') and work.name.startswith('fw-layout-')
for d in (work, work/'A',tests.parent,tests):
    assert stat.S_ISDIR(d.lstat().st_mode) and d.lstat().st_uid==os.getuid()
assert json.loads(regular(work/'owner.json').read_text())==dict(root=str(lab.parents[1]),uid=os.getuid(),id=work.name)
s=regular(tests/'compact-menu.spec.ts').read_text()
a='          const more=page.locator'
b='        };\n        await round(2);'
assert s.count(a)==s.count(b)==1
if sys.argv[2:]==['portals']:
    with (tests/'priority-portals.spec.ts').open('x') as out:
        out.write(s[:s.index(a)]+regular(lab/'priority-portals.ts').read_text()+s[s.index(b):])
    sys.exit(0)
with (tests/'priority.spec.ts').open('x') as out:
    out.write(s[:s.index(a)]+regular(lab/'priority-actions.ts').read_text()+s[s.index(b):])
with (tests/'priority-resize.spec.ts').open('x') as out:
    out.write(s[:s.index(a)]+regular(lab/'priority-resize.ts').read_text()+s[s.index(b):])

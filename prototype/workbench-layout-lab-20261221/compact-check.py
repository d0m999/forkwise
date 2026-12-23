"""Generate a separate compact layout journey without changing previous assertions."""
from pathlib import Path
import sys,runpy
lab=Path(__file__).resolve().parent
work=Path(sys.argv[1])
tests=runpy.run_path(str(lab/'geometry-check.py'))['tests']
runpy.run_path(str(lab/'geometry-space.py'))
p=tests/'geometry.spec.ts'
s=p.read_text()
cut="        await sweep(page,touch,save,shot);"
end="      }finally{\n        releaseTitle();"
assert s.count(cut)==s.count(end)==1
s=s[:s.index(cut)]+(lab/'compact-actions.ts').read_text()+s[s.index(end):]
(tests/'compact.spec.ts').write_text(s)
a='          for(const [index,group] of start.panes.entries()){'
b='        };\n        await round(2);'
assert s.count(a)==s.count(b)==1
(tests/'compact-pointer.spec.ts').write_text(s[:s.index(a)]+(lab/'compact-pointer.ts').read_text()+s[s.index(b):])
(tests/'compact-edges.spec.ts').write_text(s[:s.index(a)]+(lab/'compact-edges.ts').read_text()+s[s.index(b):])
(tests/'compact-menu.spec.ts').write_text(s[:s.index(a)]+(lab/'compact-menu.ts').read_text()+s[s.index(b):])

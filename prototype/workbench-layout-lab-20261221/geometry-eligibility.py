if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
import sys,runpy
lab=Path(__file__).resolve().parent
context=runpy.run_path(str(lab/'geometry-check.py'))
runpy.run_path(str(lab/'geometry-space.py'))
tests=context['tests']
path=tests/'geometry-monitor.ts'
s=path.read_text()
k='return {id,z,card:'
assert s.count(k)==1 and 'data-lab-direct=' in (tests.parent/'src/main.tsx').read_text()
path.write_text(s.replace(k,"""const canvas=node.closest<HTMLElement>('.canvas')!;
  return {eligible:canvas.dataset.labDirect===id,reason:canvas.dataset.labBlock,id,z,card:"""))

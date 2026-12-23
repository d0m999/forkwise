if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
from pathlib import Path
import shutil,sys
from runpy import run_path
lab=Path(__file__).resolve().parent
tests=run_path(str(lab/'stable-check.py'))['tests']
shutil.copyfile(lab/'stable-observers.ts',tests/'stable-observers.ts')
p=tests/'stable.spec.ts'
s=p.read_text()
a='      await page.reload();\n      await activate'
b='        await monitor.stop();'
assert s.count(a)==s.count(b)==1
p.write_text("import {traceObservers} from './stable-observers';\n"+s.replace(a,"      await page.addInitScript(traceObservers);\n"+a).replace(b,b+"\n        save('resizeTrace',await page.evaluate(()=>(window as any).resizeTrace()));"))

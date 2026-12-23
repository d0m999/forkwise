"""独立的单区与超小尺寸探针，按实际模式核对 Codex 是否占据画布。"""
from pathlib import Path
import os,sys,runpy
lab=Path(__file__).resolve().parent
ctx=runpy.run_path(str(lab/'active-check.py'))
reg,tests=ctx['reg'],ctx['tests']
dest=tests/'multiview-boundary.spec.ts'
if os.path.lexists(dest):reg(dest)
s=reg(tests/'multiview.spec.ts').read_text()
s=s[:s.index("      await route('wide'")]+"""
      const path:Size[]=[wide,[2560,1440],[801,481],[800,481],[799,481],[641,719],[479,832],[400,481],[390,844],[360,640],
        [640,479],[820,450],[900,360],[1280,420]];
      await route('cross',[...path,...path.slice(0,-1).reverse()]);
      const end=await workspace.state();save('db',{initial,end,errors});
      expect(end).toEqual(initial);expect(errors).toEqual([]);
"""+s[s.index("    } finally {"):]
s=s.replace("document.querySelector('.agent-chat')!.getBoundingClientRect().width","(document.querySelector('.agent-chat')?.getBoundingClientRect().width ?? 0)")
s=s.replace('b.pinned&&b.chat>0','b.pinned&&(b.screen[0]!<800?b.chat===0:b.chat>0)')
s=s.replace('if(photo||!stable||restored===false||!visible)await shot(key);','await shot(key);')
dest.write_text(s)

"""严格边界用例按原样重放，单独对照只有导航遮蔽的一次往返。"""
from pathlib import Path
import os,sys,runpy
lab=Path(__file__).resolve().parent
ctx=runpy.run_path(str(lab/'active-check.py'))
reg,tests=ctx['reg'],ctx['tests']
src=reg(tests/'multiview-boundary.spec.ts').read_text()
reg(tests/'suspend-fit.ts')
def write(name,s):
    dst=tests/(name+'.spec.ts')
    if os.path.lexists(dst):reg(dst)
    dst.write_text(s)
def suspended(s):return s.replace("from './joint-fit'","from './suspend-fit'")
write('multiview-suspend',suspended(src))
start=src.index('      const path:Size[]=')
end=src.index('      const end=await workspace.state();')
short=src[:start]+"""
      const base=await sample('home',undefined,true);
      await size(small);await sample('before-hide',undefined,true);
      await size([479,832]);await settle();
      const modal=await read();save('modal',modal);await shot('modal');
      expect.soft(modal.decision.reason).toBe('hidden');
      expect.soft(modal.current).toBe(base.current);
      await size(wide);await sample('resume',base,true);
      await activate(page.locator('.react-flow__controls-zoomin'));await page.waitForTimeout(400);
      await activate(page.locator('.react-flow__controls-zoomin'));await page.waitForTimeout(400);
      const inspect=async(key:string)=>{
        await settle();
        const tools=await page.locator('.card-actions button').evaluateAll(nodes=>nodes.map(el=>{
          const r=el.getBoundingClientRect(),target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
          return {name:el.getAttribute('aria-label')||el.textContent,hit:el.contains(target),coveredBy:target?.closest('.project-nav')?'nav':target?.tagName};
        }));
        save('tool',{key,tools,frame:await read()});await shot(key);
      };
      await inspect('scale');await size(small);await settle();
      await size(wide);await inspect('back');
"""+src[end:]
write('multiview-base',short)
write('multiview-resume',suspended(short))

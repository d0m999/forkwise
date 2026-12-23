"""Reuse the frozen motion tests inside their disposable work directory."""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import sys,runpy,shutil
if 'mode' not in globals():mode=sys.argv[2]
assert mode in ['control','space']
from pathlib import Path
lab=Path(__file__).resolve().parent
base=runpy.run_path(str(lab/'layer-check.py'), init_globals={'mode':'motion'})
tests=base['tests']
source=base['source']
for name in ['space-probe.ts','space-paths.ts']:
    shutil.copyfile(lab/name,tests/name)
if mode=='space':
    shutil.copyfile(lab/'space-fit.ts',tests/'space-fit.ts')
else:
    (tests/'space-fit.ts').write_text("export function installSpaceFit(){return 'control'}")
source="""import {startSpaceProbe,invalidFrames} from './space-probe';
import {installSpaceFit} from './space-fit';
import './space-paths';
"""+source
def inject(anchor,addition):
    global source
    assert source.count(anchor)==1,anchor
    source=source.replace(anchor,anchor+'\n'+addition)
inject("await page.evaluate(installOverlayFit);","""
            save('installed',await page.evaluate(installSpaceFit));
            await settle();
            await page.evaluate(startSpaceProbe);
            const space=async(name:string)=>{
              const {now,frames}=await page.evaluate(()=>({now:(window as any).spaceNow(),frames:(window as any).spaceFrames()}));
              save('space-'+name,{now,frames});
              expect.soft(invalidFrames(frames).slice(0,2),name+' frames').toEqual([]);
              expect.soft(now.pinned,name+' fixed').toBe(true);
              expect.soft(now.issues,name+' overlap').toEqual([]);
              expect.soft(now.allocation,name+' fit').not.toBe('no-fit');
            };
            await space('before');
            await shot('before');
""")
for name in ['empty','editing','saved','escaped','undone','deselected']:
    line=next(line.strip() for line in source.splitlines() if "await sample('"+name+"'," in line)
    inject(line,"await space('"+name+"');")
inject("await shot('end');","if(await page.evaluate(()=>!!(window as any).spaceNow)){const finish=await page.evaluate(()=>({now:(window as any).spaceNow(),frames:(window as any).spaceFrames()})); save('space-end',finish);expect.soft(invalidFrames([...finish.frames,finish.now]).slice(0,2),'end frames').toEqual([]);}")
inject("expect.soft(now.pinned,name+' fixed').toBe(true);","""
              expect.soft(now.railHits.flatMap((r:any)=>r.misses),name+' rails').toEqual([]);
              expect.soft(now.navScroll[3],name+' scrolling width').toBe(now.navScroll[4]);
""")
inject("await shot('deselected');","""
              const navStart=await page.evaluate(()=>(window as any).__viewportLab.getViewport());
              const stop=page.locator('.nav-heading button');
              const reach=async(step:string)=>{
                await settle();
                const s=await page.evaluate(()=>(window as any).spaceNow());
                const f=s.children.find((o:any)=>o.focused);
                save('nav-reach',{step,f,scroll:s.navScroll});
                expect.soft(f?.visible,step+' inside').toBe(true);
                expect.soft(f?.hits,step+' hits').toBe(9);
              };
              await stop.focus();
              await reach('pin');
              await page.keyboard.press('Tab');
              const list=page.locator('.project-nav-list button');
              await page.keyboard.press('End');
              await expect(list.last()).toBeFocused({timeout:1200});
              await reach('last');
              await page.keyboard.press('Home');
              await expect(list.first()).toBeFocused({timeout:1200});
              await reach('first');
              for(let i=0;i<7;i++){
                await page.keyboard.press('Tab');await reach('footer-'+i);
              }
              await expect(page.locator('[data-workspace-backup]').first()).toBeFocused({timeout:1200});
              await shot('footer');
              expect.soft(await page.evaluate(()=>(window as any).__viewportLab.getViewport())).toEqual(navStart);
""")
(tests/'layer.spec.ts').write_text(source)

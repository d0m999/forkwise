"""Extend the frozen joint journey inside the disposable copy, with the same probe for A and B."""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import sys,runpy,shutil,hashlib,json
from pathlib import Path
lab=Path(__file__).resolve().parent
work=Path(sys.argv[1])
if 'mode' not in globals():mode=sys.argv[2]
assert mode in ('baseline','unified')
tests=runpy.run_path(str(lab/'space-check.py'), init_globals={'mode':'space'})['tests']
for name in ['joint-fit.ts','joint-probe.ts','stable-probe.ts']:
    shutil.copyfile(lab/name,tests/name)
runpy.run_path(str(lab/'stable-fit.py'))['main'](work,mode)
s="import {stability} from './stable-probe';\n"+(lab/'joint-check.ts').read_text()
def change(old,new):
    global s
    assert s.count(old)==1,old
    s=s.replace(old,new)
def begin(old,name):
    change(old,"await monitor.start('"+name+"');"+old)
change('for(const coordinate of [true,false])','for(const coordinate of [true])')
change('      const record=async', '      let finish!:()=>Promise<any>;\n      const record=async')
change('await installJoint(page,coordinate);',"""await installJoint(page,coordinate);
        const monitor=await stability(page,cdp,out,out.includes('/A-film'));
        finish=async()=>{
          await settle();await settle();return monitor.end();
        };""")
change("        await settle();\n        const v=await page.evaluate", """        await settle();
        await finish();
        const v=await page.evaluate""")
for anchor,name in [
    ('await single(x,308);','create'),
    ("await page.keyboard.insertText(label);await page.keyboard.press('Shift+Enter');",'grow'),
    ("await resize(1440,900);await sample('held-wide'",'expand'),
    ("await resize(800,481);await sample('held-back'",'shrink'),
    ("await resize(1440,900);await sample('again-wide'",'expand2'),
    ("await resize(800,481);await sample('again-back'",'shrink2'),
    ("await page.keyboard.press('Enter');\n        await expect(page.locator('.title-button'))",'commit'),
    ("releaseTitle();\n        await waitSaved",'ack'),
    ("await activate(canvas);await resize(800,481);",'return'),
    ("await page.keyboard.press('ControlOrMeta+a');",'shorten'),
    ("await clickTool(en?'Undo':'撤销');",'undo'),
    ("await activate(button('在画布中定位','Locate on canvas'));",'locate'),
    ("await activate(button('卡片列表','Card list'));",'switch')]:
    begin(anchor,name)
begin("await activate(canvas);await record('held-canvas'",'hidden')
begin("await resize(1440,900);await record('held-again'",'hidden')
change("        await expect(title).toHaveValue(multi);\n        expect(db()).toEqual(before);","""        await monitor.start('burst');
        for(const [width,height] of [[1440,900],[800,481],[1440,900],[800,481],[1440,900],[800,481]] as const){
          await resize(width,height);
          await page.evaluate(()=>new Promise(requestAnimationFrame));
        }
        await sample('burst',2,true);
        await expect(title).toHaveValue(multi);
        expect(db()).toEqual(before);""")
change("        await activate(editor);await page.keyboard.insertText('Alpha 续稿');","""        const unchanged=async()=>{
          const unchangedFrames=(await finish()).frames;
          expect.soft(unchangedFrames.every((f:any)=>JSON.stringify(f.flow)===JSON.stringify(prior.flow)&&
            f.selected.length===1&&f.selected[0]===a.item),'D575 no automatic movement').toBe(true);
        };
        await unchanged();
        await activate(editor);await page.keyboard.insertText('Alpha 续稿');""")
change("            await drag(sel,32,cancel);","""            await monitor.start('drag');
            await drag(sel,32,cancel);
            await unchanged();""")
change("        expect.soft(located.events).toEqual(clear.events);","""        expect.soft(located.events).toEqual(clear.events);
        const checkCenter=async(stage:string)=>{
          const data=await page.evaluate(()=>{
            const w=window as any,n=w.spaceNow(),b=document.querySelector('.selected .thought-card')!.getBoundingClientRect();
            const right=Math.min(n.canvas[2],...n.railHits.map((h:any)=>h.box.left));
            return {dx:b.x+b.width/2-(n.nav[2]+right)/2,dy:b.y+b.height/2-(n.canvas[1]+n.canvas[3])/2,
              card:b.toJSON(),nav:n.nav,right,flow:w.__viewportLab.getViewport()};
          });
          save(stage,data);
          expect.soft(Math.abs(data.dx),stage+' horizontal error').toBeLessThanOrEqual(1);
          expect.soft(Math.abs(data.dy),stage+' vertical error').toBeLessThanOrEqual(1);
          expect.soft(data.flow.zoom).toBe(prior.flow.zoom);
        };
        await checkCenter('center');
        await monitor.start('repeat');
        await activate(button('在画布中定位','Locate on canvas'));
        await record('repeat-view','CBT',true);
        await checkCenter('repeat-center');
        await monitor.start('idle');
        for(let i=0;i<5;i++)await settle();
        const quiet=await finish();
        expect.soft(quiet.delta.writes,'idle writes').toBe(0);
        expect.soft(quiet.switches,'idle geometry').toBe(0);
        await monitor.stop();""")
(tests/'stable.spec.ts').write_text(s)

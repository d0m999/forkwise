"""在未改动的联合检查路径中加一次真实的导航纵向滑动，保持聊天草稿待恢复。"""
if not __debug__:
    raise SystemExit('布局实验依赖完整断言，请关闭 Python 优化模式')
import sys
from pathlib import Path
from runpy import run_path
lab=Path(__file__).resolve().parent
tests=run_path(str(lab/'space-check.py'),init_globals={'mode':'space'})['tests']
source=(lab/'joint-check.ts').read_text()
anchor="          await expect(draft).toHaveText('仅草稿 Draft');"
assert source.count(anchor)==1
(tests/'joint.spec.ts').write_text(source.replace(anchor,anchor+"""
          if(width===799&&touch){
            const name=en?'New project':'新建研究';
            const inspect=()=>page.evaluate((name)=>{
              const n=(window as any).spaceNow();
              return {target:n.children.find((b:any)=>b.label===name),box:n.nav,scroll:n.navScroll};
            },name);
            const beforeSwipe=await inspect();
            const x=beforeSwipe.box[0]+60,y=beforeSwipe.box[3]-10;
            for(let step=0;step<=14;step++){
              await cdp.send('Input.dispatchTouchEvent',{
                type:step===0?'touchStart':step===14?'touchEnd':'touchMove',
                touchPoints:step===14?[]:[{x,y:y-step*8,id:1}]
              });
              await page.evaluate(()=>new Promise(requestAnimationFrame));
            }
            await settle();
            const afterSwipe=await inspect();
            save('navSwipe',{beforeSwipe,afterSwipe});
            await shot('after-swipe');
            expect.soft(afterSwipe.target.hits).toBe(9);
            expect.soft(afterSwipe.target.visible).toBe(true);
            expect.soft(afterSwipe.scroll[0]).toBeGreaterThan(beforeSwipe.scroll[0]);
            await expect(draft).toHaveText('仅草稿 Draft');
          }"""))

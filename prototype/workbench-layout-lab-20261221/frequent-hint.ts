      for(const s of sizes){
        const w=s[0];await size(s);await settle();await reset();
        const before=await read();let moves=0;
        while(!ready(await tool(4))&&moves<11){await scroll(1);moves++}
        await tap(await tool(4));await page.waitForTimeout(420);
        const sample=await page.evaluate(()=>{
          const card=document.querySelector('.react-flow__node.selected .thought-card')!;
          const title=card.querySelector('.title-button')!;
          const overlap=(a:DOMRect,b:DOMRect)=>Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top));
          const hints=[...document.querySelectorAll('.canvas-tool-feedback > span,.canvas-tool-hint')].filter(e=>e.checkVisibility({visibilityProperty:true,opacityProperty:true})).map(e=>{
            const r=e.getBoundingClientRect(),canvas=document.querySelector('.canvas')!.getBoundingClientRect();
            return {text:e.textContent,kind:e.className,box:r.toJSON(),inside:r.width>0&&r.height>0&&r.left>=canvas.left&&r.right<=canvas.right&&r.top>=canvas.top&&r.bottom<=canvas.bottom,onCard:overlap(r,card.getBoundingClientRect()),onTitle:overlap(r,title.getBoundingClientRect())};
          });
          const r=title.getBoundingClientRect();
          return {hints,card:card.getBoundingClientRect().toJSON(),title:title.getBoundingClientRect().toJSON(),titleHit:title.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
        });
        const sameView=same(before,await read());
        save('hint',{w,moves,sameView,sample});
        await shot('hint-'+w);
        expect.soft(sample.hints.some(h=>h.text==='点击画布放置卡片')).toBe(true);
        expect.soft(sameView&&sample.titleHit).toBe(true);
        expect.soft(sample.hints.filter(h=>!h.inside),'提示应在画布内').toEqual([]);
        expect.soft(sample.hints.filter(h=>h.onCard>0),'选中卡面与提示不得相交').toEqual([]);
        await reset();await tap(await tool(0));await settle();
      }
      save('writes',writes);expect.soft(writes).toEqual([]);

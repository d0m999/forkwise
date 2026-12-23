      await size(small);await settle();
      const base=await read();
      const reveal=async(i:number)=>{
        await tap((await inspect()).more);
        expect((await inspect()).more?.open).toBe(true);
        await tap(await tool(i));
      };
      const presets=dock.locator('[role=menu][aria-hidden=false]');
      const checkPreset=async(i:number)=>{
        const checks=await presets.locator('button').evaluateAll(bs=>bs.map(b=>{
          const r=b.getBoundingClientRect();
          const points=[4,r.width/2,r.width-4].flatMap(x=>[4,r.height/2,r.height-4].map(y=>document.elementFromPoint(r.x+x,r.y+y)));
          return {name:b.textContent,x:r.x,y:r.y,w:r.width,h:r.height,hits:points.filter(e=>b.contains(e)).length,
            leak:b.scrollHeight>b.clientHeight+1||b.scrollWidth>b.clientWidth+1};
        }));
        save('preset',{i,checks});await shot('preset-'+i);
        expect.soft(checks.length).toBeGreaterThan(1);
        expect.soft(checks.every(b=>b.hits===9&&!b.leak&&(!touch||Math.min(b.w,b.h)>=44)),names[i]).toBe(true);
        return checks;
      };
      for(const i of [7,8]){
        await tap(await tool(4));await reveal(i);
        await checkPreset(i);
        await esc();
        const sub=[await presets.count(),(await inspect()).more?.open,(await tool(i)).focus,(await tool(4)).pressed];
        await esc();
        const parent=[(await inspect()).more?.focus,(await inspect()).more?.open,(await tool(4)).pressed];
        save('dismiss',{i,sub,parent});
        expect.soft(sub).toEqual([0,true,true,'true']);expect.soft(parent).toEqual([true,false,'true']);
        await esc();expect.soft((await tool(0)).pressed).toBe('true');
      }
      for(const i of [1,3,6,7,8,9,10]){
        const fileEvent=i===9?page.waitForEvent('filechooser'):null;
        await reveal(i);
        if(i===7||i===8){
          const b=(await checkPreset(i))[0]!;
          await point(b.x+b.w/2,b.y+b.h/2);await settle();
        }
        if(fileEvent)await (await fileEvent).setFiles([]);
        if(i===10){await expect(page.locator('#canvas-video-url')).toBeFocused();await esc()}
        const t=await inspect(),b=t.groups[0]!.buttons[i]!,label=await more.textContent();
        const quick=t.groups[1]!,frame=quick.box!;
        const contained=quick.buttons.every(a=>a.x>=frame.left-.51&&a.x+a.w<=frame.right+.51&&a.y>=frame.top-.51&&a.y+a.h<=frame.bottom+.51);
        const feedback=await page.evaluate(()=>[...document.querySelectorAll('.canvas-placement-feedback,.canvas-tool-feedback > span:only-child')].map(e=>{
          const r=e.getBoundingClientRect();
          return {text:e.textContent,box:r.toJSON(),over:[...document.querySelectorAll('.canvas-quick-tools,.canvas-tool-dock,.canvas-zoom-tools,.thought-card,.save-state,.react-flow__attribution')].filter(el=>{
            const p=el.getBoundingClientRect();return r.width&&r.height&&r.left<p.right&&r.right>p.left&&r.top<p.bottom&&r.bottom>p.top;
          }).map(o=>o.className)};
        }));
        save('activation',{i,b,label,more:t.more,quick,contained,feedback});
        expect.soft(quick.buttons.length===5&&contained,'五个快捷按钮都在边框内').toBe(true);
        expect.soft(feedback.flatMap(f=>f.over),'放置说明').toEqual([]);await shot('active-'+i);
        expect.soft(t.more?.open).toBe(false);
        expect.soft(ready(t.more)).toBe(true);
        if(i<9){
          expect.soft([b.pressed,label]).toEqual(['true',names[i]]);
          await tap(await tool(0));
          expect.soft((await tool(0)).pressed).toBe('true');
        }
      }
      save('writes',writes);expect.soft(writes).toEqual([]);
      const redo=(await inspect()).groups[1]!.buttons.find(b=>b.label==='重做')!;
      expect(redo.effective&&redo.ok).toBeTruthy();
      await point(redo.x+redo.w/2,redo.y+redo.h/2);await settle();
      save('disabled',{redo,writes});expect.soft(writes).toEqual([]);
      const snap=(await tool(2)).pressed;
      for(const expected of [snap==='true'?'false':'true',snap]){
        await reveal(2);await expect(items.nth(2)).toHaveAttribute('aria-pressed',expected!);await settle();
        save('snap',{expected,writes,open:(await inspect()).more?.open});expect.soft((await inspect()).more?.open).toBe(false);
      }

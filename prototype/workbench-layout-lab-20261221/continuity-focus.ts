      await size(small);await settle();
      const ctx=page.locator('.chat-context-tools button');
      await ctx.first().focus();await page.keyboard.press('Tab');await settle();
      const view=await read();
      await page.evaluate(()=>{
        const target=document.activeElement;
        const events:unknown[]=[];
        (window as any).focusLog=events;
        for(const n of ['focusin','focusout','pointerdown','pointerup'])document.addEventListener(n,e=>{
          events.push([n,e.isTrusted,e.target===target,(e.target as HTMLElement).tagName]);
        },true);
      });
      const watch=async(key:string)=>{
        const t=await inspect(),row=t.groups[3]!,pin=row.buttons[1]!,z=t.groups[4]!.box!;
        const a=await read(),vertical=z.height>z.width;
        const log=await page.evaluate(()=>(window as any).focusLog as unknown[][]);
        const clear=a.current===ids.get(beta)&&a.title&&a.inside&&!a.blocked.length&&a.entries.length===4&&a.entries.every(e=>e.ok);
        const ok=pin.focus&&ready(pin)&&clear&&!log.some(e=>e[0]==='focusout'&&e[2]);
        save('held',{key,ok,clear,vertical,pin,scroll:row.scroll,log,a});
        if(['initial','occupied','returned'].includes(key))await shot(key);
        expect.soft(ok,'持焦 '+key).toBe(true);return {a,vertical,scroll:row.scroll};
      };
      await watch('initial');
      for(const [n,dx] of [-64,64].entries()){
        const spot=await page.evaluate(dx=>{
          for(let x=110;x<390;x+=6)for(let y=112;y<365;y+=6)
            if(x+dx<397&&document.elementFromPoint(x,y)?.matches('.react-flow__pane'))return {x,y};
          throw Error('没有平移起点');
        },dx);
        await page.mouse.move(spot.x,spot.y);await page.mouse.down({button:'middle'});
        await watch('down-'+n);
        await page.mouse.move(spot.x+dx,spot.y,{steps:8});await watch('drag-'+n);
        await page.mouse.up({button:'middle'});await watch('up-'+n);await settle();
        const f=await watch(n?'returned':'occupied');
        expect.soft(f.a.actual.x-view.actual.x).toBeCloseTo(n?0:-64,2);
        expect.soft(f.vertical).toBe(touch&&n===1);
        expect.soft(f.scroll).toBe(touch&&!n?56:0);
        if(n)expect.soft(same(view,f.a)).toBe(true);
      }
      for(const w of [1181,1182,1280,800,1182,1181,800]){
        await size([w,481]);const f=await watch('resize-'+w);
        expect.soft(f.scroll).toBe(0);
      }
      await page.keyboard.press('Shift+Tab');await settle();
      expect.soft((await inspect()).groups[3]!.buttons[0]?.focus).toBe(true);

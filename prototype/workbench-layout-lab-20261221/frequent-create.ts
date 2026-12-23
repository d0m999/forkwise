      await size([641,719]);await settle();
      const spot=async(span:number)=>{
        const p=await page.evaluate(span=>{
          for(let y=550;y>=155;y-=12)for(let x=315;x>=40;x-=13){
            if(span&&[...document.querySelectorAll('.thought-card')].some(e=>{
              const r=e.getBoundingClientRect();
              return y>=r.top-50&&y<=r.bottom+50&&x+span>=r.left-50&&x<=r.right+50;
            }))continue;
            if(Array.from({length:9},(_,i)=>document.elementFromPoint(x+i*span/8,y)?.matches('.react-flow__pane')).every(Boolean))return {x,y};
          }return null;
        },span);
        if(!p)throw Error('无合适的空白区');
        return p;
      };
      const commands:string[]=[];
      page.on('request',r=>{if(r.url().endsWith('/api/mapping/execute'))commands.push(r.postDataJSON().type)});
      await tap(await tool(4));await page.keyboard.press('q');await settle();
      await expect(page.locator('.canvas-tool-lock')).toBeVisible();
      for(const [i,name] of ['隔离丙','隔离丁'].entries()){
        const p=await spot(0);
        expect((await tool(4)).pressed).toBe('true');
        await point(p.x,p.y);await expect(title).toBeFocused();
        await page.keyboard.insertText(name);await page.keyboard.press('Enter');await saved();await settle();
        await expect.poll(async()=>(await workspace.state()).cards.length).toBe(3+i);
        await expect(node(name)).toHaveCount(1);await shot('create-'+i);
        save('created',{name,p,pressed:(await tool(4)).pressed,commands});
        expect.soft((await tool(4)).pressed).toBe('true');
      }
      await page.keyboard.press('q');await settle();await expect(page.locator('.canvas-tool-lock')).toHaveCount(0);
      await tap(await tool(0));await tap(await tool(5));expect((await tool(5)).pressed).toBe('true');
      const before=await workspace.state(),from=await spot(148);
      await shot('line-start');
      if(touch){
        for(let i=0;i<=8;i++){
          await remote.send('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',touchPoints:[{x:from.x+148*i/8,y:from.y,id:1}]});
          await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>done())));
        }
        await remote.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      }else{
        await page.mouse.move(from.x,from.y);await page.mouse.down();
        await page.mouse.move(from.x+148,from.y,{steps:8});await page.mouse.up();
      }
      await saved();await settle();await shot('line-end');
      await expect.poll(async()=>(await workspace.state()).connectors?.length??0).toBe(1);
      const state=await workspace.state();
      save('committed',{from,commands,state,before,writes});
      expect(state.cards).toEqual(before.cards);
      expect(state.cards.slice(0,2)).toEqual(initial.cards);
      expect(commands.filter(c=>c==='thought.create')).toHaveLength(2);
      expect(commands.filter(c=>c==='connector.create')).toHaveLength(1);
      expect(state.connectors?.[0]).toMatchObject({start:{kind:'free'},end:{kind:'free'}});
      expect(errors).toEqual([]);

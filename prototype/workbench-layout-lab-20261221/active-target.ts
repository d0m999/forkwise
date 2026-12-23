      const view=()=>page.evaluate(()=>(window as any).__viewportLab.getViewport());
      const size=async(width:number,height:number)=>{
        await page.setViewportSize({width,height});await settle();await settle();
      };
      const narrow=()=>size(800,481),wide=()=>size(1440,900);
      const firstState=await workspace.state();
      const selected=()=>page.evaluate(()=>({
        cards:[...document.querySelectorAll('.react-flow__node.selected .title-button')].map(t=>t.textContent).sort(),
        lines:document.querySelectorAll('[data-connector-id][aria-pressed=true]').length,
        editor:document.querySelector('textarea.card-title')===document.activeElement,
        decisions:(window as any).activeLog?.slice(-2)
      }));
      const unowned=async(key:string,counts:number[])=>{
        await settle();
        const before=await view(),selection=await selected();
        await narrow();
        const after=await view(),next=await selected();
        save('passive',{key,before,after,selection,next});
        await shot(key);
        expect.soft([selection.cards.length,selection.lines]).toEqual(counts);
        expect.soft([next.cards,next.lines]).toEqual([selection.cards,selection.lines]);
        expect.soft(after,key+' must not pan').toEqual(before);
        await wide();expect.soft(await view()).toEqual(before);
      };
      const deselect=async()=>{
        const spot=await page.evaluate(()=>{
          for(let x=960;x>=500;x-=20)for(let y=290;y<670;y+=20){
            if(document.elementFromPoint(x,y)?.matches('.react-flow__pane'))return {x,y};
          }
          throw Error('缺少可点击的空白点');
        });
        await point(spot.x,spot.y);await settle();
      };
      const dims=await page.locator('.thought-card').evaluateAll(els=>els.map(el=>el.getBoundingClientRect().height));
      expect(Math.abs(dims[0]!-dims[1]!)).toBeLessThan(.51);
      for(const [i,which] of [alpha,beta,alpha,beta].entries()){
        await activate(node(which).locator('.title-button'));await settle();
        const base=await view();
        await narrow();await record('equal-'+i,which);
        save('owner',{which,base,current:await view(),selected:await selected()});
        await wide();
        await record('return-'+i,which);
        expect.soft((await view()).zoom).toBe(base.zoom);
      }
      await activate(page.locator('.card-actions').getByRole('button',{name:'编辑标题',exact:true}));
      await expect(title).toBeFocused();await narrow();
      const editing=await title.evaluate(t=>{
        const r=t.getBoundingClientRect();
        return {value:(t as HTMLTextAreaElement).value,focused:document.activeElement===t,hit:t.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
      });
      save('editing',editing);await shot('editing');
      expect.soft(editing).toEqual({value:beta,focused:true,hit:true});
      await page.keyboard.press('Escape');await wide();await saved();
      await deselect();await unowned('none',[0,0]);
      await node(alpha).locator('.title-button').click();
      await node(beta).locator('.title-button').click({modifiers:['Shift']});
      await unowned('multi',[2,0]);await deselect();
      expect.soft(await workspace.state()).toEqual(firstState);
      const start={x:570,y:650},end={x:850,y:650};
      await connectorGesture(page,workspace,start,end,{start:{kind:'free',point:await connectorWorldPoint(page,start)},
        end:{kind:'free',point:await connectorWorldPoint(page,end)},screenStart:start,screenEnd:end});
      const connected=await workspace.state();
      await node(beta).locator('.title-button').click();
      const line=button('普通连线');
      await line.click({modifiers:['Shift']});
      await expect(line).toHaveAttribute('aria-pressed','true');
      await unowned('mixed-line',[1,1]);
      expect.soft(await workspace.state()).toEqual(connected);
      expect(errors).toEqual([]);

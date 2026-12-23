      await size(small);const was=await sample('selected',undefined,true);
      const spot=await page.evaluate(()=>{
        for(let x=12;x<document.querySelector('.canvas')!.clientWidth-3;x+=8)
          for(let y=70;y<innerHeight-5;y+=8)if(document.elementFromPoint(x,y)?.matches('.react-flow__pane'))return {x,y};
        throw Error('无空白点');
      });
      await point(spot.x,spot.y);await settle();
      await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
      save('cleared',await node(beta).locator('.title-button').evaluate(el=>{
        const r=el.getBoundingClientRect(),e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        return {hit:el.contains(e),blocker:e?.closest('button')?.getAttribute('aria-label'),flow:(window as any).__viewportLab.getViewport()};
      }));
      await shot('cleared');
      await activate(node(beta).locator('.title-button'));await settle();
      const again=await sample('reselected',was,true);
      if(again.decision)expect.soft(again.decision.origin).toEqual(again.actual);
      await route('new',[small,wide,mid,wide,small]);
      expect(await workspace.state()).toEqual(initial);expect(errors).toEqual([]);
// 分支
      // 先让画布自动避让，再通过真实中键拖动主动换位置。
      await size([1327,753]);const prior=await sample('pending');
      if(!touch){
        const spot=await page.evaluate(()=>{
          for(let x=680;x<920;x+=8)for(let y=118;y<685;y+=8)
            if(document.elementFromPoint(x,y)?.matches('.react-flow__pane'))return {x,y};
          throw Error('无可拖动点');
        });
        await page.mouse.move(spot.x,spot.y);await page.mouse.down({button:'middle'});
        await page.mouse.move(spot.x+18,spot.y+9,{steps:6});await page.mouse.up({button:'middle'});
        await settle();
        const moved=await sample('manual',undefined,true);
        expect.soft(moved.actual.x-prior.actual.x).toBeCloseTo(18,2);
        expect.soft(moved.actual.y-prior.actual.y).toBeCloseTo(9,2);
        await size(small);await sample('pan-narrow');await size([1327,753]);await sample('pan-back',moved,true);
      }else{
        await activate(page.locator('.react-flow__controls-zoomout'));await page.waitForTimeout(400);
        const moved=await sample('manual',undefined,true);
        expect.soft(moved.actual.zoom).toBeLessThan(prior.actual.zoom);
        await size(small);await sample('zoom-narrow');await size([1327,753]);await sample('zoom-back',moved,true);
      }
      const sweep:Size[]=[[1327,753],[901,649],[1191,531],[1411,577],[805,864],[1649,1041],[813,492],
        [1108,766],[1800,501],[1920,1080],[947,811],[1366,768],[819,800],[817,801],[1024,768],[1601,899]];
      await route('sweep',[...sweep,...sweep.slice(0,-1).reverse()]);
      const end=await workspace.state();save('db',{initial,end,errors});
      expect(end).toEqual(initial);expect(errors).toEqual([]);

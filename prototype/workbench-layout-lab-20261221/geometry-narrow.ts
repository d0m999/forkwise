        // Extra direct gestures on the same card, with the navigation still pinned.
        await page.evaluate(()=>{
          const w=window as any;w.downs=[];
          window.addEventListener('pointerdown',e=>w.downs.push([e.pointerType,e.isTrusted,(e.target as HTMLElement).dataset.connectorSide]),true);
        });
        for(const lines of [2,1]){
          if(lines===1){
            await clickTool(en?'Redo':'重做');await waitSaved(label,59);await settle();
          }
          const checkpoint=db(),count=cmds.length;
          for(const side of ['top','right','bottom','left']){
            const h=page.locator('.connector-entry[data-direct-entry=true][data-connector-side="'+side+'"]');
            await expect(h).toHaveCount(1);
            const r=(await h.boundingBox())!,x=r.x+r.width/2,y=r.y+r.height/2;
            const b=(await page.locator('.thought-card').boundingBox())!;
            const initialFlow=await page.evaluate(()=>(window as any).__viewportLab.getViewport());
            const dx=side==='left'?55:side==='right'?-55:65;
            const send=(type:'touchStart'|'touchMove'|'touchEnd',k=0)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:x+dx*k,y,id:1}]});
            if(touch){await send('touchStart');await send('touchMove',.5);await send('touchMove',1)}
            else{await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y,{steps:6})}
            const path=page.locator('.connector-preview > path');
            await expect(path).toHaveCount(1);
            const {actual,ax,ay,moved,flow}=await path.evaluate((el,side)=>{
              const p=el as SVGPathElement,v=p.getPointAtLength(0),q=new DOMPoint(v.x,v.y).matrixTransform(p.getScreenCTM()!);
              // Edge auto-pan can change screen coordinates during a gesture.
              const r=document.querySelector('.thought-card')!.getBoundingClientRect();
              const ax=side==='left'?r.left:side==='right'?r.right:r.left+r.width/2;
              const ay=side==='top'?r.top:side==='bottom'?r.bottom:r.top+r.height/2;
              return {actual:{x:q.x,y:q.y},ax,ay,moved:r.toJSON(),flow:(window as any).__viewportLab.getViewport()};
            },side);
            const down=await page.evaluate(()=>(window as any).downs.at(-1));
            save('narrow-preview',{lines,side,x,y,b,ax,ay,actual,down,initialFlow,flow,moved});
            expect(Math.hypot(moved.x-b.x-flow.x+initialFlow.x,moved.y-b.y-flow.y+initialFlow.y)).toBeLessThan(.5);
            expect(down).toEqual([touch?'touch':'mouse',true,side]);
            expect(Math.hypot(actual.x-ax,actual.y-ay)).toBeLessThan(.5);
            if(side==='bottom')await shot('preview-'+lines);
            await page.keyboard.press('Escape');
            if(touch)await send('touchEnd');else await page.mouse.up();
            await expect(path).toHaveCount(0);await settle();
            expect(db()).toEqual(checkpoint);expect(cmds).toHaveLength(count);
          }
          save('narrow-cancel',{lines,count,revision:db().revision});
        }
        const nav=page.locator('#project-navigation');
        await nav.locator('.nav-heading button').focus();
        for(let i=0;i<9;i++){
          await settle();
          const now=await page.evaluate(()=>(window as any).spaceNow());
          const btn=now.children.find((b:any)=>b.focused);
          save('navStep',{i,btn,scroll:now.navScroll});
          expect.soft(btn?.visible,'navigation '+i).toBe(true);
          expect.soft(btn?.hits,'navigation '+i).toBe(9);
          if(i<8)await page.keyboard.press('Tab');
        }
        await expect(nav.locator('[data-workspace-backup]')).toBeFocused();
        await shot('footer');
        await clickTool(en?'Undo':'撤销');await waitSaved(multi,83);await settle();

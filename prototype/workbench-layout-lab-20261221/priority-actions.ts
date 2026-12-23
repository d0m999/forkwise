          const more=page.locator('.canvas-quick-tools button').last();
          const menu=page.locator('.canvas-snapshot-menu');
          const item=menu.getByRole('menuitem');
          const quickState=(v:typeof start)=>v.panes[1]!.buttons.map(b=>[b.full,b.hits]);
          const checkBar=(v:typeof start)=>{
            expect.soft(quickState(v),'five direct actions').toEqual(Array(5).fill([true,9]));
            expect.soft(v.panes[1]!.max).toBe(0);
            expect.soft(v.panes[2]!.buttons[0]!.hits).toBe(9);
            expect.soft(v.panes[3]!.buttons.map(b=>b.hits)).toEqual([9,9]);
          };
          // Frame sampling starts before the trigger, with no forced scrolling to a menu item.
          const watch=()=>page.evaluate(()=>{
            const frames:any[]=[];
            const w=window as any;
            const tick=()=>{
              const el=document.querySelector<HTMLElement>('.canvas-snapshot-menu');
              if(el?.checkVisibility({visibilityProperty:true,opacityProperty:true})){
                const r=el.getBoundingClientRect();
                const a=document.querySelector('.canvas')!.getBoundingClientRect();
                const blockers=[...document.querySelectorAll<HTMLElement>('.project-nav,.chat-divider,.thought-card,.connector-entry[data-direct-entry],.canvas-quick-tools,.card-actions,.chat-context-tools,.history-notice,.canvas-tool-hint')].filter(t=>{
                  if(!t.checkVisibility({visibilityProperty:true,opacityProperty:true}))return false;
                  const b=t.getBoundingClientRect();
                  return Math.min(b.right,r.right)>Math.max(b.left,r.left)+.51 && Math.min(b.bottom,r.bottom)>Math.max(b.top,r.top)+.51;
                }).map(t=>t.className);
                const buttons=[...el.querySelectorAll('button')].map(b=>{
                  const p=b.getBoundingClientRect();
                  const range=new Range();range.selectNodeContents(b);
                  const leak=[...range.getClientRects()].some(t=>t.left<p.left-1||t.top<p.top-1||t.right>p.right+1||t.bottom>p.bottom+1);
                  const hit=[p.left+4,p.x+p.width/2,p.right-4].flatMap(x=>[p.top+4,p.y+p.height/2,p.bottom-4].map(y=>b.contains(document.elementFromPoint(x,y)))).filter(Boolean).length;
                  return {hit,leak,box:[p.left,p.top,p.width,p.height],font:getComputedStyle(b).fontSize,focus:b===document.activeElement};
                });
                const protectedHits=[...document.querySelectorAll<HTMLElement>('.connector-entry[data-direct-entry],.title-button')].map(e=>{
                  const p=e.getBoundingClientRect();
                  return e.contains(document.elementFromPoint(p.x+p.width/2,p.y+p.height/2));
                });
                frames.push({place:el.dataset.priorityPlace,protectedHits,at:performance.now(),buttons,blockers,box:[r.x,r.y,r.width,r.height],outside:r.left<a.left||r.top<a.top||r.right>a.right||r.bottom>a.bottom,writes:w.layoutStats.writes});
              }
              w.priorityFrame=requestAnimationFrame(tick);
            };
            w.priorityData=frames;tick();
          });
          for(const [width,height] of [[800,480],[800,482],[801,481],[816,500],[832,520],[832,480],[800,520],[800,481]] as const){
            await resize(width,height);await settle();
            const before=await inspect();checkBar(before);
            const button=before.panes[1]!.buttons.at(-1)!;
            const pointer=width===832&&height===480;
            await watch();
            if(pointer&&button.full&&button.hits===9)await single(button.x+button.width/2,button.y+button.height/2);
            else {await more.focus();await page.keyboard.press('Enter')}
            await expect(menu).toBeVisible();await settle();
            const during=await inspect();checkBar(during);
            await expect(item.first()).toBeFocused();
            if(width===800&&height===481){
              for(const [key,n] of [['ArrowUp',3],['ArrowDown',0],['End',3],['Home',0]] as const){
                await page.keyboard.press(key);await expect(item.nth(n)).toBeFocused();
              }
            }
            await shot('open-'+lines+'-'+width+'-'+height);
            const frames=await page.evaluate(()=>{
              const w=window as any;cancelAnimationFrame(w.priorityFrame);return w.priorityData as any[];
            });
            await page.keyboard.press('Escape');await expect(menu).toHaveCount(0);await settle();
            const after=await inspect();checkBar(after);
            save('priority',{width,height,lines,pointer:pointer&&button.full&&button.hits===9,frames,before,during,after});
            expect.soft(frames.length).toBeGreaterThanOrEqual(5);
            const invalid=frames.filter(f=>f.blockers.length||f.protectedHits.length!==5||!f.protectedHits.every(Boolean)||f.outside||f.buttons.length!==4||
              f.buttons.some((b:any)=>b.hit!==9||b.leak||b.box[3]<(touch?44:32)));
            expect.soft(invalid.length,'overlap or clipping in menu frames').toBe(0);
            expect.soft(after.panes[1]!.buttons[4]!.focus).toBe(true);
            expect.soft(before.canvas).toEqual([width-400,height]);
            expect.soft(after.panes[0]!.box).toEqual(before.panes[0]!.box);
            expect.soft(after.panes[0]!.buttons.map(b=>b.hits)).toEqual(before.panes[0]!.buttons.map(b=>b.hits));
            expect.soft(after.panes[0]!.scroll).toBe(before.panes[0]!.scroll);
            for(const s of [during,after]){
              expect.soft(s.issues).toEqual([]);expect.soft(s.railMiss).toBe(0);
              expect.soft(s.nav).toEqual(before.nav);expect.soft(s.flow).toEqual(before.flow);
              expect.soft(s.selected).toEqual(start.selected);
            }
          }
          // Repeat the physical swipe even when the row no longer overflows.
          if(touch){
            const previous=await inspect();
            const q=previous.panes[1]!.box;
            for(let i=0;i<=10;i++){
              await cdp.send('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',
                touchPoints:[{x:q[0]!+12+6*i,y:q[1]!+q[3]!/2,id:1}]});
              await page.evaluate(()=>new Promise<void>(ok=>requestAnimationFrame(()=>ok())));
            }
            await page.waitForTimeout(110);await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
            await page.waitForTimeout(220);
            const swiped=await take('swiped',true);checkBar(swiped);
            const trigger=swiped.panes[1]!.buttons.at(-1)!;
            expect.soft([trigger.focus,trigger.full,trigger.hits]).toEqual([true,true,9]);
            save('viewChange',{lines,initial:start.flow,beforeSwipe:previous.flow,afterSwipe:swiped.flow});
            expect.soft(swiped.flow).toEqual(previous.flow);
            if(trigger.focus){
              await page.keyboard.press('Enter');await expect(menu).toBeVisible();await settle();
              await shot('reopen-'+lines);await page.keyboard.press('Escape');await settle();
              const back=await take('direct',true);checkBar(back);
              expect.soft(back.panes[1]!.buttons.at(-1)!.focus).toBe(true);
            }
          }
          expect(db()).toEqual(prior);
          expect([await stored(),await widthPref(),puts.length]).toEqual(prefs);

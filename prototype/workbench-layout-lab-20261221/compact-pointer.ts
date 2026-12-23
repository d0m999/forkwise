          const frame=()=>page.evaluate(()=>new Promise<void>(ok=>requestAnimationFrame(()=>ok())));
          const move=async(index:number,dir:number,step:number)=>{
            const cur=(await inspect()).panes[index]!;
            const [l,t,width,height]=cur.box as [number,number,number,number];
            const x=dir===1?l+width-14:l+12,y=t+height/2;
            if(touch){
              const dist=dir*(step+16);
              for(let i=0;i<=10;i++){
                await cdp.send('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',touchPoints:[{x:x-dist*i/10,y,id:1}]});
                await frame();
              }
              await page.waitForTimeout(110);
              await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
            }else{
              await page.mouse.move(x,y);await page.mouse.wheel(dir*step,0);
            }
            await page.waitForTimeout(220);
          };
          const first=await inspect();
          for(const [i,g] of first.panes.entries()){
            const visited=new Set<number>();
            const mark=(group:typeof g)=>group.buttons.forEach((b,k)=>{if(b.hits===9&&b.full)visited.add(k)});
            mark(g);
            const stride=touch?44:36;
            for(let j=0;j<g.buttons.length+2;j++){
              const now=(await inspect()).panes[i]!;
              if(now.scroll>=now.max-1)break;
              await move(i,1,stride);
              const v=await take('swipe-'+i+'-'+j);
              mark(v.panes[i]!);
              expect.soft(v.flow,'scroll viewport').toEqual(first.flow);
              expect.soft(v.panes.map(q=>q.buttons.map(b=>b.pressed))).toEqual(first.panes.map(q=>q.buttons.map(b=>b.pressed)));
              if(v.panes[i]!.scroll<=now.scroll)break;
            }
            const last=await take('right-'+i,true);
            expect.soft(last.panes[i]!.scroll,g.name+' reach end').toBeCloseTo(last.panes[i]!.max,0);
            expect.soft(visited.size,g.name+' settled').toBe(g.buttons.length);
            if(i===1){
              const more=last.panes[i]!.buttons.at(-1)!;
              expect(more.hits).toBe(9);
              await single(more.x+more.width/2,more.y+more.height/2);
              await expect(page.getByRole('menu')).toBeVisible();
              await page.keyboard.press('Escape');await expect(page.getByRole('menu')).toHaveCount(0);
              await expect(page.locator('.canvas-quick-tools button').last()).toBeFocused();
              save('pointerMenu',{lines,ok:true});
            }
            for(let j=0;j<g.buttons.length+2;j++){
              const now=(await inspect()).panes[i]!;
              if(now.scroll<=0)break;
              await move(i,-1,Math.min(now.scroll+10,170));
              const v=await take('reverse-'+i+'-'+j);
              if(v.panes[i]!.scroll>=now.scroll)break;
            }
            const home=await take('left-'+i);
            expect.soft(home.panes[i]!.scroll,g.name+' return').toBe(0);
            expect.soft(home.flow).toEqual(first.flow);
            const hidden=home.panes.flatMap(g=>g.buttons.filter(b=>b.focus&&!b.full));
            if(hidden.length){
              await page.keyboard.press('Tab');await page.waitForTimeout(200);
              const next=await take('tab-resume-'+i);
              const keyboard=next.panes.flatMap(g=>g.buttons.filter(b=>b.focus));
              save('resume',{lines,i,hidden,keyboard});
              expect.soft(keyboard).toHaveLength(1);
              expect.soft(keyboard[0]?.hits).toBe(9);
              expect.soft(keyboard[0]?.full).toBe(true);
            }
            expect(db()).toEqual(prior);
            save('visited',{lines,name:g.name,visited:[...visited],total:g.buttons.length});
          }
          const select=page.locator('.canvas-tool-dock button.canvas-tool-button').first();
          await select.press('q');await settle();
          const lock=page.locator('.canvas-tool-lock');
          await expect(lock).toBeInViewport({ratio:1});
          const rect=await lock.boundingBox();
          expect.soft(rect).toMatchObject({width:16,height:16});
          const locked=await take('locked',true);
          const overlap=await lock.evaluate(el=>{
            const b=el.getBoundingClientRect();
            const controls=document.querySelectorAll<HTMLElement>('.canvas-quick-tools button,.card-actions,.canvas-tool-dock,.chat-context-tools,.canvas-zoom-tools,.project-nav,.chat-divider,.save-state,.react-flow__attribution,.canvas-tool-hint,.connector-entry,.thought-card');
            return [...controls].filter(o=>{
              if(!o.checkVisibility({opacityProperty:true,visibilityProperty:true}))return false;
              const r=o.getBoundingClientRect(), parent=o.closest('.canvas-quick-tools')?.getBoundingClientRect();
              return Math.min(r.right,b.right,parent?.right??Infinity)>Math.max(r.left,b.left,parent?.left??0)&&
                Math.min(r.bottom,b.bottom)>Math.max(r.top,b.top);
            }).map(o=>o.className);
          });
          save('lock',{rect,lines,overlap});
          expect.soft(overlap,'visible lock').toEqual([]);
          expect.soft(locked.flow).toEqual(first.flow);
          await select.press('q');await expect(lock).toHaveCount(0);await settle();
          await take('unlocked');expect(db()).toEqual(prior);
          expect([await stored(),await widthPref(),puts.length]).toEqual(prefs);

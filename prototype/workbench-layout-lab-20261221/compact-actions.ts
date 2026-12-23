        await monitor.stop();
        const inspect=()=>page.evaluate(()=>{
          const w=window as any,nav=w.spaceNow();
          const canvas=document.querySelector('.canvas')!.getBoundingClientRect();
          const list=document.querySelector<HTMLElement>('.project-nav-list')!;
          const panes=['canvas-tool-dock','canvas-quick-tools','card-actions','chat-context-tools'].map(name=>{
            const el=document.querySelector<HTMLElement>('.'+name)!;
            const r=el.getBoundingClientRect();
            const left=Math.max(r.left+el.clientLeft,canvas.left),right=Math.min(left+el.clientWidth,canvas.right);
            const buttons=[...el.querySelectorAll('button')].filter(b=>name!=='canvas-tool-dock'||b.matches('.canvas-tool-button')).filter(b=>!b.closest('[role=menu]')).map(b=>{
              const p=b.getBoundingClientRect(), css=getComputedStyle(b);
              const vis=!!p.width&&b.checkVisibility({visibilityProperty:true,opacityProperty:true});
              const width=vis?Math.max(0,Math.min(p.right,right)-Math.max(left,p.left)):0;
              const height=vis?Math.max(0,Math.min(p.bottom,r.bottom)-Math.max(p.top,r.top)):0;
              const hits=[4,p.width/2,p.width-4].flatMap(x=>[4,p.height/2,p.height-4].map(y=>
                b.contains(document.elementFromPoint(p.left+x,p.top+y)))).filter(Boolean).length;
              const rects:DOMRect[]=[];
              const walk=document.createTreeWalker(b,NodeFilter.SHOW_TEXT);const range=new Range();
              for(let t=walk.nextNode();t;t=walk.nextNode()){
                if(!t.textContent?.trim()||t.parentElement?.closest('.canvas-tool-hint,svg,.sr-only'))continue;
                range.selectNodeContents(t);rects.push(...range.getClientRects());
              }
              const full=vis&&width>=p.width-.51&&height>=p.height-.51;
              return {label:b.getAttribute('aria-label')||b.innerText,disabled:b.disabled,pressed:b.getAttribute('aria-pressed'),
                width:p.width,height:p.height,font:css.fontSize,x:p.x,y:p.y,hits,full,
                focus:document.activeElement===b,ring:b.matches(':focus-visible'),partial:!full&&((width>.51&&height>.51)||hits>0),
                textLeak:full&&rects.some(t=>t.width>2&&t.height>2&&(t.left<p.left-1||t.right>p.right+1||t.top<p.top-1||t.bottom>p.bottom+1))};
            });
            return {name,buttons,box:[r.x,r.y,r.width,r.height],scroll:el.scrollLeft,max:el.scrollWidth-el.clientWidth,
              cue:getComputedStyle(el).backgroundImage.includes('data:image/svg+xml'),before:getComputedStyle(el,'::before').content,after:getComputedStyle(el,'::after').content,meta:{...el.dataset}};
          });
          const selected=[...document.querySelectorAll<HTMLElement>('.react-flow__node.selected')].map(e=>e.dataset.id);
          return {panes,selected,flow:w.__viewportLab.getViewport(),canvas:[canvas.width,canvas.height],nav:nav.nav,
            pinned:nav.pinned,allocation:nav.allocation,railMiss:nav.railHits.flatMap((h:any)=>h.misses).length,issues:nav.issues,
            external:nav.navScroll[1]-nav.navScroll[2],internal:list.scrollHeight-list.clientHeight,
            projects:nav.children.filter((b:any)=>b.project&&b.visible&&b.hits===9).length,navVisible:nav.children.filter((b:any)=>b.visible&&b.hits===9).map((b:any)=>b.label),
            focus:document.activeElement?.className};
        });
        const round=async(lines:number)=>{
          const prior=db(), prefs=[await stored(),await widthPref(),puts.length];
          const take=async(name:string,photo=false)=>{
            await settle();
            const v=await inspect();save('compact-'+lines+'-'+name,v);
            if(photo)await shot('compact-'+lines+'-'+name);
            expect.soft(v.pinned).toBe(true);expect.soft(v.railMiss).toBe(0);
            expect.soft(v.issues,'navigation '+name).toEqual([]);
            expect.soft(v.selected).toEqual([prior.cards[0]!.item]);
            return v;
          };
          const start=await take('start',true);
          expect(start.panes.map(p=>p.buttons.length)).toEqual([11,5,6,2]);
          for(const [index,group] of start.panes.entries()){
            const enabled=group.buttons.map((b,i)=>b.disabled?-1:i).filter(i=>i>=0);
            const host=page.locator('.'+group.name);
            const items=host.locator(index===0?'button.canvas-tool-button':'button');
            await items.nth(enabled[0]!).focus();
            // Settle native focus scrolling before checking each keyboard stop.
            for(const [i,n] of [...enabled,...enabled.slice(0,-1).reverse()].entries()){
              if(i)await page.keyboard.press(i<enabled.length?'Tab':'Shift+Tab');
              await page.waitForTimeout(170);
              const v=await take('key-'+index+'-'+i);
              const b=v.panes[index]!.buttons[n]!;
              expect.soft(b.focus,group.name+' focus '+i).toBe(true);
              expect.soft(b.hits,group.name+' hits '+i).toBe(9);
              if(i===enabled.length-1)await shot('compact-'+lines+'-last-'+index);
            }
          }
          const more=page.locator('.canvas-quick-tools button').last();
          await more.focus();await page.keyboard.press('Enter');
          await expect(page.getByRole('menu')).toBeVisible();await shot('compact-'+lines+'-menu');
          await page.keyboard.press('Escape');await expect(page.getByRole('menu')).toHaveCount(0);
          await expect(more).toBeFocused();
          const end=await take('menu-back');
          expect.soft(end.flow).toEqual(start.flow);
          expect(db()).toEqual(prior);
          const dock=page.locator('.canvas-tool-dock button.canvas-tool-button');
          await dock.last().focus();await page.waitForTimeout(300);
          await take('end',true);
          await resize(1440,900);await page.waitForTimeout(300);await take('wide',true);
          await resize(800,481);await page.waitForTimeout(300);await take('restore',true);
          await dock.first().focus();await page.waitForTimeout(300);
          await take('home');
          expect(db()).toEqual(prior);
          expect([await stored(),await widthPref(),puts.length]).toEqual(prefs);
        };
        await round(2);
        await clickTool(en?'Edit title':'编辑标题');
        await expect(title).toBeFocused();await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.insertText(label);await page.keyboard.press('Escape');
        await waitSaved(label,59);await settle();
        await round(1);
        await clickTool(en?'Undo':'撤销');await waitSaved(multi,83);
        await settle();await shot('compact-undo');
        expect(errors).toEqual([]);
        expect(cmds.map(c=>c.type)).toEqual(['thought.create','card.layout','thought.title','card.layout','thought.title','card.layout','history.undo','card.layout']);
        await Promise.all(responses);const final=db();
        save('final',{final,cmds,acks,errors});expect(acks.length).toBe(cmds.length);
        await page.reload();await expect(page.locator('.title-button')).toHaveText(multi);
        expect(db()).toEqual(final);save('reopened',db());

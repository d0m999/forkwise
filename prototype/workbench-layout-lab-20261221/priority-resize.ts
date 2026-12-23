          const more=page.locator('.canvas-quick-tools button').last();
          const menu=page.locator('.canvas-snapshot-menu');
          const select=page.locator('.canvas-tool-dock button.canvas-tool-button').first();
          await select.press('q');await settle();
          const lock=page.locator('.canvas-tool-lock');
          await expect(lock).toBeInViewport({ratio:1});
          const trigger=(await inspect()).panes[1]!.buttons[4]!;
          expect(trigger.hits).toBe(9);
          await single(trigger.x+trigger.width/2,trigger.y+trigger.height/2);
          await expect(menu).toBeVisible();await settle();
          for(const [width,height] of [[800,481],[832,480],[801,481],[1440,900],[800,480]] as const){
            await resize(width,height);await settle();
            await expect(menu).toBeVisible();await expect(menu.getByRole('menuitem').first()).toBeFocused();
            const detail=await menu.evaluate(m=>{
              const r=m.getBoundingClientRect();
              const avoid=[...document.querySelectorAll<HTMLElement>('.project-nav,.canvas-tool-lock,.save-state,.react-flow__attribution,.chat-divider,.canvas-quick-tools,.card-actions,.chat-context-tools,.thought-card,.connector-entry[data-direct-entry],.canvas-zoom-tools,.canvas-tool-dock')].filter(t=>{
                if(!t.checkVisibility({visibilityProperty:true,opacityProperty:true}))return false;
                const b=t.getBoundingClientRect();
                return Math.min(b.right,r.right)>Math.max(b.left,r.left)+.51 && Math.min(b.bottom,r.bottom)>Math.max(b.top,r.top)+.51;
              }).map(t=>t.className);
              const hits=[...m.querySelectorAll('button')].map(b=>{
                const p=b.getBoundingClientRect();
                return [p.left+4,p.x+p.width/2,p.right-4].flatMap(x=>[p.top+4,p.y+p.height/2,p.bottom-4].map(y=>b.contains(document.elementFromPoint(x,y)))).filter(Boolean).length;
              });
              return {box:r.toJSON(),avoid,hits,place:m.dataset.priorityPlace,active:document.querySelector('.workspace')!.hasAttribute('data-lab-coordinated')};
            });
            save('resizeMenu',{lines,width,height,detail});
            await shot('locked-open-'+lines+'-'+width+'-'+height);
            expect.soft(detail.hits,'menu hit').toEqual([9,9,9,9]);
            expect.soft(detail.active).toBe(width!==1440);
            expect.soft(detail.avoid,'occupied space').toEqual([]);
            if(width!==1440)expect.soft(['above','bottom']).toContain(detail.place);
          }
          await page.keyboard.press('Escape');await expect(menu).toHaveCount(0);await settle();
          await expect(more).toBeFocused();
          await expect(lock).toBeInViewport({ratio:1});
          const result=await take('after-locked',true);
          expect(result.panes[1]!.buttons.map(b=>b.hits)).toEqual([9,9,9,9,9]);
          await select.press('q');await expect(lock).toHaveCount(0);await resize(800,481);await settle();
          expect(db()).toEqual(prior);
          expect([await stored(),await widthPref(),puts.length]).toEqual(prefs);

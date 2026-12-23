          const more=page.locator('.canvas-quick-tools button').last();
          await more.focus();await page.keyboard.press('Enter');
          const menu=page.getByRole('menu');
          await expect(menu).toBeVisible();await settle();
          const items=await menu.getByRole('menuitem').evaluateAll(buttons=>buttons.map(b=>{
            const r=b.getBoundingClientRect();
            const hits=[r.left+4,r.x+r.width/2,r.right-4].flatMap(x=>[r.top+4,r.y+r.height/2,r.bottom-4].map(y=>{
              const hit=document.elementFromPoint(x,y);
              return b.contains(hit)?'self':hit?.closest('.project-nav')?'navigation':hit?.tagName;
            }));
            return {label:b.textContent,focused:b===document.activeElement,hits};
          }));
          save('menuAudit',{lines,items});
          await shot('compact-'+lines+'-menu');
          expect.soft(items).toHaveLength(4);
          expect.soft(items.filter(b=>b.hits.some(x=>x!=='self')),'menu occluded').toEqual([]);
          await page.keyboard.press('Escape');await expect(menu).toHaveCount(0);
          await expect(more).toBeFocused();
          expect(db()).toEqual(prior);
          expect([await stored(),await widthPref(),puts.length]).toEqual(prefs);

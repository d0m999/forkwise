          const more=page.locator('.canvas-quick-tools button').last();
          const menu=page.locator('.canvas-snapshot-menu');
          const select=page.locator('.canvas-tool-dock button.canvas-tool-button').first();
          const sample=async(name:string)=>{
            await settle();
            const record=await page.evaluate(()=>{
              const nav=document.querySelector('.project-nav')!.getBoundingClientRect();
              const entries=[...document.querySelectorAll<HTMLElement>('.connector-entry[data-direct-entry]')].map(b=>{
                const p=b.getBoundingClientRect(),hit=document.elementFromPoint(p.x+p.width/2,p.y+p.height/2);
                return {side:b.dataset.connectorSide,rect:p.toJSON(),ok:b.contains(hit),nav:!!hit?.closest('.project-nav')};
              });
              return {entries,nav:nav.toJSON(),canvas:document.querySelector('.canvas')!.getBoundingClientRect().toJSON(),
                menu:!!document.querySelector('.canvas-snapshot-menu')};
            });
            save('portals',{name,lines,...record});
            await shot('portal-'+lines+'-'+name);
            expect.soft(record.entries.filter(b=>b.ok),name+' visible connector centers').toHaveLength(4);
          };
          await select.press('q');await settle();
          for(const [w,h] of [[832,480],[801,481],[1440,900]] as const) {await resize(w,h);await settle()}
          await sample('wide-closed');
          await resize(800,481);await settle();
          await more.focus();await page.keyboard.press('Enter');await expect(menu).toBeVisible();
          for(const [w,h] of [[832,480],[801,481],[1440,900]] as const) {await resize(w,h);await settle()}
          await sample('wide-open');
          await page.keyboard.press('Escape');await expect(menu).toHaveCount(0);
          await sample('wide-escaped');
          await resize(800,480);await sample('back');
          await select.press('q');await expect(page.locator('.canvas-tool-lock')).toHaveCount(0);
          await resize(800,481);await settle();
          expect(db()).toEqual(prior);
          expect([await stored(),await widthPref(),puts.length]).toEqual(prefs);

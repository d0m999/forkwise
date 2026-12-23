          const more=page.locator('.canvas-quick-tools button').last();
          const menu=page.locator('.canvas-snapshot-menu'),items=menu.getByRole('menuitem');
          const select=page.locator('.canvas-tool-dock button.canvas-tool-button').first();
          const lock=page.locator('.canvas-tool-lock');
          const frame=()=>page.evaluate(()=>new Promise<void>(ok=>requestAnimationFrame(()=>ok())));
          const sample=()=>page.evaluate(()=>{
            const w=window as any;
            const hits=(s:string)=>[...document.querySelectorAll(s)].map(e=>{
              const b=e.getBoundingClientRect();
              return e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
            });
            const rect=(s:string)=>document.querySelector(s)!.getBoundingClientRect();
            const dock=rect('.canvas-tool-dock'),q=rect('.canvas-quick-tools'),c=rect('.canvas');
            return {width:c.width,height:c.height,flow:w.__viewportLab.getViewport(),writes:w.layoutStats.writes,
              center:dock.x+dock.width/2-c.x-c.width/2,left:q.x-dock.x,
              menu:hits('.canvas-snapshot-menu button'),quick:hits('.canvas-quick-tools button'),
              card:hits('.connector-entry[data-direct-entry],.title-button'),focused:document.activeElement?.getAttribute('role')};
          });
          for(let cycle=0;cycle<6;cycle++){
            await select.press('q');await expect(lock).toHaveCount(1);
            if(cycle%2)await more.press('Enter');else await activate(more);
            await expect(items.first()).toBeFocused();
            await page.keyboard.press('End');await expect(items.last()).toBeFocused();
            const transit=[];
            for(const [width,height] of [[832,520],[833,521],[1024,720],[1440,900],[800,480],[800,481]] as const){
              await resize(width,height);await frame();transit.push(await sample());
            }
            await settle();
            const open=await sample();await settle();const quiet=await sample();
            save('stress-open',{lines,cycle,transit,open,quiet});
            if(cycle===0||cycle===5)await shot('stress-'+lines+'-'+cycle);
            await expect(items.last()).toBeFocused();
            expect.soft(quiet.menu).toEqual(Array(4).fill(true));
            expect.soft(quiet.quick).toEqual(Array(5).fill(true));
            expect.soft(quiet.card).toEqual(Array(5).fill(true));
            expect.soft(quiet.writes).toBe(open.writes);
            expect.soft(quiet.flow).toEqual(start.flow);
            expect.soft([quiet.center,quiet.left]).toEqual([0,0]);
            await page.keyboard.press('Escape');await expect(menu).toHaveCount(0);
            await expect(more).toBeFocused();await select.press('q');await expect(lock).toHaveCount(0);
            const after=await take('restore-'+cycle);
            expect.soft(after.flow).toEqual(start.flow);
            expect(db()).toEqual(prior);
            expect([await stored(),await widthPref(),puts.length]).toEqual(prefs);
          }

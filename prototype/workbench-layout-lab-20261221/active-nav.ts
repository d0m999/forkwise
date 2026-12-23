        if(width===800){
          const nav=page.locator('.project-nav');
          const before=await page.evaluate(()=>(window as any).__viewportLab.getViewport());
          const buttons=nav.locator('button:enabled');
          const n=await buttons.count();
          expect(n).toBeGreaterThanOrEqual(12);
          for(let i=0;i<n;i++){
            await buttons.nth(i).focus();
            await page.evaluate(()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
            const d=await buttons.nth(i).evaluate(el=>{
              const r=el.getBoundingClientRect(),nav=el.closest('.project-nav')!;
              const dest=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
              return {focused:document.activeElement===el,ok:el.contains(dest),blocker:dest?.getAttribute('class'),
                label:el.getAttribute('aria-label')||el.textContent,rect:r.toJSON(),nav:nav.getBoundingClientRect().toJSON(),scroll:nav.scrollTop};
            });
            save('nav-reach',{i,n,...d});
            expect.soft(d.focused&&d.ok,'nav focus '+i).toBe(true);
          }
          await shot('nav-end');
          await buttons.first().focus();await settle();
          expect.soft(await page.evaluate(()=>(window as any).__viewportLab.getViewport())).toEqual(before);
          const more=page.locator('.card-actions [aria-label="更多"]');
          await more.focus();await settle();
          await more.press('Enter');await expect(page.locator('.card-popup')).toBeVisible();await settle();
          const popup=await page.evaluate(auditPopup,'card' as const);
          save('narrow-popup',popup);await shot('narrow-popup');
          expect.soft(popup.ok,'compact card menu').toBe(true);
          await page.keyboard.press('Escape');await expect(page.locator('.card-popup')).toHaveCount(0);
          await expect(more).toBeFocused();await settle();
          await record('after-narrow-popup',beta,true,true);
        }

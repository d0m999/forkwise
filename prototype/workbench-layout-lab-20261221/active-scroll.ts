        if(width===800||width===832){
          const flow=()=>page.evaluate(()=>(window as any).__viewportLab.getViewport());
          const origin=await flow();
          const more=page.locator('.card-actions [aria-label="更多"]');
          await more.focus();await settle();
          await activate(more);const popup=page.locator('.card-popup');
          await expect(popup).toBeVisible();await settle();
          const items=popup.getByRole('button');
          const n=await items.count();
          expect(n).toBe(7);
          await expect(items.first()).toBeFocused();
          for(const [i,k] of [0,1,2,3,4,5,6,5,4,3,2,1,0].entries()){
            if(i)await page.keyboard.press(i<=6?'Tab':'Shift+Tab');
            await settle();
            const audit=await page.evaluate(auditPopup,'card' as const);
            const hit=audit.buttons[k]!;
            const focused=await items.nth(k).evaluate(el=>el===document.activeElement);
            save('menu-key',{width,k,focused,audit});
            if(i===0||i===6)await shot('reach-'+width+'-'+i);
            expect.soft([audit.outside,audit.blockers,audit.anchor,audit.visible,hit.nine,focused]).toEqual([false,[],9,true,9,true]);
          }
          await page.keyboard.press('Escape');await expect(popup).toHaveCount(0);await expect(more).toBeFocused();
          await settle();
          await expect(page.locator('.canvas-tool-dock')).toBeVisible();
          await expect(page.locator('.canvas-zoom-tools')).toBeVisible();
          expect.soft(await flow()).toEqual(origin);
          await record('after-close-'+width,beta,true,true);
          expect(await workspace.state()).toEqual(before);
        }

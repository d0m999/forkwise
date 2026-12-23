      for(const [width,height] of [[900,360],[820,450],[641,719],[1280,420]] as Size[]){
        await size([width,height]);await settle();
        const {current:base}=await audit('menu-'+width);
        for(const kind of ['card','quick'] as const){
          const n=kind==='card'?7:4;
          const host=page.locator(kind==='card'?'.card-actions [aria-label="更多"]':'.canvas-quick-tools [aria-label="更多操作"]');
          const popup=page.locator(kind==='card'?'.card-popup':'.canvas-snapshot-menu');
          await host.focus();await settle();
          const buttonOK=(await inspect()).groups[kind==='card'?2:1]!.buttons.at(-1)?.ok;
          if(!buttonOK){
            save('menu',{width,kind,opened:false,blocked:true});expect.soft(buttonOK,kind+' anchor').toBe(true);continue;
          }
          await activate(host);await settle();
          if(!await popup.isVisible()){
            save('menu',{width,kind,opened:false,blocked:false});expect.soft(false,kind+' did not open').toBe(true);
            await page.keyboard.press('Escape');continue;
          }
          await shot(kind+'-'+width);
          const items=popup.locator('button');
          const seen=new Set<number>();
          const samples=[];
          for(let i=0;i<(kind==='card'?n:1);i++){
            if(i){await page.keyboard.press('Tab');await settle()}
            const a=await page.evaluate(auditPopup,kind);
            samples.push(a);a.buttons.forEach((b,j)=>{if(b.nine===9)seen.add(j)});
            expect.soft(a.buttons.length).toBe(n);
            if(kind==='card'&&i<await items.count()){
              expect.soft(await items.nth(i).evaluate(b=>document.activeElement===b)).toBeTruthy();
              expect.soft(a.buttons[i]?.nine).toBe(9);
            }
            expect.soft(a.visible&&a.anchor===9&&!a.outside&&!a.blockers.length&&a.owner===base.current,kind+' obstacle').toBeTruthy();
          }
          await page.keyboard.press('Escape');await settle();
          const focused=await host.evaluate(t=>t===document.activeElement);
          const restored=same(base,await read())&&JSON.stringify(inventory(await inspect()))===JSON.stringify(inventory(original));
          const closed=!await popup.isVisible();
          save('menu',{width,kind,opened:true,seen:[...seen],samples,focused,restored,closed});
          expect.soft([seen.size,focused,restored,closed],kind+' dismiss').toEqual([n,true,true,true]);
        }
      }
      await size([900,360]);await settle();
      const tool=page.locator('.canvas-tool-dock [aria-label="卡片"]');
      await tool.focus();await settle();await activate(tool);await settle();
      const selected=await tool.getAttribute('aria-pressed');
      await shot('creation');await page.keyboard.press('Escape');await settle();
      save('creation',{selected,released:await tool.getAttribute('aria-pressed')});
      expect.soft([selected,await tool.getAttribute('aria-pressed')]).toEqual(['true','false']);
      const select=page.locator('.canvas-tool-dock button.canvas-tool-button').first();
      await select.press('q');await settle();
          const lock=page.locator('.canvas-tool-lock');
          await expect(lock).toBeInViewport({ratio:1});
          const rect=await lock.boundingBox();
          expect.soft(rect).toMatchObject({width:16,height:16});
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
      await shot('locked');save('lock',{rect,overlap});
      expect.soft(overlap,'visible lock').toEqual([]);
      await select.press('q');await expect(lock).toHaveCount(0);await settle();

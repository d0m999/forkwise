      const actions=page.locator('.card-actions button');
      await size([1280,420]);await actions.nth(4).focus();await page.keyboard.press('Tab');await settle();
      const key=await actions.last().getAttribute('aria-label');
      expect(key).toBe('更多');
      await page.evaluate(()=>{
        const b=document.activeElement;
        (window as any).lost=0;
        b!.addEventListener('blur',()=>{(window as any).lost++});
      });
      for(const [j,s] of ([[1280,420],[800,481],[820,450],[900,360],[641,719],[1181,481],[1182,481],[800,481],[1280,420]] as Size[]).entries()){
        await size(s);const a=await read();await settle();
        const b=await read(),t=await inspect(),g=t.groups[2]!,button=g.buttons[5]!;
        const lost=await page.evaluate(()=>(window as any).lost);
        const ok=button.label===key&&button.focus&&button.ring&&ready(button)&&lost===0&&b.title&&b.inside&&!b.blocked.length&&
          b.entries.length===4&&b.entries.every(e=>e.ok)&&same(a,b)&&a.writes===b.writes;
        save('cardFocus',{j,s,ok,lost,button,offset:g.scroll,max:g.max,view:b});
        if(!ok||[1,4,8].includes(j))await shot('step-'+j);
        expect.soft(ok,'卡旁末项 '+j).toBe(true);
        if(j===1){
          await page.keyboard.press('Shift+Tab');await settle();
          const prior=(await inspect()).groups[2]!.buttons[4]!;
          save('reverse',prior);expect.soft(prior.focus&&ready(prior)).toBe(true);
          await page.keyboard.press('Tab');await settle();
          const last=(await inspect()).groups[2]!.buttons[5]!;
          expect.soft(last.focus&&ready(last)).toBe(true);
          expect.soft(await page.evaluate(()=>(window as any).lost)).toBe(1);
          await page.evaluate(()=>{(window as any).lost=0});
        }
      }
      await page.keyboard.press('Enter');await settle();
      const popup=page.locator('.card-popup');
      await expect(popup).toBeVisible();await shot('menu');
      await esc();
      const last=(await inspect()).groups[2]!.buttons[5]!;
      save('escape',last);expect.soft(last.focus&&ready(last)).toBe(true);

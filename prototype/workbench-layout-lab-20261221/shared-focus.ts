      const chat=page.locator('.chat-context-tools button');
      const begin:Size=[641,719];
      await size(begin);await settle();
      await chat.first().focus();await page.keyboard.press('Tab');await settle();
      const focused=async(key:string)=>{
        await page.waitForTimeout(210);const a=await read();await settle();
        const b=await read(),t=await inspect();
        const g=t.groups[3]!,target=g.buttons[1]!;
        const visible=b.title&&b.inside&&!b.blocked.length&&b.entries.length===4&&b.entries.every(e=>e.ok);
        const ok=ready(target)&&target.focus&&target.ring&&same(a,b)&&visible;
        save('focusShare',{key,ok,visible,scroll:g.scroll,target,screen:b.screen,canvas:b.canvas,tools:t});
        if(!ok||key==='narrow'||key==='restored')await shot(key);
        expect.soft(ok,key+' 固定入口焦点可见').toBe(true);
      };
      await focused('begin');
      for(const [key,s] of [['narrow',small],['nearly',[820,450]],['low',[900,360]],['wide',[1280,420]],['restored',begin]] as [string,Size][]){
        await size(s);await focused(key);
      }
      await page.keyboard.press('Shift+Tab');await settle();
      expect.soft((await inspect()).groups[3]!.buttons[0]?.focus).toBe(true);
      for(const [i,s] of ([begin,small,begin] as Size[]).entries()){
        await size(s);await settle();
        const t=await inspect();
        if(!ready(t.more))continue;
        await tap(t.more);await settle();
        const menu=await inspect();
        const options=menu.groups[0]!.buttons.filter(ready).length;
        const f=await read();
        const shown=menu.groups.slice(1,4).map(g=>g.buttons.filter(ready).length);
        const clear=f.title&&f.entries.length===4&&f.entries.every(e=>e.ok);
        save('borrow',{i,options,shown,clear,menu});await shot('borrow-'+i);
        expect.soft([options,clear]).toEqual([11,true]);
        await esc();await settle();
        const back=await inspect();
        const readyIds=(v:typeof back)=>v.groups.map(g=>g.buttons.filter(ready).map(b=>b.label));
        const restored=JSON.stringify(readyIds(t))===JSON.stringify(readyIds(back));
        save('giveBack',{i,restored,back});
        expect.soft([restored,back.more?.focus]).toEqual([true,true]);
      }

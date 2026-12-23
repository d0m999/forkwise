      const low=[1,2,3,6,7,8,9,10],high=[0,4,5];
      for(const s of sizes){
        const w=s[0];await size(s);await settle();
        const {current:base,tools:t}=await audit('closed-'+w);
        const g=t.groups[0]!.buttons;
        const folded=!!t.more?.w;
        save('fold',{w,folded,t});
        expect.soft(high.every(i=>ready(g[i])),w+' 三项常驻').toBe(true);
        if(!folded){
          expect.soft(g.every(ready),w+' 展开全栏').toBe(true);continue;
        }
        expect.soft([ready(t.more),...low.map(i=>!!g[i]!.hits)]).toEqual([true,...low.map(()=>false)]);
        if(!ready(t.more))continue;
        await tap(t.more);
        const panel=await inspect(),v=await read();
        const shown=panel.groups[0]!.buttons;
        const stayed=same(base,v)&&v.title&&v.entries.length===4&&v.entries.every(e=>e.ok)&&!v.blocked.length;
        save('panel',{w,stayed,panel,v});await shot('panel-'+w);
        expect.soft(panel.more?.open).toBe(true);
        expect.soft(shown.filter(ready).map(b=>b.label)).toEqual(names);
        expect.soft(inventory(panel)[0]).toEqual(inventory(original)[0]);
        expect.soft(stayed).toBe(true);
        await esc();
        const closed=await inspect();
        expect.soft([closed.more?.focus,closed.more?.open,same(base,await read())]).toEqual([true,false,true]);
        await items.first().focus();
        const steps=[];
        for(const key of ['Tab','Tab','Tab','Shift+Tab','Shift+Tab','Shift+Tab']){
          await page.keyboard.press(key);await settle();
          const v=await inspect(),b=[...v.groups[0]!.buttons,v.more].find(b=>b?.focus);
          steps.push(ready(b)&&b?.ring?b.label:'miss');
        }
        save('keys',{w,steps});
        expect.soft(steps).toEqual(['卡片','连线','更多工具','连线','卡片','选择']);
        await more.focus();await page.keyboard.press('Enter');await settle();
        const sequence=[...low,...low.slice(0,-1).reverse()];
        for(const [j,i] of sequence.entries()){
          if(j){await page.keyboard.press(j<low.length?'Tab':'Shift+Tab');await settle()}
          const b=await tool(i),ok=ready(b)&&b.focus&&b.ring;
          save('key',{w,j,i,b,ok});expect.soft(ok,w+' '+i).toBe(true);
        }
        await esc();
        await page.keyboard.press('Space');await settle();
        expect.soft((await inspect()).more?.open).toBe(true);
        await size(wide);await settle();
        const full=await inspect();
        save('widen',{w,full});
        expect.soft(full.groups[0]!.buttons.filter(ready).length).toBe(11);
        expect.soft(full.more?.open).not.toBe(true);
        expect.soft(full.groups[0]!.buttons.some(b=>b.focus&&ready(b))).toBe(true);
        await size(s);await settle();
        const narrow=await inspect();
        save('narrow',{w,narrow,restored:same(base,await read())});
        expect.soft(narrow.more?.open).toBe(false);
        expect.soft([narrow.more,...narrow.groups[0]!.buttons].some(b=>b?.focus&&ready(b))).toBe(true);
        expect.soft(same(base,await read())).toBe(true);
        await tap(narrow.more);
        const safe=await page.locator('.save-state').boundingBox();
        await point(safe!.x+safe!.width/2,safe!.y+safe!.height/2);await settle();
        const outside=await inspect(),selected=await page.locator('.react-flow__node.selected').count();
        save('outside',{w,open:outside.more?.open,selected});
        expect.soft([outside.more?.open,selected]).toEqual([false,1]);
        if(!selected){await activate(node(beta).locator('.title-button'));await settle()}
      }
      save('writes',writes);expect.soft(writes).toEqual([]);

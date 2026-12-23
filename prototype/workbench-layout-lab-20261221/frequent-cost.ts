      for(const s of sizes){
        const w=s[0];await size(s);await settle();await reset();
        const {current:base,tools}=await audit('start-'+w);
        const compressed=ready(tools.more);
        save('initial',{w,compressed,direct:tools.groups[0]!.buttons.filter(ready).map(b=>b.label)});
        for(const i of [4,0,10,5]){
          const prior=await inspect(),moves:number[]=[prior.groups[0]!.scroll];
          expect.soft(moves[0]).toBe(0);
          const opens=ready(prior.more)&&!ready(prior.groups[0]!.buttons[i])?1:0;
          if(opens){await tap(prior.more);await shot('open-'+w)}
          let b=await tool(i);
          while(!ready(b)&&moves.length<=11){
            const g=(await inspect()).groups[0]!;
            if(g.scroll>=g.max-1)break;
            await scroll(1);const v=await inspect();moves.push(v.groups[0]!.scroll);b=v.groups[0]!.buttons[i]!;
            if(moves.at(-1)===moves.at(-2))break;
          }
          if(w===800)await shot('before-'+i);
          const ok=ready(b);
          if(ok)await tap(b);
          const activated=ok&&(i===10?await page.locator('#canvas-video-url').isVisible():b.pressed==='false'&&(await tool(i)).pressed==='true');
          if(w===800)await shot('after-'+i);
          if(i===10||i===5)await esc();
          const back=await reset();
          save('cost',{w,i,label:names[i],compressed,opens,moves,ok,activated,b,back});
          expect.soft(activated,w+' '+names[i]).toBe(true);
          if(i!==4)expect.soft((await tool(0)).pressed).toBe('true');
        }
        // 原连线工具会清除选区。记录其原生行为，重新选乙卡后核对视野。
        const selected=await page.locator('.react-flow__node.selected').count();
        save('afterConnector',{w,selected});
        if(!selected){await activate(node(beta).locator('.title-button'));await settle()}
        const restored=await read();save('restored',{w,restored,same:same(base,restored),log:await page.evaluate(()=>(window as any).jointLog.slice(-6))});
        expect.soft(same(base,restored)).toBe(true);
      }
      save('writes',writes);expect.soft(writes).toEqual([]);

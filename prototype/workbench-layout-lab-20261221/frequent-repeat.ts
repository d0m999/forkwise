      for(const s of sizes.slice(0,4)){await size(s);await settle()}
      const startView=await read();
      for(let i=0;i<10;i++){
        const target=await tool(5);
        await tap(target);expect((await tool(5)).pressed).toBe('true');
        await esc();
        if(i%3)await page.waitForTimeout(i%3===1?38:110);
        const selected=await page.locator('.react-flow__node.selected').count();
        if(!selected)await activate(node(beta).locator('.title-button'));
        await settle();const a=await read();await settle();const b=await read();
        const exact=same(startView,b),stable=same(a,b)&&a.writes===b.writes;
        const visible=b.inside&&b.title&&!b.blocked.length&&b.entries.length===4&&b.entries.every(e=>e.ok);
        save('cycle',{i,exact,stable,visible,selected,start:startView.actual,after:b.actual,entries:b.entries,
          decisions:await page.evaluate(()=>(window as any).jointLog.slice(-3))});
        expect.soft([selected,exact,visible,stable],String(i)).toEqual([0,true,true,true]);
        if(!exact||!visible||i===9)await shot('cycle-'+i);
      }
      save('writes',writes);expect.soft(writes).toEqual([]);

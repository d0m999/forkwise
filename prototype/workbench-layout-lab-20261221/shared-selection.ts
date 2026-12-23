      const labels=(v:Awaited<ReturnType<typeof inspect>>)=>v.groups.map(g=>g.buttons.filter(ready).map(b=>b.label));
      for(const s of [small,[641,719],[1181,481],[1182,481]] as Size[]){
        await size(s);await settle();const w=s[0];
        const base=await read(),before=await inspect();
        const spot=await page.evaluate(()=>{
          for(let x=document.querySelector('.canvas')!.clientWidth-12;x>=8;x-=8)
            for(let y=115;y<innerHeight-100;y+=8)
              if(document.elementFromPoint(x,y)?.matches('.react-flow__pane'))return {x,y};
          throw Error('无空白点');
        });
        await point(spot.x,spot.y);await settle();
        await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
        const clear=await inspect();
        const empty=labels(clear);
        save('cleared',{w,empty,clear});await shot('empty-'+w);
        expect.soft(empty[2]).toEqual([]);
        expect.soft(empty[3]).toEqual([]);
        expect.soft(empty[0]).toEqual(labels(before)[0]);
        expect.soft(empty[4]).toEqual(labels(before)[4]);
        await activate(node(beta).locator('.title-button'));await settle();
        const back=await inspect(),after=await read();
        const exact=same(base,after),returned=JSON.stringify(labels(before))===JSON.stringify(labels(back));
        const target=after.title&&after.inside&&!after.blocked.length&&after.entries.length===4&&after.entries.every(e=>e.ok);
        save('reselect',{w,exact,returned,target,back,base,after});await shot('reselect-'+w);
        expect.soft([exact,returned,target]).toEqual([true,true,true]);
      }

      // 固定右栏；逐像素找出各组自身与相邻组的变档，并在两侧以稳定帧复核。
      const widths:number[]=[],points=new Map<number,string>();
      const signature=(v:Awaited<ReturnType<typeof inspect>>)=>{
        const g=v.groups;
        return JSON.stringify([g.map(r=>r.buttons.flatMap((b,i)=>ready(b)?[i]:[])),
          g[4]!.box!.width<g[4]!.box!.height,g[2]!.box!.x<g[1]!.box!.x]);
      };
      for(let width=800;width<=1280;width++){
        await page.setViewportSize({width,height:481});
        await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))));
        const v=await inspect(),key=signature(v);
        if(points.size&&points.get(width-1)!==key)widths.push(width);
        points.set(width,key);
      }
      save('cuts',{widths,states:[...points]});
      expect(widths.length).toBeGreaterThan(1);
      const probes=[...new Set([800,1280,...widths.flatMap(w=>[w-1,w,w+1])])].filter(x=>x<=1280).sort((a,b)=>a-b);
      const seen=new Map<number,string>();
      for(const dir of [1,-1]){
        let prev:number[][]|undefined;
        for(const w of dir===1?probes:[...probes].reverse()){
          await size([w,481]);const first=await read();await settle();
          const a=await read(),v=await inspect(),key=signature(v);
          const direct=v.groups.map(g=>g.buttons.flatMap((b,i)=>ready(b)?[i]:[]));
          const lost=direct.map((ids,i)=>dir===1?prev?.[i]?.filter(k=>!ids.includes(k))??[]:ids.filter(k=>!prev?.[i]?.includes(k)&&prev!==undefined));
          const monotone=lost.every(g=>!g.length);
          const stable=same(first,a)&&first.writes===a.writes&&points.get(w)===key&&(dir===1||seen.get(w)===key);
          const available=a.title&&a.inside&&!a.blocked.length&&a.entries.length===4&&a.entries.every(e=>e.ok)&&
            direct[2]!.includes(0)&&direct[3]!.length===2&&direct[4]!.length===3&&v.groups[1]!.buttons.every(b=>b.ok)&&
            [0,4,5].every(i=>direct[0]!.includes(i))&&!v.railMiss;
          const boxes=v.groups.map(g=>g.box!).concat([v.nav,v.save,v.attribution].filter(Boolean) as DOMRect[]);
          const overlaps=boxes.some((b,i)=>boxes.slice(i+1).some(c=>Math.min(b.right,c.right)>Math.max(b.left,c.left)+.51&&Math.min(b.bottom,c.bottom)>Math.max(b.top,c.top)+.51));
          const ok=monotone&&available&&stable&&!overlaps;
          save('boundary',{w,dir,key,ok,monotone,lost,stable,available,overlaps,detail:ok?null:v});
          if(!ok||dir===1&&widths.includes(w))await shot('cut-'+dir+'-'+w);
          expect.soft(ok,'共享边界 '+w+' / '+dir).toBe(true);
          seen.set(w,key);prev=direct;
        }
      }

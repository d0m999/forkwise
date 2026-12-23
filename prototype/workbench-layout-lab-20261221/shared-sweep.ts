      const path:Size[]=[...sizes,[639,719],[640,719],[642,719],[643,719],[799,481],[800,481],
        ...Array.from({length:31},(_,i):Size=>[800+i*16,481]),[800,479],[901,361],[641,481],[641,719]];
      const seen=new Map<string,string>();
      for(const [j,s] of path.entries()){
        await size(s);const first=await read();await settle();
        const a=await read(),t=await inspect(),groups=t.groups;
        const direct=groups.map(g=>g.buttons.flatMap((b,i)=>ready(b)?[i]:[]));
        const phys=groups.map(g=>g.buttons.filter(b=>b.ok).length);
        const boxes=groups.map(g=>g.box!);
        const [dock,quick]=boxes;
        const stable=same(first,a)&&first.writes===a.writes;
        const aligned=Math.abs(dock!.x+dock!.width/2-a.canvas[0]!/2)<=1&&Math.abs(quick!.x-dock!.x)<=1&&quick!.bottom<=dock!.top;
        const card=a.inside&&a.title&&!a.blocked.length&&a.entries.length===4&&a.entries.every(e=>e.ok)&&a.current===ids.get(beta);
        const min=direct.every(g=>g.length>0)&&direct[2]!.includes(0)&&direct[3]!.includes(0)&&
          [0,4,5].every(i=>direct[0]!.includes(i))&&phys[1]===5&&phys[4]===3&&(!t.more?.w||ready(t.more));
        const visible=groups.flatMap(g=>g.buttons.filter(b=>b.ok)).concat(t.more?.ok?[t.more]:[]);
        const small=visible.filter(b=>touch&&Math.min(b.w,b.h)<43.99).map(b=>b.label);
        const conflicts:string[][]=[];
        for(const [i,b] of visible.entries()){
          for(const o of [...visible.slice(i+1),...([t.save,t.attribution,t.nav].filter(Boolean) as DOMRect[]).map(r=>({x:r.x,y:r.y,w:r.width,h:r.height,label:'reserved'}))]){
            if(Math.min(b.x+b.w,o.x+o.w)>Math.max(b.x,o.x)+.51&&Math.min(b.y+b.h,o.y+o.h)>Math.max(b.y,o.y)+.51)conflicts.push([b.label,o.label]);
          }
        }
        const key=s.join('x'),signature=JSON.stringify([direct,phys,boxes.map(b=>[b.x,b.y,b.width,b.height])]);
        const restored=!seen.has(key)||seen.get(key)===signature;
        seen.set(key,signature);
        const valid=stable&&aligned&&card&&min&&restored&&!small.length&&!conflicts.length&&!t.railMiss;
        save('share',{j,s,direct,phys,stable,aligned,card,min,restored,small,conflicts,valid,a,t});
        if(!valid||j<6||j===8)await shot('share-'+j);
        expect.soft(valid,key+' 五组及卡面').toBe(true);
      }

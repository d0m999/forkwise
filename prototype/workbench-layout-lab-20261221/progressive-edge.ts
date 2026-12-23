      // 先按实际可见按钮找断点，再在断点两侧往返，独立检查九点命中和回焦。
      const priority=[0,4,5,1,2,3,6,7,8,9,10];
      const scan=async(w:number)=>{
        await page.setViewportSize({width:w,height:481});
        await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))));
        return items.evaluateAll(btn=>btn.filter(b=>b.checkVisibility({visibilityProperty:true,opacityProperty:true})&&b.getBoundingClientRect().width>0).length);
      };
      const edges:number[]=[],coarse:number[][]=[];
      let last=0;
      for(let w=800;w<=1280;w+=16){
        const n=await scan(w);coarse.push([w,n]);
        if(last&&last!==n){
          expect.soft(n,w+' 宽度增加').toBeGreaterThan(last);
          let a=w-16,b=w;
          while(b-a>1){const m=(a+b)>>1;if(await scan(m)===last)a=m;else b=m}
          edges.push(b);
        }
        last=n;
      }
      save('breakpoints',{edges,coarse});
      expect.soft(coarse[0]![1]).toBe(3);expect.soft(last).toBe(11);
      expect.soft(edges.length).toBeGreaterThan(1);
      const points=[...new Set([800,...edges.flatMap(x=>[x-1,x,x+1]),1280])].sort((a,b)=>a-b);
      const seen=new Map<number,string>();
      for(const dir of [1,-1]){
        let prev=dir===1?0:11;
        for(const w of dir===1?points:[...points].reverse()){
          await size([w,481]);const first=await read();await settle();
          const current=await read(),v=await inspect(),g=v.groups[0]!,buttons=g.buttons;
          const indices=buttons.flatMap((b,i)=>ready(b)?[i]:[]),n=indices.length;
          const stable=same(first,current)&&first.writes===current.writes;
          const visible=current.title&&current.inside&&!current.blocked.length&&current.entries.length===4&&current.entries.every(e=>e.ok);
          const fold=ready(v.more);
          const quick=v.groups[1]!,placement=Math.abs(g.box!.x+g.box!.width/2-current.canvas[0]!/2)<=1&&Math.abs(quick.box!.x-g.box!.x)<=1&&quick.box!.bottom<=g.box!.top;
          const direct=v.groups.map(g=>g.buttons.filter(ready).length);
          const signature=JSON.stringify([indices,fold,g.box!.x,g.box!.width,quick.box!.x,direct]);
          const restored=dir>0||signature===seen.get(w);
          const full=buttons.every((b,i)=>indices.includes(i)||(!b.w&&!b.h));
          const valid=stable&&visible&&placement&&restored&&full&&direct.every(n=>n>0)&&ready(v.groups[2]!.buttons[0])&&
            fold===(n<11)&&n>=3&&n!==10&&(n-prev)*dir>=0&&JSON.stringify(indices)===JSON.stringify(priority.slice(0,n).sort((a,b)=>a-b));
          save('edge',{dir,w,n,valid,stable,visible,placement,restored,full,indices,fold,direct,canvas:current.canvas,prev,detail:valid?null:v});
          if(!valid||edges.includes(w)&&dir>0)await shot('edge-'+dir+'-'+w);
          expect.soft(valid,'断点 '+w+' '+dir).toBe(true);
          if(dir>0)seen.set(w,signature);
          prev=n;
        }
      }
      for(const w of edges){
        await size([w-1,481]);await settle();
        const t=await inspect();if(!ready(t.more)){expect.soft(false,'断点前没有更多 '+w).toBe(true);continue}
        await tap(t.more);const active=await inspect();
        const key=active.groups[0]!.buttons.findIndex(b=>b.focus);
        await size([w,481]);await settle();const a=await inspect();
        await size([w-1,481]);await settle();const b=await inspect();
        const focused=(v:typeof a)=>[...v.groups[0]!.buttons,v.more].find(t=>t?.focus&&ready(t))?.label;
        const ok=key>=0&&!a.more?.open&&!b.more?.open&&!!focused(a)&&!!focused(b);
        save('focusEdge',{w,key,bigger:focused(a),smaller:focused(b),ok});
        expect.soft(ok,'断点焦点 '+w).toBe(true);
      }

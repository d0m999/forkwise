      await page.evaluate(()=>{
        const raw:unknown[]=[];(window as any).rawLog=raw;
        window.addEventListener('click',e=>raw.push({trusted:e.isTrusted,id:e.pointerId,kind:e.pointerType,blocked:e.defaultPrevented,target:(e.target as Element).closest('button')?.getAttribute('aria-label')??null}),true);
        const log:unknown[]=[];(window as any).pressLog=log;
        for(const n of ['pointerdown','pointerup','pointercancel','click'])document.addEventListener(n,ev=>{
          const e=ev as PointerEvent;
          log.push({type:e.type,id:e.pointerId,kind:e.pointerType,x:e.clientX,y:e.clientY,trusted:e.isTrusted,
            target:(e.target as Element).closest('button')?.getAttribute('aria-label')??null});
        },true);
      });
      type EventSample={type:string;id:number;kind:string;x:number;y:number;trusted:boolean;target:string|null};
      const drain=()=>page.evaluate(()=>(window as any).pressLog.splice(0) as EventSample[]);
      for(const [j,w] of [800,808,880,928,800].entries()){
        await size(small);await settle();const base=await read();
        const card=await tool(4),x=card.x+card.w/2,y=card.y+card.h/2;
        expect(ready(card)).toBe(true);expect((await tool(0)).pressed).toBe('true');
        await drain();await page.evaluate(()=>{(window as any).rawLog.length=0});
        if(touch)await remote.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
        else{await page.mouse.move(x,y);await page.mouse.down()}
        if(w!==800)await size([w,481]);
        const under=await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('button')?.getAttribute('aria-label'),{x,y});
        if(j===2)await shot('before-release');
        if(touch)await remote.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        else await page.mouse.up();
        await settle();const events=await drain(),v=await inspect(),b=await read();
        const raw=await page.evaluate(()=>(window as any).rawLog.splice(0) as {id:number;trusted:boolean;kind:string;blocked:boolean;target:string|null}[]);
        const clicks=events.filter(e=>e.type==='click'&&e.target);
        const active=v.groups[0]!.buttons.filter(b=>b.pressed==='true').map(b=>b.label);
        const stayed=under==='卡片';
        const down=events.filter(e=>e.type==='pointerdown'),end=events.filter(e=>['pointerup','pointercancel'].includes(e.type));
        const trusted=events.every(e=>e.trusted)&&down.length===1&&end.length===1&&end[0]?.id===down[0]?.id&&
          down[0]?.target==='卡片'&&down[0]?.kind===(touch?'touch':'mouse')&&Math.hypot(end[0]!.x-x,end[0]!.y-y)<=1;
        const native=raw.length===1&&raw[0]!.trusted&&raw[0]!.id===down[0]?.id&&
          (stayed?raw[0]!.target==='卡片'&&!raw[0]!.blocked:touch?raw[0]!.target==='移动'&&raw[0]!.blocked:!raw[0]!.target);
        const ok=native&&trusted&&under===(j===2||j===3?'移动':'卡片')&&b.current===base.current&&
          JSON.stringify(active)===JSON.stringify(stayed?['对齐吸附','卡片']:['选择','对齐吸附'])&&
          clicks.length===(stayed?1:0)&&clicks.every(e=>e.target==='卡片')&&!writes.length;
        save('press',{j,w,x,y,under,events,raw,active,ok,stayed,trusted,writes});
        if(!ok||j===2)await shot('released-'+j);
        expect.soft(ok,'按下卡片后释放 '+j).toBe(true);
        if(!active.includes('选择'))await tap(await tool(0));
      }

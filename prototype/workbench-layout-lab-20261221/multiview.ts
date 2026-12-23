      const initial=await workspace.state();
      const ids=new Map(initial.cards.map(c=>[c.title,c.item.id]));
      const read=()=>page.evaluate(()=>{
        const canvas=document.querySelector('.canvas')!.getBoundingClientRect();
        const matrix=new DOMMatrix(getComputedStyle(document.querySelector('.canvas .react-flow__viewport')!).transform);
        const flow={x:matrix.e,y:matrix.f,zoom:matrix.a};
        const actual=(window as any).__viewportLab.getViewport() as typeof flow;
        const hit=(e:Element)=>{
          const r=e.getBoundingClientRect();
          return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        };
        const nodes=[...document.querySelectorAll<HTMLElement>('.react-flow__node')];
        const n=nodes.find(e=>e.matches('.selected'))!;
        const b=n.querySelector('.thought-card')!.getBoundingClientRect();
        const title=n.querySelector('.title-button,textarea.card-title')!;
        const entries=[...document.querySelectorAll<HTMLElement>('.connector-entry[data-direct-entry=true]')]
          .filter(e=>e.dataset.connectorItem===n.dataset.id)
          .map(e=>({side:e.dataset.connectorSide,ok:hit(e),box:e.getBoundingClientRect().toJSON()}));
        const blocked=[...document.querySelectorAll('.project-nav,.canvas-quick-tools,.canvas-tool-dock,.card-actions,.agent-chat,.chat-divider,.canvas-zoom-tools,.chat-context-tools,.save-state')]
          .filter(e=>e.checkVisibility({visibilityProperty:true,opacityProperty:true}))
          .filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&r.left<b.right&&r.right>b.left&&r.top<b.bottom&&r.bottom>b.top})
          .map(e=>e.className);
        const inside=b.left>=canvas.left&&b.right<=Math.min(innerWidth,canvas.right)&&b.top>=canvas.top&&b.bottom<=Math.min(innerHeight,canvas.bottom);
        return {screen:[innerWidth,innerHeight],canvas:[canvas.width,canvas.height],flow,actual,blocked,inside,entries,
          current:n.dataset.id,selected:nodes.filter(e=>e.matches('.selected')).length,title:hit(title),card:b.toJSON(),
          all:nodes.map(e=>({id:e.dataset.id,x:e.getBoundingClientRect().x,y:e.getBoundingClientRect().y})),
          pinned:!!document.querySelector('.nav-heading [aria-pressed=true]'),chat:document.querySelector('.agent-chat')!.getBoundingClientRect().width,
          writes:window.layoutStats.writes,decision:(window as any).multiLog?.at(-1)};
      });
      type Frame=Awaited<ReturnType<typeof read>>;
      type Size=[number,number];
      const wide:Size=[1440,900],mid:Size=[1073,683],small:Size=[800,481];
      const size=async([width,height]:Size)=>{await page.setViewportSize({width,height});await settle();};
      const same=(a:Frame,b:Frame)=>a.current===b.current&&a.actual.zoom===b.actual.zoom&&
        Math.abs(a.actual.x-b.actual.x)<.01&&Math.abs(a.actual.y-b.actual.y)<.01&&
        a.all.every(v=>b.all.some(w=>v.id===w.id&&Math.hypot(v.x-w.x,v.y-w.y)<.05));
      let owner=beta;
      const sample=async(key:string,expected?:Frame,photo=false,impossible=false)=>{
        await settle();const a=await read();await settle();const b=await read();
        const stable=same(a,b)&&a.writes===b.writes;
        const restored=expected?same(expected,b):null;
        const hits=b.title&&b.entries.length===4&&b.entries.every(e=>e.ok)&&new Set(b.entries.map(e=>e.side)).size===4;
        const visible=b.inside&&!b.blocked.length&&hits;
        save('frame',{key,owner,stable,restored,visible,impossible,first:a.actual,priorWrites:a.writes,...b});
        if(photo||!stable||restored===false||!visible)await shot(key);
        expect.soft(b.current,key+' id').toBe(ids.get(owner));
        expect.soft(b.selected,key).toBe(1);
        expect.soft(b.pinned&&b.chat>0,key).toBeTruthy();
        expect.soft(stable,key+' stable').toBeTruthy();
        expect.soft(restored,key+' restore').not.toBe(false);
        if(!impossible)expect.soft(visible,key+' current').toBeTruthy();
        return b;
      };
      const route=async(key:string,path:Size[])=>{
        const seen=new Map<string,Frame>();
        const baseline=await read();
        for(const [i,s] of path.entries()){
          await size(s);
          const k=s.join('x');
          const v=await sample(key+'-'+i,seen.get(k),i===0||i===1||i===path.length-1);
          expect.soft(v.actual.zoom,key+' zoom').toBe(baseline.actual.zoom);
          if(!seen.has(k))seen.set(k,v);
        }
      };
      const start=async(which:string,s:Size)=>{
        await size(wide);await activate(node(which).locator('.title-button'));await settle();
        owner=which;await size(s);await settle();
        if(s===small){
          await activate(page.locator('.card-actions').getByRole('button',{name:'编辑标题',exact:true}));
          await expect(title).toBeFocused();await settle();await page.keyboard.press('Escape');await settle();
          await expect(node(which).locator('.title-button')).toBeVisible();return;
        }
        // 通过空白点取消选择再重新选中，确保从当前窗口建立新的操作对象。
        const spot=await page.evaluate(()=>{
          for(let x=12;x<document.querySelector('.canvas')!.clientWidth-3;x+=8)
            for(let y=70;y<innerHeight-5;y+=8)if(document.elementFromPoint(x,y)?.matches('.react-flow__pane'))return {x,y};
          throw Error('无空白点');
        });
        await point(spot.x,spot.y);await settle();
        await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
        await activate(node(which).locator('.title-button'));await settle();
      };
      await route('wide',[wide,mid,small,mid,wide,mid,small,mid,wide]);
      await start(alpha,mid);
      await route('middle',[mid,small,wide,small,mid,wide,small,wide,mid]);
      await start(beta,small);
      await route('narrow',[small,mid,wide,mid,small,wide,mid,wide,small]);
      await start(alpha,[1281,801]);
      const edges:Size[]=[[1281,801],[1280,801],[1280,800],[1281,800],[833,520],[832,520],[831,519],[800,480],[953,597],[1517,973]];
      await route('edge',[...edges,...edges.slice(0,-1).reverse()]);
      await start(beta,wide);
      const first=await sample('fast-start');
      for(const [i,[width,height]] of [...edges,...edges.slice().reverse(),wide].entries()){
        await page.setViewportSize({width,height});
        await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
        save('fast',{i,...await read()});
      }
      await sample('fast-back',first,true);
      const cdp=await page.context().newCDPSession(page);
      for(const delta of [-120,120]){
        const b=(await page.locator('.chat-divider').boundingBox())!;
        const x=b.x+b.width/2,y=b.y+b.height*.42;
        const send=(type:'touchStart'|'touchMove'|'touchEnd',dx=0)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:x+dx,y,id:1}]});
        if(touch)await send('touchStart');else{await page.mouse.move(x,y);await page.mouse.down()}
        for(let i=1;i<=8;i++){
          if(touch)await send('touchMove',delta*i/8);else await page.mouse.move(x+delta*i/8,y);
          await settle();save('rail',{delta,i,...await read()});
        }
        if(touch)await send('touchEnd');else await page.mouse.up();
        await settle();const now=await sample('split-'+delta,delta>0?first:undefined,true);
        expect.soft(now.canvas[0]).toBe(delta>0?1040:920);
      }
      await size(mid);await settle();
      const old=await read();
      await activate(page.locator('.react-flow__controls-zoomout'));await page.waitForTimeout(400);
      const zoomed=await sample('zoomed',undefined,true);
      expect.soft(zoomed.actual.zoom).toBeLessThan(old.actual.zoom);
      await route('zoom',[mid,wide,small,wide,mid]);
      await size(wide);await sample('zoom-wide');
      await activate(page.locator('.react-flow__controls-zoomin'));await page.waitForTimeout(400);
      await activate(page.locator('.react-flow__controls-zoomin'));await page.waitForTimeout(400);
      const enlarged=await sample('large',undefined,true);
      expect.soft(enlarged.actual.zoom).toBeGreaterThan(1);
      await route('enlarged',[wide,[1137,695],wide]);
      await activate(page.locator('.react-flow__controls-zoomin'));await page.waitForTimeout(400);
      const huge=await sample('huge',undefined,true);
      await size(small);const limit=await sample('limit',undefined,true,true);
      expect.soft(limit.card.width).toBeGreaterThan(limit.canvas[0]!);
      expect.soft(limit.actual.zoom).toBe(huge.actual.zoom);
      // 物理放不下整卡时单列，不能把卡片移出画布视作降级成功。
      expect.soft(limit.title,'oversize title hit').toBeTruthy();
      expect.soft(limit.inside,'oversize is partial').toBeFalsy();
      save('oversize',{hit:limit.title,inside:limit.inside,decision:limit.decision});
      await size(wide);await sample('recovery',huge,true);
      const end=await workspace.state();save('db',{initial,end,errors});
      expect(end).toEqual(initial);expect(errors).toEqual([]);

      const counts=[11,5,6,2,3];
      const selectors=['.canvas-tool-dock','.canvas-quick-tools','.card-actions','.chat-context-tools','.canvas-zoom-tools'];
      const inspect=()=>page.evaluate(selectors=>{
        const canvas=document.querySelector('.canvas')!.getBoundingClientRect();
        const button=(b:HTMLButtonElement)=>{
          const p=b.getBoundingClientRect();
          const points=[4,p.width/2,p.width-4].flatMap(x=>[4,p.height/2,p.height-4].map(y=>document.elementFromPoint(p.left+x,p.top+y)));
          const hits=points.filter(e=>b.contains(e)).length;
          const blockers=[...new Set(points.filter(e=>!b.contains(e)).map(e=>e?.closest('.project-nav,.chat-divider,.canvas-quick-tools,.canvas-tool-dock,.card-actions,.chat-context-tools,.canvas-zoom-tools,.agent-chat')?.className||e?.getAttribute('class')||e?.tagName||'outside'))];
          let l=Math.max(0,canvas.left),r=Math.min(canvas.right,innerWidth),t=Math.max(0,canvas.top),d=Math.min(innerHeight,canvas.bottom);
          for(let a=b.parentElement;a;a=a.parentElement){
            const css=getComputedStyle(a),c=a.getBoundingClientRect();
            if(css.overflowX!=='visible'){l=Math.max(l,c.left+a.clientLeft);r=Math.min(r,c.left+a.clientLeft+a.clientWidth)}
            if(css.overflowY!=='visible'){t=Math.max(t,c.top+a.clientTop);d=Math.min(d,c.top+a.clientTop+a.clientHeight)}
          }
          const full=p.width>0&&p.height>0&&p.left>=l-.51&&p.right<=r+.51&&p.top>=t-.51&&p.bottom<=d+.51&&b.checkVisibility({visibilityProperty:true,opacityProperty:true});
          const walk=document.createTreeWalker(b,NodeFilter.SHOW_TEXT),range=new Range();
          let leak=false;
          for(let n=walk.nextNode();n;n=walk.nextNode()){
            if(!n.textContent?.trim()||n.parentElement?.closest('.canvas-tool-hint,svg,.sr-only'))continue;
            range.selectNodeContents(n);
            if([...range.getClientRects()].some(v=>v.width>2&&v.height>2&&(v.x<p.x-1||v.y<p.y-1||v.right>p.right+1||v.bottom>p.bottom+1)))leak=true;
          }
          return {label:b.getAttribute('aria-label')||b.innerText,disabled:b.disabled,pressed:b.getAttribute('aria-pressed'),
            hits,blockers,leak,full,ok:full&&hits===9&&!leak,focus:document.activeElement===b,ring:b.matches(':focus-visible'),
            x:p.x,y:p.y,w:p.width,h:p.height,font:getComputedStyle(b).fontSize};
        };
        const groups=selectors.map((sel,i)=>{
          const el=document.querySelector<HTMLElement>(sel),b=el?.getBoundingClientRect();
          const buttons=[...el?.querySelectorAll<HTMLButtonElement>(i?'button':'button.canvas-tool-button')??[]].filter(t=>!t.closest('[role=menu]')).map(button);
          const cue=!!el&&getComputedStyle(el).backgroundImage.includes('data:image/svg+xml')&&!getComputedStyle(el).backgroundSize.startsWith('0px');
          return {sel,buttons,cue,box:b?.toJSON(),scroll:el?.scrollLeft??0,max:el?el.scrollWidth-el.clientWidth:0};
        });
        const nav=document.querySelector('.project-nav')!,n=nav.getBoundingClientRect();
        const heading=nav.querySelector<HTMLButtonElement>('.nav-heading [aria-pressed=true]');
        const rail=document.querySelector('.chat-divider')?.getBoundingClientRect();
        const railMiss=rail?.width?[.25,.5,.75].filter(f=>!document.elementFromPoint(rail.x+rail.width/2,rail.y+rail.height*f)?.closest('.chat-divider')).length:0;
        const list=nav.querySelector<HTMLElement>('.project-nav-list');
        const projectRows=[...nav.querySelectorAll<HTMLButtonElement>('button[data-project-id]')].map(button);
        const projects={full:projectRows.filter(b=>b.ok).length,partial:projectRows.filter(b=>b.hits>0&&!b.full).length,total:projectRows.length,
          scroll:list?list.scrollHeight-list.clientHeight:null};
        const save=document.querySelector('.save-state')?.getBoundingClientRect();
        const attribution=document.querySelector('.react-flow__attribution')?.getBoundingClientRect();
        return {groups,projects,modal:nav.matches('[aria-modal=true]')&&!!document.querySelector('.canvas')!.closest('[inert]'),
          nav:n.toJSON(),heading:heading&&button(heading),railMiss,save,attribution};
      },selectors);
      const inventory=(v:Awaited<ReturnType<typeof inspect>>)=>v.groups.map(g=>g.buttons.map(b=>[b.label,b.disabled,b.pressed]));
      const original=await inspect();
      expect.soft(original.groups.map(g=>g.buttons.length),'工具总数').toEqual(counts);
      save('inventory',inventory(original));
      const audit=async(key:string)=>{
        await settle();const first=await read();await settle();
        const current=await read(),tools=await inspect(),groups=tools.groups;
        const stable=same(first,current)&&first.writes===current.writes;
        const sameTools=JSON.stringify(inventory(tools))===JSON.stringify(inventory(original));
        const hits=current.entries.filter(e=>e.ok).map(e=>e.side);
        const visible=current.inside&&!current.blocked.length&&current.title&&current.entries.length===4&&new Set(hits).size===4;
        const direct=groups.map(g=>g.buttons.filter(b=>b.ok).length);
        const access=groups.map(g=>g.buttons.some(b=>b.ok&&!b.disabled));
        save('audit',{key,stable,sameTools,visible,direct,access,current,tools});
        await shot(key);
        expect.soft(stable,key+' stable').toBe(true);
        expect.soft(current.current,key).toBe(ids.get(beta));expect.soft(current.selected,key).toBe(1);
        expect.soft(tools.modal,key+' modal').toBe(current.screen[0]!<=520);
        if(!tools.modal){
          const dock=groups[0]!.box!,quick=groups[1]!.box!;
          const center=dock.x+dock.width/2-current.canvas[0]!/2;
          const left=quick.x-dock.x;
          save('placement',{key,center,left,gap:dock.y-quick.bottom,projects:tools.projects});
          expect.soft(Math.abs(center),key+' center').toBeLessThanOrEqual(1);
          expect.soft(Math.abs(left),key+' aligned').toBeLessThanOrEqual(1);
          expect.soft(quick.bottom<=dock.y,key+' order').toBeTruthy();
          expect.soft(tools.projects.full,key+' nav row').toBeGreaterThan(0);
          expect.soft(visible,key+' visible').toBeTruthy();
          expect.soft(current.pinned&&!!tools.heading?.ok,key+' navigation').toBeTruthy();
          expect.soft(tools.railMiss,key+' rail').toBe(0);
          expect.soft(sameTools,key+' tools').toBeTruthy();
          expect.soft(access,key+' entry').toEqual([true,true,true,true,true]);
          expect.soft(groups[2]?.buttons[0]?.ok,key+' edit').toBeTruthy();
        }
        return {current,tools};
      };

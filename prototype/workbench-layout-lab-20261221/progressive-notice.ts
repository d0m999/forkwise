      const measure=()=>page.evaluate(()=>{
        const canvas=document.querySelector('.canvas')!.getBoundingClientRect();
        const right=Math.min(canvas.right,document.querySelector('.chat-divider')?.getBoundingClientRect().left||canvas.right);
        const visible=(e:Element)=>e.checkVisibility({opacityProperty:true,visibilityProperty:true})&&!!e.getBoundingClientRect().width;
        const get=(s:string)=>[...document.querySelectorAll<HTMLElement>(s)].filter(visible);
        const boxes=get('.canvas-tool-feedback:has(>span:only-child:not([role=alert])),.canvas-tool-hint,.canvas-placement-feedback');
        const obstacles=get('.react-flow__node.selected .thought-card,.topbar,.project-nav,.chat-divider,.board-resizer,.canvas-tool-dock,.canvas-quick-tools,.canvas-zoom-tools,.canvas-tool-lock,.creation-tools,.card-actions,.chat-context-tools,.save-state,.react-flow__attribution,.connector-entry[data-direct-entry=true],.canvas-preset-menu[aria-hidden=false],.canvas-zoom-tools>button,.canvas-tool-dock button.canvas-tool-button');
        const layers=boxes.map(el=>{
          const r=el.getBoundingClientRect();
          const over=[...obstacles,...boxes].filter(e=>e!==el).filter(e=>{
            const p=e.getBoundingClientRect();
            return p.width&&p.height&&Math.min(p.right,r.right)>Math.max(p.left,r.left)&&Math.min(p.bottom,r.bottom)>Math.max(p.top,r.top);
          }).map(e=>e.className);
          const range=new Range();range.selectNodeContents(el);
          const lines=[...range.getClientRects()].filter(b=>b.width&&b.height);
          const text=el.textContent?.trim(),font=parseFloat(getComputedStyle(el).fontSize);
          const inside=r.x>=canvas.left&&r.y>=canvas.top&&r.right<=right&&r.bottom<=canvas.bottom;
          const leak=el.scrollHeight>el.clientHeight+1||el.scrollWidth>el.clientWidth+1||!lines.length||
            lines.some(b=>b.left<r.left-1||b.right>r.right+1||b.top<r.top-1||b.bottom>r.bottom+1);
          return {text,tip:el.matches('.canvas-tool-hint'),box:r.toJSON(),font,inside,over,leak,mode:el.dataset.labPlacement};
        });
        return {right,canvas:canvas.toJSON(),layers,writes:window.layoutStats.writes};
      });
      const check=async(key:string,expected:string,tooltip:boolean)=>{
        await page.waitForTimeout(420);
        const a=await measure();await settle();const b=await measure();
        const presence=b.layers.some(l=>!l.tip&&l.text===expected)&&(!tooltip||b.layers.some(l=>l.tip&&l.text?.includes('新建卡片')));
        const stable=JSON.stringify(a)===JSON.stringify(b);
        const ok=presence&&stable&&b.layers.every(l=>l.inside&&!l.over.length&&!l.leak);
        save('notice',{key,expected,tooltip,presence,stable,ok,...b});await shot(key);
        expect.soft(ok,key).toBeTruthy();
      };
      const prefs:unknown[]=[];
      page.on('response',r=>{if(r.url().endsWith('/api/workspace/appearance')&&r.request().method()==='PUT')
        prefs.push({ok:r.ok(),body:r.request().postDataJSON()})});
      for(const s of sizes){
        await size(s);await settle();
        const base=await read(),w=s[0];
        const b=await tool(4);await tap(b);
        await check('place-'+w,'点击画布放置卡片',!touch);
        expect.soft(same(base,await read()),'视野').toBe(true);
        if(w===800){
          await page.keyboard.press('q');await settle();
          await check('lock-'+w,'点击画布放置卡片',!touch);
          await page.keyboard.press('q');await settle();
          await expect(page.locator('.canvas-tool-lock')).toHaveCount(0);
        }
        await tap(await tool(0));await settle();
        expect.soft((await tool(0)).pressed).toBe('true');
      }

      save('preferences',prefs);
      expect(prefs).toEqual([{ok:true,body:{toolLock:true}},{ok:true,body:{toolLock:false}}]);

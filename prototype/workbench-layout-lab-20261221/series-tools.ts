          const sizes=[[800,481],[800,480],[801,481],[816,500],[832,520],[833,521],[900,600],[1024,720],[1280,800],[1440,900],[800,481]] as const;
          for(const [i,[width,height]] of sizes.entries()){
            await resize(width,height);await settle();await settle();
            const v=await inspect();
            const extra=await page.evaluate(()=>{
              const box=(s:string)=>document.querySelector(s)!.getBoundingClientRect();
              const c=box('.canvas'),m=box('.canvas-tool-dock'),q=box('.canvas-quick-tools'),z=box('.canvas-zoom-tools');
              const sep=box('.canvas-quick-tools [role=separator]');
              const keys=[...document.querySelectorAll('.canvas-quick-tools button')].map(b=>b.getBoundingClientRect());
              const hits=(sel:string)=>[...document.querySelectorAll(sel)].map(el=>{
                const r=el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
              });
              const blockers=[...document.querySelectorAll('.title-button,.connector-entry[data-direct-entry]')].map(el=>{
                const r=el.getBoundingClientRect(), hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
                return el.contains(hit)?null:{key:el.getAttribute('data-connector-side')||'title',hit:hit?.closest('.project-nav,.chat-context-tools,.card-actions,.canvas-quick-tools,.canvas-tool-dock')?.className||hit?.getAttribute('class')||'outside'};
              });
              return {blockers,zoomClear:m.left>=z.right||m.bottom<=z.top||m.right<=z.left||m.top>=z.bottom,
                zoom:z.toJSON(),separator:sep.width>0&&sep.height>0&&sep.left>=keys[1]!.right&&sep.right<=keys[2]!.left,
                center:m.left+m.width/2-c.left-c.width/2,left:q.left-m.left,gap:m.top-q.bottom,
                zoomLeft:z.left-c.left,zoomBottom:c.bottom-z.bottom,bottom:c.bottom-m.bottom,zoomGap:m.left-z.right,
                zoomHits:hits('.canvas-zoom-tools button'),titleHits:hits('.title-button,.connector-entry[data-direct-entry]')};
            });
            const [dock,quick,card,chat]=v.panes;
            const tests={
              center:Math.abs(extra.center)<=.51,left:Math.abs(extra.left)<=.51,
              near:extra.gap>=0&&extra.gap<=12&&extra.bottom>=0&&extra.bottom<=24,
              zoomClear:extra.zoomClear,zoom:extra.zoomLeft>=0&&extra.zoomLeft<=24&&extra.zoomBottom>=0&&extra.zoomBottom<=24&&extra.zoomGap>=0&&extra.zoomHits.length===3&&extra.zoomHits.every(Boolean),
              order:extra.separator&&JSON.stringify(quick!.buttons.map(b=>b.label))===JSON.stringify(en?['Undo','Redo','Delete','Duplicate','More actions']:['撤销','重做','删除','创建副本','更多操作']),
              quick:quick!.buttons.every(b=>b.hits===9&&b.full)&&quick!.max===0,
              chat:chat!.buttons.length===2&&chat!.buttons.every(b=>b.hits===9&&b.full),
              first:card!.buttons[0]!.hits===9&&dock!.buttons[0]!.hits===9,
              title:extra.titleHits.length===5&&extra.titleHits.every(Boolean),
              nav:v.pinned&&v.railMiss===0&&v.issues.length===0,selection:v.selected.join()===start.selected.join(),
              auto:width===1440?dock!.max===0:width<=832?dock!.max>0:true
            };
            const bad=Object.keys(tests).filter(k=>!tests[k as keyof typeof tests]);
            save('tools',{i,width,height,lines,v,extra,tests,bad});
            if([0,4,5,7,9,10].includes(i))await shot('tools-'+lines+'-'+i);
            expect.soft(bad,lines+' lines '+width+'x'+height).toEqual([]);
          }
          expect(db()).toEqual(prior);
          expect([await stored(),await widthPref(),puts.length]).toEqual(prefs);

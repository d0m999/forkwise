          for(const [w,h] of [[800,480],[800,482],[801,481],[816,500],[832,520],[832,480],[800,520],[800,481]] as const){
            await resize(w,h);await page.waitForTimeout(240);
            const r=await take('edge-'+w+'-'+h,true);
            const extra=await page.evaluate(()=>{
              const title=document.querySelector('.thought-card .title-button')!;
              const range=new Range();range.selectNodeContents(title);
              const blocked=[...range.getClientRects()].filter(t=>t.width&&t.height).flatMap(t=>[t.left+1,t.x+t.width/2,t.right-1]
                .flatMap(x=>[t.top+1,t.y+t.height/2,t.bottom-1].filter(y=>!title.contains(document.elementFromPoint(x,y)))));
              const portals=[...document.querySelectorAll<HTMLElement>('.connector-entry[data-direct-entry]')].map(b=>{
                const p=b.getBoundingClientRect();
                return {side:b.dataset.connectorSide,ok:b.contains(document.elementFromPoint(p.x+p.width/2,p.y+p.height/2))};
              });
              return {blocked,portals,compact:document.querySelector('.workspace')!.hasAttribute('data-lab-coordinated')};
            });
            save('boundary',{w,h,lines,extra});
            expect.soft(r.canvas).toEqual([w-400,h]);
            expect.soft(extra.portals.filter(e=>e.ok)).toHaveLength(4);
            expect.soft(extra.blocked).toEqual([]);
            expect.soft(r.panes.flatMap(g=>g.buttons.filter(b=>b.partial||b.full&&b.hits!==9).map(b=>b.label)),w+'x'+h+' cropped').toEqual([]);
            expect.soft(r.panes[3]!.buttons.filter(b=>b.full&&b.hits===9)).toHaveLength(2);
            expect.soft(r.external).toBe(0);
          }
          expect(db()).toEqual(prior);
          expect([await stored(),await widthPref(),puts.length]).toEqual(prefs);

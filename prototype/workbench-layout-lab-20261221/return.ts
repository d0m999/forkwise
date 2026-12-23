          const origin=start.flow;
          const sizes=[[800,480],[800,482],[801,481],[816,500],[832,520],[832,480],[800,520],[800,481],[1440,900],[800,481],[1440,900],[800,481]] as const;
          for(const [i,[w,h]] of sizes.entries()){
            await resize(w,h);await settle();await settle();
            const now=await inspect();
            const sample=await page.evaluate(()=>{
              const t=document.querySelector('.title-button')!;
              const r=t.getBoundingClientRect();
              const hits=[...document.querySelectorAll('.connector-entry[data-direct-entry],.title-button')].map(el=>{
                const p=el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(p.x+p.width/2,p.y+p.height/2));
              });
              return {hits,rect:r.toJSON(),decisions:(window as any).jointLog.slice(-2)};
            });
            save('return',{i,w,h,lines,origin,flow:now.flow,selected:now.selected,issues:now.issues,...sample});
            expect.soft(now.selected).toEqual(start.selected);expect.soft(now.flow.zoom).toBe(origin.zoom);
            expect.soft(sample.hits,'title and four entries').toEqual(Array(5).fill(true));
            expect.soft(now.issues).toEqual([]);expect.soft(now.railMiss).toBe(0);
            if(w===800&&h===481){
              await shot('return-'+lines+'-'+i);
              expect.soft(now.flow,'round trip '+i).toEqual(origin);
              await settle();expect.soft((await inspect()).flow).toEqual(now.flow);
            }
          }
          expect(db()).toEqual(prior);
          expect([await stored(),await widthPref(),puts.length]).toEqual(prefs);

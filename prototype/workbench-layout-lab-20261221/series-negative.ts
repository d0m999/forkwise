          await resize(832,520);await settle();await settle();
          const initial=await inspect();
          const target=await page.evaluate(()=>{
            for(let x=14;x<400;x+=10)for(let y=310;y<=355;y+=10)
              if(document.elementFromPoint(x,y)?.matches('.react-flow__pane'))return {x,y};
            throw Error('no blank point');
          });
          if(lines===2){
            await page.mouse.move(target.x,target.y);await page.mouse.down({button:'middle'});
            await page.mouse.move(target.x-10,target.y,{steps:5});await page.mouse.up({button:'middle'});
          }else{
            await activate(page.locator('.canvas-zoom-tools button').nth(1));
          }
          await page.waitForTimeout(400);await settle();
          const moved=await inspect();
          await resize(800,481);await settle();await settle();
          const back=await take('intent',true);
          save('intent',{lines,start:start.flow,initial:initial.flow,moved:moved.flow,back:back.flow});
          if(lines===2){
            expect.soft(moved.flow.x).toBeCloseTo(initial.flow.x-10,1);
            expect.soft(back.flow.x).toBeCloseTo(moved.flow.x,1);
          }else{
            expect.soft(moved.flow.zoom).toBeLessThan(initial.flow.zoom);
            expect.soft(back.flow.zoom).toBe(moved.flow.zoom);
          }
          expect(db()).toEqual(prior);
          expect([await stored(),await widthPref(),puts.length]).toEqual(prefs);

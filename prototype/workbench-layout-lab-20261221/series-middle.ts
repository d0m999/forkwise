          if(lines===2){
            for(const [width,height] of [[833,521],[900,600],[1024,720],[1280,800]] as const){
              await resize(width,height);await settle();await settle();
              const first=await inspect();
              for(const i of [0,2]){
                const group=first.panes[i]!;
                const enabled=group.buttons.flatMap((b,index)=>b.disabled?[]:[index]);
                const items=page.locator('.'+group.name).locator(i===0?'button.canvas-tool-button':'button');
                await items.nth(enabled[0]!).focus();
                for(const [k,index] of enabled.entries()){
                  if(k)await page.keyboard.press('Tab');
                  await page.waitForTimeout(170);await settle();
                  const v=await inspect(),g=v.panes[i]!,b=g.buttons[index]!;
                  save('middle',{width,height,i,index,k,b,left:g.scroll,max:g.max,flow:v.flow,origin:first.flow});
                  expect.soft([b.focus,b.hits,b.full],width+' '+group.name+' '+index).toEqual([true,9,true]);
                  expect.soft(v.flow).toEqual(first.flow);
                  if(k===enabled.length-1)await shot('middle-'+width+'-'+i);
                }
                await items.first().focus();await settle();await settle();
              }
            }
            await resize(800,481);await settle();await settle();
          }
          expect(db()).toEqual(prior);
          expect([await stored(),await widthPref(),puts.length]).toEqual(prefs);

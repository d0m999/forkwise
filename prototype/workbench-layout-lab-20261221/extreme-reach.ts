      const remote=await page.context().newCDPSession(page);
      const baseline=inventory(original);
      const writes:string[]=[];
      page.on('request',r=>{if(['POST','PUT','PATCH','DELETE'].includes(r.method()))writes.push(r.method()+' '+new URL(r.url()).pathname)});
      for(const sizeNow of [[900,360],[820,450],[641,719],[1280,420]] as Size[]){
        const key='reach-'+sizeNow[0];
        await size(sizeNow);
        const {current:base,tools}=await audit(key);
        for(const [i,group] of tools.groups.entries()){
          const n=counts[i]!, row=page.locator(group.sel);
          const items=row.locator(i?'button':'button.canvas-tool-button');
          const visited=new Set<number>(),moves:number[]=[];
          const check=async()=>{
            const v=await inspect(),g=v.groups[i]!;
            g.buttons.forEach((b,j)=>{if(b.ok)visited.add(j)});
            moves.push(g.scroll);
            expect.soft(JSON.stringify(inventory(v))===JSON.stringify(baseline),key+' inventory').toBeTruthy();
            expect.soft(same(base,await read()),key+' pan').toBeTruthy();
            return g;
          };
          let g=await check();
          for(const direction of [1,-1]){
            for(let j=0;j<n+2;j++){
              if(!g.box||g.max<2||(direction===1?g.scroll>=g.max-1:g.scroll<=1))break;
              const b=await row.boundingBox();if(!b)break;
              const step=direction*(direction>0?(touch?44:36):Math.min(130,g.scroll+10));
              const x=direction>0?b.x+b.width-14:b.x+12,y=b.y+b.height/2;
              if(touch){
                for(let k=0;k<=8;k++){
                  await remote.send('Input.dispatchTouchEvent',{type:k?'touchMove':'touchStart',touchPoints:[{x:x-(step+16*direction)*k/8,y,id:1}]});
                  await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>done())));
                }
                await page.waitForTimeout(100);
                await remote.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
              }else{await page.mouse.move(x,y);await page.mouse.wheel(step,0)}
              await page.waitForTimeout(240);
              const prev=g.scroll;g=await check();
              if((g.scroll-prev)*direction<=0)break;
            }
            if(direction>0&&g.max>1)await shot(key+'-end-'+i);
          }
          const missed=Array.from({length:n},(_,k)=>k).filter(k=>!visited.has(k));
          save('pointer',{key,i,n,moves,missed,scroll:g.scroll,max:g.max});
          expect.soft(missed,key+' wheel '+i).toEqual([]);
          expect.soft(g.scroll,key+' reverse '+i).toBe(0);
          if(g.buttons.length!==n)continue;
          const enabled=g.buttons.flatMap((b,j)=>b.disabled?[]:[j]);
          if(!enabled.length)continue;
          // 用首项建立焦点，后续全程使用浏览器默认 Tab 顺序，含逆向。
          await items.nth(enabled[0]!).focus();
          for(const [step,j] of [...enabled,...enabled.slice(0,-1).reverse()].entries()){
            if(step)await page.keyboard.press(step<enabled.length?'Tab':'Shift+Tab');
            await page.waitForTimeout(165);
            const current=await inspect(),target=current.groups[i]!.buttons[j];
            const ok=!!target?.ok&&target.focus&&(!step||target.ring);
            save('focus',{key,i,j,step,ok,target});
            if(!ok)expect.soft(ok,key+' keyboard '+i+'-'+j).toBeTruthy();
          }
          expect.soft(same(base,await read()),key+' tool scroll').toBeTruthy();
        }
        await shot(key+'-restored');
        expect.soft(await workspace.state()).toEqual(initial);
      }
      save('writes',writes);expect.soft(writes.filter(s=>s!=='POST /api/workspace/external-exports/claim')).toEqual([]);

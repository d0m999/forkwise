          const cdp=await page.context().newCDPSession(page);
          const visited=new Set<number>();
          let opened=false;
          try{
            for(const dir of [1,-1]){
              for(let i=0;i<=n+1;i++){
                const audit=await page.evaluate(auditPopup,'card' as const);
                const info=await popup.evaluate(el=>({
                  x:el.getBoundingClientRect().x,y:el.getBoundingClientRect().y,
                  width:el.clientWidth,height:el.clientHeight,
                  left:el.scrollLeft,max:el.scrollWidth-el.clientWidth,
                  step:parseFloat(getComputedStyle(el).getPropertyValue('--active-slot'))
                }));
                audit.buttons.forEach((b,k)=>{if(b.nine===9)visited.add(k)});
                save('menu-slide',{width,dir,i,info,audit});
                expect.soft([audit.anchor,audit.outside,audit.blockers]).toEqual([9,false,[]]);
                expect.soft(await flow()).toEqual(origin);
                if(dir===1&&Math.abs(info.left-info.max)<1){
                  await shot('slide-'+width);
                  if(audit.buttons[5]!.nine===9){
                    const chooser=page.waitForEvent('filechooser');
                    const bounds=(await items.nth(5).boundingBox())!;
                    const [fileDialog]=await Promise.all([chooser,point(bounds.x+bounds.width/2,bounds.y+bounds.height/2)]);
                    await fileDialog.setFiles([]);opened=true;await settle();
                  }
                  break;
                }
                if(dir<0&&info.left<=0)break;
                const x=info.x+(dir>0?info.width-21:21),y=info.y+info.height/2;
                if(touch){
                  for(let t=0;t<=12;t++){
                    await cdp.send('Input.dispatchTouchEvent',{type:t?'touchMove':'touchStart',touchPoints:[{x:x-dir*(info.step+16)*t/12,y,id:1}]});
                    await page.evaluate(()=>new Promise(requestAnimationFrame));
                  }
                  await page.waitForTimeout(140);
                  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
                }else{
                  await page.mouse.move(x,y);await page.mouse.wheel(dir*info.step,0);
                }
                await page.waitForTimeout(300);
              }
            }
            const restored=await popup.evaluate(el=>el.scrollLeft);
            save('menu-pointer',{width,visited:[...visited],opened,restored});
            expect.soft(visited.size).toBe(n);expect.soft(opened).toBe(true);expect.soft(restored).toBe(0);
          }finally{await cdp.detach()}

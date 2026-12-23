      const dock=page.locator('.canvas-tool-dock'), items=dock.locator('button.canvas-tool-button');
      const more=dock.locator('[data-frequent-more]');
      const sizes:Size[]=[[800,481],[521,481],[820,450],[900,360],[641,719],[1280,420]];
      const names=original.groups[0]!.buttons.map(b=>b.label);
      expect(names).toEqual(['选择','移动','对齐吸附','分区','卡片','连线','文字','形状','画笔','图片','添加视频链接']);
      const writes:string[]=[];
      page.on('request',r=>{const url=new URL(r.url());if(['POST','PUT','PATCH','DELETE'].includes(r.method())&&url.pathname!=='/api/workspace/external-exports/claim')writes.push(r.method()+' '+url.pathname)});
      type Hit=Awaited<ReturnType<typeof inspect>>['groups'][number]['buttons'][number];
      const ready=(b:Hit|null|undefined)=>!!b&&b.ok&&!b.effective&&(!touch||Math.min(b.w,b.h)>=43.99);
      const tap=async(b:Hit|null|undefined)=>{
        if(!b||!ready(b))throw Error('无法点击 '+JSON.stringify(b));
        await point(b.x+b.w/2,b.y+b.h/2);await settle();
      };
      const tool=async(i:number)=>(await inspect()).groups[0]!.buttons[i]!;
      const esc=async()=>{await page.keyboard.press('Escape');await settle()};
      const remote=await page.context().newCDPSession(page);
      const scroll=async(direction:number)=>{
        const b=(await dock.boundingBox())!, x=direction>0?b.x+b.width-14:b.x+12,y=b.y+b.height/2;
        const step=direction*(direction>0?(touch?44:36):Math.min(130,await dock.evaluate(e=>e.scrollLeft)+10));
        if(touch){
          for(let k=0;k<=8;k++){
            await remote.send('Input.dispatchTouchEvent',{type:k?'touchMove':'touchStart',touchPoints:[{x:x-(step+16*direction)*k/8,y,id:1}]});
            await page.evaluate(()=>new Promise<void>(done=>requestAnimationFrame(()=>done())));
          }
          await page.waitForTimeout(100);
          await remote.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        }else{await page.mouse.move(x,y);await page.mouse.wheel(step,0)}
        await page.waitForTimeout(240);
      };
      const reset=async()=>{
        let n=0;
        while(await dock.evaluate(e=>e.scrollLeft)>1&&n<12){await scroll(-1);n++}
        expect.soft(await dock.evaluate(e=>e.scrollLeft)).toBe(0);return n;
      };

      // 两种指针布局均由鼠标中键平移。只改变视野，保持同一张卡和数据。
      await size(small);await settle();
      const initialView=await read();
      const observe=async(key:string)=>{
        await settle();const first=await read();await settle();
        const a=await read(),t=await inspect(),zoom=t.groups[4]!,chat=t.groups[3]!;
        const vertical=zoom.box!.height>zoom.box!.width;
        const direct=chat.buttons.filter(ready).length;
        const stable=same(first,a)&&first.writes===a.writes;
        const clear=a.title&&a.inside&&!a.blocked.length&&a.entries.length===4&&a.entries.every(e=>e.ok);
        const adjacent=zoom.buttons.every(ready)&&ready(t.groups[2]!.buttons[0])&&ready(chat.buttons[0])&&[0,4,5].every(i=>ready(t.groups[0]!.buttons[i]));
        save('corner',{key,vertical,direct,stable,clear,adjacent,a,t});await shot(key);
        expect.soft([stable,clear,adjacent]).toEqual([true,true,true]);
        return {a,vertical,direct};
      };
      const free=await observe('free');
      expect.soft([free.vertical,free.direct]).toEqual([touch,2]);
      for(const [n,dx] of [-64,64].entries()){
        const spot=await page.evaluate(dx=>{
          for(let x=110;x<390;x+=6)for(let y=112;y<365;y+=6)
            if(x+dx<397&&document.elementFromPoint(x,y)?.matches('.react-flow__pane'))return {x,y};
          throw Error('没有平移起点');
        },dx);
        await page.mouse.move(spot.x,spot.y);await page.mouse.down({button:'middle'});
        await page.mouse.move(spot.x+dx,spot.y,{steps:8});await page.mouse.up({button:'middle'});
        const f=await observe(n?'returned':'occupied');
        expect.soft(f.a.actual.x-initialView.actual.x).toBeCloseTo(n?0:-64,2);
        if(!n){
          expect.soft(f.a.card.left).toBeLessThan(48);
          expect.soft(f.a.card.bottom).toBeGreaterThan(343);
          expect.soft([f.vertical,f.direct]).toEqual([false,touch?1:2]);
          const ctx=page.locator('.chat-context-tools button');
          await ctx.first().focus();await page.keyboard.press('Tab');await settle();
          const row=(await inspect()).groups[3]!,pin=row.buttons[1]!;
          save('recover',{pin,scroll:row.scroll});await shot('recover');
          expect.soft([pin.focus,pin.ring,ready(pin)]).toEqual([true,true,true]);
          await page.keyboard.press('Shift+Tab');await settle();
          expect.soft(ready((await inspect()).groups[3]!.buttons[0])).toBe(true);
        }else expect.soft([f.vertical,f.direct,same(initialView,f.a)]).toEqual([touch,2,true]);
      }

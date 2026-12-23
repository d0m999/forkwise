      await size(small);await settle();
      const startState=await read();
      await tap(await tool(4));
      await tap((await inspect()).more);
      await check('reveal','点击画布放置卡片',false);
      await tap(await tool(7));
      await check('submenu','点击画布放置卡片',false);
      await esc();await esc();
      expect.soft(same(startState,await read())).toBe(true);
      await tap(await tool(0));
      for(const [w,i,expected] of [[800,6,'点击画布开始输入'],[641,6,'点击画布开始输入'],[521,3,'拖动画出分区'],[641,7,'点击画布放置矩形'],[1280,8,'拖动绘制普通笔迹']] as const){
        await size([w,w===641?719:w===1280?420:481]);await settle();
        const visible=ready(await tool(i));
        if(!visible)await tap((await inspect()).more);
        await tap(await tool(i));
        if(i===7||i===8){
          const presets=dock.locator('[role=menu][aria-hidden=false] button');
          const checks=await presets.evaluateAll(items=>items.map(el=>{
            const b=el.getBoundingClientRect();
            const hits=[4,b.width/2,b.width-4].flatMap(x=>[4,b.height/2,b.height-4].map(y=>el.contains(document.elementFromPoint(b.x+x,b.y+y))));
            return {x:b.x+b.width/2,y:b.y+b.height/2,w:b.width,h:b.height,text:el.textContent,ok:hits.every(Boolean)};
          }));
          save('picks',{w,i,visible,checks});await shot('picks-'+i);
          expect.soft(checks.length).toBe(i===7?5:2);
          expect.soft(checks.every(b=>b.ok&&(!touch||Math.min(b.w,b.h)>=44))).toBe(true);
          await point(checks[0]!.x,checks[0]!.y);await settle();
        }
        await check('active-'+w+'-'+i,expected,false);
        expect.soft((await tool(i)).pressed).toBe('true');
        if(i===6){
          await size([w===641?800:641,w===641?481:719]);await settle();
          const v=await inspect(),b=v.groups[0]!.buttons[i]!,indicated=ready(b)||ready(v.more)&&await more.textContent()===names[i];
          save('switch',{w,i,visible,indicated,b,more:v.more});
          expect.soft(b.pressed==='true'&&indicated).toBe(true);
          await check('resize-'+w,expected,false);
        }
        await tap(await tool(0));expect.soft((await tool(0)).pressed).toBe('true');
      }

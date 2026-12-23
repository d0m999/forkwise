      const content=await page.locator('.card-actions button').allTextContents();
      const edit=page.locator('.card-actions').getByRole('button',{name:'编辑标题',exact:true});
      const checkEdit=async(key:string)=>{
        const current=await read();
        const {tools}=await audit(key);
        const item=tools.groups[2]!.buttons[0];
        if(!item?.ok){save('edit',{key,opened:false});return;}
        await activate(edit);await settle();
        const opened=await title.isVisible()&&await title.evaluate(t=>document.activeElement===t&&(t as HTMLTextAreaElement).value==='乙卡·正文与附件'&&((b)=>t.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)))(t.getBoundingClientRect()));
        await shot(key+'-edit');await page.keyboard.press('Escape');await settle();await settle();
        const back=await read();save('edit',{key,opened,restored:same(current,back),back:back.actual,prior:current.actual});
        expect.soft(opened,key+' editing').toBeTruthy();
        expect.soft(same(current,back),key+' escape').toBeTruthy();
      };
      await size([1327,753]);await settle();
      if(!touch){await page.mouse.move(840,398);await page.mouse.down({button:'middle'});await page.mouse.move(858,407,{steps:5});await page.mouse.up({button:'middle'});}
      await size([820,450]);await settle();await size(wide);await settle();
      const zoom=page.locator('.react-flow__controls-zoomin');
      for(let i=0;i<2;i++){await activate(zoom);await page.waitForTimeout(400)}
      const before=await read();
      expect.soft(before.actual.zoom).toBeCloseTo(1.44,4);
      await checkEdit('large');
      await size(small);await settle();const partial=await read();
      save('partial',partial);await shot('partial');
      expect.soft(partial.title&&partial.actual.zoom===before.actual.zoom).toBeTruthy();
      await size(wide);await settle();await checkEdit('back');
      expect.soft(same(before,await read())).toBeTruthy();
      for(let i=0;i<2;i++){await activate(page.locator('.react-flow__controls-zoomout'));await page.waitForTimeout(400)}
      for(const s of [[820,450],[900,360],[641,719],[1280,420]] as Size[]){
        await size(s);await settle();await checkEdit('short-'+s[0]);
      }

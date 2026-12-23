        for(const [index,redo] of [true,false,true,false].entries()){
          await monitor.start((redo?'redo':'undo')+(index+1));
          await clickTool(redo?(en?'Redo':'重做'):(en?'Undo':'撤销'));
          await waitSaved(redo?label:multi,redo?59:83);
          await sample('history-'+index,redo?1:2,false);
        }
        const q=await page.evaluate(()=>{
          const t=document.querySelector('.title-button')!,b=t.getBoundingClientRect(),c=getComputedStyle(t);
          const x=(b.left+parseFloat(c.paddingLeft)+b.right-parseFloat(c.paddingRight))/2;
          const y=b.bottom-parseFloat(c.paddingBottom)-2;
          return {x,y,hit:t.contains(document.elementFromPoint(x,y))};
        });
        save('originalPoint',q);expect(q.hit).toBe(true);
        await monitor.start('point-edit');
        if(touch){await single(q.x,q.y);await single(q.x,q.y)}
        else await page.mouse.dblclick(q.x,q.y);
        await settle();
        const opened=await title.isVisible();
        save('directEdit',{opened});
        expect.soft(opened,'direct double press at lower title').toBe(true);
        if(!opened)await clickTool(en?'Edit title':'编辑标题');
        await expect(title).toBeFocused();await expect(title).toHaveValue(multi);
        await page.keyboard.press('Escape');await waitSaved(multi,83);
        await sample('edited-again',2,false);
        await monitor.stop();
        const final=db();await Promise.all(responses);
        save('final',{final,cmds,acks,errors});
        expect(errors).toEqual([]);
        expect(cmds.filter(c=>c.type==='connector.create')).toHaveLength(0);
        expect(final.cards).toHaveLength(1);expect(final.cards[0]?.item).toBe(before.cards[0]?.item);
        expect(acks.length).toBe(cmds.length);
        for(const a of acks){
          expect(a.status).toBe(200);
          expect(final.receipts.find(r=>r.commandId===a.id)).toEqual(a.value.receipt??a.value);
        }
        await page.reload();await expect(page.locator('.title-button')).toHaveText(multi);
        expect(db()).toEqual(final);save('reopened',db());

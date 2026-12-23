      await size(small);await settle();await tap((await inspect()).groups[2]!.buttons[0]);
      await expect(title).toBeFocused();
      await page.keyboard.press('Home');await page.keyboard.press('Shift+ArrowRight');await page.keyboard.press('Shift+ArrowRight');
      await title.evaluate(el=>{(window as any).editorLost=0;el.addEventListener('blur',()=>{(window as any).editorLost++})});
      for(const [j,s] of ([small,[1181,481],[1182,481],[1280,420],[641,719],[799,481],small] as Size[]).entries()){
        await size(s);await settle();
        const e=await title.evaluate((el:HTMLTextAreaElement)=>{
          const r=el.getBoundingClientRect();
          return {value:el.value,range:[el.selectionStart,el.selectionEnd],focus:document.activeElement===el,lost:(window as any).editorLost,
            id:el.closest<HTMLElement>('.react-flow__node')?.dataset.id,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el};
        });
        save('editor',{j,s,e});if(j===0||j===4)await shot('edit-'+j);
        expect.soft(e).toEqual({value:beta,range:[0,2],focus:true,lost:0,id:ids.get(beta),hit:true});
      }
      expect(writes).toEqual([]);
      const edited='改'+beta.slice(2),previous=initial.cards.find(c=>c.title===beta)!;
      const response=page.waitForResponse(r=>r.url().endsWith('/api/mapping/execute')&&r.request().postDataJSON().type==='thought.title');
      await page.keyboard.insertText('改');await expect(title).toHaveValue(edited);
      await page.keyboard.press('Escape');await settle();
      await expect(node(edited)).toHaveCount(1);await expect(title).toHaveCount(0);
      const ack=await response;expect(ack.status()).toBe(200);await saved();
      const cmd=ack.request().postDataJSON();
      expect(cmd.payload).toEqual({id:previous.id,title:edited});
      const end=await workspace.state(),updated=end.cards.find(c=>c.id===previous.id)!;
      expect(updated.title).toBe(edited);expect(updated.item).toEqual(previous.item);expect(updated.body).toEqual(previous.body);
      expect(end.cards.filter(c=>c.id!==previous.id)).toEqual(initial.cards.filter(c=>c.id!==previous.id));
      expect(end.project.revision).toBe(initial.project.revision+1);
      await shot('kept');await page.reload();await expect(node(edited)).toHaveCount(1);
      const reopened=await workspace.state();
      save('editSave',{initial,end,reopened,cmd,writes,status:ack.status(),errors});
      expect(reopened).toEqual(end);expect(writes).toEqual(['POST /api/mapping/execute']);expect(errors).toEqual([]);

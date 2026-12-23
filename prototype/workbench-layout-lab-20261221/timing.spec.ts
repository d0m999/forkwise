import {test,expect} from './writing-board-fixture';
import {appendFileSync} from 'node:fs';
test.use({codexStreamingFixture:true});
for(const mode of ['before','after','cancel','failure','switch'])test('编辑交接 '+mode,async({page,workspace})=>{
  const origin=(await workspace.state()).project.id;
  const other=crypto.randomUUID(),creates:string[]=[];
  if(mode==='switch'){
    await workspace.execute(page,{type:'project.create',expected:null,projectId:other,commandId:crypto.randomUUID(),payload:{workspaceDirectory:{mode:'default'},name:'目标研究'}});
    await page.reload();await expect(page.getByRole('tab',{selected:true})).toHaveAttribute('data-project-id',origin);
  }
  await page.evaluate((mode)=>{
    const w=window as any;
    w.events=[];const real=window.fetch;
    let saving=false;
    window.fetch=async(url,init)=>{
      if(typeof init?.body==='string'&&init.body.includes('"text.edit"')){
        saving=true;
        if(mode==='failure'){
          await new Promise<void>(resolve=>{w.release=resolve});
          return Response.json({code:'UNAVAILABLE',message:'模拟故障'},{status:503});
        }
      }
      const res=await real(url,init);
      if(saving&&res.url.includes('/map?view=frame-index')){
        saving=false;const json=res.json.bind(res);
        res.json=async()=>{const data=await json();await new Promise<void>(resolve=>{w.release=()=>{w.events.push({stage:'release',time:performance.now()});resolve()}});return data};
      }
      return res;
    };
    for(const kind of ['pointerdown','click'])window.addEventListener(kind,(e:any)=>w.events.push({stage:kind,time:performance.now(),trusted:e.isTrusted,x:e.clientX,y:e.clientY,editor:!!document.querySelector('.canvas-text-input')}),true);
  },mode);
  page.on('request',r=>{if(r.url().endsWith('/api/mapping/execute')&&r.postDataJSON().type==='thought.create')creates.push(r.postDataJSON().projectId)});
  const btn=(name:string)=>page.getByRole('button',{name,exact:true}),pane=page.locator('.react-flow__pane'),editor=page.getByRole('textbox',{name:'独立文字'});
  await btn('文字').click();await pane.click({position:{x:350,y:350}});
  await editor.fill('保留文字');await editor.press('Escape');await btn('卡片').click();
  await page.waitForFunction(()=>!!(window as any).release,undefined,{timeout:3000});
  if(mode==='before')await page.evaluate(()=>window.addEventListener('pointermove',()=>{(window as any).release()},{once:true}));
  await page.mouse.move(80,100);await page.mouse.down();
  if(mode==='after'){await page.evaluate(()=>(window as any).release());await expect(editor).toHaveCount(0,{timeout:2000})}
  await page.mouse.up();
  const positive=mode==='before'||mode==='after';
  if(!positive){
    if(mode==='cancel')await page.keyboard.press('Escape');
    if(mode==='switch')await page.getByRole('tab',{name:'目标研究',exact:true}).click();
    await page.evaluate(()=>(window as any).release());
  }
  const read=async(id:string)=> (await page.request.get(workspace.origin+'/api/mapping/projects/'+id)).json();
  try{
    if(positive){
      const title=page.getByLabel('卡片标题',{exact:true});
      await expect(title).toBeFocused({timeout:2800});await title.fill('一次放置');await title.press('Enter');
      await expect.poll(async()=>(await read(origin)).cards.map((x:any)=>x.title),{timeout:3000}).toEqual(['一次放置']);
      expect((await read(origin)).cards[0].item.pose).toMatchObject({x:80,y:100});
      expect((await read(origin)).texts[0].content.runs[0].text).toBe('保留文字');
    }else{
      if(mode==='failure')await expect(page.getByRole('status')).toHaveText('文字保存未完成',{timeout:2400});
      if(mode==='switch')await expect(page.getByRole('tab',{selected:true})).toHaveAttribute('data-project-id',other,{timeout:3000});
      if(mode==='cancel')await expect(btn('卡片')).toHaveAttribute('aria-pressed','false',{timeout:2000});
      if(mode!=='failure')await expect(page.locator('.save-state [role=status]')).toHaveText('已保存到本机');
      await page.waitForTimeout(300);
      if(mode==='switch')expect((await read(other)).cards).toEqual([]);
      expect((await read(origin)).cards).toEqual([]);
    }
    expect(creates).toEqual(positive?[origin]:[]);
  }finally{
    appendFileSync(process.env.LAB_OUT+'/timing.jsonl',JSON.stringify({mode,trace:await page.evaluate(()=>(window as any).events),creates:creates.length,cards:(await read(origin)).cards.length})+'\n');
  }
});

import {test,expect} from './writing-board-fixture';
import {appendFileSync} from 'node:fs';
import Database from '../../backend/node_modules/better-sqlite3/lib/index.js';
import {installJoint} from './joint-fit';
import {observe} from './adaptive-observe';
import {sweep} from './adaptive-scroll';
import {startSpaceProbe,invalidFrames} from './space-probe';
import {watchLayers} from './layer-probe';
import {watchJoint} from './joint-probe';

test.describe.configure({mode:'parallel'});
for(const touch of [false,true])for(const en of [false,true])for(const coordinate of [true,false]){
  if(!coordinate&&en)continue;
  const key=[coordinate?'joint':'control',touch?'touch':'fine',en?'en':'zh'].join('-');
  test.describe(key,()=>{
    test.use({hasTouch:touch,codexStreamingFixture:true});
    test('连续操作',async({page,workspace})=>{
      const out=process.env.LAB_OUT+'/'+key;
      const save=(stage:string,data:unknown)=>appendFileSync(out+'.jsonl',JSON.stringify({stage,data})+'\n');
      const shot=(s:string)=>page.screenshot({path:out+'-'+s+'.png',caret:'initial'});
      const button=(zh:string,english:string)=>page.getByRole('button',{name:en?english:zh,exact:true});
      const activate=(b:ReturnType<typeof button>)=>touch?b.tap():b.click();
      const single=(x:number,y:number)=>touch?page.touchscreen.tap(x,y):page.mouse.click(x,y);
      const settle=()=>page.evaluate(()=>new Promise<void>(r=>{let i=0;function tick(){if(++i===6)r();else requestAnimationFrame(tick)}requestAnimationFrame(tick)}));
      const resize=(width:number,height=800)=>page.setViewportSize({width,height});
      const errors:string[]=[],cmds:any[]=[],acks:any[]=[],responses:Promise<void>[]=[];
      let releaseTitle!:()=>void,releaseBody!:()=>void,titleHeld=false,bodyHeld=false;
      const gateTitle=new Promise<void>(r=>releaseTitle=r),gateBody=new Promise<void>(r=>releaseBody=r);
      page.setDefaultTimeout(4200);
      page.on('pageerror',e=>errors.push(e.stack??e.message));
      await page.context().route('**/*',r=>{
        if(new URL(r.request().url()).origin===workspace.origin)return r.continue();
        errors.push('external');return r.abort();
      });
      for(let i=0;i<11;i++)await workspace.execute(page,{commandId:crypto.randomUUID(),projectId:crypto.randomUUID(),
        type:'project.create',expected:null,payload:{name:'Research and investments · 研究 '+i,workspaceDirectory:{mode:'default'}}});
      await page.reload();
      await activate(button('Codex 对话','Codex 对话'));
      await activate(button('新建对话','新建对话'));
      await activate(page.locator('.workspace-brand'));
      if(en){
        await activate(page.locator('#project-navigation').getByRole('button',{name:'语言',exact:true}));
        await activate(button('English','English'));
      }
      await activate(button('保持展开','Keep open'));
      await resize(800,481);
      await expect(page.locator('.chat-divider')).toHaveAttribute('aria-valuemax','400');
      await page.locator('.chat-divider').press('End');
      await activate(page.locator('.connector-style-summary'));
      await expect(page.locator('.connector-style-summary')).toHaveAttribute('aria-expanded','true');
      await settle();
      const pid=(await workspace.state()).project.id;
      const db=()=>{
        const conn=new Database(workspace.directory+'/workspace.sqlite',{readonly:true,fileMustExist:true});
        try{
          const revision=(conn.prepare('select revision from mapping_projects where id=?').get(pid) as any).revision;
          const cards=conn.prepare('select id,value from mapping_cards where project_id=? order by rowid').all(pid).map((row:any)=>{
            const c=JSON.parse(row.value);
            return {id:row.id,item:c.item.id,title:c.title,pose:c.item.pose,version:c.item.versionId,policy:c.item.heightPolicy,body:c.body};
          });
          const receipts=conn.prepare('select command_id,receipt from mapping_receipts where project_id=? order by rowid').all(pid)
            .map((row:any)=>JSON.parse(row.receipt));
          return {pid,revision,cards,receipts};
        }finally{conn.close()}
      };
      const record=async(name:string,panels:string,photo=false)=>{
        await settle();
        const v=await page.evaluate(()=>{
          const w=window as any;
          return {now:w.spaceNow(),frames:w.spaceFrames(),joint:w.jointFrames(),events:w.jointEvents,log:w.jointLog};
        });
        save(name,v);
        if(photo)await shot(name);
        const n=v.now;
        expect.soft(v.frames.length,name+' samples').toBeGreaterThan(0);
        expect.soft(v.joint.length,name+' joint samples').toBeGreaterThan(0);
        expect.soft(invalidFrames([...v.frames,n]).slice(0,2),name+' transient').toEqual([]);
        const mismatch=[...v.frames,n].filter((f:any)=>!f.pinned||!['fit','list-scroll','outer-scroll'].includes(f.allocation)||
          f.host!==(f.canvas?'canvas':f.board?'board':'chat')||f.railHits.length!==[f.canvas,f.board,f.chat].filter(Boolean).length-1);
        expect.soft(mismatch.map(f=>[f.time,f.host,f.allocation]).slice(0,2),name+' host').toEqual([]);
        expect.soft([n.canvas?'C':'',n.board?'B':'',n.chat?'T':''].join(''),name+' panels').toBe(panels);
        expect.soft(n.navScroll?.[3],name+' navigation overflow').toBe(n.navScroll?.[4]);
        if(['held','held-back','again-back','returned'].includes(name)){
          expect.soft(n.nav[2],name+' short nav edge').toBe(touch?352:396);
        }
        const boxes=[n.canvas,n.board,n.chat].filter(Boolean);
        for(let i=1;i<boxes.length;i++)expect.soft(boxes[i][0],name+' seam').toBeCloseTo(boxes[i-1][2],1);
        if(!n.canvas)expect.soft(v.joint.at(-1).selected,name+' hidden').toBe(false);
        const targets=v.joint.at(-1).targets as any[];
        if(name.startsWith('draft-')||name==='reconciled'){
          const compose=targets.find(t=>t.kind==='compose'),draft=targets.find(t=>t.kind==='draft');
          expect.soft(compose?.inside,name+' compose').toBe(true);
          expect.soft(draft?.hits,name+' draft').toBe(9);
        }
        if(['held-board','back-board'].includes(name)){
          expect.soft(targets.find(t=>t.kind==='heading')?.hits,name+' heading').toBe(9);
          expect.soft(targets.find(t=>t.kind==='body')?.hits,name+' first paragraph').toBe(9);
          expect.soft(targets.find(t=>t.kind==='body')?.inside,name+' editor in view').toBe(true);
        }
        return v;
      };
    const puts:unknown[]=[];
    page.on('request',r=>{
      if(r.method()==='PUT'&&r.url().endsWith('/api/workspace/chat-layout'))puts.push(r.postDataJSON());
    });
    const widthPref=()=>page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('forkwise:writing-board-width:')).map(k=>localStorage.getItem(k)));
    const stored=async()=>await (await page.request.get(workspace.origin+'/api/workspace/chat-layout')).json();
    const cdp=await page.context().newCDPSession(page);
    const drag=async(sel:string,delta:number,cancel:boolean)=>{
      const rail=page.locator(sel), b=(await rail.boundingBox())!;
      const x=b.x+b.width/2,y=b.y+b.height*.42;
      const width=async()=>Number(await rail.getAttribute('aria-valuenow'));
      const prior=[await stored(),await widthPref(),puts.length],start=await width();
      const send=async(type:'touchStart'|'touchMove'|'touchEnd'|'touchCancel',dx=0)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchStart'||type==='touchMove'?[{x:x+dx,y,id:1}]:[]});
      if(touch)await send('touchStart');
      else{await page.mouse.move(x,y);await page.mouse.down()}
      const widths=[];
      for(let i=1;i<=8;i++){
        if(touch)await send('touchMove',i*delta/8);else await page.mouse.move(x+i*delta/8,y);
        await settle();
        widths.push(await width());
      }
      const preview=[await stored(),await widthPref(),puts.length];
      if(touch)await send(cancel?'touchCancel':'touchEnd');
      else{if(cancel)await page.keyboard.press('Escape');await page.mouse.up()}
      await settle();
      const after=[await stored(),await widthPref(),puts.length];
      save('drag',{sel,delta,cancel,start,widths,prior,preview,after,final:await width()});
      expect.soft(widths.at(-1),sel+' preview').toBe(start-delta);
      expect.soft(preview,sel+' temporary').toEqual(prior);
      expect.soft(await width(),sel+' commit').toBe(cancel?start:start-delta);
      if(cancel)expect.soft(after,sel+' cancel').toEqual(prior);
      else if(sel==='.chat-divider')await expect.poll(async()=>(await stored()).width).toBe(start-delta);
      else expect.soft(await widthPref()).toContain(String(start-delta));
    };
      const title=page.locator('textarea.card-title'),label='Unique 仅一次',multi=label+'\nSecond line 第二行';
      const sample=async(name:string,lines:number,editing:boolean,wide=false)=>{
        const v=await record(name,'CT',true);
        const s=await page.evaluate(observe);
        const g=await page.evaluate(()=>({card:document.querySelector('.thought-card')!.getBoundingClientRect().height,
          node:document.querySelector('.react-flow__node')!.getBoundingClientRect().height,
          marked:!!document.querySelector('.thought-card[data-lab-auto-title]')}));
        save(name+'-title',{s,g,db:db()});
        expect.soft(g.marked,name).toBe(true);
        expect.soft(s.editor,name).toBe(editing);
        expect.soft(s.selected,name).toBe(true);
        expect.soft(s.coarse).toBe(touch);
        expect.soft(s.flow.zoom).toBe(1);
        expect.soft(s.obstacles['.canvas'].width).toBe(wide?1040:400);
        expect.soft(g.card).toBeCloseTo(g.node,1);
        expect.soft(g.card).toBeCloseTo(s.box.height+2,1);
        expect.soft(Math.round((s.band.bottom-s.band.top)/s.line),name).toBe(lines);
        expect.soft(v.joint.at(-1).yield,name+' toolbar').toBe(!wide&&lines===2);
        expect.soft(v.joint.slice(-3).flatMap((f:any)=>f.conflicts),name+' settled').toEqual([]);
        expect.soft(s.area.count).toBeGreaterThan(0);
        expect.soft(s.area.hit,name+' area '+s.area.miss.join(',')).toBe(s.area.count);
        if(s.text)expect.soft(s.text.hit,name+' text').toBe(s.text.count);
        if(editing){
          expect.soft(s.focused,name).toBe(true);
          const len=(await title.inputValue()).length;
          expect.soft(s.selection,name).toEqual([len,len,len,0]);
        }
        return s;
      };
      const clickTool=async(name:string)=>{
        const b=(await page.evaluate(observe)).tools.find(o=>o.name===name)!;
        expect(b?.hits,name).toBe(9);expect(b.disabled).toBe(false);await single(b.x,b.y);
      };
      const waitSaved=async(value:string,height:number)=>{
        await expect.poll(()=>{const c=db().cards[0];return [c?.title,c?.pose.height]}).toEqual([value,height]);
        await expect(page.locator('.save-state [role=status]')).toHaveText(en?'Saved locally':'已保存到本机');
      };
      page.on('response',r=>{
        if(!r.url().endsWith('/api/mapping/execute'))return;
        responses.push(r.json().then(value=>{
          const ack={id:r.request().postDataJSON().commandId,status:r.status(),value};
          acks.push(ack);save('ack',ack);
        }).catch(e=>{errors.push(e.message)}));
      });
      await page.route('**/api/mapping/execute',async r=>{
        const c=r.request().postDataJSON();
        cmds.push(c);save('request',c);
        if(!titleHeld&&c.type==='thought.title'){titleHeld=true;await gateTitle}
        if(!bodyHeld&&c.type==='body.edit'){
          const response=await r.fetch();bodyHeld=true;await gateBody;
          return r.fulfill({response});
        }
        await r.continue();
      });
      try{
        await installJoint(page,coordinate);
        await page.evaluate(startSpaceProbe);await page.evaluate(watchJoint);
        await record('ready','CT');
        await activate(page.locator('.workspace-empty button'));
        const x=touch?40:216;
        expect(await page.evaluate(x=>document.elementFromPoint(x,308)?.matches('.react-flow__pane'),x)).toBe(true);
        await single(x,308);
        await expect(title).toBeFocused();
        await expect.poll(()=>db().cards[0]?.pose.height).toBe(59);
        const before=db();
        expect(before.cards).toHaveLength(1);
        expect(before.cards[0]!.policy.manualHeight).toBeNull();
        await sample('empty',1,true);
        await page.keyboard.insertText(label);await page.keyboard.press('Shift+Enter');await page.keyboard.insertText('Second line 第二行');
        await expect(title).toHaveValue(multi);
        await expect.poll(()=>titleHeld).toBe(true);
        await sample('held',2,true);
        await resize(1440,900);await sample('held-wide',2,true,true);
        await resize(800,481);await sample('held-back',2,true);
        if(coordinate){
          await resize(1440,900);await sample('again-wide',2,true,true);
          await resize(800,481);await sample('again-back',2,true);
        }
        await expect(title).toHaveValue(multi);
        expect(db()).toEqual(before);
        await page.keyboard.press('Enter');
        await expect(page.locator('.title-button')).toHaveText(multi);
        await sample('pending',2,false);
        expect(db()).toEqual(before);
        releaseTitle();
        await waitSaved(multi,83);await sample('saved',2,false);
        if(!coordinate)return;
        const stable=db();
        await sweep(page,touch,save,shot);
        expect(db()).toEqual(stable);
        const board=button('切换到写字板','Switch to board'),canvas=button('切换到画布','Switch to canvas');
        await resize(960,800);await record('to-board','CT');
        await activate(board);await record('board','BT',true);
        await activate(canvas);await resize(800,481);
        await sample('returned',2,false);
        await clickTool(en?'Edit title':'编辑标题');
        await expect(title).toBeFocused();
        await expect(title).toHaveValue(multi);
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.insertText(label);
        await expect(title).toHaveValue(label);
        await sample('short',1,true);
        await page.keyboard.press('Escape');
        await waitSaved(label,59);await sample('escaped',1,false);
        await page.evaluate(watchLayers);
        await clickTool(en?'Undo':'撤销');
        await waitSaved(multi,83);
        const undone=await sample('undone',2,false);
        if(!touch){
          const tool=undone.tools.find(b=>b.group.includes('canvas-tool-dock')&&b.hits===9&&b.name)!;
          await page.mouse.move(tool.x,tool.y);await settle();await shot('both');
        }
        const layers=await page.evaluate(()=>(window as any).endLayers());
        save('layers',layers);
        expect.soft(layers.length).toBeGreaterThan(0);
        expect.soft(layers.every((f:any)=>f.lines.length>=2&&f.layers[0]?.text.includes('Unique')&&
          f.layers.every((l:any)=>['fit','compact'].includes(l.decision)&&!l.conflicts.length))).toBe(true);
        if(!touch)expect.soft(layers.some((f:any)=>f.layers.length>1)).toBe(true);
        const blank=await page.evaluate(()=>{
          for(let y=299;y<465;y+=6)for(let x=36;x<384;x+=8)
            if([-14,0,14].every(dx=>[-14,0,14].every(dy=>document.elementFromPoint(x+dx,y+dy)?.matches('.react-flow__pane'))))return {x,y};
        });
        expect(blank).toBeTruthy();
        await page.evaluate(()=>{
          const w=window as any;
          w.blank=[];
          for(const type of ['pointerdown','pointerup','click'])document.addEventListener(type,e=>{
            const p=e as PointerEvent;
            w.blank.push([type,p.pointerType,p.isTrusted,!!document.querySelector('.history-notice'),p.clientX,p.clientY]);
          },{capture:true,once:true});
        });
        await single(blank!.x,blank!.y);
        const clear=await record('clear','CT',true);
        const delivery=await page.evaluate(()=>{const w=window as any;return {blank:w.blank,selection:w.__viewportLab.selection(),trace:w.__viewportLab.trace}});
        save('delivery',delivery);
        expect(delivery.blank.map((e:any)=>e.slice(0,3))).toEqual(['pointerdown','pointerup','click'].map(t=>[t,touch?'touch':'mouse',true]));
        // The app dismisses history on window capture, before document capture.
        const trace=delivery.trace.slice(delivery.trace.findLastIndex((r:any)=>r.phase==='down'));
        expect(trace[0].notice).toBe(true);
        expect(trace.filter((r:any)=>r.phase==='press'&&r.id===trace[0].id)).toHaveLength(1);
        if(touch)expect(trace.at(-1)).toMatchObject({phase:'gate',blocked:false,touchPane:true});
        expect(delivery.selection).toEqual({ids:[],active:false,rect:false});
        expect(clear.events).toEqual([[blank!.x,blank!.y,expect.any(String)]]);
        expect(cmds.filter(c=>c.type==='card.layout').map(c=>c.payload.necessaryHeight)).toEqual([59,83,59,83]);
        await resize(1440,900);await record('wide','CT');
        await activate(page.locator('.canvas-tool-dock').getByRole('button',{name:en?'Card':'卡片',exact:true}));
        const p=await page.evaluate(()=>{
          for(let y=490;y<700;y+=20)for(let x=545;x<760;x+=20)
            if(document.elementFromPoint(x,y)?.matches('.react-flow__pane'))return {x,y};
        });
        expect(p).toBeTruthy();await single(p!.x,p!.y);
        await expect(title).toBeFocused();
        await page.keyboard.insertText('Beta 乙卡');await page.keyboard.press('Enter');
        await expect.poll(()=>db().cards.map(c=>c.title).sort()).toEqual(['Beta 乙卡',multi]);
        await expect(page.locator('.save-state [role=status]')).toHaveText(en?'Saved locally':'已保存到本机');
        const a=db().cards.find(c=>c.title==='Beta 乙卡')!,b=db().cards.find(c=>c.title===multi)!;
        await activate(board);await activate(button('与画布并排','Side by side'));
        await expect(page.locator('.board-title')).toHaveText(a.title);
        const editor=page.getByRole('textbox',{name:en?'Card body':'卡片正文'});
        const draft=page.locator('.agent-chat').getByRole('textbox',{name:en?'Message':'消息'});
        await activate(editor);await page.keyboard.insertText('Beta 原稿');
        await expect.poll(()=>bodyHeld).toBe(true);
        const held=db(),first=cmds.find(c=>c.type==='body.edit');
        save('committed',held);
        expect(first.payload.id).toBe(a.id);
        expect(held.cards.find(c=>c.id===a.id)?.body.blocks[0].text).toBe('Beta 原稿');
        expect(held.receipts.some(r=>r.commandId===first.commandId)).toBe(true);
        expect(acks.some(r=>r.id===first.commandId)).toBe(false);
        await record('held-body','CBT',true);
        await resize(959);await record('held-board','BT',true);
        await activate(canvas);await record('held-canvas','CT',true);
        await activate(board);await record('back-board','BT',true);
        await expect(editor).toHaveText('Beta 原稿');
        await resize(1440,900);await record('held-again','CBT');
        const view=()=>page.evaluate(()=>({
          flow:(window as any).__viewportLab.getViewport(),
          selected:[...document.querySelectorAll('.react-flow__node.selected')].map(e=>e.getAttribute('data-id'))
        }));
        const prior=await view();expect(prior.selected).toEqual([a.item]);
        await activate(button('卡片列表','Card list'));
        const list=page.getByRole('navigation',{name:en?'All cards':'全部卡片'});
        await activate(list.getByRole('button',{name:/Unique/}));
        await expect(page.locator('.board-title')).toHaveText(multi);
        await expect(editor).toHaveText('');
        await settle();save('switch',{prior,next:await view()});expect(await view()).toEqual(prior);
        await activate(editor);await page.keyboard.insertText('Alpha 续稿');
        await expect(editor).toHaveText('Alpha 续稿');
        await activate(draft);await page.keyboard.insertText('仅草稿 Draft');
        await expect(draft).toBeFocused();
        let i=0;
        for(const width of [960,959,800,799,800,959,960,1440]){
          await resize(width);
          await record('draft-'+ ++i+'-'+width,width>=960?'CBT':width>=800?'BT':'T',width===799||width===960);
          await expect(draft).toBeFocused();
          await expect(draft).toHaveText('仅草稿 Draft');
        }
        expect(acks.some(r=>r.id===first.commandId)).toBe(false);
        releaseBody();
        await expect.poll(()=>acks.some(r=>r.id===first.commandId)).toBe(true);
        await expect.poll(()=>db().cards.find(c=>c.id===b.id)?.body.blocks[0]?.text).toBe('Alpha 续稿');
        await expect(draft).toBeFocused();
        await expect(draft).toHaveText('仅草稿 Draft');
        await expect(page.locator('.board-title')).toHaveText(multi);
        await expect(editor).toHaveText('Alpha 续稿');
        await expect(page.locator('.board-status[data-saved]')).toBeVisible();
        await record('reconciled','CBT',true);
        expect(await view()).toEqual(prior);
        const count=cmds.length;
        for(const sel of ['.chat-divider','.board-resizer']){
          for(const cancel of [true,false]){
            await drag(sel,32,cancel);
            await record('drag-'+sel.slice(1)+'-'+(cancel?'cancel':'commit'),'CBT');
          }
        }
        expect(await view()).toEqual(prior);
        await activate(button('在画布中定位','Locate on canvas'));
        await expect(page.locator('.react-flow__node.selected')).toHaveAttribute('data-id',b.item);
        const located=await record('locate','CBT',true);
        const geometry=await page.evaluate(observe);
        const current=await view();
        const card=await page.locator('.selected .thought-card').boundingBox();
        const right=Math.min(located.now.canvas[2],...located.now.railHits.map((h:any)=>h.box.left));
        save('located',{geometry,current,prior,card,right});
        expect.soft(card!.x+card!.width,'located card vs rails').toBeLessThanOrEqual(right);
        const nav=located.now.nav;
        expect.soft(card!.x>=nav[2]||card!.y+card!.height<=nav[1]||card!.y>=nav[3],'located card vs navigation').toBe(true);
        expect.soft(card!.x).toBeGreaterThanOrEqual(0);
        expect.soft(card!.y+card!.height).toBeLessThanOrEqual(located.now.canvas[3]);
        expect.soft(geometry.area.count).toBeGreaterThan(0);
        expect.soft(geometry.text?.count).toBeGreaterThan(0);
        expect.soft(current.flow.zoom).toBe(prior.flow.zoom);
        expect.soft(current.selected).toEqual([b.item]);
        expect.soft(geometry.area.hit,'located title').toBe(geometry.area.count);
        expect.soft(geometry.text?.hit,'located text').toBe(geometry.text?.count);
        expect.soft(located.joint.slice(-3).flatMap((f:any)=>f.conflicts),'located overlaps').toEqual([]);
        expect.soft(located.events).toEqual(clear.events);
        expect(cmds).toHaveLength(count);
        await expect(draft).toHaveText('仅草稿 Draft');
        await expect(editor).toHaveText('Alpha 续稿');
        await expect.poll(()=>acks.length).toBe(cmds.length);await Promise.all(responses);
        const final=db();save('final',{final,errors,cmds,acks});
        expect(errors).toEqual([]);
        expect(final.cards).toHaveLength(2);
        expect(final.cards.find(c=>c.id===a.id)!.body.blocks[0].text).toBe('Beta 原稿');
        expect(cmds.filter(c=>c.type==='body.edit').map(c=>c.payload.id)).toEqual([a.id,b.id]);
        expect(cmds.map(c=>c.type)).toEqual([
          'thought.create','card.layout','thought.title','card.layout','thought.title','card.layout','history.undo','card.layout',
          'thought.create','card.layout','thought.title','body.edit','body.edit'
        ]);
        // mapping.ts sets DEFAULT_PREVIEW_HEIGHT on first body text.
        const original=final.cards.find(c=>c.id===b.id)!;
        expect(original.pose).toEqual({...stable.cards[0]!.pose,height:160});
        expect(original.policy).toEqual({manualHeight:null,necessaryHeight:83,previewFloor:160});
        const rendered=await page.locator('.thought-card').evaluateAll(cards=>cards.map(c=>c.getBoundingClientRect().height));
        save('preview',rendered);expect(rendered).toEqual([160,160]);
        expect(new Set(cmds.map(c=>c.commandId)).size).toBe(cmds.length);
        for(const c of cmds){
          expect(c.projectId).toBe(pid);
          const ack=acks.filter(r=>r.id===c.commandId);
          expect(ack).toHaveLength(1);expect(ack[0].status).toBe(200);
          const receipt=final.receipts.find(r=>r.commandId===c.commandId);
          expect(receipt).toBeTruthy();
          expect(ack[0].value.receipt??ack[0].value).toEqual(receipt);
        }
        expect(final.revision).toBe(cmds.length+1);
        expect(final.receipts.map(r=>r.revision)).toEqual(Array.from({length:final.revision},(_,i)=>i+1));
        await page.reload();
        await expect(page.locator('.thought-card')).toHaveCount(2);
        await expect.poll(async()=> (await workspace.state()).cards.map(c=>[c.id,c.body.blocks[0]?.text]).sort()).toEqual([[a.id,'Beta 原稿'],[b.id,'Alpha 续稿']].sort());
        expect(db()).toEqual(final);
        save('reopened',db());
      }finally{
        releaseTitle();releaseBody();
        await shot('end');
        save('end',{errors,cmds,acks,log:await page.evaluate(()=>(window as any).jointLog)});
      }
    });
  });
}

import { byViewport } from './gesture-mode';
import { test, expect } from './writing-board-fixture';
import { appendFileSync } from 'node:fs';
import { installOverlayFit } from './overlay-fit';

test.describe('gestures', () => {
  test.use({ hasTouch: true, codexStreamingFixture: true });
  for (const key of ['mixed','locked','pinch','drift-1','drift-3','drift-8']) test(key, async ({ page, workspace }) => {
    const out = process.env.LAB_OUT! + '/gesture-' + key;
    const save = (stage:string,data:unknown) => appendFileSync(out+'.jsonl',JSON.stringify({stage,data})+'\n');
    const errors:string[] = [], creates:string[]=[], receipts:string[]=[];
    page.setDefaultTimeout(5000);
    await page.context().route('**/*', r=>{
      if (new URL(r.request().url()).origin === workspace.origin) return r.continue();
      errors.push('external');
      return r.abort();
    });
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{
      if (!r.url().endsWith('/api/mapping/execute')) return;
      const c=r.postDataJSON();
      save('request',{id:c.commandId,type:c.type,x:c.payload.x,y:c.payload.y});
      if(c.type==='thought.create')creates.push(c.commandId);
    });
    page.on('response',async r=>{
      if (!r.url().endsWith('/api/mapping/execute')) return;
      const c=r.request().postDataJSON();
      const data=await r.json().catch(()=>null);
      save('receipt',{id:c.commandId,type:c.type,status:r.status(),revision:data?.revision});
      if(!r.ok())errors.push(c.type);
      else if(c.type==='thought.create')receipts.push(c.commandId);
    });
    const card=page.locator('.canvas-tool-dock').getByRole('button',{name:'卡片',exact:true});
    const title=page.locator('textarea.card-title');
    const selected=page.locator('.react-flow__node.selected');
    await expect(card).toBeEnabled();
    expect(await page.evaluate(installOverlayFit)).toBe('installed');
    await page.evaluate(()=>{
      const w=window as any;
      w.trace=[]; w.calls=[];
      for(const name of ['pointerdown','pointermove','pointerup','pointercancel','click','blur']) {
        window.addEventListener(name,e=>{
          const p=e as PointerEvent;
          if(name==='pointermove'&&!p.buttons)return;
          w.trace.push([name,p.pointerType,p.pointerId,p.clientX,p.clientY,(p.target as Element)?.className,p.isTrusted]);
        },true);
      }
      window.addEventListener('lab-pane-received',e=>w.calls.push((e as CustomEvent).detail));
    });
    const frame=()=>page.evaluate(()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    const check=async (stage:string,count:number,n:number,actions:number)=>{
      await frame();
      const snap=await page.evaluate(()=>{
        const w=window as any;
        return {trace:w.trace.splice(0) as unknown[][],calls:w.calls,store:w.__viewportLab.selection(),view:w.__viewportLab.getViewport()};
      });
      const db=await workspace.state();
      save(stage,{...snap,cards:db.cards.map(c=>({title:c.title,pose:c.item.pose})),revision:db.project.revision,creates,receipts});
      expect.soft(snap.trace.filter(a=>a[0]!=='blur'&&!a[6])).toEqual([]);
      expect.soft(snap.calls,stage).toHaveLength(count);
      expect.soft(snap.store.ids,stage).toHaveLength(n);
      expect.soft(snap.store.active||snap.store.rect,stage).toBe(false);
      expect.soft(await selected.count(),stage).toBe(n);
      expect.soft(creates,stage).toHaveLength(actions);
      expect.soft(db.cards,stage).toHaveLength(actions);
      expect.soft(receipts).toEqual(creates);
      return snap;
    };
    const pane=async(x:number,y:number)=>{
      expect(await page.evaluate(([a,b])=>document.elementFromPoint(a!,b!)?.matches('.react-flow__pane'),[x,y])).toBe(true);
      await page.touchscreen.tap(x,y);
    };
    const cdp=await page.context().newCDPSession(page);
    const gesture=async(type:'touchStart'|'touchMove'|'touchEnd'|'touchCancel',xs:number[])=>{
      await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:xs.map((x,i)=>({x,y:540,id:i+1}))});
      await frame();
    };
    try {
      if(key==='locked')await card.press('q');
      await card.tap();
      await expect(card).toHaveAttribute('aria-pressed','true');
      if(key==='locked')await expect(page.locator('.canvas-tool-lock')).toBeVisible();
      await gesture('touchStart',[610]);
      await gesture('touchCancel',[]);
      const cancelled=await check('cancel-create',0,0,0);
      expect(cancelled.trace.some(a=>a[0]==='pointercancel')).toBe(true);
      if(key==='locked'){
        await gesture('touchStart',[600,780]); await gesture('touchEnd',[]);
        await check('two-create',0,0,0);
        await gesture('touchStart',[610]); await gesture('touchMove',[640]); await gesture('touchMove',[610]);
        await gesture('touchEnd',[]);
        await check('drag-create',0,0,0);
      }
      await pane(220,230);
      await expect(title).toBeFocused();
      await title.press('q');
      await expect(title).toHaveValue('q');
      await check('editing',0,1,1);
      if(key==='locked'){
        await pane(720,230);
        await expect(title).toHaveCount(0);
        await expect.poll(async()=>(await workspace.state()).cards[0]?.title).toBe('q');
        await expect(selected).toHaveCount(0);
        await expect(card).toHaveAttribute('aria-pressed','true');
        await check('first-exit',1,0,1);
        await pane(720,230);
        await expect(title).toBeFocused();
        await check('second-creates',1,1,2);
        await title.press('Enter');
        await expect(title).toHaveCount(0);
        await pane(720,430);
        await expect(title).toBeFocused();
        await check('enter-creates',1,1,3);
        await page.getByRole('button',{name:'q',exact:true}).tap();
        await expect(selected.locator('.title-button')).toHaveText('q');
        await check('choose-first',1,1,3);
      } else {
        await title.press('Enter');
        await expect.poll(async()=>(await workspace.state()).cards[0]?.title).toBe('q');
        await expect(page.locator('.title-button')).toHaveText('q');
        const start=await check('start',0,1,1);
        if(key==='pinch'||key.startsWith('drift-')){
          const delta=Number(key.split('-')[1]);
          if(key==='pinch'){
            await gesture('touchStart',[580,780]);
            for(const d of [12,24,36,48])await gesture('touchMove',[580-d,780+d]);
          }else{
            await gesture('touchStart',[600]);
            await gesture('touchMove',[600+delta]);
          }
          await gesture('touchEnd',[]);
          const accepted=key!=='pinch'&&(byViewport||delta<=1);
          const after=await check('motion',accepted?1:0,accepted?0:1,1);
          save('dispatch',await page.evaluate(()=>(window as any).__viewportLab.trace));
          if(key==='pinch')expect(after.view.zoom).toBeGreaterThan(start.view.zoom);
          else {
            expect(after.view).toEqual(start.view);
            expect(after.trace.filter(a=>a[0]==='click'&&a[1]==='touch')).toHaveLength(1);
            expect(after.trace.some(a=>a[0]==='pointermove' && a[3]===600+delta)).toBe(true);
          }
          await pane(930,590);
          await check('next-tap',accepted?2:1,0,1);
          expect(errors).toEqual([]);
          return;
        }
        await gesture('touchStart',[600]); await gesture('touchCancel',[]);
        await check('cancel',0,1,1);
        await gesture('touchStart',[590,780]); await gesture('touchEnd',[]);
        const two=await check('two',0,1,1);
        expect(two.trace.filter(a=>a[0]==='pointerdown')).toHaveLength(2);
        await gesture('touchStart',[550]);
        for(const x of [570,600,632,670])await gesture('touchMove',[x]);
        await gesture('touchEnd',[]);
        const drag=await check('pan',0,1,1);
        expect(drag.view.x).not.toBe(start.view.x);
        await pane(830,590);
        await check('tap',1,0,1);
        await page.mouse.move(90,135);
        await page.mouse.down();
        await page.mouse.move(870,420,{steps:14});
        await expect(page.locator('.react-flow__selection')).toBeVisible();
        await page.mouse.up();
        await check('marquee',1,1,1);
        await page.mouse.click(800,560);
        await check('mouse',2,0,1);
        await page.locator('.title-button').tap();
        await expect(selected).toHaveCount(1);
        await check('tap-card',2,1,1);
        await pane(800,560);
        await check('touch-again',3,0,1);
        await page.route('**/api/agent-chat/status*',r=>r.fulfill({json:{loggedIn:false,modelAvailable:false}}));
        await page.getByRole('button',{name:'Codex 对话',exact:true}).tap();
        const divider=page.locator('.chat-divider');
        await expect(divider).toBeVisible();
        const box=(await divider.boundingBox())!;
        const x=box.x+box.width/2;
        await gesture('touchStart',[x]); await gesture('touchMove',[x-55]); await gesture('touchEnd',[]);
        expect((await divider.boundingBox())!.x).toBeLessThan(box.x-35);
        await check('divider',3,0,1);
      }
      expect(errors).toEqual([]);
      expect(new Set(creates).size).toBe(creates.length);
    } finally {
      await page.screenshot({path:out+'.png'});
      save('end',await page.evaluate(()=>({trace:(window as any).trace,calls:(window as any).calls})));
      await cdp.detach();
    }
  });
});

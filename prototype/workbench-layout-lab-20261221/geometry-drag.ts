import {test,expect} from './writing-board-fixture';
import {appendFileSync} from 'node:fs';
import {connectorSvgEnds,connectorSurfaceBox} from './connector-ui-fixture';
import {installAdaptiveHeight} from './adaptive-height';

test.describe.configure({mode:'parallel'});
for(const touch of [false,true])test.describe(touch?'touch':'mouse',()=>{
  test.use({hasTouch:touch,codexStreamingFixture:true,viewport:{width:1440,height:900}});
  test('四边起点和绑定后的标题高度',async({page,workspace})=>{
    page.setDefaultTimeout(4500);
    const out=process.env.LAB_OUT+'/'+(touch?'touch':'mouse');
    const log=(name:string,data:unknown)=>appendFileSync(out+'.jsonl',JSON.stringify({name,data})+'\n');
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.context().route('**/*',r=>{
      if(new URL(r.request().url()).origin===workspace.origin)return r.continue();
      errors.push('external');return r.abort();
    });
    const projectId=(await workspace.state()).project.id;
    for(const [id,x,y] of [['source',250,245],['target',810,450]] as const)
      await workspace.execute(page,{type:'thought.create',projectId,commandId:crypto.randomUUID(),expected:null,payload:{id,title:id,text:'',x,y}});
    await page.reload();
    const saved=()=>expect(page.locator('.save-state [role=status]')).toHaveText('已保存到本机');
    const settle=()=>page.evaluate(()=>new Promise<void>(resolve=>{let i=0;function frame(){if(++i===8)resolve();else requestAnimationFrame(frame)}requestAnimationFrame(frame)}));
    await expect(page.locator('.thought-card')).toHaveCount(2);
    await expect.poll(async()=>(await workspace.state()).cards.map(c=>c.item.pose.height)).toEqual([59,59]);
    await saved();await settle();
    const cards=(await workspace.state()).cards,src=cards.find(c=>c.id==='source')!.item,dst=cards.find(c=>c.id==='target')!.item;
    expect(src.heightPolicy?.manualHeight).toBeNull();
    const node=page.locator('.react-flow__node[data-id="'+src.id+'"]');
    await page.evaluate(installAdaptiveHeight);
    await node.locator('.thought-card').evaluate(e=>{if(e.querySelector('.preview-region,.card-visible-tags,.card-attachments'))throw Error('卡片仍有预览、标签或附件');e.setAttribute('data-lab-auto-title','')});
    const cdp=await page.context().newCDPSession(page);
    const commands:any[]=[];
    page.on('request',r=>{if(r.url().endsWith('/api/mapping/execute'))commands.push(r.postDataJSON())});
    const title=node.locator('.title-button');
    if(touch)await title.tap();else await title.click();
    const entries=page.locator('.connector-entry[data-connector-item="'+src.id+'"]');
    await expect(entries).toHaveCount(4);
    await page.evaluate(()=>{
      const w=window as any;w.pointerLog=[];
      for(const type of ['pointerdown','pointerup','pointercancel'])window.addEventListener(type,e=>{
        const p=e as PointerEvent;
        w.pointerLog.push([p.type,p.pointerType,p.isTrusted,(p.target as HTMLElement).dataset.connectorSide]);
      },true);
    });
    for(const side of ['top','right','left','bottom'] as const){
      if(side==='left'){
        await page.getByRole('button',{name:'缩小',exact:true}).click();
        await expect.poll(()=>page.locator('.react-flow__viewport').evaluate(e=>new DOMMatrix(getComputedStyle(e).transform).a)).toBeLessThan(1);
        await page.waitForTimeout(350);
      }
      await settle();
      const hit=await node.locator('.card-resize').evaluateAll(els=>els.map(e=>{
        const b=e.getBoundingClientRect();return e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
      }));
      expect(hit).toEqual(Array(8).fill(true));
      const b=await connectorSurfaceBox(page,src.id),d=await connectorSurfaceBox(page,dst.id);
      const x=side==='right'?b.x+b.width:side==='left'?b.x:b.x+b.width/2;
      const y=side==='bottom'?b.y+b.height:side==='top'?b.y:b.y+b.height/2;
      const control=entries.and(page.locator('[data-connector-side="'+side+'"]'));
      const r=(await control.boundingBox())!,sx=r.x+r.width/2,sy=r.y+r.height/2,tx=d.x+2,ty=d.y+d.height/2;
      const z=await page.locator('.react-flow__viewport').evaluate(e=>new DOMMatrix(getComputedStyle(e).transform).a);
      expect(Math.abs(Math.hypot(sx-x,sy-y)-10*z)).toBeLessThan(0.1);
      const send=(type:'touchStart'|'touchMove'|'touchEnd',k:number)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:sx+k*(tx-sx),y:sy+k*(ty-sy),id:1}]});
      const before=await workspace.state();
      if(touch){await send('touchStart',0);for(let i=1;i<=8;i++)await send('touchMove',i/8)}
      else{await page.mouse.move(sx,sy);await page.mouse.down();await page.mouse.move(tx,ty,{steps:8})}
      const preview=page.locator('.connector-preview > path');
      await expect(preview).toBeVisible();
      await expect(page.locator('.connector-snap-target')).toHaveAttribute('data-connector-item',dst.id);
      await expect(page.locator('.connector-snap-target')).toHaveAttribute('data-connector-side','left');
      const ends=await connectorSvgEnds(preview),events=await page.evaluate(()=>(window as any).pointerLog);
      log('preview',{side,hit,b,d,z,x,y,sx,sy,ends,events});
      expect(events.at(-1)).toEqual(['pointerdown',touch?'touch':'mouse',true,side]);
      expect(Math.hypot(ends.start.x-x,ends.start.y-y)).toBeLessThan(0.5);
      expect(Math.hypot(ends.end.x-d.x,ends.end.y-ty)).toBeLessThan(0.5);
      expect(commands).toHaveLength(0);expect(await workspace.state()).toEqual(before);
      if(side!=='bottom')await page.keyboard.press('Escape');
      else await page.screenshot({path:out+'-preview.png'});
      if(touch)await send('touchEnd',1);else await page.mouse.up();
      await expect(preview).toHaveCount(0);await settle();
      if(side!=='bottom'){
        expect(commands).toHaveLength(0);expect(await workspace.state()).toEqual(before);
        log('cancel',side);
      }
    }
    const line=page.locator('.canvas-connector[data-connector-id] > path');
    await expect(line).toHaveCount(1);await saved();
    const bound=await workspace.state();
    expect(commands.map(c=>c.type)).toEqual(['connector.create']);
    expect(bound.connectors).toHaveLength(1);
    expect(bound.connectors![0]).toMatchObject({start:{kind:'bound',itemId:src.id,side:'bottom'},end:{kind:'bound',itemId:dst.id,side:'left'}});
    log('bound',{commands,connectors:bound.connectors});
    await page.evaluate(id=>{
      const w=window as any;w.paths=[];
      const e=[...document.querySelectorAll<HTMLElement>('.react-flow__node')].find(e=>e.dataset.id===id)!.querySelector('.thought-card')!;
      function watch(){
        const path=document.querySelector<SVGPathElement>('.canvas-connector[data-connector-id] > path');
        const b=e.getBoundingClientRect();
        const a=path?.getPointAtLength(0),p=a&&new DOMPoint(a.x,a.y).matrixTransform(path!.getScreenCTM()!);
        w.paths.push({height:b.height,editing:!!e.querySelector('textarea'),error:p?Math.hypot(p.x-b.x-b.width/2,p.y-b.bottom):null});
        w.pathFrame=requestAnimationFrame(watch);
      }watch();
    },src.id);
    if(touch){await title.tap();await title.tap()}else await title.dblclick();
    await expect(node.locator('textarea.card-title')).toBeFocused();
    await page.keyboard.press('ControlOrMeta+End');await page.keyboard.press('Shift+Enter');await page.keyboard.insertText('第二行');
    await settle();await page.screenshot({path:out+'-edit.png'});
    await page.keyboard.press('Enter');
    const height=async()=>(await workspace.state()).cards.find(c=>c.id==='source')!.item.pose.height;
    await expect.poll(height).toBe(83);await saved();await settle();
    for(const [name,h]of [['撤销',59],['重做',83]]as const){
      const btn=page.getByRole('button',{name,exact:true});if(touch)await btn.tap();else await btn.click();
      await expect.poll(height).toBe(h);await saved();await settle();
    }
    const paths=await page.evaluate(()=>{const w=window as any;cancelAnimationFrame(w.pathFrame);return w.paths as {height:number;editing:boolean;error:number|null}[]});
    log('paths',paths);
    expect(paths.some(p=>p.editing)).toBe(true);
    expect(Math.max(...paths.map(p=>p.height))-Math.min(...paths.map(p=>p.height))).toBeGreaterThan(10);
    expect.soft(paths.filter(p=>p.error===null||p.error>0.5).slice(0,4),'bound trajectory').toEqual([]);
    const final=await workspace.state();
    expect(final.connectors).toEqual(bound.connectors);
    expect(commands.filter(c=>c.type==='connector.create')).toHaveLength(1);
    await page.reload();await expect(line).toHaveCount(1);await saved();
    expect(await workspace.state()).toEqual(final);expect(errors).toEqual([]);
    log('reopened',{commands,errors,connectors:final.connectors});
  });
});

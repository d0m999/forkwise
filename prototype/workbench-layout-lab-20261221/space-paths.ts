import {test,expect,place} from './writing-board-fixture';
import {appendFileSync} from 'node:fs';
import {startSpaceProbe,invalidFrames} from './space-probe';
import {installSpaceFit} from './space-fit';

for(const touch of [false,true])test.describe('regions-'+(touch?'touch':'fine'),()=>{
  test.use({hasTouch:touch,codexStreamingFixture:true});
  for(const path of ['columns','drag'])test(path,async({page,workspace})=>{
    const out=process.env.LAB_OUT+'/regions-'+(touch?'touch':'fine')+'-'+path;
    const save=(stage:string,data:unknown)=>appendFileSync(out+'.jsonl',JSON.stringify({stage,data})+'\n');
    const shot=(k:string)=>page.screenshot({path:out+'-'+k+'.png'});
    const button=(name:string)=>page.getByRole('button',{name,exact:true});
    const activate=(b:ReturnType<typeof button>)=>touch?b.tap():b.click();
    const resize=(width:number,height=800)=>page.setViewportSize({width,height});
    const settle=()=>page.evaluate(()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())))));
    const chat=page.locator('.agent-chat'),board=page.locator('.body-editor'),nav=page.locator('#project-navigation');
    const draft=chat.getByRole('textbox',{name:'消息'});
    const puts:unknown[]=[],errors:string[]=[];
    page.setDefaultTimeout(4400);
    page.on('pageerror',e=>errors.push(e.message));
    await page.context().route('**/*',r=>{
      if(new URL(r.request().url()).origin===workspace.origin)return r.continue();
      errors.push('external');return r.abort();
    });
    page.on('request',r=>{
      if(r.method()==='PUT'&&r.url().endsWith('/api/workspace/chat-layout'))puts.push(r.postDataJSON());
    });
    const widthPref=()=>page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('forkwise:writing-board-width:')).map(k=>localStorage.getItem(k)));
    const stored=async()=>await (await page.request.get(workspace.origin+'/api/workspace/chat-layout')).json();
    const cdp=await page.context().newCDPSession(page);
    const snap=async(k:string,visible:string,photo=true)=>{
      await settle();
      const v=await page.evaluate(()=>({now:(window as any).spaceNow(),frames:(window as any).spaceFrames()}));
      const n=v.now;
      save('space-'+k,{...v,prefs:[await stored(),await widthPref()],puts,errors});
      if(photo)await shot(k);
      expect.soft(invalidFrames(v.frames).slice(0,2),k+' transitions').toEqual([]);
      if(n.boardScroll)expect.soft(n.boardScroll[3]-n.boardScroll[1],k+' board area').toBeGreaterThan(0);
      if(n.transcript)expect.soft(n.transcript[3]-n.transcript[1],k+' transcript').toBeGreaterThan(0);
      const actual=(n.canvas?'C':'')+(n.board?'B':'')+(n.chat?'T':'');
      expect.soft(actual,k+' visible').toBe(visible);
      if(!n.modal){
        expect.soft(n.pinned,k+' pin').toBe(true);
        expect.soft(n.allocation,k+' available').not.toBe('no-fit');
        expect.soft(n.issues,k+' overlap').toEqual([]);
        expect.soft(n.railHits.flatMap((r:any)=>r.misses),k+' rail').toEqual([]);
      }
      const panels=[n.canvas,n.board,n.chat].filter(Boolean);
      for(let i=1;i<panels.length;i++)expect.soft(panels[i][0]-panels[i-1][2],k+' seams').toBeCloseTo(0,1);
      return n;
    };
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
    const visitFooter=async(stage:string)=>{
      const focus=nav.locator('.nav-heading button');
      await focus.focus();
      const items=[];
      for(let i=0;i<9;i++){
        await settle();
        const now=await page.evaluate(()=>(window as any).spaceNow());
        const f=now.children.find((b:any)=>b.focused);
        items.push({label:f?.label,visible:f?.visible,hits:f?.hits,scroll:now.navScroll});
        expect.soft(f?.hits,stage+' '+i+' hits').toBe(9);
        expect.soft(f?.visible,stage+' '+i+' visible').toBe(true);
        if(i<8)await page.keyboard.press('Tab');
      }
      save('footer-'+stage,items);
      await expect(nav.locator('[data-workspace-backup]')).toBeFocused({timeout:1300});
      await shot(stage+'-footer');
      const lang=nav.locator('button[data-language]');
      await activate(lang);
      await expect(lang).toHaveAttribute('aria-expanded','true',{timeout:1300});
      await page.keyboard.press('Escape');
      await expect(lang).toHaveAttribute('aria-expanded','false',{timeout:1300});
      await expect(lang).toBeFocused({timeout:1300});
    };
    try{
      await resize(1440);
      await place(page,'布局验证',460,330);
      await activate(button('切换到写字板'));
      await activate(button('与画布并排'));
      await activate(button('Codex 对话'));
      await activate(button('新建对话'));
      await expect(draft).toBeVisible();
      await activate(page.locator('.workspace-brand'));
      await activate(nav.locator('.nav-heading button'));
      await expect(nav.locator('.nav-heading button')).toHaveAttribute('aria-pressed','true');
      save('install',await page.evaluate(installSpaceFit));
      await settle();
      await page.evaluate(startSpaceProbe);
      await snap('initial','CBT');
      const prefs=[await stored(),await widthPref(),puts.length];
      if(path==='columns'){
        const body=page.getByRole('textbox',{name:'卡片正文'});
        await activate(body);
        await page.keyboard.insertText('原卡正文');
        await draft.fill('保留草稿');
        await resize(959);
        await snap('board-959','BT');
        await resize(799);
        await snap('chat-799','T');
        await expect.soft(draft).toBeFocused({timeout:1300});
        await resize(1440);
        await snap('restore','CBT');
        const pos=await page.evaluate(()=>{
          for(let y=590;y>=170;y-=20)for(let x=510;x>=60;x-=20)if(document.elementFromPoint(x,y)?.matches('.react-flow__pane'))return{x,y};
        });
        expect(pos).toBeTruthy();
        if(touch)await page.touchscreen.tap(pos!.x,pos!.y);else await page.mouse.click(pos!.x,pos!.y);
        await draft.press('End');await page.keyboard.insertText('乙');
        for(const width of [961,960,959,851,850,801,800,799,800,959,960,1440]){
          await resize(width);
          await snap('canvas-'+width+'-'+(puts.length)+'-'+(++serial),width>=960?'CBT':width>=800?'CT':'T',[960,959,800,799].includes(width));
        }
        await expect(draft).toHaveText('保留草稿乙');
        await expect(body).toContainText('原卡正文');
        expect([await stored(),await widthPref(),puts.length]).toEqual(prefs);
        await resize(900);await settle();
        await activate(button('切换到写字板'));
        await snap('switch-board','BT');
        await resize(799);
        await snap('single-board','B');
        await resize(900);await settle();
        await activate(button('切换到画布'));
        await snap('switch-canvas','CT');
        await activate(button('关闭对话面板'));
        await resize(1440);await snap('closed','CB');
        await expect.poll(async()=>(await stored()).visible).toBe(false);
      }else{
        await drag('.chat-divider',-48,true);await snap('chat-cancel','CBT');
        await drag('.chat-divider',-48,false);await snap('chat-resize','CBT');
        await drag('.board-resizer',-48,true);await snap('board-cancel','CBT');
        await drag('.board-resizer',-48,false);await snap('board-resize','CBT');
        const next=[await stored(),await widthPref(),puts.length];
        await resize(960);await snap('min','CBT');
        await visitFooter('min');
        for(const main of [699,700,701,700,699]){
          await resize(408+main);
          const v=await snap('main-'+main+'-'+(++serial),'CBT',false);
          expect.soft(v.chat[0]).toBe(main);
        }
        await resize(1440);await snap('return','CBT');
        expect([await stored(),await widthPref(),puts.length]).toEqual(next);
        await activate(button('切换到画布'));
        await resize(800,481);await settle();
        await page.locator('.chat-divider').press('End');await snap('short','CT');
        await visitFooter('short');
        if(touch){
          const flow=()=>page.evaluate(()=>(window as any).__viewportLab.getViewport());
          const before=await flow();
          for(const name of ['canvas-tool-dock','chat-context-tools']){
            const tools=page.locator('.'+name);
            const read=()=>tools.evaluate(el=>{
              const box=el.getBoundingClientRect();
              const buttons=[...el.querySelectorAll('button')].filter(b=>b.offsetWidth&&b.checkVisibility({visibilityProperty:true,opacityProperty:true})&&(b.getAttribute('aria-label')||b.innerText));
              return {box:box.toJSON(),left:el.scrollLeft,max:el.scrollWidth-el.clientWidth,buttons:buttons.map(b=>{
                const p=b.getBoundingClientRect();
                const hits=[4,p.width/2,p.width-4].flatMap(x=>[4,p.height/2,p.height-4].map(y=>b.contains(document.elementFromPoint(p.left+x,p.top+y)))).filter(Boolean).length;
                return {hits,name:b.getAttribute('aria-label')||b.innerText};
              })};
            });
            const first=await read(),samples=[first];
            for(const dir of [1,-1]){
              for(let pass=0;pass<4;pass++){
                const r=await read();
                if((dir===1?r.max-r.left:r.left)<=1)break;
                const y=(r.box.top+r.box.bottom)/2,x=dir===1?r.box.right-9:r.box.left+9;
                for(let i=0;i<=20;i++){
                  await cdp.send('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',touchPoints:[{x:x-dir*i*7,y,id:1}]});
                  await page.evaluate(()=>new Promise(requestAnimationFrame));
                  samples.push(await read());
                }
                await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await settle();
                samples.push(await read());
              }
              if(dir===1){
                await expect.poll(async()=>(await read()).left).toBe(first.max);
                await settle();
                const atEnd=await read();
                save('rest-'+name,atEnd);
                expect(atEnd.buttons.at(-1)?.hits).toBe(9);
                await shot('scroll-'+name);
                expect((await read()).left).toBe(first.max);
              }
            }
            const final=await read();
            const all=first.buttons.map((b,i)=>[b.name,samples.find(r=>r.buttons[i]?.hits===9)?.left??null]);
            save('scroll-'+name,{first,all,final,max:Math.max(...samples.map(s=>s.left)),flow:await flow()});
            expect.soft(first.buttons.length).toBe(name==='canvas-tool-dock'?11:2);
            expect.soft(all.filter(a=>a[1]===null),name).toEqual([]);
            expect.soft(final.left).toBe(0);
            expect.soft(await flow()).toEqual(before);
          }
        }
        await drag('.chat-divider',48,true);await snap('short-cancel','CT');
        await drag('.chat-divider',48,false);await snap('short-drag','CT');
        await resize(520,720);
        await expect(nav).toHaveAttribute('aria-modal','true',{timeout:1600});
        await settle();
        expect(await page.locator('.workspace-main').evaluate(e=>e.hasAttribute('inert'))).toBe(true);
        await shot('modal');
        await page.keyboard.press('Escape');
        await expect(nav).toHaveCount(0);
        await expect(page.locator('.workspace-brand')).toBeFocused();
      }
      expect(errors).toEqual([]);
    }finally{
      await shot('last');
      save('finish',{errors,puts});
      await cdp.detach();
    }
  });
});
let serial=0;

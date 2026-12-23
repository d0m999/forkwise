import {test,expect} from './writing-board-fixture';
import {appendFileSync} from 'node:fs';
import type {Page, Locator} from '@playwright/test';

const out=process.env.LAB_OUT!;
function record(name:string,v:any){appendFileSync(out+'/'+name+'.jsonl', JSON.stringify(v)+'\n')}
async function settle(page:Page){
  await page.evaluate(()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())))));
}
function measure(){
  const get=(s:string)=>document.querySelector<HTMLElement>(s);
  const visible=(e:HTMLElement|null)=>!!e&&!!e.getClientRects().length&&e.checkVisibility({opacityProperty:true,visibilityProperty:true})&&getComputedStyle(e).clipPath!=='inset(50%)';
  const box=(s:string)=>{const e=get(s);if(!e||!visible(e))return null;const {x,y,width,height}=e.getBoundingClientRect();return {x,y,width,height}};
  const points=(s:string)=>{const b=box(s),e=get(s);if(!b)return 0;return [6,b.width/2,b.width-6].flatMap(x=>[6,b.height/2,b.height-6].map(y=>e!.contains(document.elementFromPoint(b.x+x,b.y+y)))).filter(Boolean).length};
  const snap='[data-snap-tool]',cta='.workspace-empty button',tip=snap+' .canvas-tool-hint';
  const boxes={canvas:box('.canvas'),nav:box('#project-navigation'),style:box('.creation-tools.connector-style-panel'),quick:box('.canvas-quick-tools'),dock:box('.canvas-tool-dock'),cta:box(cta),icon:box(cta+' svg'),title:box('.workspace-empty h2'),desc:box('.workspace-empty p'),tip:box(tip),snap:box(snap),region:box('.lab-hint-region'),zoom:box('.canvas-zoom-tools'),divider:box('.chat-divider')};
  const errors:string[]=[];
  const cross=(a:any,b:any)=>a&&b&&Math.min(a.x+a.width,b.x+b.width)>Math.max(a.x,b.x)&&Math.min(a.y+a.height,b.y+b.height)>Math.max(a.y,b.y);
  const inside=(a:any,b:any)=>a&&b&&a.x>=b.x-.01&&a.y>=b.y-.01&&a.x+a.width<=b.x+b.width+.01&&a.y+a.height<=b.y+b.height+.01;
  for(const k of ['cta','style','nav','quick','dock','snap','zoom','divider'] as const)if(!boxes[k])errors.push('missing-'+k);
  if(!get('.nav-heading [aria-pressed=true]'))errors.push('unpinned');
  if(boxes.icon?.width!==16||boxes.icon?.height!==16)errors.push('icon');
  for(const k of ['tip','cta','nav','style','quick','dock','zoom'] as const){
    if(boxes[k]&&!inside(boxes[k],boxes.canvas))errors.push('outside-'+k);
  }
  for(const [a,b] of [['tip','cta'],['tip','nav'],['tip','style'],['tip','quick'],['tip','dock'],['cta','nav'],['cta','style'],['cta','quick'],['cta','divider'],['cta','dock'],['nav','style'],['nav','quick'],['nav','dock'],['style','quick'],['style','dock']] as const)
    if(cross(boxes[a],boxes[b]))errors.push(a+'-'+b);
  const hits=points(cta);
  if(hits!==9)errors.push('hits');
  const lines:any={};
  for(const [k,s] of Object.entries({tip,cta,title:'.workspace-empty h2',desc:'.workspace-empty p'})){
    const e=get(s);if(!e||!visible(e))continue;
    const walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
    const parts=[];
    while(walker.nextNode()){
      if(!walker.currentNode.textContent?.trim())continue;
      const range=new Range();range.selectNodeContents(walker.currentNode);
      for(const l of range.getClientRects()){
        if(!l.width||!l.height)continue;
        parts.push([l.x,l.y,l.width,l.height]);
        if(!inside(l,boxes.canvas))errors.push(k+'-text-outside');
        if(k==='tip'||k==='cta'){
          if(!inside(l,boxes[k]))errors.push(k+'-text-overflow');
        }else for(const j of ['tip','nav','style','quick','dock','cta'] as const)
          if(cross(l,boxes[j]))errors.push(k+'-text-'+j);
      }
    }
    lines[k]=parts;
    if(!parts.length)errors.push(k+'-no-text');
  }
  if(boxes.tip&&getComputedStyle(get(tip)!).pointerEvents!=='none')errors.push('tip-pointer');
  if(document.documentElement.scrollWidth>innerWidth||document.documentElement.scrollHeight>innerHeight)errors.push('scroll');
  return {boxes,lines,hits,tip:get(tip)?.textContent,errors:[...new Set(errors)],compact:get('.workspace')?.hasAttribute('data-compact-navigation'),expanded:get('.connector-style-summary')?.getAttribute('aria-expanded'),pointer:matchMedia('(pointer:coarse)').matches?'touch':'fine',focused:get(snap)===document.activeElement,hover:get(snap)?.matches(':hover'),active:document.activeElement?.getAttribute('aria-label'),floating:get(tip)?.dataset.floatingHint};
}
test.use({codexStreamingFixture:true});
for(const touch of [false,true])for(const en of [false,true])test.describe((touch?'touch':'fine')+'-'+(en?'en':'zh'),()=>{
  test.use({hasTouch:touch});
  test('空间、焦点和命中',async({page,workspace})=>{
    const name=(touch?'touch':'fine')+'-'+(en?'en':'zh');
    const actual=(l:Locator)=>touch?l.tap({timeout:1800}):l.click({timeout:1800});
    const faults:string[]=[];
    page.on('pageerror',e=>faults.push(e.message));
    const external:string[]=[];
    await page.context().route('**/*',r=>{const url=new URL(r.request().url());if(url.origin!==workspace.origin){external.push(url.origin);return r.abort()}return r.continue()});
    for(let i=0;i<11;i++)await workspace.execute(page,{commandId:crypto.randomUUID(),projectId:crypto.randomUUID(),type:'project.create',expected:null,payload:{name:'Operating income and multiple scenarios · 经营利润与敏感度比较 '+i,workspaceDirectory:{mode:'default'}}});
    await page.reload();
    await page.route('**/api/agent-chat/status*',r=>r.fulfill({json:{loggedIn:false,modelAvailable:false}}));
    const nav=page.locator('#project-navigation'),dock=page.locator('.canvas-tool-dock'),snap=page.locator('[data-snap-tool]'),style=page.locator('.connector-style-summary'),divider=page.locator('.chat-divider');
    const tool=(cn:string,eng:string)=>dock.getByRole('button',{name:en?eng:cn,exact:true});
    await actual(page.getByRole('button',{name:'Codex 对话',exact:true}));
    await actual(page.locator('.workspace-brand'));
    if(en){
      await actual(nav.getByRole('button',{name:'语言',exact:true}));
      await actual(nav.getByRole('button',{name:'English',exact:true}));
    }
    await actual(nav.getByRole('button',{name:en?'Keep open':'保持展开',exact:true}));
    const rows=nav.locator('.project-nav-list button');
    const before=await workspace.state();
    const checks=[];
    for(const [w,h] of [[400,481],[400,540],[400,541],[400,640],[400,641],[699,640],[699,641],[700,640],[700,641],[701,640],[701,641],[768,720]] as const){
      await page.setViewportSize({width:w===400?800:w+320,height:h});
      await divider.press(w===400?'End':'Home');
      await expect(page.locator('.canvas')).toHaveCSS('width',w+'px',{timeout:2500});
      await rows.first().press('End');
      const row=await rows.last().evaluate(e=>{
        const r=e.getBoundingClientRect();return {focus:document.activeElement===e,full:[e.parentElement!,e.closest('#project-navigation')!].every(a=>{const b=a.getBoundingClientRect();return b.top<=r.top&&b.bottom>=r.bottom}),scroll:e.parentElement!.scrollTop};
      });
      await rows.last().press('Home');
      for(const expand of [false,true]){
        const key=name+'-'+w+'x'+h+'-'+(expand?'open':'shut'),errors=[];
        if(await style.getAttribute('aria-expanded')!==String(expand)){
          try{await actual(style)}catch{errors.push('style-input')}
        }
        if(!touch)await page.mouse.move(page.viewportSize()!.width-20,75);
        await divider.focus();await settle(page);
        const base=await page.evaluate(measure);
        await tool('移动','Pan').press('Tab');await settle(page);
        const hint=await page.evaluate(measure);
        if(!hint.focused||!hint.boxes.tip||!hint.lines.tip?.length)errors.push('focus-tip');
        if(hint.pointer!==(touch?'touch':'fine')||hint.boxes.canvas?.width!==w||hint.expanded!==String(expand))errors.push('state');
        if(!row.full||!row.focus)errors.push('row');
        for(const k of ['cta','nav','quick','style'] as const)if(JSON.stringify(base.boxes[k])!==JSON.stringify(hint.boxes[k]))errors.push('move-'+k);
        if(en||errors.length||hint.errors.length)await page.screenshot({path:out+'/'+key+'.png'});
        await page.keyboard.press('Tab');await settle(page);
        const away=await page.evaluate(measure);
        if(away.boxes.tip)errors.push('tip-after-tab');
        let hover=null;
        if(!touch){
          const r=hint.boxes.snap!;
          await page.mouse.move(r.x+r.width/2,r.y+r.height/2);await settle(page);hover=await page.evaluate(measure);
          if(!hover.hover||!hover.boxes.tip)errors.push('hover');
          if(JSON.stringify(base.boxes.cta)!==JSON.stringify(hover.boxes.cta))errors.push('hover-move');
          await page.mouse.move(page.viewportSize()!.width-20,75);await settle(page);
          if((await page.evaluate(measure)).boxes.tip)errors.push('tip-after-leave');
        }
        await tool('移动','Pan').press('Tab');await settle(page);
        const target=hint.boxes.cta;
        if(target){
          const x=target.x+target.width/2,y=target.y+target.height/2;
          if(touch)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y);
          await settle(page);
          if(await tool('卡片','Card').getAttribute('aria-pressed')!=='true')errors.push('placement');
          else{
            await page.keyboard.press('Escape');await settle(page);
            if(await tool('选择','Select').getAttribute('aria-pressed')!=='true')errors.push('escape');
          }
        }
        const failures=[...new Set([...errors,...base.errors,...hint.errors,...away.errors,...(hover?.errors||[])])];
        record('geometry',{key,w,h,expand,row,base,hint,away,hover,failures});
        if(failures.length)checks.push({key,failures});
      }
    }
    expect(external).toEqual([]);expect(faults).toEqual([]);
    expect((await workspace.state()).project.revision).toBe(before.project.revision);
    expect(checks).toEqual([]);
  });
});

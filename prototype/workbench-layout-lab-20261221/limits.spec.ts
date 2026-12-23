import {test,expect} from './writing-board-fixture';
import {appendFileSync} from 'node:fs';
import type {Page} from '@playwright/test';
const out=process.env.LAB_OUT!;
function record(name:string,data:unknown){appendFileSync(out+'/'+name+'.jsonl',JSON.stringify(data)+'\n')}
test.use({codexStreamingFixture:true});
async function ready(page:Page,workspace:any){
  page.setDefaultTimeout(3500);
  for(let i=0;i<11;i++)await workspace.execute(page,{commandId:crypto.randomUUID(),projectId:crypto.randomUUID(),type:'project.create',expected:null,payload:{name:'Research and investments · 研究 '+i,workspaceDirectory:{mode:'default'}}});
  await page.reload();
  await page.route('**/api/agent-chat/status*',r=>r.fulfill({json:{loggedIn:false,modelAvailable:false}}));
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  await page.locator('.workspace-brand').click();
  const nav=page.locator('#project-navigation');
  await nav.getByRole('button',{name:'语言',exact:true}).click();
  await nav.getByRole('button',{name:'English',exact:true}).click();
  await nav.getByRole('button',{name:'Keep open',exact:true}).click();
  await page.setViewportSize({width:800,height:481});
  await page.locator('.chat-divider').press('End');await expect(page.locator('.canvas')).toHaveCSS('width','400px');
  await page.locator('.connector-style-summary').click();
  await expect(page.locator('.connector-style-summary')).toHaveAttribute('aria-expanded','true');
}
for(const touch of [false,true])test.describe(touch?'touch':'fine',()=>{
  test.use({hasTouch:touch});
  test('短屏收纳后的实际可达性',async({page,workspace})=>{
    await ready(page,workspace);
    const state=async()=>page.evaluate(()=>{
      function inspect(parent:string,children:string){
        const n=document.querySelector<HTMLElement>(parent)!,b=n.getBoundingClientRect();
        return {scroll:[n.scrollLeft,n.scrollTop],extent:[n.scrollWidth-n.clientWidth,n.scrollHeight-n.clientHeight],items:[...n.querySelectorAll<HTMLElement>(children)].map(e=>{
          const r=e.getBoundingClientRect(),cx=r.x+r.width/2,cy=r.y+r.height/2;
          return {text:e.getAttribute('aria-label')||e.innerText,whole:r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom,hit:e.contains(document.elementFromPoint(cx,cy)),cx,cy};
        })};
      }
      return {nav:inspect('#project-navigation','.project-nav-workspace button'),dock:inspect('.canvas-tool-dock','.canvas-tool-button'),style:inspect('.connector-style-panel','select')};
    });
    const initial=await state(),session=await page.context().newCDPSession(page);
    const drag=async(x:number,y:number,dx:number,dy:number)=>{
      if(touch){
        const send=async(type:'touchStart'|'touchMove'|'touchEnd',i:number)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:x+i*dx/12,y:y+i*dy/12,id:1}]});
        await send('touchStart',0);
        for(let i=1;i<=12;i++){await send('touchMove',i);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(r)))}
        await send('touchEnd',12);
      }else{await page.mouse.move(x,y);await page.mouse.wheel(-dx,-dy)}
      await page.waitForTimeout(240);
    };
    const nav=page.locator('#project-navigation'),dock=page.locator('.canvas-tool-dock');
    const n=(await nav.boundingBox())!,d=(await dock.boundingBox())!;
    if(initial.nav.extent[1]>0)await drag(n.x+n.width-9,n.y+n.height-14,0,-Math.round(n.height*.9));
    if(initial.dock.extent[0]>0)await drag(d.x+d.width-25,d.y+d.height/2,-Math.round(d.width*.7),0);
    const end=await state();
    record('reach',{touch,initial,end});
    await page.screenshot({path:out+'/scrolled-'+touch+'.png'});
    const lang=end.nav.items[2]!;
    if(lang.hit&&lang.whole){
      if(touch)await page.touchscreen.tap(lang.cx,lang.cy);else await page.mouse.click(lang.cx,lang.cy);
      await expect(nav.locator('.language-options')).toBeVisible({timeout:1600});
      await page.keyboard.press('Escape');
    }
    expect(end.nav.items).toHaveLength(6);
    expect(end.nav.items.filter(x=>!x.hit||!x.whole)).toEqual([]);
    expect(end.dock.items.at(-1)).toMatchObject({hit:true,whole:true});
  });
  test('伸缩压力与遮挡负对照',async({page,workspace})=>{
    await ready(page,workspace);
    const measure=()=>page.evaluate(()=>{
      const e=document.querySelector('.workspace-empty button')!,c=e.getBoundingClientRect(),q=document.querySelector('.canvas-quick-tools')!.getBoundingClientRect();
      const hits=[6,c.width/2,c.width-6].flatMap(x=>[6,c.height/2,c.height-6].map(y=>e.contains(document.elementFromPoint(c.x+x,c.y+y)))).filter(Boolean).length;
      return {width:c.width,right:c.right,left:c.left,quickRight:q.right,hits,icon:e.querySelector('svg')!.getBoundingClientRect().width};
    });
    const initial=await measure();
    await page.evaluate(()=>{
      const e=document.querySelector('.workspace-empty button')!,b=e.getBoundingClientRect();
      const cover=document.createElement('div');cover.id='lab-occluder';cover.style.cssText='pointer-events:auto;position:fixed;z-index:999999;background:#d75638;';
      Object.assign(cover.style,{left:b.x+'px',top:b.y+'px',width:b.width+'px',height:b.height+'px'});document.body.append(cover);
    });
    const covered=await measure();
    await page.evaluate(()=>{
      document.querySelector('#lab-occluder')!.remove();
      const quick=document.querySelector('.canvas-quick-tools')!,button=document.createElement('button');
      button.className='canvas-tool-button';button.textContent='+';button.setAttribute('aria-label','Synthetic control');
      quick.append(button);
    });
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
    const added=await measure();
    await page.screenshot({path:out+'/extra-'+touch+'.png'});
    record('extra',{touch,initial,covered,added});
    expect(initial.hits).toBe(9);expect(covered.hits).toBe(0);
    expect(added.quickRight).toBeLessThanOrEqual(added.left);
    expect(added.hits).toBe(9);expect(added.icon).toBe(16);
  });
});

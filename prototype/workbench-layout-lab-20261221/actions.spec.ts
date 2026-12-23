import {test,expect,place} from './writing-board-fixture';
import {appendFileSync} from 'node:fs';
const out=process.env.LAB_OUT!;
function save(k:string,data:any){appendFileSync(out+'/'+k+'.jsonl',JSON.stringify(data)+'\n')}
test.use({codexStreamingFixture:true});
test.beforeEach(async({page})=>{page.setDefaultTimeout(3500);await page.route('**/api/agent-chat/status*',r=>r.fulfill({json:{loggedIn:false,modelAvailable:false}}))});
for(const touch of [true,false])test.describe(touch?'touch':'fine',()=>{
  test.use({hasTouch:touch});
  test('菜单外单击、建卡落点、重启与撤销',async({page,workspace})=>{
    const act=(l:any)=>touch?l.tap():l.click();
    const more=page.locator('.canvas-quick-tools button[aria-haspopup=menu]');
    const menu=page.locator('.canvas-snapshot-menu');
    const requests:string[]=[];
    page.on('request',r=>{if(r.url().endsWith('/api/mapping/execute'))requests.push(r.postDataJSON().type)});
    await act(more);await expect(menu).toBeVisible();
    await page.screenshot({path:out+'/outside-'+touch+'.png'});
    await act(page.locator('.workspace-empty button'));
    await expect(menu).toBeHidden({timeout:1500});
    const card=page.getByRole('button',{name:'卡片',exact:true});
    await expect(card).toHaveAttribute('aria-pressed','true',{timeout:1500});
    expect((await workspace.state()).cards).toHaveLength(0);
    const point={x:250,y:245};
    if(touch)await page.touchscreen.tap(point.x,point.y);else await page.mouse.click(point.x,point.y);
    const title=page.getByLabel('卡片标题',{exact:true});
    await expect(title).toBeFocused({timeout:2000});
    await title.fill('唯一落点');await title.press('Enter');
    const titles=async()=> (await workspace.state()).cards.map(c=>c.title);
    await expect.poll(titles,{timeout:2500}).toEqual(['唯一落点']);
    expect(requests.filter(k=>k==='thought.create')).toHaveLength(1);
    await workspace.restart();await page.reload();
    await expect(page.locator('.title-button')).toHaveText('唯一落点');
    expect((await workspace.state()).cards[0]!.item.pose).toMatchObject(point);
    await act(page.locator('.canvas-quick-tools button[aria-label=撤销]'));
    await expect.poll(titles,{timeout:2500}).toEqual([]);
    save('outside',{touch,requests,titles:await titles()});
  });
});
test('复制菜单的键盘漫游与焦点恢复',async({page,workspace})=>{
  await place(page,'单张');
  const more=page.getByRole('button',{name:'更多操作',exact:true}),menu=page.locator('.canvas-snapshot-menu');
  const states:any[]=[];
  for(const key of ['Enter','End','Home','ArrowDown','ArrowUp','ArrowUp','Escape']){
    if(key==='Enter')await more.press(key);else await page.keyboard.press(key);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const state=await page.evaluate(()=>{const e=document.activeElement;return {label:e?.getAttribute('aria-label')??e?.textContent?.slice(0,40),idx:[...document.querySelectorAll('.canvas-snapshot-menu button')].findIndex(x=>x===e),count:document.querySelectorAll('.canvas-snapshot-menu button').length}});
    states.push(state);save('keys',{key,state});
    if(key==='ArrowDown')await page.screenshot({path:out+'/keyboard.png'});
  }
  await expect(menu).toBeHidden({timeout:1500});await expect(more).toBeFocused({timeout:1500});
  const n=states[0].count;expect(n).toBeGreaterThan(2);expect(states.map(s=>s.idx)).toEqual([0,n-1,0,1,0,n-1,-1]);
  await more.press('Enter');await page.getByRole('menuitem',{name:'复制副本',exact:true}).click();
  await expect.poll(async()=>(await workspace.state()).cards.length,{timeout:3000}).toBe(2);
});
test('Tab 可以从打开的更多菜单移到其他控件',async({page,workspace})=>{
  const more=page.getByRole('button',{name:'更多操作',exact:true});
  await more.press('Enter');
  const menu=page.locator('.canvas-snapshot-menu');
  await expect(menu).toBeVisible();await expect(menu.locator('button').first()).toBeFocused({timeout:1500});
  await page.keyboard.press('Tab');
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  save('tab',await page.evaluate(()=>({inMenu:!!document.activeElement?.closest('[role=menu]'),active:document.activeElement?.outerHTML.slice(0,140)})));
  await expect(menu).toBeHidden({timeout:1200});
  expect((await workspace.state()).cards).toHaveLength(0);
});
test('实拖分隔条跨越 700px 并返回，且焦点行散开可达',async({page,workspace})=>{
  await page.setViewportSize({width:1100,height:641});
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  await page.locator('.workspace-brand').click();
  await page.getByRole('button',{name:'保持展开',exact:true}).click();
  const divider=page.locator('.chat-divider');
  await divider.press('Home');
  await expect(page.locator('.canvas')).toHaveCSS('width','780px');
  const d=(await divider.boundingBox())!,x=d.x+d.width/2,y=d.y+d.height/2;
  const cdp=await page.context().newCDPSession(page);await cdp.send('Performance.enable');
  const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.filter(m=>['LayoutCount','LayoutDuration','RecalcStyleCount','RecalcStyleDuration','ScriptDuration','TaskDuration'].includes(m.name)).map(m=>[m.name,m.value]));
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  const frames:any[]=[];
  await page.mouse.move(x,y);await page.mouse.down();const start=await metrics();
  for(const dx of [10,30,50,65,76,78,79,80,81,82,90,110,130,150,175,195,200,195,150,110,85,81,80,79,75,60,35,10,0]){
    await page.mouse.move(x-dx,y);
    const sample=await page.evaluate(async()=>{
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const box=(s:string)=>document.querySelector(s)!.getBoundingClientRect();
      const canvas=box('.canvas'),nav=box('#project-navigation'),style=box('.connector-style-panel'),quick=box('.canvas-quick-tools'),cta=box('.workspace-empty button');
      const h=(a:DOMRect,b:DOMRect)=>Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)&&Math.min(a.right,b.right)>Math.max(a.left,b.left);
      const pts=[6,cta.width/2,cta.width-6].flatMap(dx=>[6,cta.height/2,cta.height-6].map(dy=>!!document.elementFromPoint(cta.x+dx,cta.y+dy)?.closest('.workspace-empty button')));
      return {width:canvas.width,cta:[cta.x,cta.y],hits:pts.filter(Boolean).length,conflict:[nav,style,quick].some(r=>h(r,cta)),compact:document.querySelector('.workspace')?.hasAttribute('data-compact-navigation')};
    });
    frames.push({dx,...sample});
  }
  await page.mouse.up();
  const end=await metrics();
  save('drag',{frames,errors,metrics:Object.fromEntries(Object.entries(end).map(([k,v])=>[k,Number(v)-Number(start[k])]))});
  expect(errors).toEqual([]);expect(frames.filter(f=>f.hits!==9||f.conflict||f.width!==780-f.dx)).toEqual([]);
  await page.setViewportSize({width:800,height:481});await divider.press('End');
  const nav=page.locator('#project-navigation'),footer=nav.locator('.project-nav-workspace button');
  await nav.locator('.project-nav-list button').first().press('Home');
  const reached=[];const visible=[];
  for(let i=0;i<14;i++){
    await page.keyboard.press('Tab');
    const item=await nav.evaluate(n=>{
      const e=document.activeElement as HTMLElement;
      if(!n.contains(e))return null;
      const r=e.getBoundingClientRect(),b=n.getBoundingClientRect();
      return {text:e.innerText,footer:!!e.closest('.project-nav-workspace'),whole:r.top>=b.top&&r.bottom<=b.bottom&&r.left>=b.left&&r.right<=b.right,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),scroll:n.scrollTop};
    });
    if(!item)break;visible.push(item);if(item.footer)reached.push(item.text);
  }
  save('nav',{visible,count:await footer.count()});expect(reached).toHaveLength(await footer.count());expect(visible.filter(item=>!item.whole||!item.hit)).toEqual([]);
});

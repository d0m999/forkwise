import {test,expect} from './writing-board-fixture';
import {appendFileSync} from 'node:fs';
const record=(k:string,x:unknown)=>appendFileSync(process.env.LAB_OUT+'/'+k+'.jsonl',JSON.stringify(x)+'\n');
test.use({codexStreamingFixture:true});
test.describe('触屏压力复核',()=>{
  test.use({hasTouch:true});
  test('实际加宽一格后点击建卡右侧',async({page,workspace})=>{
    await page.route('**/api/agent-chat/status*',r=>r.fulfill({json:{loggedIn:false,modelAvailable:false}}));
    await page.getByRole('button',{name:'Codex 对话',exact:true}).tap();await page.locator('.workspace-brand').tap();
    const nav=page.locator('#project-navigation');
    await nav.getByRole('button',{name:'语言',exact:true}).tap();await nav.getByRole('button',{name:'English',exact:true}).tap();
    await nav.getByRole('button',{name:'Keep open',exact:true}).tap();await page.setViewportSize({width:800,height:481});
    await page.locator('.chat-divider').press('End');await page.locator('.connector-style-summary').tap();
    await expect(page.locator('.canvas')).toHaveCSS('width','400px');
    await page.evaluate(()=>{
      const button=document.createElement('button');button.className='canvas-tool-button';button.textContent='+';
      document.querySelector('.canvas-quick-tools')!.append(button);
      (window as any).edge=[];
      for(const type of ['pointerdown','click'])window.addEventListener(type,(e:any)=>(window as any).edge.push({type,target:e.target.className,divider:!!e.target.closest('.chat-divider'),trusted:e.isTrusted}),true);
    });
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r)))));
    const box=(await page.locator('.workspace-empty button').boundingBox())!,x=box.x+box.width-6,y=box.y+box.height/2;
    const hit=await page.evaluate(([x,y])=>document.elementFromPoint(x!,y!)?.className,[x,y]);
    await page.touchscreen.tap(x,y);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const pressed=await page.getByRole('button',{name:'Card',exact:true}).getAttribute('aria-pressed');
    record('edge',{x,y,hit,pressed,events:await page.evaluate(()=>(window as any).edge),cards:(await workspace.state()).cards.length});
    expect(pressed).toBe('true');
  });
});
test('先选工具再进入已有文字，编辑中首击只退出',async({page,workspace})=>{
  await workspace.execute(page,{commandId:crypto.randomUUID(),projectId:(await workspace.state()).project.id,type:'text.create',expected:null,payload:{id:'original',content:{runs:[{text:'原文字'}],fontSize:18,lineHeight:1.5,align:'left',widthMode:'fixed',width:190},pose:{x:200,y:230,width:190,height:27}}});
  await page.reload();await page.getByRole('button',{name:'卡片',exact:true}).click();
  const text=page.locator('.canvas-text-content'),editor=page.locator('.canvas-text-input');
  for(let n=0;n<100&&!(await text.evaluate(e=>document.activeElement===e));n++)await page.keyboard.press('Tab');
  await expect(text).toBeFocused({timeout:1500});await page.keyboard.press('Enter');await expect(editor).toBeFocused({timeout:1800});
  await editor.press('End');await page.keyboard.insertText('改后');await page.mouse.click(450,400);
  await expect(text).toHaveText('原文字改后');
  const count=(await workspace.state()).cards.length;expect(count).toBe(0);
  await page.mouse.click(620,410);await expect(page.getByLabel('卡片标题',{exact:true})).toBeFocused({timeout:2300});
  await page.keyboard.press('Enter');await expect(page.getByRole('status')).toHaveText('已保存到本机');
  const cards=(await workspace.state()).cards;record('active',{count,after:cards.length,pose:cards[0]?.item.pose});
  expect(cards).toHaveLength(1);expect(cards[0]!.item.pose).toMatchObject({x:620,y:410});
});

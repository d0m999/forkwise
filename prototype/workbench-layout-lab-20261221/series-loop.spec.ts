import {test,expect} from './writing-board-fixture';
import {connectorCardPair, connectorGesture, connectorSurfaceBox, connectorSvgEnds} from './connector-ui-fixture';
import {appendFileSync} from 'node:fs';
test('三个对象长文附件环路缩放与重开',async({page,workspace})=>{
  await page.setViewportSize({width:1440,height:900});
  const {a,b}=await connectorCardPair(page,workspace);
  const projectId=(await workspace.state()).project.id;
  const body='复合节点内容含数字123与中文。'.repeat(200);
  await workspace.execute(page,{type:'thought.create',projectId,expected:null,commandId:crypto.randomUUID(),
    payload:{id:'long-node',title:'附件环路',text:body,x:130,y:460}});
  const layout=page.waitForResponse(r=>r.url().endsWith('/api/mapping/execute')&&r.request().postDataJSON()?.type==='card.layout');
  await page.reload();expect((await layout).status()).toBe(200);
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  const c=(await workspace.state()).cards.find(v=>v.id==='long-node')!;
  const ids=[a,b,c].map(v=>v.item.id);
  await page.locator('.react-flow__node[data-id="'+c.item.id+'"] .title-button').click();
  await page.getByRole('button',{name:'更多',exact:true}).click();
  const choose=page.waitForEvent('filechooser');
  await page.getByRole('dialog',{name:'更多'}).getByRole('button',{name:'添加附件'}).click();
  await (await choose).setFiles({name:'节点说明.txt',mimeType:'text/plain',buffer:Buffer.from('synthetic')});
  await expect(page.getByRole('button',{name:'打开 节点说明.txt',exact:true})).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  const coords=async()=>Promise.all(ids.map(async id=>{
    const r=await connectorSurfaceBox(page,id);
    return {x:r.x+r.width,y:r.y+r.height/2};
  }));
  const points=await coords();
  for(let i=0;i<3;i++){
    const j=(i+1)%3;
    await connectorGesture(page,workspace,points[i]!,points[j]!,{
      start:{kind:'bound',itemId:ids[i]!,side:'right'},end:{kind:'bound',itemId:ids[j]!,side:'right'},
      screenStart:points[i]!,screenEnd:points[j]!
    });
  }
  const prior=await workspace.state();
  expect(prior.cards.find(item=>item.id===c.id)).toMatchObject({body:{blocks:[{text:body}]}});
  expect(prior.cards.find(item=>item.id===c.id)!.attachments!.items).toHaveLength(1);
  expect(prior.connectors).toHaveLength(3);
  for(const [i,width] of [1440,800,1024,1440,1440].entries()){
    if(i===4)await page.reload();
    await page.setViewportSize({width,height:width===800?481:900});
    const lines=page.getByRole('button',{name:'普通连线',exact:true}).filter({has:page.locator('path')});
    await expect(lines).toHaveCount(3);
    await page.evaluate(()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    const pos=await coords();
    const svg=await Promise.all([0,1,2].map(k=>connectorSvgEnds(lines.nth(k).locator('path'))));
    appendFileSync(process.env.LAB_OUT+'/loop.jsonl',JSON.stringify({i,width,pos,svg})+'\n');
    await page.screenshot({path:process.env.LAB_OUT+'/loop-'+i+'.png'});
    for(let k=0;k<3;k++)for(const axis of ['x','y'] as const){
      expect.soft(svg[k]!.start[axis]).toBeCloseTo(pos[k]![axis],0);
      expect.soft(svg[k]!.end[axis]).toBeCloseTo(pos[(k+1)%3]![axis],0);
    }
    expect(await workspace.state()).toEqual(prior);
  }
});

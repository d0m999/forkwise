import { test, expect } from './writing-board-fixture';

test('同一组合标签可加入提问并固定，加入组外新卡保留原组和这段对话的固定项', async ({page,workspace}) => {
  await page.route(url=>url.pathname === '/api/agent-chat/status',route=>route.fulfill({json:{loggedIn:true,modelAvailable:true}}));
  const projectId = (await workspace.state()).project.id;
  for (const [index,id] of ['A','B','C'].entries()) {
    await workspace.execute(page,{type:'thought.create',projectId,commandId:crypto.randomUUID(),expected:null,
      payload:{id,title:'合成卡'+id,text:'合成正文'+id,x:70+index*260,y:150}});
  }
  await page.reload();
  const card = (id:string)=>page.getByRole('button',{name:'合成卡'+id,exact:true});
  await card('A').click(); await card('B').click({modifiers:['Shift']});
  await page.getByRole('button',{name:'组合所选对象',exact:true}).click();
  await expect.poll(async ()=>(await workspace.state()).groups?.length).toBe(1);
  const group = (await workspace.state()).groups![0]!;
  await expect(page.locator('.canvas-group-outline[data-selected="true"]')).toHaveAttribute('data-group-id',group.id);
  await page.getByRole('button',{name:'加入本次提问',exact:true}).click();
  const panel = page.getByRole('complementary',{name:'Codex 对话'}), label = '组合 '+group.createdOrder;
  const selected = panel.getByRole('region',{name:'本次提问',exact:true});
  await expect(selected.getByText(label,{exact:true})).toBeVisible();
  await expect(selected.getByRole('button')).toHaveCount(1);
  await page.getByRole('button',{name:'固定到本对话',exact:true}).click();
  const pins = panel.getByRole('region',{name:'本对话固定'});
  await expect(pins.getByText(label,{exact:true})).toBeVisible();
  await card('C').click({modifiers:['Shift']});
  await page.getByRole('button',{name:'加入此组合',exact:true}).click();
  await expect.poll(async () => (await workspace.state()).groups!.map(row=>[row.id,row.memberItemIds.length])).toEqual([[group.id,3]]);
  await expect(pins.getByText(label,{exact:true})).toBeVisible();
  await selected.getByRole('button',{name:'移除'+label}).click();
  await expect(selected).toHaveCount(0);
  await pins.getByRole('button',{name:'取消固定'+label}).click();
  await expect(pins).toHaveCount(0);
});

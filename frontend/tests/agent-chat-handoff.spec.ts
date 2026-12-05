import { chatMenuAction } from './agent-chat-header-fixture';
import { createHash } from 'node:crypto';
import { createTestProject } from './project-fixture';
import { expect, test } from './writing-board-fixture';

test('项目间只交接选定的段落，接收对话能定位已授权的原卡并保留两边草稿',async({page,workspace})=>{
  const a = (await workspace.state()).project.id;
  const cardId = 'original', title = '只在原项目的合成卡';
  await workspace.execute(page,{commandId:crypto.randomUUID(),projectId:a,type:'thought.create',expected:null,payload:{id:cardId,title,text:'已授权的合成正文',x:120,y:140}});
  const card = (await workspace.state()).cards.find(c=>c.id === cardId)!;
  await createTestProject(page,'接收研究');
  const projects = await (await page.request.get(workspace.origin+'/api/mapping/projects')).json() as {id:string;name:string}[];
  const b = projects.find(row=>row.name === '接收研究')!.id;
  await page.getByRole('tab').filter({hasText:'未命名研究'}).first().click();
  const first = {id:crypto.randomUUID(),threadId:crypto.randomUUID(),projectId:a,model:'gpt-6-luna'};
  const selected = '缺少指引，无法核对。';
  const text = '第一段只留 A。\n\n未命名卡片\n\n'+selected;
  const native = '第一段只留 A。\n\n[[fw-missing:'+crypto.randomUUID()+']]\n\n缺少[[fw-missing:'+crypto.randomUUID()+']]，无法核对。';
  const ref = {messageId:'a1',turnId:'turn-a',answerHash:createHash('sha256').update(native).digest('hex')};
  const reference = 'forkwise:card/'+a+'/'+cardId;
  const source = {cardId,reference,title,part:'body',version:card.body.versionId};
  let dest:typeof first|undefined, allowed=false, replied=false;
  let preparing = false, active = false;
  const turnDelivery = Promise.withResolvers<void>();
  const nativeTurn = { id: 'handoff-turn', status: 'inProgress' };
  let holdNextDetail = false;
  const oldDetail = Promise.withResolvers<void>(), releaseOldDetail = Promise.withResolvers<void>(), oldDetailSettled = Promise.withResolvers<void>();
  const handoff = ()=>({sourceProjectId:a,text:selected,grants:allowed?[{kind:'card',id:cardId}]:[]});
  await page.route('**/api/agent-chat/**',async route=>{
    const request = route.request(), url = new URL(request.url()), path = url.pathname, project = url.searchParams.get('projectId');
    if (path.endsWith('/status')) return route.fulfill({json:{loggedIn:true,modelAvailable:true}});
    if (path.endsWith('/conversations')) return route.fulfill({json:{conversations:project===a?[first]:dest?[dest]:[],workspaceDirectory:'/synthetic'}});
    if (path.endsWith('/handoffs')) {
      const data = request.postDataJSON();
      expect(data).toEqual({requestId:expect.any(String),targetProjectId:b,paragraph:3,answerRef:ref});
      dest={id:data.requestId,threadId:crypto.randomUUID(),projectId:b,model:'gpt-6-luna'};
      return route.fulfill({status:201,json:dest});
    }
    if (path.endsWith('/handoff/access')) {
      const allow = request.postDataJSON().allow as boolean;
      expect(request.postDataJSON()).toEqual({kind:'card',id:cardId,allow:!allowed});
      allowed=allow; return route.fulfill({json:handoff()});
    }
    if (path.endsWith('/material-status')) {
      return route.fulfill({json:project===b && replied && !allowed
        ? {state:'blocked',reason:'此对话尚未获准读取这项原项目材料。'} : {state:'ready',count:0}});
    }
    if (path.endsWith('/handoff/cards/'+cardId)) {
      expect(project).toBe(b);expect(url.searchParams.get('sourceProjectId')).toBe(a);
      return route.fulfill({status:allowed?200:403,json:allowed?{title,text:'已授权的合成正文'}:{message:'原件未授权'}});
    }
    if (path.endsWith('/turns')) {
      expect(project).toBe(b);
      expect(request.postDataJSON()).toEqual({ text: reference });
      preparing = true;
      await turnDelivery.promise;
    }
    const detail = project===a ? {...first,busy:false,messages:[{id:'a1',role:'assistant',text,answerRef:ref}],pinnedCards:[source]}
      : {...dest,busy:preparing || active,handoff:handoff(),
        ...(active && {activeTurnId:nativeTurn.id,nativeTurn}),
        ...(replied && {nativeTurn:{...nativeTurn,status:'completed'}}), messages:replied ? [
        {id:'b1',role:'assistant',text:'B 的独立回答',sources:[source]},
        ...(!allowed ? [{id:'b-new',role:'assistant',text:'保存后读回的合成详情'}] : []),
      ] : preparing || active ? [{id:'b-question',role:'user',text:reference + '\n\n这是后端附上的交接说明。'}] : []};
    if (holdNextDetail && project===b && path==='/api/agent-chat/conversations/'+dest?.id && request.method()==='GET') {
      holdNextDetail=false;
      oldDetail.resolve();
      await releaseOldDetail.promise;
      try { await route.fulfill({json:detail}); }
      catch { /* A refresh begun before saving can be aborted. */ }
      finally { oldDetailSettled.resolve(); }
      return;
    }
    return route.fulfill({json:detail});
  });
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  const panel = page.getByRole('complementary',{name:'Codex 对话'}), draft=panel.getByRole('textbox',{name:'消息'});
  await draft.fill('A 自己的草稿');
  await panel.getByRole('button',{name:'交接到其他项目'}).click();
  const picker = panel.getByRole('group',{name:'交接说明'});
  await panel.getByLabel('结论段落').selectOption('2');
  await expect(picker.getByText('未命名卡片',{exact:true})).toBeVisible();
  await panel.getByLabel('结论段落').selectOption('3');
  await expect(picker.getByText(selected,{exact:true})).toBeVisible();
  await panel.getByLabel('目标项目').selectOption(b);
  await panel.getByRole('button',{name:'在目标项目继续讨论'}).click();
  const received=panel.getByRole('region',{name:'收到的交接说明'});
  await expect(received.getByText(selected,{exact:true})).toBeVisible();
  await expect(draft).toHaveText('');
  await expect(panel.getByRole('log').locator('article')).toHaveCount(0);
  await received.getByText('授权读取原项目材料').click();
  await received.getByLabel('原卡片引用或身份').fill(reference);
  await received.getByRole('button',{name:'授权此项材料'}).click();
  const insert = received.getByRole('button',{name:'将引用放入消息'});
  await insert.click();
  await expect(draft).toHaveText(reference);
  try {
    await panel.getByRole('button',{name:'发送',exact:true}).click();
    await expect(insert).toBeDisabled();
    await expect(draft).toHaveText(reference);
    preparing = false;
    active = true;
    await expect(insert).toBeEnabled();
    await expect(draft).toBeEmpty();
    await insert.click();
    await expect(draft).toHaveText(reference);
  } finally {
    preparing = active = false;
    replied = true;
    turnDelivery.resolve();
  }
  await expect(panel.getByText('B 的独立回答')).toBeVisible();
  await expect(draft).toHaveText(reference);
  await draft.focus();
  await draft.press('ControlOrMeta+a');
  await page.keyboard.insertText('B 独立草稿');
  await panel.getByRole('button',{name:'定位'+title}).click();
  await expect(page.getByRole('tab',{selected:true})).toContainText('未命名研究');
  await expect(page.locator('.react-flow__node[data-id="'+card.item.id+'"]')).toHaveClass(/selected/);
  await expect(draft).toHaveText('A 自己的草稿');
  await page.getByRole('tab').filter({hasText:'接收研究'}).first().click();
  await expect(draft).toHaveText('B 独立草稿');
  const preview = panel.getByText('本次发送将使用 0 份材料',{exact:true});
  await expect(preview).toBeVisible();
  await received.getByText('授权读取原项目材料').click();
  const revoke = received.getByRole('button',{name:'撤销授权'});
  const refusal = panel.getByText('此对话尚未获准读取这项原项目材料。',{exact:true});
  holdNextDetail=true;
  try {
    await (await chatMenuAction(panel, '刷新')).click();
    await oldDetail.promise;
    await revoke.click();
    await expect(revoke).toHaveCount(0);
    await expect(refusal).toBeVisible();
  } finally { releaseOldDetail.resolve(); }
  await oldDetailSettled.promise;
  await expect(panel.getByText('保存后读回的合成详情',{exact:true})).toBeVisible();
  await expect(revoke).toHaveCount(0);
  await expect(refusal).toBeVisible();
  await expect(preview).toHaveCount(0);
  await expect(draft).toHaveText('B 独立草稿');
});

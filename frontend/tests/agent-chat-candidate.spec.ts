import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openMapping } from '../../backend/src/mapping/storage';
import { openConversationList } from './agent-chat-header-fixture';
import { expect, test } from './writing-board-fixture';

test('审批回执警告保留已完成回答与下一草稿，候选写入仍可安全重试',async({page,workspace})=>{
  const {project:{id:projectId}} = await workspace.state();
  const chat = {id:crypto.randomUUID(),threadId:crypto.randomUUID(),projectId,model:'gpt-6-luna'};
  const messages = ['第一条只有一段','第一段保留在对话。\n\n第二段写入画布。'].map((text,i)=>({
    id:'message-'+i,role:'assistant',text,answerRef:{turnId:'turn-'+i,messageId:'message-'+i,
      answerHash:createHash('sha256').update(text).digest('hex')},
  }));
  let displayed = 1, modelCalls = 0;
  const acceptedTurnId = messages[1]!.answerRef.turnId;
  const approvalWarning = '部分审批回执未能保存或读取。';
  const attempts:{requestId:string;answerRef:typeof messages[number]['answerRef'];x:number;y:number}[] = [];
  await page.route('**/api/agent-chat/**',async route=>{
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({json:{loggedIn:true,modelAvailable:true}});
    if (path.endsWith('/conversations')) return route.fulfill({json:{conversations:[chat],workspaceDirectory:'/synthetic'}});
    if (path.endsWith('/material-status')) return route.fulfill({json:{state:'ready',count:0}});
    const sending = path.endsWith('/turns');
    if (sending) modelCalls++;
    if (!path.endsWith('/candidates')) {
      const busy = modelCalls > 0 && displayed === 1;
      const nativeTurn = modelCalls ? {id:acceptedTurnId,status:busy ? 'inProgress' : 'completed'} : undefined;
      return route.fulfill({status:sending ? 202 : 200,json:{...chat,messages:messages.slice(0,displayed),
        busy,nativeTurn,pendingCards:[],...(displayed === 2 ? {approvalWarning} : {})}});
    }
    const body = route.request().postDataJSON() as typeof attempts[number];
    attempts.push(body);
    if (displayed === 1) return route.fulfill({status:422,json:{message:'这条回答只有 1 段。'}});
    expect(body.answerRef).toEqual(messages[1]!.answerRef);
    const host = openMapping(workspace.directory);
    try {
      const entry = JSON.parse(readFileSync(join(workspace.directory,'local-access.json'),'utf8')).url;
      const human = host.access.authenticate(new URLSearchParams(new URL(entry).hash.slice(1)).get('token')!);
      const receipt = await host.addChatCandidate({commandId:body.requestId,projectId,type:'chat.candidate.add',expected:null,
        payload:{conversationId:chat.id,...body.answerRef,paragraph:2,x:body.x,y:body.y}},human,async()=>({
        text:'第二段写入画布。',origin:{...body.answerRef,conversationId:chat.id,threadId:chat.threadId,projectId,paragraph:2,sources:[]},
      }));
      if (attempts.length === 2) return route.fulfill({status:503,json:{message:'本次回执未送达'}});
      return route.fulfill({json:receipt});
    } finally { host.close(); }
  });
  const toggle = page.getByRole('button',{name:'Codex 对话',exact:true});
  await toggle.click();
  const panel = page.getByRole('complementary',{name:'Codex 对话'});
  const draft = panel.getByRole('textbox',{name:'消息'});
  const send = panel.getByRole('button',{name:'发送',exact:true});
  const command = '请将第 2 段添加到画布。';
  await expect(panel.getByText(messages[0]!.text,{exact:true})).toBeVisible();
  expect((await workspace.state()).cards).toHaveLength(0);
  await draft.fill(command); await send.click();
  await expect(panel.getByText('这条回答只有 1 段。')).toBeVisible();
  await draft.fill('请再给我两段'); await send.click();
  await expect(draft).toHaveText('');
  displayed = 2;
  await expect(panel.getByText(/第一段保留在对话/)).toBeVisible();
  await expect(panel.getByRole('status').filter({hasText:approvalWarning})).toBeVisible({timeout:4_000});
  await expect(draft).toHaveText('');
  await draft.fill('下一条手动草稿');
  await expect(panel.getByText('本次发送将使用 0 份材料', {exact:true})).toBeVisible();
  await expect(draft).toHaveText('下一条手动草稿');
  expect((await workspace.state()).cards).toHaveLength(0);
  await draft.fill(command); await send.click();
  await expect(panel.getByText('本次回执未送达')).toBeVisible();
  await send.click();
  await expect(panel.getByText('已将第 2 段添加到画布，内容起点为 AI 候选。')).toBeVisible();
  expect(modelCalls).toBe(1);
  expect(attempts).toHaveLength(3);
  expect(attempts[0]!.answerRef).toEqual(messages[0]!.answerRef);
  expect(attempts[1]!.requestId).not.toBe(attempts[0]!.requestId);
  expect(attempts[2]).toEqual(attempts[1]);
  const cards = (await workspace.state()).cards;
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({body:{blocks:[{text:'第二段写入画布。'}]},aiOrigin:{chat:{...messages[1]!.answerRef,paragraph:2}}});
  await toggle.click();
  const origin = page.getByRole('button',{name:'查看 AI 候选的来源回答，第 2 段'});
  const answer = panel.getByRole('log').locator(`article[data-message-id="${messages[1]!.answerRef.messageId}"]`);
  await origin.click();
  await expect(answer).toBeFocused();
  const list = await openConversationList(panel);
  await origin.click();
  await expect(list).toBeHidden();
  await expect(answer).toBeFocused();
});

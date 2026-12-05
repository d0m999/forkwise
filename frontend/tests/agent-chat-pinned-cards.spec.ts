import { chooseConversation, conversationSwitcher } from './agent-chat-header-fixture';
import { expect, place, test } from './writing-board-fixture';

test('材料预览对句中三处提及与固定去重，移除和撤销分别更新可用份数', async ({page,workspace}) => {
  await page.route(url=>url.pathname === '/api/agent-chat/status',route=>
    route.fulfill({json:{loggedIn:true,modelAvailable:true}}));
  await page.route(url=>url.pathname.endsWith('/material-status'),async route=>{
    const url = new URL(route.request().url());
    url.pathname = url.pathname.replace(/material-status$/,'context');
    const context = await (await page.request.get(url.href)).json() as {pinnedCards:{cardId:string;deleted?:boolean}[]};
    const cardIds = route.request().postDataJSON().cardIds as string[];
    const count = new Set([...cardIds,...context.pinnedCards.filter(card=>!card.deleted).map(card=>card.cardId)]).size;
    await route.fulfill({json:{state:'ready',count}});
  });
  await place(page,'财报',160,240);
  await place(page,'指引',470,240);
  const state = await workspace.state(), projectId = state.project.id;
  const financial = state.cards.find(card=>card.title === '财报')!;
  const guidance = state.cards.find(card=>card.title === '指引')!;
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  const panel = page.getByRole('complementary',{name:'Codex 对话'});
  await panel.getByRole('button',{name:'新建对话'}).click();
  await page.getByRole('button',{name:'财报',exact:true}).click();
  await page.getByRole('button',{name:'固定到本对话'}).click();
  const pins = panel.getByRole('region',{name:'本对话固定'});
  await expect(pins.getByText('已固定 1 项',{exact:true})).toBeVisible();
  const draft = panel.getByRole('textbox',{name:'消息'});
  const marker = (title:string)=>draft.getByRole('button',{name:`打开${title}正文`,exact:true});
  const preview = (count:number)=>panel.getByText(`本次发送将使用 ${count} 份材料`,{exact:true});
  async function mention(title:string) {
    await panel.getByRole('button',{name:'在提问中引用卡片'}).click();
    await page.getByRole('listbox',{name:'引用项目卡片'}).getByRole('option',{name:new RegExp('^'+title)}).click();
  }
  async function deleteMention(title:string) {
    await draft.focus();
    await marker(title).first().evaluate(chip=>{
      const range = document.createRange();
      range.setStartBefore(chip);
      range.collapse(true);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
    });
    await page.keyboard.press('Delete');
  }
  await draft.fill('用');
  await mention('财报');
  await page.keyboard.insertText('核对');
  await mention('指引');
  await page.keyboard.insertText('，再总结');
  await mention('财报');
  await expect(draft).toHaveText('用财报核对指引，再总结财报');
  await expect(marker('财报')).toHaveCount(2);
  await expect(preview(2)).toBeVisible();
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(preview(2)).toBeVisible();
  await draft.press('End');
  await draft.press('Backspace');
  await expect(marker('财报')).toHaveCount(1);
  await expect(preview(2)).toBeVisible();
  await deleteMention('财报');
  await expect(marker('财报')).toHaveCount(0);
  await expect(preview(2)).toBeVisible();
  await draft.press('ControlOrMeta+z');
  await expect(marker('财报')).toHaveCount(1);
  await pins.getByRole('button',{name:'取消固定财报'}).click();
  await expect(pins).toHaveCount(0);
  await expect(marker('财报')).toHaveCount(1);
  await expect(preview(2)).toBeVisible();
  await deleteMention('财报');
  await expect(preview(1)).toBeVisible();
  await deleteMention('指引');
  await expect(marker('指引')).toHaveCount(0);
  await expect(preview(0)).toBeVisible();
  await draft.press('ControlOrMeta+z');
  await expect(marker('指引')).toHaveCount(1);
  await expect(preview(1)).toBeVisible();

  await page.getByRole('button',{name:'财报',exact:true}).click();
  await page.getByRole('button',{name:'固定到本对话'}).click();
  await expect(preview(2)).toBeVisible();
  await workspace.execute(page,{type:'thought.delete',projectId,commandId:crypto.randomUUID(),payload:{id:financial.id},
    expected:{thought:financial.versionId,body:financial.body.versionId,pose:financial.item.versionId,
      appearance:financial.appearance?.versionId ?? null,cardTags:financial.cardTags?.versionId ?? null}});
  await expect(pins.getByText('已固定 1 项 · 1 项已删除',{exact:true})).toBeVisible();
  await expect(preview(1)).toBeVisible();
  await workspace.execute(page,{type:'history.undo',projectId,commandId:crypto.randomUUID(),expected:(await workspace.state()).project.revision,payload:{}});
  await expect(pins.getByText('已固定 1 项',{exact:true})).toBeVisible();
  await expect(preview(2)).toBeVisible();
  const sent = page.waitForRequest(req=>new URL(req.url()).pathname.endsWith('/turns'));
  await panel.getByRole('button',{name:'发送',exact:true}).click();
  expect((await sent).postDataJSON().questionParts).toContainEqual({kind:'card',projectId,cardId:guidance.id});
});

test('固定与本次提问按对话独立，退出工作台清空草稿与临时项并保留固定', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({json:{loggedIn:true,modelAvailable:true,availableModels:['gpt-6-luna']}}));
  await place(page,'固定财报',180,220);
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  const panel = page.getByRole('complementary',{name:'Codex 对话'});
  const conversations = conversationSwitcher(panel);
  const pins = panel.getByRole('region',{name:'本对话固定'});
  const pending = panel.getByRole('region',{name:'本次提问'});
  const draft = panel.getByRole('textbox',{name:'消息'});
  await panel.getByRole('button',{name:'新建对话'}).click();
  await expect(draft).toBeVisible();
  const first = await conversations.getAttribute('data-conversation-id') ?? '';
  await page.getByRole('button',{name:'固定财报',exact:true}).click();
  await page.getByRole('button',{name:'固定到本对话'}).click();
  await expect(pins.getByText('固定财报',{exact:true})).toBeHidden();
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins.getByText('固定财报')).toBeVisible();
  await expect(pending).toHaveCount(0);
  await draft.fill('ABCDEF');
  await draft.press('End');
  for (let i = 0; i < 4; i++) await draft.press('ArrowLeft');
  const add = page.getByRole('button',{name:'加入本次提问'});
  await add.click();
  await expect(add).toBeFocused();
  await expect(draft).toHaveText('AB固定财报CDEF');
  await expect(pending).toHaveCount(0);
  await panel.getByRole('button',{name:'新建对话'}).click();
  await expect(conversations).not.toHaveAttribute('data-conversation-id', first);
  await expect(draft).toHaveText('');
  await expect(pins).toHaveCount(0);
  await expect(pending).toHaveCount(0);
  await chooseConversation(panel, first);
  await expect(draft).toHaveText('AB固定财报CDEF');
  await draft.press('x');
  await expect(draft).toHaveText('AB固定财报xCDEF');
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins.getByText('固定财报')).toBeVisible();
  await expect(pending).toHaveCount(0);

  await workspace.restart();
  await workspace.open(page);
  if (!await panel.isVisible()) await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  await chooseConversation(panel, first);
  await expect(draft).toHaveText('');
  await expect(pending).toHaveCount(0);
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins.getByText('固定财报')).toBeVisible();
  await pins.getByRole('button',{name:'取消固定固定财报'}).click();
  await expect(pins).toHaveCount(0);
});

test('中断本轮后即使暂时无法刷新详情，固定项仍在原对话中', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id, id = crypto.randomUUID(), turnId = crypto.randomUUID();
  const chat = {id,threadId:crypto.randomUUID(),projectId,model:'gpt-6-luna'};
  const detail = {...chat,busy:true,activeTurnId:turnId,messages:[],pendingCards:[]};
  let interrupted = false;
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({json:{loggedIn:true,modelAvailable:true}});
    if (path.endsWith('/conversations')) return route.fulfill({json:{conversations:[chat],workspaceDirectory:'/synthetic'}});
    if (path.endsWith('/interrupt')) {
      interrupted = true;
      return route.fulfill({json:{...detail,interrupting:true}});
    }
    if (interrupted) return route.fulfill({status:503,json:{message:'暂时无法刷新合成对话'}});
    return route.fulfill({json:{...detail,pinnedCards:[{cardId:'card',title:'已固定财报',reference:'forkwise:card/'+projectId+'/card'}]}});
  });
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  const pins = page.getByRole('region',{name:'本对话固定'});
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins.getByText('已固定财报')).toBeVisible();
  await page.getByRole('button',{name:'中断本轮'}).click();
  await expect(page.getByText('暂时无法刷新合成对话')).toBeVisible();
  await expect(pins.getByText('已固定财报')).toBeVisible();
});

test('重新打开时原生详情返回 503，仍能从本地查看固定项，恢复后回读正常详情', async ({page,workspace}) => {
  await page.route(url => url.pathname === '/api/agent-chat/status',route =>
    route.fulfill({json:{loggedIn:true,modelAvailable:true}}));
  await place(page,'本地固定的卡',150,190);
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  const panel = page.getByRole('complementary',{name:'Codex 对话'});
  await panel.getByRole('button',{name:'新建对话'}).click();
  await expect(panel.getByRole('textbox', { name: '消息' })).toBeVisible();
  const id = await conversationSwitcher(panel).getAttribute('data-conversation-id') ?? '';
  await page.getByRole('button',{name:'本地固定的卡',exact:true}).click();
  await page.getByRole('button',{name:'固定到本对话'}).click();
  const pins = panel.getByRole('region',{name:'本对话固定'});
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins.getByText('本地固定的卡')).toBeVisible();
  let unavailable = true;
  await page.route(url => url.pathname === '/api/agent-chat/conversations/'+id,route =>
    unavailable ? route.fulfill({status:503,json:{code:'CODEX_UNAVAILABLE',message:'原生历史暂不可用'}}) : route.continue());
  await workspace.open(page);
  if (!await panel.isVisible()) await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  await expect(panel.getByText('原生历史暂不可用')).toBeVisible();
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins.getByText('本地固定的卡')).toBeVisible();
  await expect(panel.getByRole('textbox',{name:'消息'})).toHaveCount(0);
  unavailable = false;
  await expect(panel.getByRole('textbox',{name:'消息'})).toBeVisible();
  await expect(panel.getByText('原生历史暂不可用')).toBeHidden();
  await expect(pins.getByText('本地固定的卡')).toBeVisible();
});

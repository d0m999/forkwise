import { expect, place, test } from './writing-board-fixture';

test('固定与本次提问按对话独立，退出工作台清空草稿与临时项并保留固定', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({json:{loggedIn:true,modelAvailable:true,availableModels:['gpt-6-luna']}}));
  await place(page,'固定财报',180,220);
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  const panel = page.getByRole('complementary',{name:'Codex 对话'});
  const conversations = panel.getByRole('combobox',{name:'对话列表'});
  const pins = panel.getByRole('region',{name:'本对话固定'});
  const pending = panel.getByRole('region',{name:'本次提问'});
  const draft = panel.getByRole('textbox',{name:'消息'});
  await panel.getByRole('button',{name:'新建对话'}).click();
  await expect(draft).toBeVisible();
  const first = await conversations.inputValue();
  await page.getByRole('button',{name:'固定财报',exact:true}).click();
  await page.getByRole('button',{name:'固定到本对话'}).click();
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
  await expect(conversations).not.toHaveValue(first);
  await expect(draft).toHaveText('');
  await expect(pins).toHaveCount(0);
  await expect(pending).toHaveCount(0);
  await conversations.selectOption(first);
  await expect(draft).toHaveText('AB固定财报CDEF');
  await draft.press('x');
  await expect(draft).toHaveText('AB固定财报xCDEF');
  await expect(pins.getByText('固定财报')).toBeVisible();
  await expect(pending).toHaveCount(0);

  await workspace.restart();
  await workspace.open(page);
  if (!await panel.isVisible()) await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  await conversations.selectOption(first);
  await expect(draft).toHaveText('');
  await expect(pending).toHaveCount(0);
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
  const id = await panel.getByRole('combobox',{name:'对话列表'}).inputValue();
  await page.getByRole('button',{name:'本地固定的卡',exact:true}).click();
  await page.getByRole('button',{name:'固定到本对话'}).click();
  const pins = panel.getByRole('region',{name:'本对话固定'});
  await expect(pins.getByText('本地固定的卡')).toBeVisible();
  let unavailable = true;
  await page.route(url => url.pathname === '/api/agent-chat/conversations/'+id,route =>
    unavailable ? route.fulfill({status:503,json:{code:'CODEX_UNAVAILABLE',message:'原生历史暂不可用'}}) : route.continue());
  await workspace.open(page);
  if (!await panel.isVisible()) await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  await expect(panel.getByText('原生历史暂不可用')).toBeVisible();
  await expect(pins.getByText('本地固定的卡')).toBeVisible();
  await expect(panel.getByRole('textbox',{name:'消息'})).toHaveCount(0);
  unavailable = false;
  await expect(panel.getByRole('textbox',{name:'消息'})).toBeVisible();
  await expect(panel.getByText('原生历史暂不可用')).toBeHidden();
  await expect(pins.getByText('本地固定的卡')).toBeVisible();
});

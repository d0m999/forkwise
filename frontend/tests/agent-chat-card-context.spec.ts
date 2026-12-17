import { chooseConversation, chooseConversationScope, conversationSwitcher } from './agent-chat-header-fixture';
import { createTestProject } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';

test('空输入无多余零，候选命令文字带行内卡显示并发送实际材料', async ({page,workspace}) => {
  await page.route(url=>url.pathname === '/api/agent-chat/status',route=>route.fulfill({json:{loggedIn:true,modelAvailable:true}}));
  await page.route(url=>url.pathname.endsWith('/material-status'),route=>route.fulfill({json:{state:'ready',count:1}}));
  await place(page,'合成财报',150,220);
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  const panel = page.getByRole('complementary',{name:'Codex 对话'});
  await panel.getByRole('button',{name:'新建对话'}).click();
  const draft = panel.getByRole('textbox',{name:'消息'});
  await expect(draft).toBeVisible();
  const nakedNumbers = await panel.locator('form.agent-chat-compose').evaluate(form=>[...form.childNodes]
    .filter(node=>node.nodeType === Node.TEXT_NODE && node.textContent?.trim()).map(node=>node.textContent));
  expect.soft(nakedNumbers).toEqual([]);
  await draft.fill('把第一段加入画布');
  await draft.press('End');
  await expect(panel.getByText(/本次发送将使用/)).toHaveCount(0);
  await panel.getByRole('button',{name:'引用画布卡片'}).click();
  await page.getByRole('listbox',{name:'引用项目卡片'}).getByRole('option',{name:/^合成财报/}).click();
  await expect(panel.getByText('本次发送将使用 1 份材料',{exact:true})).toBeVisible();
  const sent = page.waitForResponse(res=>new URL(res.url()).pathname.endsWith('/turns') && res.request().method() === 'POST');
  await panel.getByRole('button',{name:'发送',exact:true}).click();
  const response = await sent;
  expect(response.status()).toBe(403);
  const {project,cards} = await workspace.state();
  expect(response.request().postDataJSON()).toMatchObject({questionParts:['把第一段加入画布',{kind:'card',projectId:project.id,cardId:cards[0]!.id}]});
});

test('明确插卡才附带材料，项目外传被拒后保留句中引用与草稿', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
  await place(page, '合成附加卡', 200, 220);
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  await panel.getByRole('button', { name: '新建对话' }).click();
  const draft = panel.getByRole('textbox', { name: '消息' });
  const send = panel.getByRole('button', { name: '发送', exact: true });
  await expect(send).toBeDisabled();
  await draft.fill('请核对这张');
  await draft.press('End');
  await page.getByRole('button', { name: '合成附加卡', exact: true }).click();
  await expect(draft).toHaveText('请核对这张');
  await page.getByRole('button', { name: '加入本次提问', exact: true }).click();
  await expect(panel.getByRole('region', { name: '本次提问' })).toHaveCount(0);
  await expect(draft).toHaveText('请核对这张合成附加卡');
  await expect(panel.getByText(/完成外传资格核验前/)).toBeVisible();
  await expect(panel.getByText(/本次发送将使用/)).toHaveCount(0);
  await expect(send).toBeEnabled();
  const result = page.waitForResponse(res => new URL(res.url()).pathname.endsWith('/turns') && res.request().method() === 'POST');
  await send.click();
  const response = await result;
  expect(response.status()).toBe(403);
  const state = await workspace.state();
  expect(response.request().postDataJSON()).toMatchObject({
    questionParts: ['请核对这张', { kind: 'card', projectId: state.project.id, cardId: state.cards[0]!.id }],
  });
  await expect(draft).toHaveText('请核对这张合成附加卡');
  await expect(panel.getByRole('log').locator('article')).toHaveCount(0);
});

test('回答只列本轮实际来源，第三项就地展开，用户消息仍能打开原附加卡的最新正文', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const titles = ['主动附加但未被引用', '合成来源甲', '合成来源乙', '合成来源丙'];
  for (const [n, title] of titles.entries()) {
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'thought.create', expected: null,
      payload: { id: 'card-' + n, title, text: '已保存正文 ' + n, x: 100 + n * 200, y: 120 } });
  }
  const cards = (await workspace.state()).cards;
  const label = (i: number) => {
    const card = cards.find(value => value.title === titles[i])!;
    return { cardId: card.id, title: card.title, reference: 'forkwise:card/' + projectId + '/' + card.id, version: card.body.versionId, part: 'body' };
  };
  const chat = { id: crypto.randomUUID(), threadId: crypto.randomUUID(), projectId, model: 'gpt-6-luna' };
  const messages = [
    { id: 'question', role: 'user', text: '合成问题', attached: [label(0)], fixedSnapshot: [
      { kind:'card',projectId,cardId:'old-pin',title:'发送时固定项',reference:`forkwise:card/${projectId}/old-pin`,titleVersion:'original-title',bodyVersion:'original-body' },
    ] },
    { id: 'no-source', role: 'assistant', text: '无引用的合成答复' },
    { id: 'answer', role: 'assistant', text: '有三项引用的合成答复', sources: [label(1), label(2), label(3)] },
    ...Array.from({length:10},(_,i)=>({id:`next-${i}`,role:'assistant',text:`后续回合 ${i}`})),
  ];
  const other = { ...chat, id: crypto.randomUUID(), threadId: crypto.randomUUID() };
  let preview = '';
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [chat, other], workspaceDirectory: '/synthetic' } });
    if (path.endsWith('/' + other.id)) return route.fulfill({ json: { ...other, busy: false, messages: [
      { id: 'other-answer', role: 'assistant', text: '后来主动选的对话' },
    ] } });
    expect(path).toBe('/api/agent-chat/conversations/' + chat.id);
    return route.fulfill({ json: { ...chat, busy: true, activeTurnId: 'streaming',
      messages: [...messages, ...(preview ? [{ id: 'preview', role: 'assistant', text: preview, preview: true }] : [])], pendingCards: [],
    } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const transcript = page.getByRole('log');
  const user = transcript.locator('article').filter({ hasText: '合成问题' });
  const answer = transcript.locator('article').filter({ hasText: '有三项引用的合成答复' });
  await expect(user.getByText(titles[0]!, { exact: true })).toBeVisible();
  await expect(user.getByText('发送时固定项')).toBeHidden();
  const snapshotSummary = await user.locator('details summary').evaluate(element => ({
    display: getComputedStyle(element).display,
    height: element.getBoundingClientRect().height,
  }));
  expect(snapshotSummary.display).toBe('list-item');
  expect(snapshotSummary.height).toBeLessThan(36);
  await user.getByText('本轮固定 1 项',{exact:true}).click();
  await expect(user.getByText('发送时固定项')).toBeVisible();
  await expect(user.getByText('标题版本 original-title · 正文版本 original-body')).toBeVisible();
  await expect(transcript.locator('article').filter({ hasText: '无引用的合成答复' }).getByText('引用来源')).toHaveCount(0);
  await expect(answer.getByText(titles[0]!, { exact: true })).toHaveCount(0);
  await expect(answer.getByText(titles[1]!, { exact: true })).toBeVisible();
  await expect(answer.getByText(titles[2]!, { exact: true })).toBeVisible();
  await expect(answer.getByText(titles[3]!, { exact: true })).toBeHidden();
  await answer.getByRole('button', { name: /展开其余/ }).click();
  await expect(answer.getByText(titles[3]!, { exact: true })).toBeVisible();
  const bodySource = answer.getByRole('button',{name:titles[3]!,exact:true});
  const returnToAnswer = page.getByRole('button',{name:'返回回答',exact:true});
  await page.getByRole('button',{name:'占满内容区',exact:true}).click();
  await bodySource.scrollIntoViewIfNeeded();
  const beforeOpen = await transcript.evaluate(e=>e.scrollTop);
  await bodySource.click();
  await expect(page.getByLabel('卡片正文',{exact:true})).toHaveText('已保存正文 3');
  await returnToAnswer.click();
  await expect(bodySource).toBeFocused();
  await expect.poll(()=>transcript.evaluate(e=>e.scrollTop)).toBe(beforeOpen);
  await expect(page.getByRole('button',{name:'还原侧栏',exact:true})).toBeVisible();
  await page.setViewportSize({width:390,height:500});
  if (!await transcript.isVisible()) await page.getByRole('button',{name:'切换到聊天',exact:true}).click();
  const locate = answer.getByRole('button',{name:`定位${titles[1]}`,exact:true});
  await locate.scrollIntoViewIfNeeded();
  const beforeLocate = await transcript.evaluate(e=>e.scrollTop);
  await locate.click();
  await expect(page.locator('[data-card-item="'+cards.find(card=>card.title === titles[1])!.item.id+'"]').first()).toBeVisible();
  await returnToAnswer.click();
  await expect(locate).toBeFocused();
  await expect.poll(()=>transcript.evaluate(e=>e.scrollTop)).toBe(beforeLocate);
  preview = '来源返回后再流式追加合成回答。'.repeat(30);
  await expect(transcript).toContainText(preview);
  await expect(locate).toBeFocused();
  await expect.poll(()=>transcript.evaluate(e=>e.scrollTop)).toBe(beforeLocate);
  await page.setViewportSize({width:1360,height:900});
  await page.getByRole('button', { name: '还原侧栏', exact: true }).click();
  await locate.click();
  await expect(returnToAnswer).toBeVisible();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  await chooseConversation(panel, other.id);
  await expect(transcript).toContainText('后来主动选的对话');
  await page.getByRole('main').getByRole('button', { name: titles[1]!, exact: true }).click();
  await page.setViewportSize({ width: 320, height: 500 });
  await expect(returnToAnswer).toBeInViewport();
  const more = page.getByRole('button', { name: '更多情境操作', exact: true });
  await expect(more).toBeInViewport();
  await more.click();
  const switchToChat = page.getByRole('menu', { name: '更多情境操作', exact: true })
    .getByRole('menuitem', { name: '切换到聊天', exact: true });
  await expect(switchToChat).toBeInViewport();
  await switchToChat.click();
  await expect(transcript).toContainText('后来主动选的对话');
  await page.getByRole('button', { name: '切换到主工作区', exact: true }).click();
  await returnToAnswer.click();
  await expect(locate).toBeFocused();
  await page.setViewportSize({width:1360,height:900});
  await user.getByText(titles[0]!, { exact: true }).click();
  await expect(page.getByLabel('卡片正文', { exact: true })).toHaveText('已保存正文 0');
});

test('从收起的聊天加入卡片时切换项目，迟到列表不会在原项目建空对话', async ({ page, workspace }) => {
  const from = (await workspace.state()).project.id;
  await place(page, '留在原项目的卡', 190, 200);
  await createTestProject(page, '另一份合成研究');
  await page.getByRole('tab').filter({ hasText: '未命名研究' }).first().click();
  await page.getByRole('button', { name: '留在原项目的卡', exact: true }).click();
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const oldListServed = Promise.withResolvers<void>();
  const writes: string[] = [];
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (route.request().method() === 'POST') {
      writes.push(url.pathname);
      return route.fulfill({ status: 409, json: { message: '本用例不应创建对话' } });
    }
    if (url.searchParams.get('projectId') === from && url.pathname.endsWith('/conversations')) {
      held.resolve();
      await release.promise;
      try { await route.fulfill({ json: { conversations: [] } }); } finally { oldListServed.resolve(); }
      return;
    }
    return route.continue();
  });
  try {
    await page.getByRole('button', { name: '加入本次提问', exact: true }).click();
    await held.promise;
    await page.getByRole('tab').filter({ hasText: '另一份合成研究' }).click();
    await expect(page.getByRole('tab', { selected: true })).toContainText('另一份合成研究');
    release.resolve();
    await oldListServed.promise;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(writes).toEqual([]);
  } finally { release.resolve(); }
});

for (const backward of [false, true]) {
  test(`从选区插卡保留 ABCDEF 中${backward ? '反选' : '正选'}的 CD，撤销重做后接着写`, async ({ page, workspace }) => {
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
    await place(page, '合成卡片', 200, 220);
    const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
    await toggle.click();
    const panel = page.getByRole('complementary', { name: 'Codex 对话' });
    await panel.getByRole('button', { name: '新建对话' }).click();
    const draft = panel.getByRole('textbox', { name: '消息' });
    await draft.fill('ABCDEF');
    await draft.press('End');
    for (let i = 0; i < (backward ? 2 : 4); i++) await draft.press('ArrowLeft');
    await draft.press(backward ? 'Shift+ArrowLeft' : 'Shift+ArrowRight');
    await draft.press(backward ? 'Shift+ArrowLeft' : 'Shift+ArrowRight');
    const observeSelection = () => draft.evaluate(() => {
      const selected = window.getSelection()!;
      return { text: selected.toString(), anchor: selected.anchorOffset, focus: selected.focusOffset };
    });
    const originalSelection = { text: 'CD', anchor: backward ? 4 : 2, focus: backward ? 2 : 4 };
    await expect.poll(observeSelection).toEqual(originalSelection);
    if (!backward) await toggle.click();
    const card = page.getByRole('button', { name: '合成卡片', exact: true });
    await card.click();
    await page.getByRole('button', { name: '加入本次提问', exact: true }).click();
    await expect(card).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', String(backward));
    await expect(page.getByText('已保留原文', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: '去输入区' }).click();
    await expect(draft).toBeFocused();
    await expect(draft).toHaveText('AB合成卡片CDEF');
    await draft.press('ControlOrMeta+z');
    await expect(draft).toHaveText('ABCDEF');
    await expect.poll(observeSelection).toEqual(originalSelection);
    await draft.press('ControlOrMeta+Shift+z');
    await expect(draft).toHaveText('AB合成卡片CDEF');
    await draft.press('x');
    await expect(draft).toHaveText('AB合成卡片xCDEF');
  });
}

test('保持展开时缩到手机，收起画布上的卡片对话操作并保留导航焦点', async ({ page, workspace: _workspace }) => {
  await place(page, '导航旁的卡片', 670, 270);
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  await logo.click();
  await page.getByRole('button', { name: '保持展开' }).click();
  await page.getByRole('button', { name: '导航旁的卡片', exact: true }).click({ button: 'right' });
  const menu = page.getByRole('menu', { name: '卡片对话操作' });
  await expect(menu).toBeVisible();
  await page.setViewportSize({ width: 390, height: 700 });
  const sheet = page.getByRole('dialog', { name: '项目导航' });
  await expect(sheet).toBeVisible();
  await expect(menu).toBeHidden({ timeout: 2000 });
  await expect(sheet.getByRole('button', { name: /未命名研究/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(logo).toBeFocused();
  await expect(menu).toBeHidden();
});

test('收起时从实体卡片右键加卡，旧菜单换项目时不能把同名卡串入', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
  await place(page, '同名合成卡', 240, 220);
  await place(page, '保留选区的卡', 540, 260);
  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  const canvasA = page.getByRole('main', { name: '未命名研究画布' });
  const canvasB = page.getByRole('main', { name: '另一研究画布' });
  const card = canvasA.getByRole('button', { name: '同名合成卡', exact: true });
  const selection = page.getByRole('button', { name: '保留选区的卡', exact: true });
  await selection.click();
  await expect(selection).toBeFocused();
  await card.click({ button: 'right' });
  const add = page.getByRole('menuitem', { name: '加入本次提问' });
  await expect(add).toBeVisible({ timeout: 2500 });
  await add.click();
  await expect(selection).toBeFocused();
  await expect(page.getByRole('toolbar', { name: '选区对话操作' })).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('已插入卡片', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '去输入区' }).click();
  const draft = panel.getByRole('textbox', { name: '消息' });
  await expect(draft).toHaveText('同名合成卡');
  await expect(draft).toBeFocused();
  await expect(panel.getByRole('button', { name: '发送', exact: true })).toBeEnabled();
  await toggle.click();
  const firstProject = page.getByRole('tab').filter({ hasText: '未命名研究' }).first();
  await createTestProject(page, '另一研究');
  await place(page, '同名合成卡', 240, 220);
  await firstProject.click();
  await expect(canvasA).toBeVisible();
  await card.click({ button: 'right' });
  await expect(add).toBeVisible();
  await page.getByRole('tab').filter({ hasText: '另一研究' }).click();
  await expect(canvasB).toBeVisible();
  await expect(add).toBeHidden();
  await toggle.click();
  await panel.getByRole('button', { name: '新建对话' }).click();
  await expect(draft).toHaveText('');
  await chooseConversationScope(panel, { label: '无项目' });
  await canvasB.getByRole('button', { name: '同名合成卡', exact: true }).click({ button: 'right' });
  await expect(add).toBeDisabled();
  await expect(page.getByRole('menu', { name: '卡片对话操作' })).toContainText('卡片属于「另一研究」，请选择该项目的对话。');
  await chooseConversationScope(panel, { label: '另一研究' });
  await expect(draft).toHaveText('');
  await firstProject.click();
  await expect(canvasA).toBeVisible();
  await expect(draft).toHaveText('同名合成卡');
  const list = conversationSwitcher(panel);
  const firstConversation = await list.getAttribute('data-conversation-id') ?? '';
  await panel.getByRole('button', { name: '新建对话' }).click();
  await expect(list).not.toHaveAttribute('data-conversation-id', firstConversation);
  const secondConversation = await list.getAttribute('data-conversation-id') ?? '';
  await chooseConversation(panel, firstConversation);
  await expect(draft).toHaveText('同名合成卡');
  await card.click({ button: 'right' });
  await expect(add).toBeVisible();
  await chooseConversation(panel, secondConversation);
  await expect(add).toBeHidden();
  await expect(draft).toHaveText('');
});

test('重开仍在原句展示发送时标题并打开原卡最新正文，旧纯文字照常显示', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  for (const [id, title, content] of [
    ['original', '发送后改名', '原卡最新正文'],
    ['namesake', '发送时标题', '同名替身正文'],
  ]) {
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'thought.create', expected: null,
      payload: { id, title, text: content, x: 100, y: 180 } });
  }
  const chat = { id: crypto.randomUUID(), threadId: crypto.randomUUID(), projectId, model: 'gpt-6-luna' };
  const reference = { kind: 'card', projectId, cardId: 'original', title: '发送时标题', reference: 'forkwise:card/' + projectId + '/original' };
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [chat], workspaceDirectory: '/synthetic' } });
    return route.fulfill({ json: { ...chat, busy: false, messages: [
      { id: 'legacy', role: 'user', text: '旧文字也有〔发送时标题〕' },
      { id: 'inline', role: 'user', text: 'AB〔发送时标题〕CD〔发送时标题〕EF', questionParts: [
        'AB', reference, 'CD', reference, 'EF',
      ] },
    ] } });
  });
  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  await toggle.click();
  await panel.getByRole('textbox', { name: '消息' }).fill('未发送草稿');
  await workspace.restart();
  await workspace.open(page);
  if (!await panel.isVisible()) await toggle.click();
  await expect(panel.getByRole('textbox', { name: '消息' })).toHaveText('');
  const userMessages = panel.getByRole('log').locator('article');
  await expect(userMessages.first()).toContainText('旧文字也有〔发送时标题〕');
  await expect(userMessages.first().getByRole('button')).toHaveCount(0);
  const question = userMessages.last();
  await expect(question.locator('p')).toHaveText('AB发送时标题CD发送时标题EF');
  await panel.getByRole('button', { name: '占满内容区' }).click();
  const secondReference = question.getByRole('button', { name: '发送时标题', exact: true }).nth(1);
  await secondReference.click();
  await expect(panel).toBeVisible();
  await expect(page.getByLabel('卡片正文', { exact: true })).toHaveText('原卡最新正文');
  await page.getByRole('button', { name: '返回回答', exact: true }).click();
  await expect(secondReference).toBeFocused();
  const locate = question.getByRole('button', { name: '在画布中定位：发送时标题' });
  await expect(locate).toHaveCount(2, { timeout: 2000 });
  const offset = await locate.last().evaluate(el => {
    const button = el.getBoundingClientRect(), icon = el.querySelector('svg')!.getBoundingClientRect();
    return Math.abs(icon.left + icon.width / 2 - button.left - button.width / 2);
  });
  expect(offset).toBeLessThan(1);
  await locate.last().click();
  const original = (await workspace.state()).cards.find(card => card.id === 'original')!;
  await expect(page.locator('[data-card-item="' + original.item.id + '"]').first()).toBeVisible();
  await expect(page.locator('#card-body')).toBeHidden();
  await page.getByRole('button', { name: '返回回答', exact: true }).click();
  await expect(locate.last()).toBeFocused();
  await expect(panel.getByRole('button', { name: '还原侧栏' })).toBeVisible();
});

test('删除确切的同名指引后保留原句，点击才提示，撤销后从原句打开原卡', async ({page,workspace}) => {
  const {project:{id:projectId}} = await workspace.state();
  for (const [id,title,text,x] of [
    ['report','财报','财报正文',100], ['guidance','指引','原对象正文',360], ['substitute','指引','同名替身正文',620],
  ] as const) await workspace.execute(page,{type:'thought.create',projectId,commandId:crypto.randomUUID(),expected:null,
    payload:{id,title,text,x,y:180}});
  await page.reload();
  await page.route(url=>url.pathname.endsWith('/agent-chat/status'),route=>route.fulfill({json:{loggedIn:true,modelAvailable:true}}));
  await page.route(url=>url.pathname.endsWith('/material-status'),async route=>{
    const { cards } = await workspace.state();
    const ids = new Set(route.request().postDataJSON().cardIds);
    return route.fulfill({json:{state:'ready',count:cards.filter(card=>ids.has(card.id)).length}});
  });
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  const panel = page.getByRole('complementary',{name:'Codex 对话'});
  const created = await page.request.post(workspace.origin+'/api/agent-chat/conversations',{params:{projectId},headers:{Origin:workspace.origin},data:{}});
  expect(created.status()).toBe(201);
  const chat = await created.json();
  await chooseConversation(panel, chat.id);
  const draft = panel.getByRole('textbox',{name:'消息'});
  async function mention(name: RegExp) {
    await panel.getByRole('button',{name:'引用画布卡片'}).click();
    await page.getByRole('listbox',{name:'引用项目卡片'}).getByRole('option',{name}).click();
  }
  await draft.fill('用');
  await mention(/^财报/);
  await page.keyboard.insertText('核对');
  await mention(/原对象正文/);
  await expect(draft).toHaveText('用财报核对指引');
  await expect(panel.getByText('本次发送将使用 2 份材料')).toBeVisible();
  let original = (await workspace.state()).cards.find(card=>card.id === 'guidance')!;
  await workspace.execute(page,{type:'thought.title',projectId,commandId:crypto.randomUUID(),expected:original.versionId,
    payload:{id:original.id,title:'删除前刚保存的新指引'}});
  original = (await workspace.state()).cards.find(card=>card.id === 'guidance')!;
  await workspace.execute(page,{type:'thought.delete',projectId,commandId:crypto.randomUUID(),expected:{thought:original.versionId,body:original.body.versionId,
    pose:original.item.versionId,appearance:original.appearance?.versionId ?? null,cardTags:original.cardTags?.versionId ?? null},payload:{id:original.id}});
  await expect(page.locator('.react-flow__node[data-id="'+original.item.id+'"]')).toHaveCount(0);
  await expect(draft).toHaveText('用财报核对指引');
  await expect(panel.getByText('本次发送将使用 1 份材料')).toBeVisible();
  const notice = panel.getByText('这张卡已删除',{exact:true});
  await expect(notice).toHaveCount(0);
  await draft.getByRole('button',{name:'打开指引正文'}).click();
  await expect(notice).toBeVisible();
  const part = (cardId:string) => ({kind:'card',projectId,cardId});
  const detail = {...chat,busy:false,messages:[
    {id:'question',role:'user',text:'用〔财报〕核对〔指引〕',questionParts:['用',{...part('report'),title:'财报',reference:`forkwise:card/${projectId}/report`},
      '核对',{...part('guidance'),title:'指引',reference:`forkwise:card/${projectId}/guidance`}]},
    {id:'answer',role:'assistant',text:'缺少指引，无法核对。'},
  ]};
  await page.route(url=>url.pathname.endsWith('/turns'),async route=>{
    await page.route(url=>url.pathname.endsWith('/conversations/'+chat.id),read=>read.fulfill({json:detail}));
    await route.fulfill({status:202,json:detail});
  });
  const sent = page.waitForRequest(req=>new URL(req.url()).pathname.endsWith('/turns'));
  await panel.getByRole('button',{name:'发送',exact:true}).click();
  expect((await sent).postDataJSON().questionParts).toEqual(['用',part('report'),'核对',{...part('guidance'),label:'指引'}]);
  const user = panel.locator('article[data-role="user"]');
  await expect(user.locator('p')).toHaveText('用财报核对指引');
  await expect(panel.locator('article[data-role="assistant"] p')).toHaveText('缺少指引，无法核对。');
  const historical = user.getByRole('button',{name:'指引',exact:true});
  await expect(user.getByRole('alert')).toHaveCount(0);
  await historical.click();
  await expect(user.getByRole('alert')).toHaveText('这张卡已删除');
  await expect(page.getByRole('button', { name: '返回回答', exact: true })).toHaveCount(0);
  await workspace.execute(page,{type:'history.undo',projectId,commandId:crypto.randomUUID(),expected:(await workspace.state()).project.revision,payload:{}});
  await historical.click();
  await expect(user.getByRole('alert')).toHaveCount(0);
  await expect(page.getByLabel('卡片正文',{exact:true})).toHaveText('原对象正文');
  await expect(historical).toHaveText('指引');
});

test('单段授权可使用独立文字问题，句中带卡时不提供该入口', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
  await page.route(url => url.pathname === '/api/agent-chat/conversations', async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), qualifiedOpenAIAvailable: true } });
  });
  await place(page, '合成授权材料', 240, 220);
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  await panel.getByRole('button', { name: '新建对话' }).click();
  const draft = panel.getByRole('textbox', { name: '消息' });
  await draft.fill('独立的合成问题');
  await page.getByRole('button', { name: '合成授权材料', exact: true }).click();
  const choose = panel.getByRole('button', { name: '选择授权段落' });
  await expect(choose).toBeEnabled();
  await page.getByRole('button', { name: '加入本次提问', exact: true }).click();
  await expect(draft).toHaveText('独立的合成问题合成授权材料');
  await expect(choose).toHaveCount(0);
  await page.getByRole('button', { name: '去输入区' }).click();
  await draft.press('ControlOrMeta+z');
  await expect(choose).toBeEnabled();
});

test('仅单段 OpenAI API 可用时，Enter 须等待明确授权，已发送会话保持只读且可中断', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  await place(page, '合成选段卡', 240, 220);
  const card = (await workspace.state()).cards.find(item => item.title === '合成选段卡')!;
  const row = { projectId, id: 'one-paragraph', model: 'gpt-6-luna', threadId: null };
  const activeTurnId = 'qualified-turn';
  let phase: 'draft' | 'approved' | 'interrupted' = 'draft';
  let bodyVersion = card.body.versionId;
  let apiProject = 'synthetic-provider';
  let providerDenied = true;
  let previews = 0;
  const writes: { endpoint: string; body: unknown }[] = [];
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    const endpoint = path.split('/').at(-1)!;
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: false, availableModels: [] } });
    if (endpoint === 'conversations') return route.fulfill({ json: { conversations: [row], qualifiedOpenAIAvailable: true } });
    if (endpoint === 'material-status') return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (route.request().method() === 'POST') {
      writes.push({ endpoint, body: route.request().postDataJSON() });
      if (endpoint === 'openai-preview') return route.fulfill({ json: {
        projectId: apiProject, model: row.model, retention: '合成留存说明。',
        card: { cardId: card.id, title: card.title, version: bodyVersion },
        paragraphs: [{ grant: 'test-grant-' + ++previews, text: '一段合成正文' },
          { grant: 'unchosen-' + previews, text: '本轮未选择的第二段' }],
      } });
      if (endpoint === 'openai-turn') {
        if (providerDenied) return route.fulfill({ status: 403, json: { message: '目标 OpenAI API 项目尚未通过资格核验。' } });
        phase = 'approved';
      } else if (endpoint === 'interrupt') phase = 'interrupted';
      else return route.fulfill({ status: 400, json: { message: '夹具拒绝未经授权的写入' } });
    }
    return route.fulfill({ json: { ...row, busy: phase === 'approved', messages: [],
      ...(phase !== 'draft' && { qualifiedOpenAI: true }), ...(phase === 'approved' && { activeTurnId }) } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  const prompt = '本段合成问题';
  await draft.fill(prompt);
  await page.getByRole('button', { name: '合成选段卡', exact: true }).click();
  const choose = chat.getByRole('button', { name: '选择授权段落', exact: true });
  await expect(choose).toBeEnabled();
  await draft.press('Enter');
  await draft.press('ControlOrMeta+Enter');
  await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeDisabled();
  expect(writes).toEqual([]);
  await choose.click();
  const authorization = chat.getByRole('region', { name: '确认材料外传' });
  await expect(authorization).toBeVisible();
  await draft.press('Escape');
  await expect(authorization).toHaveCount(0, { timeout: 2000 });
  await expect(draft).toHaveText(prompt);
  expect(writes).toEqual([{ endpoint: 'openai-preview', body: { cardId: card.id, question: prompt } }]);
  await choose.click();
  const confirm = chat.getByRole('button', { name: '确认并发送给 OpenAI API', exact: true });
  const selected = chat.getByRole('radio', { name: '一段合成正文' });
  await expect(confirm).toBeDisabled();
  await expect(authorization).toContainText('合成留存说明。');
  await expect(authorization).toContainText('发送你输入的问题和下方选中的一个正文段落');
  await draft.press('Enter');
  await selected.check();
  await draft.press('Enter');
  expect(writes).toEqual([
    { endpoint: 'openai-preview', body: { cardId: card.id, question: prompt } },
    { endpoint: 'openai-preview', body: { cardId: card.id, question: prompt } },
  ]);
  await draft.press('End');
  await page.keyboard.insertText('追加');
  await expect(authorization).toHaveCount(0);
  await draft.press('ControlOrMeta+z');
  await expect(draft).toHaveText(prompt);
  await choose.click();
  await expect(selected).not.toBeChecked();
  await selected.check();
  await workspace.execute(page, { type: 'body.edit', projectId, commandId: crypto.randomUUID(), expected: bodyVersion,
    payload: { id: card.id, blocks: [{ id: 'new-paragraph', type: 'text', text: '需要重新授权的新正文' }] } });
  bodyVersion = (await workspace.state()).cards.find(item => item.id === card.id)!.body.versionId;
  apiProject = 'replacement-provider';
  await expect(authorization).toHaveCount(0);
  await choose.click();
  await expect(authorization).toContainText(apiProject);
  await expect(selected).not.toBeChecked();
  expect(writes.filter(write => write.endpoint === 'openai-turn')).toEqual([]);
  await selected.check();
  await confirm.click();
  await expect(chat.getByRole('alert').filter({ hasText: '目标 OpenAI API 项目尚未通过资格核验。' })).toBeVisible();
  await expect(draft).toHaveText(prompt);
  await expect(authorization).toHaveCount(0);
  providerDenied = false;
  await choose.click();
  await expect(selected).not.toBeChecked();
  await selected.check();
  await confirm.click();
  await expect(draft).toHaveCount(0);
  await chat.getByRole('button', { name: '中断本轮', exact: true }).click();
  await expect(chat.getByText('这段 OpenAI API 对话仅供回看。请新建对话发起另一次提问。')).toBeVisible();
  await expect(draft).toHaveCount(0);
  expect(writes.filter(write => write.endpoint !== 'openai-preview')).toEqual([
    { endpoint: 'openai-turn', body: { grant: 'test-grant-4', question: prompt } },
    { endpoint: 'openai-turn', body: { grant: 'test-grant-5', question: prompt } },
    { endpoint: 'interrupt', body: { turnId: activeTurnId } },
  ]);
});

test('OpenAI 授权预览和发送回包迟到时不修改另一项目的草稿或对话', async ({ page, workspace }) => {
  const origin = (await workspace.state()).project;
  await place(page, '原项目合成卡', 240, 220);
  const card = (await workspace.state()).cards.find(item => item.title === '原项目合成卡')!;
  const alternateName = '隔离研究项目';
  await createTestProject(page, alternateName);
  await expect(page.getByRole('tab', { name: alternateName })).toHaveAttribute('aria-selected', 'true');
  const alternate = { name: alternateName, id: new URL(page.url()).searchParams.get('project') };
  expect(alternate.id).toBeTruthy();
  expect(alternate.id).not.toBe(origin.id);
  const row = (projectId: string) => ({ projectId, id: projectId === origin.id ? 'origin-openai' : 'alternate-native',
    model: 'gpt-6-luna', threadId: null });
  const previewStarted = Promise.withResolvers<void>(), previewRelease = Promise.withResolvers<void>();
  const turnStarted = Promise.withResolvers<void>(), turnRelease = Promise.withResolvers<void>();
  const turnReturned = Promise.withResolvers<void>();
  let previews = 0;
  let sent = false;
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const projectId = url.searchParams.get('projectId')!;
    const endpoint = url.pathname.split('/').at(-1);
    const conversation = row(projectId);
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (endpoint === 'conversations') return route.fulfill({ json: { conversations: [conversation], qualifiedOpenAIAvailable: projectId === origin.id } });
    if (endpoint === 'openai-preview') {
      expect(projectId).toBe(origin.id);
      const grant = 'synthetic-grant-' + ++previews;
      if (previews === 1) {
        previewStarted.resolve();
        await previewRelease.promise;
      }
      return route.fulfill({ json: {
        projectId: 'synthetic-recipient', model: conversation.model, retention: '合成留存说明。',
        card: { cardId: card.id, title: card.title, version: card.body.versionId },
        paragraphs: [{ grant, text: '合成授权段落' }],
      } });
    }
    const detail = () => ({ ...conversation, busy: false, messages: projectId === origin.id && sent
      ? [{ id: 'origin-completed', role: 'assistant', text: '仅原项目可见的合成回答' }] : [],
      ...(projectId === origin.id && sent && { qualifiedOpenAI: true }) });
    if (endpoint === 'openai-turn') {
      expect(projectId).toBe(origin.id);
      expect(route.request().postDataJSON()).toEqual({ grant: 'synthetic-grant-2', question: '原项目草稿' });
      turnStarted.resolve();
      await turnRelease.promise;
      sent = true;
      await route.fulfill({ json: detail() });
      turnReturned.resolve();
      return;
    }
    expect(endpoint).toBe(conversation.id);
    return route.fulfill({ json: detail() });
  });
  const originTab = page.getByRole('tab', { name: origin.name });
  const alternateTab = page.getByRole('tab', { name: alternate.name });
  await originTab.click();
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = panel.getByRole('textbox', { name: '消息' });
  const choose = panel.getByRole('button', { name: '选择授权段落' });
  const review = panel.getByRole('region', { name: '确认材料外传' });
  const selectCard = () => page.getByRole('button', { name: '原项目合成卡', exact: true }).click();
  try {
    await draft.fill('原项目草稿');
    await selectCard();
    await choose.click();
    await previewStarted.promise;
    await alternateTab.click();
    await expect(draft).toBeEmpty();
    await draft.fill('另一项目的独立草稿');
    previewRelease.resolve();
    await originTab.click();
    await expect(draft).toHaveText('原项目草稿');
    await expect(review).toHaveCount(0);
    await selectCard();
    await choose.click();
    await review.getByRole('radio', { name: '合成授权段落' }).check();
    await review.getByRole('button', { name: '确认并发送给 OpenAI API' }).click();
    await turnStarted.promise;
    await alternateTab.click();
    await expect(draft).toHaveText('另一项目的独立草稿');
    turnRelease.resolve();
    await turnReturned.promise;
    await expect(panel.getByRole('log')).not.toContainText('仅原项目可见的合成回答');
    await originTab.click();
    await expect(panel.getByRole('log')).toContainText('仅原项目可见的合成回答');
    await expect(draft).toHaveCount(0);
    expect(previews).toBe(2);
  } finally {
    previewRelease.resolve();
    turnRelease.resolve();
  }
});

for (const breaks of ['', '\n', '\n\n']) {
  test(`聊天编辑器换行后维持字和光标的顺序（${breaks.length}）`, async ({ page, workspace }) => {
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Codex 对话' });
    await panel.getByRole('button', { name: '新建对话' }).click();
    const draft = panel.getByRole('textbox', { name: '消息' });
    await draft.focus();
    if (breaks) {
      await page.keyboard.insertText('A' + breaks + 'BCD');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('Tab');
      await expect(draft).not.toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(draft).toBeFocused();
    } else {
      await page.keyboard.insertText('ABC');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('Shift+ArrowLeft');
      await page.keyboard.press('Shift+Enter');
    }
    await page.keyboard.insertText('x');
    const sent = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/turns') && request.method() === 'POST');
    await panel.getByRole('button', { name: '发送', exact: true }).click();
    expect((await sent).postDataJSON()).toMatchObject({ text: breaks ? 'A' + breaks + 'BxCD' : 'A\nxC' });
  });
}

for (const viewport of [{ width: 1360, height: 900 }, { width: 700, height: 360 }, { width: 390, height: 500 }]) {
  test(`收起面板时插卡提示保持画布创作工具可点击（${viewport.width}px）`, async ({ page, workspace }) => {
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
    await place(page, '画布提示用卡', 160, 155);
    const card = page.getByRole('button', { name: '画布提示用卡', exact: true });
    await card.click();
    await page.setViewportSize(viewport);
    await page.getByRole('button', { name: '加入本次提问', exact: true }).click();
    const go = page.getByRole('button', { name: '去输入区' });
    await expect(go).toBeVisible();
    await expect(card).toBeFocused();
    const dock = page.getByRole('group', { name: '创作工具' });
    for (const name of ['分区', '卡片', '连线']) {
      const tool = dock.getByRole('button', { name, exact: true });
      expect(await tool.evaluate(button => {
        const rect = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }), name).toBe(true);
    }
    await go.click();
    await expect(page.getByRole('textbox', { name: '消息' })).toBeFocused();
  });
}

test('卡片两侧可保留换行，组合输入和撤销重做都沿用原光标', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
  await place(page, '换行之间的卡', 170, 165);
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  await panel.getByRole('button', { name: '新建对话' }).click();
  const draft = panel.getByRole('textbox', { name: '消息' });
  await draft.focus();
  await page.keyboard.insertText('AB\nCD');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.getByRole('button', { name: '换行之间的卡', exact: true }).click();
  await page.getByRole('button', { name: '加入本次提问', exact: true }).click();
  await page.getByRole('button', { name: '去输入区' }).click();
  await expect(draft).toBeFocused();
  await page.keyboard.press('Shift+Enter');
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.imeSetComposition', { text: '中文', selectionStart: 2, selectionEnd: 2 });
    await page.keyboard.insertText('中文');
  } finally {
    await cdp.detach();
  }
  await expect(draft).toContainText('中文CD');
  await draft.press('ControlOrMeta+z');
  await expect(draft).not.toContainText('中文');
  await draft.press('ControlOrMeta+Shift+z');
  await expect(draft).toContainText('中文CD');
  const sent = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/turns') && request.method() === 'POST');
  await panel.getByRole('button', { name: '发送', exact: true }).click();
  const { project, cards } = await workspace.state();
  expect((await sent).postDataJSON()).toMatchObject({
    questionParts: ['AB\n', { kind: 'card', projectId: project.id, cardId: cards[0]!.id }, '\n中文CD'],
  });
});

for (const [blankLines, moves, expected] of [
  [1, 1, 'x\nAB'],
  [2, 2, 'x\n\nAB'],
  [2, 1, '\nx\nAB'],
] as const) {
  test(`失焦后回到前导空行的原位置（${blankLines} 行，向上 ${moves} 次）`, async ({ page, workspace }) => {
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Codex 对话' });
    await panel.getByRole('button', { name: '新建对话' }).click();
    const draft = panel.getByRole('textbox', { name: '消息' });
    await draft.focus();
    await page.keyboard.insertText('\n'.repeat(blankLines) + 'AB');
    for (let i = 0; i < moves; i++) await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Tab');
    await expect(draft).not.toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(draft).toBeFocused();
    await page.keyboard.insertText('x');
    const sent = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/turns') && request.method() === 'POST');
    await panel.getByRole('button', { name: '发送', exact: true }).click();
    expect((await sent).postDataJSON()).toMatchObject({ text: expected });
  });
}

for (const { name, key, tail, cardRemains, text } of [
  { name: 'Backspace 从卡后删行首引用时保留换行', key: 'Backspace', tail: 'B', cardRemains: false, text: 'A\nxB' },
  { name: 'Delete 从卡前删引用时保留相邻文字和换行', key: 'Delete', tail: 'BC', cardRemains: false, text: 'A\nBxC' },
  { name: 'Delete 在上一行末尾只删换行，保留未选中的引用', key: 'Delete', tail: 'B', cardRemains: true },
]) {
  test(`${name}，一步撤销可恢复`, async ({ page, workspace }) => {
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
    await place(page, '行首的合成卡', 170, 165);
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Codex 对话' });
    await panel.getByRole('button', { name: '新建对话' }).click();
    const draft = panel.getByRole('textbox', { name: '消息' });
    await draft.focus();
    await page.keyboard.insertText('A\n' + tail);
    await page.keyboard.press('ArrowLeft');
    await page.getByRole('button', { name: '行首的合成卡', exact: true }).click();
    await page.getByRole('button', { name: '加入本次提问', exact: true }).click();
    await page.getByRole('button', { name: '去输入区' }).click();
    await expect(draft).toBeFocused();
    await expect(draft).toContainText('行首的合成卡');
    if (key === 'Delete') await page.keyboard.press('ArrowLeft');
    await page.keyboard.press(key);
    if (!cardRemains) await expect(draft).not.toContainText('行首的合成卡');
    else await expect(draft).toContainText('行首的合成卡', { timeout: 3000 });
    await page.keyboard.press('ControlOrMeta+z');
    await expect(draft).toContainText('行首的合成卡');
    if (cardRemains) expect(await draft.innerText()).toContain('A\n');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await page.keyboard.insertText('x');
    const sent = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/turns') && request.method() === 'POST');
    await panel.getByRole('button', { name: '发送', exact: true }).click();
    const body = (await sent).postDataJSON();
    if (cardRemains) {
      const { project, cards } = await workspace.state();
      expect(body).toMatchObject({
        questionParts: ['Ax', { kind: 'card', projectId: project.id, cardId: cards[0]!.id }, 'B'],
      });
    } else expect(body).toMatchObject({ text });
  });
}

for (const { name, removeBreak, redo, resumeComposition, eraseBeforeInput, expected } of [
  { name: '直接输入', removeBreak: false, redo: false, expected: '\nx\n' },
  { name: 'Delete 后输入', removeBreak: true, redo: false, expected: '\nx' },
  { name: 'Delete 撤销重做后输入', removeBreak: true, redo: true, expected: '\nx' },
  { name: 'Delete 后切回输入区并组合输入', removeBreak: true, redo: false, resumeComposition: true, expected: '\n中文' },
  { name: '删光该行输入后再写', removeBreak: true, redo: false, eraseBeforeInput: 'direct', expected: '\nx' },
  { name: '删光该行输入再切回后继续写', removeBreak: true, redo: false, eraseBeforeInput: 'refocus', expected: '\nx' },
  { name: '原生删除 emoji 后删光并撤销重做', removeBreak: true, redo: false, eraseBeforeInput: 'undo', expected: '\nx' },
]) {
  test(`空行紧邻句中卡片时，${name}留在原行`, async ({ page, workspace }) => {
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
    const title = '第二空行后的卡';
    await place(page, title, 170, 165);
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Codex 对话' });
    await panel.getByRole('button', { name: '新建对话' }).click();
    const draft = panel.getByRole('textbox', { name: '消息' });
    await draft.focus();
    await page.keyboard.insertText('\n\nB');
    await page.keyboard.press('ArrowLeft');
    await page.getByRole('button', { name: title, exact: true }).click();
    await page.getByRole('button', { name: '加入本次提问', exact: true }).click();
    await page.getByRole('button', { name: '去输入区' }).click();
    await expect(draft).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    if (removeBreak) await page.keyboard.press('Delete');
    if (redo) {
      await page.keyboard.press('ControlOrMeta+z');
      await page.keyboard.press('ControlOrMeta+Shift+z');
    }
    if (eraseBeforeInput) {
      await page.keyboard.insertText(eraseBeforeInput === 'undo' ? 'y😀' : 'y');
      if (eraseBeforeInput === 'undo') await page.keyboard.press('Backspace');
      expect(await draft.textContent()).toBe('y' + title + 'B');
      await page.keyboard.press('Backspace');
      expect(await draft.textContent()).toBe(title + 'B');
      if (eraseBeforeInput === 'undo') {
        await page.keyboard.press('ControlOrMeta+z');
        expect(await draft.textContent()).toBe('y' + title + 'B');
        await page.keyboard.press('ControlOrMeta+Shift+z');
      }
    }
    expect(await draft.textContent()).toBe(title + 'B');
    const input = resumeComposition ? '中文' : 'x';
    if (resumeComposition || eraseBeforeInput === 'refocus') {
      await page.keyboard.press('Tab');
      await expect(draft).not.toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(draft).toBeFocused();
    }
    if (resumeComposition) {
      const cdp = await page.context().newCDPSession(page);
      try {
        await cdp.send('Input.imeSetComposition', { text: input, selectionStart: 2, selectionEnd: 2 });
        await page.keyboard.insertText(input);
      } finally {
        await cdp.detach();
      }
    } else await page.keyboard.insertText(input);
    expect(await draft.textContent()).toBe(input + title + 'B');
    const sent = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/turns') && request.method() === 'POST');
    await panel.getByRole('button', { name: '发送', exact: true }).click();
    const { project, cards } = await workspace.state();
    expect((await sent).postDataJSON().questionParts).toEqual([
      expected, { kind: 'card', projectId: project.id, cardId: cards[0]!.id }, 'B',
    ]);
  });
}

for (const { mode, expected } of [
  { mode: '词删除', expected: 'A\nx' },
  { mode: '词删除后撤销重做', expected: 'A\nx' },
  { mode: '行删除', expected: 'A\nx' },
  { mode: '删掉落点的最后一个词', expected: 'A\none x' },
  { mode: '跨行词删除', expected: 'Axy' },
]) {
  test(`浏览器${mode}后在原有位置继续写`, async ({ page, workspace }) => {
    test.skip(process.platform !== 'darwin', '按 macOS 的浏览器原生删除快捷键验证');
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
    const title = '词删除旁边的卡';
    await place(page, title, 170, 165);
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Codex 对话' });
    await panel.getByRole('button', { name: '新建对话' }).click();
    const draft = panel.getByRole('textbox', { name: '消息' });
    await draft.focus();
    await page.keyboard.insertText('A\n\nB');
    await page.keyboard.press('ArrowLeft');
    await page.getByRole('button', { name: title, exact: true }).click();
    await page.getByRole('button', { name: '加入本次提问', exact: true }).click();
    await page.getByRole('button', { name: '去输入区' }).click();
    await expect(draft).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Delete');
    const partial = mode === '删掉落点的最后一个词';
    const crossesBreak = mode === '跨行词删除';
    await page.keyboard.insertText(partial ? 'one two' : 'y');
    if (crossesBreak) await page.keyboard.press('ArrowLeft');
    await draft.evaluate(element => {
      let ranges: { sharedText: boolean; start: number; end: number }[] = [];
      element.addEventListener('beforeinput', event => {
        ranges = (event as InputEvent).getTargetRanges().map(range => ({
          sharedText: range.startContainer === range.endContainer && range.startContainer instanceof Text,
          start: range.startOffset, end: range.endOffset,
        }));
      }, { capture: true, once: true });
      element.addEventListener('beforeinput', event => {
        const input = event as InputEvent;
        element.setAttribute('data-test-deletion', JSON.stringify({
          type: input.inputType, cancelable: input.cancelable, composing: input.isComposing,
          prevented: input.defaultPrevented, ranges,
        }));
      }, { once: true });
    });
    const shortcut = mode === '行删除' ? 'Meta+Backspace' : 'Alt+Backspace';
    await page.keyboard.press(shortcut);
    const event = JSON.parse((await draft.getAttribute('data-test-deletion')) ?? 'null');
    console.log('浏览器删除', shortcut, JSON.stringify(event));
    expect(event).toMatchObject({ cancelable: true, composing: false });
    if (mode === '行删除') expect(event.type).toMatch(/^delete(Soft|Hard)LineBackward$/);
    else expect(event.type).toBe('deleteWordBackward');
    if (partial || crossesBreak) {
      expect(event.prevented).toBe(false);
      expect(event.ranges).toMatchObject(partial
        ? [{ sharedText: true, start: 4, end: 7 }]
        : [{ sharedText: false }]);
    } else {
      expect(event.prevented).toBe(true);
      expect(event.ranges).toEqual([{ sharedText: true, start: 0, end: 1 }]);
    }
    if (mode === '词删除后撤销重做') {
      await page.keyboard.press('ControlOrMeta+z');
      expect(await draft.textContent()).toBe('Ay' + title + 'B');
      await page.keyboard.press('ControlOrMeta+Shift+z');
      expect(await draft.textContent()).toBe('A' + title + 'B');
    }
    await page.keyboard.insertText('x');
    const sent = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/turns') && request.method() === 'POST');
    await panel.getByRole('button', { name: '发送', exact: true }).click();
    const { project, cards } = await workspace.state();
    expect((await sent).postDataJSON().questionParts).toEqual([
      expected, { kind: 'card', projectId: project.id, cardId: cards[0]!.id }, 'B',
    ]);
  });
}

test('轻量对话长短问题靠右，长引用不撑宽窄栏，回答分段且追问在下方', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const chat = { id: crypto.randomUUID(), threadId: crypto.randomUUID(), projectId, model: 'gpt-6-luna' };
  const title = 'Margin'.repeat(40);
  const part = { kind: 'card', projectId, cardId: 'sample', title, reference: 'forkwise:card/' + projectId + '/sample' };
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [chat], workspaceDirectory: '/synthetic' } });
    return route.fulfill({ json: { ...chat, busy: false, messages: [
      { id: 'short', role: 'user', text: '为什么？' },
      { id: 'long', role: 'user', text: '依据' + title + '说明', questionParts: ['依据', part, '说明'],
        attached: [part, { ...part, cardId: 'extra', reference: 'forkwise:card/' + projectId + '/extra', title: '另附材料' }] },
      { id: 'one', role: 'assistant', text: '第一段。\n\n第二段。' },
      { id: 'two', role: 'assistant', text: '后续说明。'.repeat(100) },
    ] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const log = page.getByRole('log', { name: '对话消息' });
  const questions = log.getByRole('article', { name: '你的消息' });
  const answers = log.getByRole('article', { name: 'AI 回答' });
  await expect(questions).toHaveCount(2);
  await expect(answers.first().locator('p')).toHaveText(['第一段。', '第二段。']);
  await page.getByRole('textbox', { name: '消息', exact: true }).focus();
  for (const width of [1360, 320]) {
    await page.setViewportSize({ width, height: 660 });
    if (width === 320) await page.getByRole("button", { name: "切换到聊天", exact: true }).click();
    await expect(log).toBeVisible();
    await expect.poll(() => log.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    const rect = await answers.first().boundingBox();
    for (const q of await questions.all()) {
      const box = (await q.boundingBox())!;
      expect(box.x).toBeGreaterThan(rect!.x);
      expect(Math.abs(box.x + box.width - rect!.x - rect!.width)).toBeLessThan(1);
      await expect(q).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    }
    const input = (await page.getByRole('textbox', { name: '消息', exact: true }).boundingBox())!;
    const viewport = (await log.boundingBox())!;
    expect(input.y).toBeGreaterThanOrEqual(viewport.y + viewport.height - 1);
  }
  const attached = questions.last().getByRole('region', { name: '本次附加' });
  await expect(attached).toContainText('另附材料');
  await expect(attached).not.toContainText(title, { timeout: 2000 });
});

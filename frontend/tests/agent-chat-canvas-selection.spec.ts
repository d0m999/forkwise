import { clickBlankCanvas } from './canvas-blank-fixture';
import { chooseConversation, conversationSwitcher, openConversationList } from './agent-chat-header-fixture';
import { test, expect } from './writing-board-fixture';

for (const backward of [false, true]) {
  test(`按画布选择顺序整批插入，保留${backward ? '反选' : '正选'}原文和草稿历史`, async ({ page, workspace }) => {
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
    const { project } = await workspace.state();
    for (const [index, id] of ['A', 'B', 'C'].entries()) {
      await workspace.execute(page, { type: 'thought.create', projectId: project.id, commandId: crypto.randomUUID(), expected: null,
        payload: { id, title: '合成卡' + id, text: '合成正文' + id, x: 40 + index * 260, y: 170 } });
    }
    await page.reload();
    const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
    await toggle.click();
    const panel = page.getByRole('complementary', { name: 'Codex 对话' });
    const create = panel.getByRole('button', { name: '新建对话' });
    const list = conversationSwitcher(panel);
    const draft = panel.getByRole('textbox', { name: '消息' });
    await openConversationList(panel);
    const scope = panel.getByRole('combobox', { name: '对话范围' });
    await expect(scope).toHaveValue('current');
    await expect(scope.locator('option:checked')).toHaveText(project.name);
    await list.press('Escape');
    async function createInProject() {
      await expect(create).toBeEnabled();
      const posted = page.waitForResponse(response => new URL(response.url()).pathname === '/api/agent-chat/conversations' &&
        response.request().method() === 'POST');
      await create.click();
      const response = await posted;
      expect(new URL(response.url()).searchParams.get('projectId')).toBe(project.id);
      expect(response.status()).toBe(201);
      const conversation = await response.json();
      expect(conversation).toMatchObject({ id: expect.any(String), projectId: project.id });
      await expect(list).toHaveAttribute('data-conversation-id', conversation.id);
      await expect(draft).toBeVisible();
      return conversation.id as string;
    }
    const first = await createInProject();
    const second = await createInProject();
    expect(second).not.toBe(first);
    await draft.fill('另一段草稿');
    await chooseConversation(panel, first);
    await expect(draft).toHaveText('');
    await draft.fill('ABCDEF');
    await draft.press('End');
    for (let i = 0; i < (backward ? 2 : 4); i++) await draft.press('ArrowLeft');
    for (let i = 0; i < 2; i++) await draft.press(backward ? 'Shift+ArrowLeft' : 'Shift+ArrowRight');
    const observeSelection = () => draft.evaluate(() => {
      const selection = window.getSelection()!;
      return { text: selection.toString(), anchor: selection.anchorOffset, focus: selection.focusOffset };
    });
    const originalSelection = { text: 'CD', anchor: backward ? 4 : 2, focus: backward ? 2 : 4 };
    await expect.poll(observeSelection).toEqual(originalSelection);
    const historyUrl = workspace.origin + '/api/mapping/projects/' + project.id + '/history';
    const history = await (await page.request.get(historyUrl)).json();
    if (backward) await toggle.click();
    const card = (id: string) => page.getByRole('button', { name: '合成卡' + id, exact: true });
    await card('B').click();
    await card('C').click({ modifiers: ['Shift'] });
    await card('A').click({ modifiers: ['Shift'] });
    const selection = page.locator('.react-flow__node.selected');
    await expect(selection).toHaveCount(3);
    await page.getByRole('toolbar', { name: '选区对话操作' }).getByRole('button', { name: '加入本次提问' }).click();
    const inserted = 'AB合成卡B合成卡C合成卡ACDEF';
    if (!backward) await expect(draft).toHaveText(inserted, { timeout: 5000 });
    await expect(card('A')).toBeFocused();
    await expect(selection).toHaveCount(3);
    await expect(toggle).toHaveAttribute('aria-expanded', String(!backward));
    await expect(page.getByText('已插入 3 张卡片 · 已保留原文', { exact: true })).toBeVisible({ timeout: 5000 });
    await page.getByRole('button', { name: '去输入区' }).click();
    await expect(draft).toBeFocused();
    await expect(draft).toHaveText(inserted);
    await expect(panel.getByRole('region', { name: '本次提问' })).toHaveCount(0);

    await chooseConversation(panel, second);
    await expect(draft).toHaveText('另一段草稿');
    await chooseConversation(panel, first);
    await expect(draft).toHaveText(inserted);
    await draft.press('ControlOrMeta+z');
    await expect(draft).toHaveText('ABCDEF');
    await expect.poll(observeSelection).toEqual(originalSelection);
    await draft.press('ControlOrMeta+Shift+z');
    await expect(draft).toHaveText(inserted);
    await page.keyboard.insertText('后');
    await expect(draft).toHaveText('AB合成卡B合成卡C合成卡A后CDEF');
    const left = (await draft.getByText('合成卡B', { exact: true }).boundingBox())!;
    const right = (await draft.getByText('合成卡C', { exact: true }).boundingBox())!;
    expect(left.x + left.width).toBeLessThan(right.x);
    await page.mouse.click((left.x + left.width + right.x) / 2, right.y + right.height / 2);
    await page.keyboard.insertText('核对');
    await expect(draft).toHaveText('AB合成卡B核对合成卡C合成卡A后CDEF');
    await draft.press('Delete');
    await expect(draft).toHaveText('AB合成卡B核对合成卡A后CDEF');
    await draft.press('ControlOrMeta+z');
    await expect(draft).toHaveText('AB合成卡B核对合成卡C合成卡A后CDEF');
    expect(await (await page.request.get(historyUrl)).json()).toEqual(history);

    const sent = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/turns') && response.request().method() === 'POST');
    await panel.getByRole('button', { name: '发送', exact: true }).click();
    const response = await sent;
    expect(response.status()).toBe(403);
    expect(new URL(response.url()).searchParams.get('projectId')).toBe(project.id);
    expect(response.request().postDataJSON().questionParts).toEqual([
      'AB', { kind: 'card', projectId: project.id, cardId: 'B' }, '核对',
      { kind: 'card', projectId: project.id, cardId: 'C' }, { kind: 'card', projectId: project.id, cardId: 'A' }, '后CDEF',
    ]);
  });
}

test('混选保留原入口，单独选独立形状不能加入提问', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  const { project } = await workspace.state();
  for (const [index, id] of ['A', 'B'].entries()) {
    await workspace.execute(page, { type: 'thought.create', projectId: project.id, commandId: crypto.randomUUID(), expected: null,
      payload: { id, title: '混选卡' + id, text: '合成正文', x: 40 + index * 260, y: 170 } });
  }
  await workspace.execute(page, { type: 'shape.create', projectId: project.id, commandId: crypto.randomUUID(), expected: null,
    payload: { id: 'shape', content: { shapeType: 'rectangle', shortText: '独立形状' }, pose: { x: 560, y: 170, width: 140, height: 100 } } });
  await page.reload();
  const card = (id: string) => page.getByRole('button', { name: '混选卡' + id, exact: true });
  const shape = page.getByRole('img', { name: '独立形状', exact: true });
  const toolbar = page.getByRole('toolbar', { name: '选区对话操作' });
  const selection = page.locator('.react-flow__node.selected');
  await shape.click();
  await expect(selection.filter({ has: shape })).toHaveCount(1);
  await expect(toolbar).toHaveCount(0);
  await card('B').click({ modifiers: ['Shift'] });
  await expect(selection).toHaveCount(2);
  await toolbar.getByRole('button', { name: '加入本次提问' }).click();
  await page.getByRole('button', { name: '去输入区' }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = panel.getByRole('textbox', { name: '消息' });
  await expect(draft).toHaveText('混选卡B');
  await page.getByRole('button', { name: '适应画布', exact: true }).click();
  await clickBlankCanvas(page);
  await expect(selection).toHaveCount(0);
  await shape.click();
  await expect(selection).toHaveCount(1);
  await expect(selection.filter({ has: shape })).toHaveCount(1);
  await card('B').click({ modifiers: ['Shift'] });
  await expect(selection).toHaveCount(2);
  await card('A').click({ modifiers: ['Shift'] });
  await expect(selection).toHaveCount(3);
  await expect(selection.filter({ has: shape })).toHaveCount(1);
  await toolbar.getByRole('button', { name: '加入本次提问' }).click();
  const external = panel.getByRole('region', { name: '本次提问' });
  await expect(external.getByText('混选卡A', { exact: true })).toBeVisible();
  await expect(external.getByText('混选卡B', { exact: true })).toBeVisible();
  await expect(external.getByText('独立形状', { exact: true })).toHaveCount(0);
  await expect(draft).toHaveText('混选卡B');
});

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
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins.getByText(label,{exact:true})).toBeVisible();
  await card('C').click({modifiers:['Shift']});
  await page.getByRole('button',{name:'加入此组合',exact:true}).click();
  await expect.poll(async () => (await workspace.state()).groups!.map(row=>[row.id,row.memberItemIds.length])).toEqual([[group.id,3]]);
  await expect(pins.getByText(label,{exact:true})).toBeVisible();
  await selected.getByRole('button',{name:'移除'+label}).click();
  await expect(selected).toHaveCount(0);
  await pins.getByRole('button',{name:'取消固定'+label}).click();
  await expect(pins).toHaveCount(0);
  const restore = page.waitForResponse(response => response.request().method() === 'POST' &&
    new URL(response.url()).pathname.endsWith('/context') && !!response.request().postDataJSON().pinObject);
  await panel.getByRole('button',{name:'撤销取消固定'+label}).click();
  const response = await restore;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON()).toEqual({pinObject:{kind:'group',id:group.id}});
  expect((await response.json()).pinnedObjects).toMatchObject([{kind:'group',id:group.id}]);
  await expect(pins.getByText(label,{exact:true})).toBeVisible();
});

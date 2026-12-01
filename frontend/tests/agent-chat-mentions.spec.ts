import type { Page } from '@playwright/test';
import { createTestProject } from './project-fixture';
import { expect, test } from './writing-board-fixture';

async function openChat(page: Page, conversationId?: string) {
  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = panel.getByRole('textbox', { name: '消息' });
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  if (conversationId) {
    await expect(panel.getByRole('combobox', { name: '对话列表' })).toHaveValue(conversationId);
    await expect(draft).toBeVisible();
  } else {
    await expect(panel.getByRole('log')).toHaveText('新建一段对话开始聊天。');
    await panel.getByRole('button', { name: '新建对话' }).click();
  }
  return { panel, draft,
    trigger: panel.getByRole('button', { name: '在提问中引用卡片' }),
    list: page.getByRole('listbox', { name: '引用项目卡片' }) };
}

test('键入 @ 在句首选取同名卡，实际提交的引用指向所选正文', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  const { project } = await workspace.state();
  for (const [index, id] of ['A', 'B'].entries()) {
    await workspace.execute(page, { type: 'thought.create', projectId: project.id, commandId: crypto.randomUUID(), expected: null,
      payload: { id, title: '同名财报', text: id === 'A' ? '北区收入增长' : '南区利润下降', x: 80 + index * 270, y: 180 } });
  }
  await page.reload();
  const { panel, draft, trigger, list } = await openChat(page);
  await draft.fill('核对数字');
  for (let i = 0; i < 4; i++) await draft.press('ArrowLeft');
  await page.keyboard.press('@');
  await page.keyboard.insertText('财报');
  await expect(list).toBeVisible({ timeout: 2000 });
  const options = list.getByRole('option');
  await expect(options).toHaveCount(2);
  await expect(list.getByRole('option', { name: '同名财报 北区收入增长' })).toBeVisible();
  const selected = list.getByRole('option', { name: '同名财报 南区利润下降' });
  if (await selected.getAttribute('aria-selected') !== 'true') await page.keyboard.press('ArrowDown');
  await expect(selected).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(list).toHaveCount(0);
  await expect(draft).toBeFocused();
  await page.keyboard.insertText('再');
  await expect(draft).toHaveText('同名财报再核对数字');
  await page.keyboard.insertText('@北区');
  await expect(list.getByRole('option')).toHaveCount(1);
  await list.getByRole('option', { name: '同名财报 北区收入增长' }).click();
  await expect(draft).toHaveText('同名财报再同名财报核对数字');

  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  await page.route(url => url.pathname.endsWith('/turns'), async route => {
    entered.resolve();
    await release.promise;
    await route.continue();
  });
  const posted = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/turns') && response.request().method() === 'POST');
  try {
    await panel.getByRole('button', { name: '发送', exact: true }).click();
    await entered.promise;
    await expect(trigger).toBeDisabled();
    await expect(draft).toHaveAttribute('aria-readonly', 'true');
    await draft.press('@');
    await expect(list).toHaveCount(0);
  } finally { release.resolve(); }
  const response = await posted;
  expect(response.status()).toBe(403);
  expect(response.request().postDataJSON().questionParts).toEqual([
    { kind: 'card', projectId: project.id, cardId: 'B' }, '再',
    { kind: 'card', projectId: project.id, cardId: 'A' }, '核对数字',
  ]);
  const chips = draft.getByRole('button', { name: '打开同名财报正文', exact: true });
  await expect(draft).toHaveAttribute('aria-readonly', 'false');
  await draft.focus();
  await page.keyboard.press('Tab');
  await expect(chips.first()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(chips.last()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(chips.last()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(chips.first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('卡片正文', { exact: true })).toHaveText('南区利润下降');
  await chips.last().click();
  await expect(page.getByLabel('卡片正文', { exact: true })).toHaveText('北区收入增长');
});

test('按钮 @ 保留反选、空格和草稿历史，确认才替换选区', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  const { project } = await workspace.state();
  await workspace.execute(page, { type: 'thought.create', projectId: project.id, commandId: crypto.randomUUID(), expected: null,
    payload: { id: 'income', title: '财报', text: '营业收入增长', x: 80, y: 180 } });
  await page.reload();
  const { panel, draft, trigger, list } = await openChat(page);
  const search = page.getByRole('combobox', { name: '搜索引用卡片' });
  const selection = () => draft.evaluate(() => {
    const value = getSelection()!;
    return { text: value.toString(), anchor: value.anchorOffset, focus: value.focusOffset };
  });
  await draft.fill('AB  CDEF');
  await draft.press('ArrowLeft');
  await draft.press('ArrowLeft');
  await draft.press('Shift+ArrowLeft');
  await draft.press('Shift+ArrowLeft');
  await expect.poll(selection).toEqual({ text: 'CD', anchor: 6, focus: 4 });
  await trigger.click();
  await expect(search).toBeFocused();
  await search.fill('未匹配');
  await expect(page.getByText('没有匹配的卡片', { exact: true })).toBeVisible();
  await search.press('Escape');
  await expect(draft).toBeFocused();
  expect(await draft.textContent()).toBe('AB  CDEF');
  await expect.poll(selection).toEqual({ text: 'CD', anchor: 6, focus: 4 });

  await trigger.press('Enter');
  await expect(list.getByRole('option', { name: '财报 营业收入增长' })).toBeVisible();
  await search.press('Enter');
  await expect(draft).toBeFocused();
  expect(await draft.textContent()).toBe('AB  财报EF');
  await draft.press('ControlOrMeta+z');
  expect(await draft.textContent()).toBe('AB  CDEF');
  await expect.poll(selection).toEqual({ text: 'CD', anchor: 6, focus: 4 });
  await draft.press('ControlOrMeta+Shift+z');
  await draft.press('Backspace');
  expect(await draft.textContent()).toBe('AB  EF');
  await draft.press('ControlOrMeta+z');
  expect(await draft.textContent()).toBe('AB  财报EF');
  await page.keyboard.insertText('后');
  expect(await draft.textContent()).toBe('AB  财报后EF');
  const posted = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/turns') && response.request().method() === 'POST');
  await panel.getByRole('button', { name: '发送', exact: true }).click();
  expect((await posted).request().postDataJSON().questionParts).toEqual([
    'AB  ', { kind: 'card', projectId: project.id, cardId: 'income' }, '后EF',
  ]);
});

test('固定和草稿引用优先，切项目后只列目标项目候选', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  const { project } = await workspace.state();
  for (const [index, [id, title, text]] of [
    ['a', '普通参考', '甲项目正文'], ['b', '草稿参考', '草稿正在使用'], ['c', '固定参考', '固定项目材料'],
  ].entries()) {
    await workspace.execute(page, { type: 'thought.create', projectId: project.id, commandId: crypto.randomUUID(), expected: null,
      payload: { id, title, text, x: 80 + index * 270, y: 180 } });
  }
  await createTestProject(page, '另一份合成研究');
  const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json();
  const second = projects.find((value: { name: string }) => value.name === '另一份合成研究');
  await workspace.execute(page, { type: 'thought.create', projectId: second.id, commandId: crypto.randomUUID(), expected: null,
    payload: { id: 'foreign', title: '普通参考', text: '乙项目同名正文', x: 80, y: 180 } });
  async function seedConversation(projectId: string) {
    const response = await page.request.post(workspace.origin + '/api/agent-chat/conversations', {
      params: { projectId }, headers: { Origin: workspace.origin }, data: {},
    });
    expect(response.status()).toBe(201);
    const created = await response.json();
    expect(created).toMatchObject({ projectId, threadId: null, id: expect.any(String) });
    expect(created.id).not.toBe('');
    return created.id as string;
  }
  const conversation = await seedConversation(project.id);
  const secondConversation = await seedConversation(second.id);
  expect(secondConversation).not.toBe(conversation);
  const firstTab = page.getByRole('tab', { name: '未命名研究', exact: true });
  await firstTab.click();
  await expect(firstTab).toHaveAttribute('aria-selected', 'true');
  const { panel, draft, trigger, list } = await openChat(page, conversation);
  const pinned = await page.request.post(workspace.origin + '/api/agent-chat/conversations/' + conversation + '/context', {
    params: { projectId: project.id }, headers: { Origin: workspace.origin }, data: { pin: ['c'] },
  });
  expect(pinned.status()).toBe(200);
  await panel.getByRole('button', { name: '刷新', exact: true }).click();
  await expect(panel.getByRole('region', { name: '本对话固定' }).getByText('固定参考', { exact: true })).toBeVisible();
  await trigger.click();
  await list.getByRole('option', { name: '草稿参考 草稿正在使用' }).click();
  await expect(draft).toHaveText('草稿参考');
  await trigger.click();
  await expect(list.getByRole('option')).toHaveText(['草稿参考草稿正在使用', '固定参考固定项目材料', '普通参考甲项目正文']);
  await expect(list.getByRole('option', { name: /乙项目/ })).toHaveCount(0);

  const secondTab = page.getByRole('tab', { name: '另一份合成研究', exact: true });
  await secondTab.click();
  await expect(secondTab).toHaveAttribute('aria-selected', 'true');
  await expect(list).toHaveCount(0);
  const secondChat = await openChat(page, secondConversation);
  await secondChat.trigger.click();
  await expect(secondChat.list.getByRole('option')).toHaveText(['普通参考乙项目同名正文']);
  await secondChat.list.getByRole('option', { name: '普通参考 乙项目同名正文' }).click();
  const post = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/turns') && response.request().method() === 'POST');
  await secondChat.panel.getByRole('button', { name: '发送', exact: true }).click();
  const response = await post;
  expect(new URL(response.url()).pathname).toBe('/api/agent-chat/conversations/' + secondConversation + '/turns');
  expect(new URL(response.url()).searchParams.get('projectId')).toBe(second.id);
  expect(response.request().postDataJSON().questionParts).toEqual([{ kind: 'card', projectId: second.id, cardId: 'foreign' }]);
});

test('中文组字的 Enter 先确认文字，候选查询停在本行和卡片边界', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  const { project } = await workspace.state();
  await workspace.execute(page, { type: 'thought.create', projectId: project.id, commandId: crypto.randomUUID(), expected: null,
    payload: { id: 'ime', title: '合成财报', text: '本季现金流', x: 80, y: 180 } });
  await page.reload();
  const { panel, draft, list } = await openChat(page);
  await draft.fill('请查后续');
  await draft.press('ArrowLeft');
  await draft.press('ArrowLeft');
  await page.keyboard.press('@');
  await expect(list.getByRole('option', { name: '合成财报 本季现金流' })).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  await draft.evaluate(element => {
    document.addEventListener('compositionend', () => {
      const confirmingEnter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      element.setAttribute('data-confirming-enter', String(!element.dispatchEvent(confirmingEnter)));
    }, { once: true });
  });
  await cdp.send('Input.imeSetComposition', { text: '无匹配', selectionStart: 3, selectionEnd: 3 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
  await cdp.send('Input.insertText', { text: '无匹配' });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
  await expect(draft).toHaveAttribute('data-confirming-enter', 'true');
  await expect(page.getByText('没有匹配的卡片', { exact: true })).toBeVisible();
  await expect(draft).toHaveText('请查@无匹配后续');
  await expect(panel.getByRole('log').locator('article')).toHaveCount(0);
  for (let i = 0; i < 3; i++) await draft.press('Backspace');
  await page.keyboard.insertText('财报');
  await expect(list.getByRole('option', { name: '合成财报 本季现金流' })).toBeVisible();
  await draft.press('Enter');
  await expect(draft).toHaveText('请查合成财报后续');
  await draft.press('ArrowLeft');
  await page.keyboard.press('@');
  await expect(list.getByRole('option', { name: '合成财报 本季现金流' })).toBeVisible();
  await draft.press('ArrowRight');
  await expect(list).toHaveCount(0);
  await page.keyboard.insertText('核');
  await draft.press('Enter');
  await page.keyboard.insertText('name@example.com');
  await expect(list).toHaveCount(0);
  await draft.press('ArrowLeft');
  await page.keyboard.insertText('查');
  await expect(list).toHaveCount(0);
  const post = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/turns') && response.request().method() === 'POST');
  await draft.press('ControlOrMeta+Enter');
  expect((await post).request().postDataJSON().questionParts).toEqual([
    '请查@', { kind: 'card', projectId: project.id, cardId: 'ime' }, '核\nname@example.co查m后续',
  ]);
});

for (const viewport of [{ width: 390, height: 500 }, { width: 700, height: 360 }]) {
  test.describe(`${viewport.width}×${viewport.height} 模拟触屏`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });
    test('可滚动选卡，浏览器无障碍树保留标题与摘要', async ({ page, workspace }, testInfo) => {
      await page.route(url => url.pathname === '/api/agent-chat/status', route =>
        route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
      const { project } = await workspace.state();
      for (let index = 1; index <= 9; index++) {
        await workspace.execute(page, { type: 'thought.create', projectId: project.id, commandId: crypto.randomUUID(), expected: null,
          payload: { id: 'touch-' + index, title: '合成财报', text: '摘要第' + index + '份', x: 80 + index * 160, y: 180 } });
      }
      await page.reload();
      const { draft, trigger, list } = await openChat(page);
      await draft.fill('比较');
      const triggerBounds = (await trigger.boundingBox())!;
      expect(triggerBounds.height).toBeGreaterThanOrEqual(44);
      await trigger.tap();
      await expect(list.getByRole('option')).toHaveCount(9);
      const scroll = await list.evaluate(element => ({ height: element.clientHeight, content: element.scrollHeight }));
      expect(scroll.height).toBeGreaterThanOrEqual(44);
      expect(scroll.content).toBeGreaterThan(scroll.height);
      const cdp = await page.context().newCDPSession(page);
      const tree = await cdp.send('Accessibility.getFullAXTree');
      const picker = tree.nodes.find(node => node.role?.value === 'listbox' && node.name?.value === '引用项目卡片');
      const names = tree.nodes.filter(node => node.parentId === picker?.nodeId && node.role?.value === 'option').map(node => node.name?.value);
      expect(names).toEqual(Array.from({ length: 9 }, (_, index) => '合成财报 摘要第' + (index + 1) + '份'));
      expect(picker).toBeDefined();
      expect(tree.nodes.some(node => node.role?.value === 'textbox' && node.name?.value === '消息')).toBe(true);
      await testInfo.attach('候选无障碍角色和名称', { body: JSON.stringify({ listbox: '引用项目卡片', options: names, textbox: '消息' }),
        contentType: 'application/json' });
      await testInfo.attach('窄窗候选', { body: await page.screenshot(), contentType: 'image/png' });
      await list.getByRole('option', { name: '合成财报 摘要第9份' }).tap();
      await expect(draft).toBeFocused();
      await expect(draft).toHaveText('比较合成财报');
      await page.keyboard.insertText('后续');
      await expect(draft).toHaveText('比较合成财报后续');
    });
  });
}

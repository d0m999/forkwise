import { chatMenuAction, chooseConversation, conversationSwitcher } from './agent-chat-header-fixture';
import type { Page } from '@playwright/test';
import { createTestProject } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';

async function seedConversation(page: Page, origin: string, projectId: string) {
  const response = await page.request.post(origin + '/api/agent-chat/conversations', {
    params: { projectId }, headers: { Origin: origin }, data: {},
  });
  expect(response.status()).toBe(201);
  const created = await response.json();
  expect(created).toMatchObject({ projectId, threadId: null, id: expect.any(String) });
  expect(created.id).not.toBe('');
  return created.id as string;
}

async function openChat(page: Page, conversationId: string) {
  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = panel.getByRole('textbox', { name: '消息' });
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  const conversations = conversationSwitcher(panel);
  await expect(conversations).toHaveAttribute('data-conversation-id', /.+/);
  if (await conversations.getAttribute('data-conversation-id') !== conversationId) await chooseConversation(panel, conversationId);
  await expect(conversations).toHaveAttribute('data-conversation-id', conversationId);
  await expect(draft).toBeVisible();
  return { panel, draft,
    trigger: panel.getByRole('button', { name: '引用画布卡片' }),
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
  const { panel, draft, trigger, list } = await openChat(page, await seedConversation(page, workspace.origin, project.id));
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
  const model = panel.getByRole('button', { name: '本轮模型', exact: true });
  const plan = panel.getByRole('switch', { name: '计划模式', exact: true });
  await page.keyboard.press('Tab');
  await expect(model).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(plan).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(plan).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(model).toBeFocused();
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
  const { panel, draft, trigger, list } = await openChat(page, await seedConversation(page, workspace.origin, project.id));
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

for (const backward of [false, true]) {
  test(`在${backward ? '反选' : '正选'}上键入 @，取消保留原句，确认一步替换`, async ({ page, workspace }) => {
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
    const { project } = await workspace.state();
    await workspace.execute(page, { type: 'thought.create', projectId: project.id, commandId: crypto.randomUUID(), expected: null,
      payload: { id: 'selected-text', title: '财报', text: '营业收入增长', x: 80, y: 180 } });
    await page.reload();
    const { draft, list } = await openChat(page, await seedConversation(page, workspace.origin, project.id));
    const readSelection = () => draft.evaluate(() => {
      const selection = getSelection()!;
      return { text: selection.toString(), anchor: selection.anchorOffset, focus: selection.focusOffset };
    });
    const original = { text: '甲乙', anchor: backward ? 6 : 4, focus: backward ? 4 : 6 };
    await draft.fill('请查  甲乙后');
    for (let i = 0; i < (backward ? 1 : 3); i++) await draft.press('ArrowLeft');
    for (let i = 0; i < 2; i++) await draft.press(backward ? 'Shift+ArrowLeft' : 'Shift+ArrowRight');
    await expect.poll(readSelection).toEqual(original);
    await page.keyboard.press('@');
    await expect(list.getByRole('option', { name: '财报 营业收入增长' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(draft).toBeFocused();
    expect(await draft.textContent()).toBe('请查  甲乙后');
    await expect.poll(readSelection).toEqual(original);
    await page.keyboard.press('Space');
    expect((await draft.textContent())?.replaceAll('\u00a0', ' ')).toBe('请查   后');
    await draft.press('ControlOrMeta+z');
    expect(await draft.textContent()).toBe('请查  甲乙后');
    await expect.poll(readSelection).toEqual(original);
    await page.keyboard.insertText('@财报');
    await expect(list.getByRole('option', { name: '财报 营业收入增长' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(draft).toBeFocused();
    expect(await draft.textContent()).toBe('请查  财报后');
    await draft.press('ControlOrMeta+z');
    expect(await draft.textContent()).toBe('请查  甲乙后');
    await expect.poll(readSelection).toEqual(original);
    await draft.press('ArrowRight');
    await page.keyboard.insertText('@财报');
    await expect(list.getByRole('option', { name: '财报 营业收入增长' })).toBeVisible();
    await page.keyboard.press('Escape');
    expect(await draft.textContent()).toBe('请查  甲乙@财报后');
  });
}

test('在反选上组字确认 @，Esc 留住原文，选卡一步替换', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  const { project } = await workspace.state();
  await workspace.execute(page, { type: 'thought.create', projectId: project.id, commandId: crypto.randomUUID(), expected: null,
    payload: { id: 'ime-selection', title: '财报', text: '营业收入增长', x: 80, y: 180 } });
  await page.reload();
  const { draft, list } = await openChat(page, await seedConversation(page, workspace.origin, project.id));
  await draft.fill('请查  甲乙后');
  await draft.press('ArrowLeft');
  await draft.press('Shift+ArrowLeft');
  await draft.press('Shift+ArrowLeft');
  const readSelection = () => draft.evaluate(() => {
    const selection = getSelection()!;
    return { text: selection.toString(), anchor: selection.anchorOffset, focus: selection.focusOffset };
  });
  const original = { text: '甲乙', anchor: 6, focus: 4 };
  await expect.poll(readSelection).toEqual(original);
  const cdp = await page.context().newCDPSession(page);
  async function compose() {
    await cdp.send('Input.imeSetComposition', { text: '@财报', selectionStart: 3, selectionEnd: 3 });
    await cdp.send('Input.insertText', { text: '@财报' });
    await expect(list.getByRole('option', { name: '财报 营业收入增长' })).toBeVisible();
  }
  await compose();
  await page.keyboard.press('Escape');
  await expect(draft).toBeFocused();
  expect(await draft.textContent()).toBe('请查  甲乙后');
  await expect.poll(readSelection).toEqual(original);
  await compose();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(draft).toBeFocused();
  expect(await draft.textContent()).toBe('请查  财报后');
  await draft.press('ControlOrMeta+z');
  expect(await draft.textContent()).toBe('请查  甲乙后');
  await expect.poll(readSelection).toEqual(original);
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
  const conversation = await seedConversation(page, workspace.origin, project.id);
  const secondConversation = await seedConversation(page, workspace.origin, second.id);
  expect(secondConversation).not.toBe(conversation);
  const firstTab = page.getByRole('tab', { name: '未命名研究', exact: true });
  await firstTab.click();
  await expect(firstTab).toHaveAttribute('aria-selected', 'true');
  const { panel, draft, trigger, list } = await openChat(page, conversation);
  const pinned = await page.request.post(workspace.origin + '/api/agent-chat/conversations/' + conversation + '/context', {
    params: { projectId: project.id }, headers: { Origin: workspace.origin }, data: { pin: ['c'] },
  });
  expect(pinned.status()).toBe(200);
  await (await chatMenuAction(panel, '刷新')).click();
  await panel.getByRole('region', { name: '本对话固定' }).getByText('已固定 1 项', { exact: true }).click();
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
  const { panel, draft, list } = await openChat(page, await seedConversation(page, workspace.origin, project.id));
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
  await draft.press('Enter');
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
  await draft.press('Shift+Enter');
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
    test.use({ viewport, isMobile: true, hasTouch: true, workspaceStartsEmpty: true });
    test('可滚动选卡，浏览器无障碍树保留标题与摘要', async ({ page, workspace }, testInfo) => {
      await createTestProject(page, '未命名研究', page.getByRole('region', { name: '尚无研究' })
        .getByRole('button', { name: '创建研究', exact: true }));
      await page.route(url => url.pathname === '/api/agent-chat/status', route =>
        route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
      const { project } = await workspace.state();
      for (let index = 1; index <= 9; index++) {
        await workspace.execute(page, { type: 'thought.create', projectId: project.id, commandId: crypto.randomUUID(), expected: null,
          payload: { id: 'touch-' + index, title: '合成财报', text: '摘要第' + index + '份', x: 80 + index * 160, y: 180 } });
      }
      await page.reload();
      const { draft, trigger, list } = await openChat(page, await seedConversation(page, workspace.origin, project.id));
      await draft.fill('比较');
      await trigger.evaluate(button => button.scrollIntoView({ block: 'center' }));
      const hitArea = await trigger.evaluate(button => {
        const box = button.getBoundingClientRect();
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        const top = document.elementFromPoint(x, y - 21.5), bottom = document.elementFromPoint(x, y + 21.5);
        return { x, y, top: button.contains(top), bottom: button.contains(bottom), viewportHeight: window.innerHeight,
          bottomTarget: bottom?.className };
      });
      expect(hitArea).toMatchObject({ top: true, bottom: true });
      await page.touchscreen.tap(hitArea.x, hitArea.y + 21);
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
      const last = list.getByRole('option', { name: '合成财报 摘要第9份' });
      await last.scrollIntoViewIfNeeded();
      const position = () => last.evaluate(element => {
        const list = element.closest('[role=listbox]')!;
        const option = element.getBoundingClientRect(), visible = list.getBoundingClientRect();
        return { scrolled: list.scrollTop > 0, reachable: option.top >= visible.top - 1 && option.bottom <= visible.bottom + 1 };
      });
      expect(await position()).toEqual({ scrolled: true, reachable: true });
      const poll = await page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === '/api/agent-chat/conversations' && url.searchParams.get('projectId') === project.id &&
          response.request().method() === 'GET';
      });
      expect(poll.status()).toBe(200);
      await poll.finished();
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      expect(await position()).toEqual({ scrolled: true, reachable: true });
      await last.tap();
      await expect(draft).toBeFocused();
      await expect(draft).toHaveText('比较合成财报');
      await page.keyboard.insertText('后续');
      await expect(draft).toHaveText('比较合成财报后续');
      const post = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/turns') && request.method() === 'POST');
      await draft.press('ControlOrMeta+Enter');
      expect((await post).postDataJSON().questionParts).toEqual([
        '比较', { kind: 'card', projectId: project.id, cardId: 'touch-9' }, '后续',
      ]);
    });
  });
}

test.describe('390×500 长同名卡', () => {
  test.use({ viewport: { width: 390, height: 500 }, isMobile: true, hasTouch: true, workspaceStartsEmpty: true });
  test('长正文的不同片段可见可搜，完全相同的卡片也能区分', async ({ page, workspace }, testInfo) => {
    await createTestProject(page, '未命名研究', page.getByRole('region', { name: '尚无研究' })
      .getByRole('button', { name: '创建研究', exact: true }));
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
    const { project } = await workspace.state();
    const longTitle = '项目季度财务复核计划'.repeat(6);
    const prefix = '合成资料中的全年业务情况和季度数据。'.repeat(8);
    const repeated = '间隔之后再次出现相同内容。'.repeat(9);
    const markers = ['北区订单增加', '南区退款上升'];
    for (const [index, [id, title, text]] of [
      ['north', longTitle, prefix + markers[0]], ['south', longTitle, prefix + markers[1]],
      ['copy-alpha', '同文双卡', '重复正文'], ['copy-beta', '同文双卡', '重复正文'],
      ['copy-display', '同文双卡', '重复正文 卡片 copy-alpha'],
      ['empty-alpha', '空白卡', ''], ['empty-beta', '空白卡', ''], ['empty-phrase', '空白卡', '正文为空'],
      ['repeat-aa', '片段碰撞', prefix + '甲' + repeated + '增长'], ['repeat-ab', '片段碰撞', prefix + '甲' + repeated + '下降'],
      ['repeat-ba', '片段碰撞', prefix + '乙' + repeated + '增长'], ['repeat-bb', '片段碰撞', prefix + '乙' + repeated + '下降'],
    ].entries()) {
      await workspace.execute(page, { type: 'thought.create', projectId: project.id, commandId: crypto.randomUUID(), expected: null,
        payload: { id, title, text, x: 100 + index * 220, y: 200 } });
    }
    await page.reload();
    const { draft, trigger, list } = await openChat(page, await seedConversation(page, workspace.origin, project.id));
    await draft.fill('核对');
    await trigger.tap();
    await expect(list.getByRole('option')).toHaveCount(12);
    for (const marker of markers) {
      const option = list.getByRole('option', { name: new RegExp(marker) });
      await expect(option).toHaveCount(1, { timeout: 3000 });
      await option.scrollIntoViewIfNeeded();
      const title = option.getByText(longTitle, { exact: true });
      const titleLines = await title.evaluate(element => {
        const title = document.createRange();
        title.selectNodeContents(element);
        return new Set([...title.getClientRects()].map(rect => rect.top)).size;
      });
      expect(titleLines).toBeGreaterThan(1);
      const readable = await option.getByText(new RegExp(marker)).evaluate((element, marker) => {
        const text = element.firstChild!;
        const offset = text.textContent!.indexOf(marker);
        const bounds = element.getBoundingClientRect();
        const region = element.closest('[role=listbox]')!.getBoundingClientRect();
        const range = document.createRange();
        range.setStart(text, offset);
        range.setEnd(text, offset + marker.length);
        return [...range.getClientRects()].every(rect =>
          rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1 &&
          rect.top >= region.top - 1 && rect.bottom <= region.bottom + 1);
      }, marker);
      expect(readable).toBe(true);
    }
    const search = page.getByRole('combobox', { name: '搜索引用卡片' });
    for (const suffix of ['增长', '下降']) {
      await search.fill(suffix);
      await expect(list.getByRole('option')).toHaveCount(2);
      for (const branch of ['甲', '乙']) {
        await expect(list.getByRole('option', { name: new RegExp(branch + '.*' + suffix) })).toHaveCount(1, { timeout: 3000 });
      }
    }
    await search.clear();
    const cdp = await page.context().newCDPSession(page);
    const tree = await cdp.send('Accessibility.getFullAXTree');
    const picker = tree.nodes.find(node => node.role?.value === 'listbox' && node.name?.value === '引用项目卡片');
    const names = tree.nodes.filter(node => node.parentId === picker?.nodeId && node.role?.value === 'option').map(node => node.name?.value);
    expect(new Set(names).size).toBe(12);
    expect(names).toEqual(expect.arrayContaining([
      '同文双卡 重复正文 卡片 copy-alpha', '同文双卡 重复正文 卡片 copy-beta',
      '同文双卡 重复正文 卡片 copy-alpha 卡片 copy-display',
      '空白卡 正文为空 卡片 empty-alpha', '空白卡 正文为空 卡片 empty-beta', '空白卡 正文摘录「正文为空」',
    ]));
    expect(names.every(name => typeof name === 'string' && !name.includes('卡片 repeat-'))).toBe(true);
    await testInfo.attach('同名卡及可辨名称', { body: JSON.stringify(names), contentType: 'application/json' });
    await testInfo.attach('长同名卡候选', { body: await page.screenshot(), contentType: 'image/png' });

    for (const [index, marker] of markers.entries()) {
      if (index) await trigger.tap();
      await search.fill(marker);
      await expect(list.getByRole('option')).toHaveCount(1);
      await list.getByRole('option', { name: new RegExp(marker) }).tap();
      await expect(draft).toBeFocused();
      if (!index) await page.keyboard.insertText('和');
    }
    for (const branch of ['甲', '乙']) {
      await page.keyboard.insertText('和');
      await trigger.tap();
      await search.fill('增长');
      await list.getByRole('option', { name: new RegExp(branch + '.*增长') }).tap();
      await expect(draft).toBeFocused();
    }
    const post = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/turns') && request.method() === 'POST');
    await draft.press('ControlOrMeta+Enter');
    expect((await post).postDataJSON().questionParts).toEqual([
      '核对', { kind: 'card', projectId: project.id, cardId: 'north' },
      '和', { kind: 'card', projectId: project.id, cardId: 'south' },
      '和', { kind: 'card', projectId: project.id, cardId: 'repeat-aa' },
      '和', { kind: 'card', projectId: project.id, cardId: 'repeat-ba' },
    ]);
  });
});

test('独立换卡后两种 @ 入口优先正在读和单选，重复插入不改变视野或阅读位置', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  const { project } = await workspace.state();
  const conversation = await seedConversation(page, workspace.origin, project.id);
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '其他材料', 100, 105);
  await place(page, '乙', 420, 105);
  await page.locator('.react-flow__node.selected').getByRole('button', { name: '编辑正文' }).click();
  const body = page.locator('#card-body');
  await body.fill('乙的原文'.repeat(600));
  await body.blur();
  await expect(page.locator('.board-status')).toHaveText('正文已保存');
  await b('返回画布').click();
  await place(page, '甲', 740, 105);
  const selected = page.locator('.react-flow__node.selected');
  const id = (await workspace.state()).cards.find(card => card.title === '甲')!.item.id;
  await b('切换到写字板').click();
  await b('与画布并排').click();
  const { draft, list, trigger, panel } = await openChat(page, conversation);
  const options = list.getByRole('option');
  const requests: string[] = [];
  page.on('request', req => {
    if (req.method() === 'POST' && /\/(context|turns)$/.test(new URL(req.url()).pathname)) requests.push(req.url());
  });
  await trigger.click();
  await expect(options.first()).toContainText('正在读 · 已选中', { timeout: 2500 });
  await expect(options).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(draft).toHaveText('');
  await b('卡片列表').click();
  await page.getByRole('navigation', { name: '全部卡片' }).getByRole('button', { name: '乙' }).click();
  await expect(page.locator('.board-title')).toHaveText('乙');
  const scroller = page.locator('.board-scroll');
  await scroller.evaluate(el => el.scrollTop = 320);
  await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBe(320);
  const pose = () => page.locator('.react-flow__viewport').evaluate(el => getComputedStyle(el).transform);
  const before = await pose();
  await draft.fill('先后');
  await draft.press('ArrowLeft');
  await trigger.click();
  await expect(options.first()).toHaveAccessibleName(/乙.*正在读/);
  await expect(options.nth(1)).toHaveAccessibleName(/甲.*画布选中/);
  const search = page.getByRole('combobox', { name: '搜索引用卡片' });
  await search.fill('其他');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText('其他材料');
  await search.press('Escape');
  await expect(draft).toHaveText('先后');
  await page.keyboard.press('@');
  await expect(options.first()).toHaveAccessibleName(/乙.*正在读/);
  await expect(options.nth(1)).toHaveAccessibleName(/甲.*画布选中/);
  await page.keyboard.press('Enter');
  await expect(draft).toHaveText('先乙后');
  await trigger.click();
  await options.first().click();
  await expect(draft).toHaveText('先乙乙后');
  await draft.press('Backspace');
  await expect(draft).toHaveText('先乙后');
  await expect(selected).toHaveAttribute('data-id', id);
  expect(await pose()).toBe(before);
  expect(await scroller.evaluate(el => el.scrollTop)).toBe(320);
  await expect(panel.getByRole('region', { name: '本对话固定' })).toHaveCount(0);
  expect(requests).toEqual([]);
});

test('同名卡按身份分别标注，全宽聊天保留阅读上下文，返回画布后仅标单选', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  const { project } = await workspace.state();
  const conversation = await seedConversation(page, workspace.origin, project.id);
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '同名', 80, 130);
  await place(page, '同名', 420, 130);
  await b('切换到写字板').click();
  await b('与画布并排').click();
  const { trigger, list, draft } = await openChat(page, conversation);
  await b('卡片列表').click();
  await page.getByRole('navigation', { name: '全部卡片' }).locator('button[aria-current=false]').filter({ hasText: '同名' }).click();
  await expect(page.getByText('正在编辑：同名', { exact: true })).toBeVisible();
  const options = list.getByRole('option');
  await trigger.click();
  await expect(options).toHaveCount(2);
  await expect(options.first()).toHaveAccessibleName(/同名.*正在读.*卡片/);
  await expect(options.last()).toHaveAccessibleName(/同名.*画布选中.*卡片/);
  const ids = await options.evaluateAll(rows => rows.map(row => row.lastElementChild!.textContent));
  expect(new Set(ids).size).toBe(2);
  const search = page.getByRole('combobox', { name: '搜索引用卡片' });
  await search.fill('同名');
  await expect(list).not.toContainText('正在读');
  await search.clear();
  await expect(options.first()).toContainText('正在读');
  await search.press('Escape');
  await b('占满内容区').click();
  await trigger.click();
  await expect(options.first()).toContainText('正在读');
  await page.keyboard.press('Escape');
  await b('还原侧栏').click();
  await b('返回画布').click();
  await trigger.click();
  await expect(options.first()).toContainText('画布选中');
  await expect(list).not.toContainText('正在读');
  await page.keyboard.press('Escape');
  await expect(draft).toHaveText('');
});

test('普通连线与一张卡混选时 @ 不标为画布单选', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  await place(page, '原卡', 80, 120);
  const projectId = (await workspace.state()).project.id;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.create',
    expected: null, payload: { id: 'mixed-line', start: { kind: 'free', point: { x: 140, y: 390 } },
      end: { kind: 'free', point: { x: 500, y: 390 } } } });
  await page.reload();
  await page.getByRole('button', { name: '原卡', exact: true }).click();
  const line = page.getByRole('button', { name: '普通连线', exact: true });
  await line.click({ modifiers: ['Shift'] });
  await expect(line).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
  const { trigger, list } = await openChat(page, await seedConversation(page, workspace.origin, projectId));
  await trigger.click();
  await expect(list.getByRole('option')).toContainText('原卡');
  await expect(list).not.toContainText('画布选中');
});

test('同名卡的正文和正在读标记相撞时仍有独立读屏名称', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  const projectId = (await workspace.state()).project.id;
  for (const [id, text, x] of [['reading', '三体', 60], ['other', '正在读 三体', 370], ['selected', '甲', 690]] as const)
    await workspace.execute(page, { type: 'thought.create', projectId, commandId: crypto.randomUUID(), expected: null,
      payload: { id, title: id === 'selected' ? '单选' : '书单', text, x, y: 130 } });
  await page.reload();
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await b('单选').click();
  await b('切换到写字板').click();
  await b('与画布并排').click();
  const { list, trigger } = await openChat(page, await seedConversation(page, workspace.origin, projectId));
  await b('卡片列表').click();
  const books = page.getByRole('navigation', { name: '全部卡片' }).getByRole('button', { name: '书单' });
  await books.first().click();
  await expect(page.locator('.board-title')).toHaveText('书单');
  if (await page.locator('#card-body').innerText() !== '三体') {
    await b('卡片列表').click();
    await books.last().click();
  }
  await expect(page.locator('#card-body')).toHaveText('三体');
  await trigger.click();
  for (const id of ['reading', 'other'])
    await expect(list.getByRole('option', { name: '书单 正在读 三体 卡片 ' + id, exact: true })).toBeVisible({ timeout: 2500 });
});

import { expect, place, test } from './writing-board-fixture';

test('相连列表新建参照视野外的正文，空位、选择与双向编辑互不干扰', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const execute = (type: string, payload: object) =>
    workspace.execute(page, { type, projectId, payload, commandId: crypto.randomUUID(), expected: null });
  await execute('thought.create', { id: 'a', title: '选中', text: '', x: 80, y: 160 });
  await execute('thought.create', { id: 'b', title: '远处', text: '', x: 4000, y: 160 });
  const { cards } = await workspace.state();
  const end = (id: string) => ({ kind: 'bound', itemId: cards.find(c => c.id === id)!.item.id, side: 'left' });
  await execute('connector.create', { id: 'line', start: end('a'), end: end('b') });
  await page.reload();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('选中').click();
  await button('切换到写字板').click();
  await button('与画布并排').click();
  await button('相连 1 张').click();
  await page.getByRole('navigation', { name: '相连卡片' }).getByRole('button', { name: '远处' }).click();
  await expect(page.locator('.board-title')).toHaveText('远处');
  const transform = () => page.locator('.react-flow__viewport').evaluate(e => getComputedStyle(e).transform);
  const before = await transform();
  const editor = page.getByRole('textbox', { name: '卡片正文' });
  await editor.fill('远处原稿');
  await button('卡片列表').click();
  const createCard = button('＋ 新建卡片');
  await expect(createCard).toBeVisible({ timeout: 2500 });
  await createCard.click();
  await expect(createCard).toBeHidden();
  const title = page.getByRole('textbox', { name: '卡片标题' });
  await expect(title).toBeFocused();
  await title.fill('新笔记');
  await title.press('Enter');
  await editor.fill('新稿');
  await expect.poll(async () => (await workspace.state()).cards.find(c => c.title === '新笔记')?.body.blocks[0]?.text).toBe('新稿');
  const first = await workspace.state();
  const note = first.cards.find(c => c.title === '新笔记')!;
  expect(first.cards.find(c => c.id === 'b')!.body.blocks[0]?.text).toBe('远处原稿');
  expect(note.item.pose.x).toBeGreaterThanOrEqual(4280);
  expect(note.item.pose.y).toBe(160);
  expect(await transform()).toBe(before);
  await expect(page.locator('.react-flow__node.selected')).toHaveAttribute('data-id', end('a').itemId);
  await button('卡片列表').click();
  const links = page.getByRole('navigation', { name: '相连卡片' });
  await expect(links.locator('[aria-current]')).toHaveText(['远处']);
  await links.getByRole('button', { name: '远处' }).click();
  await expect(page.locator('.board-title')).toHaveText('远处');
  await button('卡片列表').click();
  await createCard.click();
  await title.fill('备选空位');
  await title.press('Enter');
  await expect.poll(async () => (await workspace.state()).cards.some(c => c.title === '备选空位')).toBe(true);
  const second = await workspace.state();
  const next = second.cards.find(c => c.title === '备选空位')!.item.pose;
  expect(Math.hypot(next.x - 4000, next.y - 160)).toBeLessThan(700);
  for (const old of first.cards) {
    const pose = old.item.pose;
    expect(second.cards.find(c => c.id === old.id)!.item.pose).toEqual(pose);
    expect(next.x + next.width <= pose.x || pose.x + pose.width <= next.x ||
      next.y + next.height <= pose.y || pose.y + pose.height <= next.y).toBe(true);
  }
  expect(second.connectors).toEqual(first.connectors);
  expect(second.connectors).toHaveLength(1);
  expect(await transform()).toBe(before);
  await button('相连 0 张').click();
  await button('全部卡片').click();
  await page.getByRole('navigation', { name: '全部卡片' }).getByRole('button', { name: '新笔记' }).click();
  await expect(editor).toContainText('新稿');
  await button('在画布中定位').click();
  await expect(page.locator('.react-flow__node.selected')).toHaveAttribute('data-id', note.item.id);
  await button('返回画布').click();
  await button('新笔记').dblclick();
  await title.fill('从画布改名');
  await title.press('Enter');
  await button('切换到写字板').click();
  await expect(page.locator('.board-title')).toHaveText('从画布改名');
  await expect(editor).toContainText('新稿');
  await expect.poll(async () => (await workspace.state()).cards.find(c => c.id === note.id)?.title).toBe('从画布改名');
});

test('建卡回执丢失，原命令重试只打开一张新卡', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '原卡');
  await button('切换到写字板').click();
  await page.getByRole('textbox', { name: '卡片正文' }).fill('未完成原稿');
  const ids: string[] = [];
  await page.route('**/api/mapping/execute', async route => {
    const command = route.request().postDataJSON();
    if (command.type !== 'thought.create') return route.continue();
    ids.push(command.commandId);
    if (ids.length > 1) return route.continue();
    await route.fetch();
    await route.abort();
  });
  await button('卡片列表').click();
  await button('＋ 新建卡片').click();
  await button('重试保存').click();
  await expect(page.getByRole('textbox', { name: '卡片标题' })).toBeFocused();
  expect(ids).toEqual([ids[0], ids[0]]);
  const state = await workspace.state();
  expect(state.cards).toHaveLength(2);
  expect(state.cards.find(c => c.title === '原卡')!.body.blocks[0]?.text).toBe('未完成原稿');
  const editor = page.getByRole('textbox', { name: '卡片正文' });
  await expect(editor).not.toContainText('未完成原稿');
  await editor.fill('先写正文');
  await button('编辑卡片标题').click({ timeout: 2000 });
  const title = page.getByRole('textbox', { name: '卡片标题' });
  await title.fill('再写标题');
  await title.press('Enter');
  await expect.poll(async () => (await workspace.state()).cards.find(c => c.title === '再写标题')?.body.blocks[0]?.text).toBe('先写正文');
});

test('原稿响应延迟时三栏新建，拖动、正文和创建按顺序独立撤销', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '拖动参照', 100, 180);
  await button('切换到写字板').click();
  await button('与画布并排').click();
  await button('Codex 对话').click();
  const editor = page.getByRole('textbox', { name: '卡片正文' });
  const held = Promise.withResolvers<void>();
  const sent = Promise.withResolvers<void>();
  await page.route('**/api/mapping/execute', async route => {
    if (route.request().postDataJSON().type !== 'body.edit') return route.continue();
    const response = await route.fetch();
    sent.resolve();
    await held.promise;
    await route.fulfill({ response });
  });
  try {
    await editor.fill('保存中的旧卡');
    await sent.promise;
    await button('卡片列表').click();
    await button('＋ 新建卡片').click({ timeout: 3000 });
    await expect(page.getByRole('navigation', { name: '全部卡片' })).toBeHidden();
    expect((await workspace.state()).cards).toHaveLength(1);
  } finally { held.resolve(); }
  const title = page.getByRole('textbox', { name: '卡片标题' });
  await title.fill('可移动');
  await title.press('Enter');
  await editor.fill('单独撤销');
  const note = async () => (await workspace.state()).cards.find(c => c.title === '可移动');
  await expect.poll(async () => (await note())?.body.blocks[0]?.text).toBe('单独撤销');
  await button('关闭对话面板').click();
  const { id, pose: start } = (await note())!.item;
  const selected = page.locator('.react-flow__node.selected');
  await button('在画布中定位').click();
  await expect(selected).toHaveAttribute('data-id', id);
  await button('返回画布').click();
  await selected.hover();
  const box = (await selected.boundingBox())!;
  await page.mouse.move(box.x + 45, box.y + box.height - 9);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + box.height + 60, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await note())?.item.pose.x).toBeGreaterThan(start.x + 50);
  await button('撤销').click();
  await expect.poll(async () => (await note())?.item.pose).toEqual(start);
  await button('撤销').click();
  await expect.poll(async () => (await note())?.body.blocks[0]?.text).not.toBe('单独撤销');
  const empty = (await note())!;
  expect(empty).toBeDefined();
  await button('撤销').click();
  await expect.poll(async () => (await workspace.state()).cards.length).toBe(1);
  expect((await workspace.state()).cards[0]!.body.blocks[0]?.text).toBe('保存中的旧卡');
  await button('重做').click();
  await expect.poll(async () => (await note())?.id).toBe(empty.id);
  await expect.poll(async () => (await note())?.item.pose).toMatchObject({ x: start.x, y: start.y });
  await button('重做').click();
  await expect.poll(async () => (await note())?.body.blocks[0]?.text).toBe('单独撤销');
  await expect.poll(async () => (await note())?.item.pose).toEqual(start);
});

test('分区内部的右侧空位可用', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '分区原卡', 320, 260);
  const original = (await workspace.state()).cards[0]!.item;
  await workspace.execute(page, {
    commandId: crypto.randomUUID(), type: 'frame.create', projectId,
    payload: { id: 'outer', itemIds: [original.id], pose: { x: -1000, y: -1000, width: 4000, height: 3000 }, parentId: null },
    expected: { frame: null, groups: {}, containment: { [original.id]: null }, poses: { [original.id]: original.versionId } },
  });
  await page.reload();
  await button('分区原卡').click();
  await button('切换到写字板').click();
  await button('卡片列表').click();
  await button('＋ 新建卡片').click();
  await expect(page.getByRole('textbox', { name: '卡片标题' })).toBeFocused();
  const state = await workspace.state();
  const next = state.cards.find(card => card.item.id !== original.id)!.item;
  expect(next.pose.y).toBe(original.pose.y);
  expect(next.pose.x - original.pose.x).toBeLessThan(400);
  expect(next.pose.x).toBeGreaterThanOrEqual(original.pose.x + original.pose.width);
  expect(state.containment?.find(c => c.id === next.id)?.parent?.id).toBe('outer');
});

for (const denied of [false, true]) test('创建回执丢失后' + (denied ? '重试暂时无权仍能继续确认' : '保存原卡仍能继续确认'), async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '原卡');
  await button('切换到写字板').click();
  const ids: string[] = [];
  await page.route('**/api/mapping/execute', async route => {
    const command = route.request().postDataJSON();
    if (command.type !== 'thought.create') return route.continue();
    ids.push(command.commandId);
    if (ids.length === 1) {
      await route.fetch();
      return route.abort();
    }
    if (denied && ids.length === 2) return route.fulfill({ status: 403, json: { code: 'PROJECT_FORBIDDEN', message: '暂时无权' } });
    return route.continue();
  });
  await button('卡片列表').click();
  await button('＋ 新建卡片').click();
  const retry = button('重试保存');
  await expect(retry).toBeVisible();
  if (denied) {
    await retry.click();
    await expect(page.getByRole('alert').filter({ hasText: '暂时无权' })).toBeVisible({ timeout: 2500 });
    await expect(button('放弃本次创建')).toHaveCount(0, { timeout: 1500 });
  } else {
    await page.getByRole('textbox', { name: '卡片正文' }).fill('继续改原卡');
    await expect.poll(async () => (await workspace.state()).cards.find(c => c.title === '原卡')?.body.blocks[0]?.text).toBe('继续改原卡');
    await expect(page.getByText('正文已保存', { exact: true })).toBeVisible();
  }
  await retry.click({ timeout: 2000 });
  await expect(page.getByRole('textbox', { name: '卡片标题' })).toBeFocused({ timeout: 2500 });
  expect(ids).toHaveLength(denied ? 3 : 2);
  expect(new Set(ids).size).toBe(1);
  expect((await workspace.state()).cards).toHaveLength(2);
});

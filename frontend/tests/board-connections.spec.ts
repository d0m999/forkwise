import { expect, test } from './writing-board-fixture';

test.use({ codexStreamingFixture: true });

test('12 张邻卡与 14 条线逐条核对，闭环与容器不扩展，筛选保持起点', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const execute = (type: string, payload: object, expected: unknown = null) =>
    workspace.execute(page, { projectId, type, payload, expected, commandId: crypto.randomUUID() });
  for (let i = 0; i <= 14; i++) await execute('thought.create', {
    id: 'card-' + i, title: i === 0 ? '中心' : i === 2 || i === 3 ? '同名' : '邻居' + i,
    text: '内容' + i, x: 80 + 350 * i, y: 170,
  });
  const { cards } = await workspace.state();
  const item = (i: number) => cards.find(c => c.id === 'card-' + i)!.item.id;
  const end = (i: number) => ({ kind: 'bound', itemId: item(i), side: 'left' });
  const members = [item(13), item(14)];
  await execute('group.create', { id: 'g', itemIds: members }, {
    groups: { g: null }, containment: Object.fromEntries(members.map(id => [id, null])),
  });
  const group = (await workspace.state()).groups![0]!;
  await execute('frame.create', { id: item(13), itemIds: [], pose: { x: 120, y: 500, width: 250, height: 180 }, parentId: null },
    { frame: null, groups: {}, containment: {}, poses: {} });
  for (const [targetKind, itemId] of [['frame', item(13)], ['group', group.itemId]])
    await execute('connector.create', { id: targetKind, start: end(0), end: { kind: 'bound', targetKind, itemId, side: 'left' } });
  for (let i = 1; i <= 14; i++) {
    const id = 'line-' + i;
    await execute('connector.create', { id, start: end(i === 13 ? 1 : 0), end: end(i === 13 ? 0 : i > 12 ? 1 : i),
      style: { startMarker: 'none', endMarker: i === 14 ? 'none' : 'open-arrow', color: '#626e81', width: 4, dash: 'solid' } });
    if (i === 1 || i > 12) {
      const line = (await workspace.state()).connectors!.find(c => c.id === id)!;
      await execute('connector.label', { id, label: { text: '线文字' + i, position: 0.5, fontSize: 14, color: '#626e81', bold: false } }, line.versionId);
    }
  }
  await execute('connector.create', { id: 'cycle', start: end(1), end: end(2) });
  await execute('connector.create', { id: 'indirect', start: end(1), end: end(13) });
  await page.reload();
  await expect.poll(async () => (await workspace.state()).cards.every(c => c.item.heightPolicy.necessaryHeight > 0)).toBe(true);
  const before = await workspace.state();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('中心').click();
  await button('切换到写字板').click();
  await button('与画布并排').click();
  await button('Codex 对话').click();
  await button('新建对话').click();
  const draft = page.getByRole('textbox', { name: '消息' });
  await draft.fill('保留草稿');
  await expect(button('相连 12 张')).toBeVisible({ timeout: 3500 });
  await button('相连 12 张').click();
  const list = page.getByRole('navigation', { name: '相连卡片' });
  await expect(list.locator('[aria-current]')).toHaveCount(12);
  await expect(list.getByRole('button', { name: /同名/ })).toHaveCount(2);
  await expect(list.getByRole('button', { name: '邻居13', exact: true })).toHaveCount(0);
  await list.getByText('3 条线', { exact: true }).click();
  const details = list.locator('details[open] li');
  await expect(details).toHaveCount(3);
  await expect(details.filter({ hasText: /起点 中心.*终点 邻居1.*开放箭头.*线文字1$/ })).toHaveCount(1);
  await expect(details.filter({ hasText: /起点 邻居1.*终点 中心.*开放箭头.*线文字13/ })).toHaveCount(1);
  await expect(details.filter({ hasText: /无标记.*无标记.*线文字14/ })).toHaveCount(1);
  const search = list.getByRole('searchbox');
  await search.fill('线文字13');
  await expect(list.locator('[aria-current]')).toHaveCount(1);
  await list.getByRole('button', { name: '邻居1', exact: true }).click();
  await expect(list).toBeHidden();
  await button('在画布中定位').click();
  await button('卡片列表').click();
  await expect(search).toHaveValue('线文字13');
  await expect(list.locator('[aria-current=true]')).toHaveText('邻居1');
  await search.fill('同名');
  const order = await list.locator('[aria-current]').allTextContents();
  await list.getByRole('button', { name: /同名/ }).last().click();
  await button('卡片列表').click();
  await expect(search).toHaveValue('同名');
  await expect(list.locator('[aria-current]')).toHaveText(order);
  await expect(list.locator('[aria-current=true]')).toHaveCount(1);
  await expect(list).toContainText('中心');
  await page.setViewportSize({ width: 390, height: 700 });
  await search.fill('不存在');
  await expect(list).toContainText('未找到卡片');
  await search.fill('邻居4');
  await list.getByText('1 条线', { exact: true }).click();
  await expect(list).toContainText('无文字');
  await button('相连 1 张').or(button('相连 2 张')).click();
  await expect(search).toHaveValue('');
  await expect(list.locator('strong')).toContainText('同名');
  await list.getByRole('button', { name: '全部卡片' }).click();
  await expect(page.getByRole('navigation', { name: '全部卡片' })).toBeVisible();
  await page.setViewportSize({ width: 1360, height: 900 });
  await expect(draft).toHaveText('保留草稿');
  const after = await workspace.state();
  expect(after.cards).toEqual(before.cards);
  expect(after.connectors).toEqual(before.connectors);
});

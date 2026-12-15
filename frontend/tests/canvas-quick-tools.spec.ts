import { expect, test } from './writing-board-fixture';
import { connectorCardPair, connectorWorldPoint } from './connector-ui-fixture';

test('快捷栏在空栈和空选区禁用相应操作，窄窗换行后菜单仍可用键盘操作', async ({ page, workspace }) => {
  const tools = page.getByRole('group', { name: '快捷操作' });
  const dock = page.getByRole('group', { name: '创作工具' });
  const zoom = page.getByLabel('画布视图', { exact: true });
  const actions = tools.locator('button, [role=separator]');
  await expect(actions).toHaveCount(6);
  for (const [index, name] of ['撤销', '重做', '', '删除', '创建副本', '更多操作'].entries()) {
    if (!name) await expect(actions.nth(index)).toHaveRole('separator');
    else {
      await expect(actions.nth(index)).toHaveAccessibleName(name);
      if (index < 5) await expect(actions.nth(index)).toBeDisabled();
    }
  }
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    await expect.poll(async () => {
      const [quick, create, view] = await Promise.all([tools.boundingBox(), dock.boundingBox(), zoom.boundingBox()]);
      if (!quick || !create || !view) return false;
      return Math.abs(quick.x - create.x) < 1 && quick.y + quick.height < create.y &&
        Math.abs(create.x + create.width / 2 - width / 2) < 1 && view.x < 36 &&
        (view.x + view.width <= create.x || view.y >= create.y + create.height) &&
        (width > 390 || create.height > 70);
    }).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  const more = tools.getByRole('button', { name: '更多操作' });
  await more.press('Enter');
  const menu = page.getByRole('menu', { name: '复制操作' });
  await expect(menu.getByRole('menuitem', { name: '粘贴' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  await dock.getByRole('button', { name: '复制', exact: true }).click();
  await more.click();
  await expect(menu).toHaveCount(1);
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  expect((await workspace.state()).cards).toHaveLength(0);
});

test('非原始缩放下只复制选中的普通线，副本偏移 24 画布单位，删除和历史不影响原件', async ({ page, workspace }) => {
  const pair = await connectorCardPair(page, workspace);
  const projectId = (await workspace.state()).project.id;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.create', expected: null,
    payload: { id: 'quick-line', path: 'straight', start: pair.expected.start, end: pair.expected.end } });
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  const before = await workspace.state();
  const start = await connectorWorldPoint(page, pair.start), end = await connectorWorldPoint(page, pair.end);
  const tools = page.getByRole('group', { name: '快捷操作' });
  const button = (name: string) => tools.getByRole('button', { name, exact: true });
  await page.getByRole('button', { name: '缩小', exact: true }).click();
  await expect.poll(() => page.locator('.react-flow__viewport').evaluate(node => new DOMMatrix(getComputedStyle(node).transform).a)).toBeLessThan(1);
  const line = page.getByRole('button', { name: '普通连线', exact: true });
  await line.click();
  await button('创建副本').click();
  await expect(line).toHaveCount(2);
  const copied = await workspace.state();
  const copy = copied.connectors!.find(value => value.id !== 'quick-line')!;
  expect(copy).toMatchObject({
    start: { kind: 'free', point: { x: start.x + 24, y: start.y + 24 } },
    end: { kind: 'free', point: { x: end.x + 24, y: end.y + 24 } },
  });
  expect(copied.cards).toEqual(before.cards);
  expect(copied.connectors).toContainEqual(before.connectors![0]);
  await expect(line.and(page.locator('[aria-pressed=true]'))).toHaveAttribute('data-connector-id', copy.id);
  await button('删除').click();
  await expect(line).toHaveCount(1);
  await expect(button('删除')).toBeDisabled();
  expect((await workspace.state()).connectors).toEqual(before.connectors);
  await button('撤销').click();
  await expect(line).toHaveCount(2);
  await expect(page.locator('svg[data-connector-id="' + copy.id + '"]')).toBeVisible();
  await button('重做').click();
  await expect(line).toHaveCount(1);
  await expect(button('重做')).toBeDisabled();
  const after = await workspace.state();
  expect(after.connectors).toEqual(before.connectors);
  expect(after.cards).toEqual(before.cards);
});

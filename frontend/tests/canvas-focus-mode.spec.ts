import { expect, place, test } from './writing-board-fixture';

test('专注模式在手机导航解除隔离后可键盘退出，搜索快捷键仍能打开对话框', async ({ page, workspace }) => {
  await page.setViewportSize({ width: 320, height: 360 });
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const exit = page.getByRole('button', { name: '退出专注模式' });
  const canvas = page.locator('#project-canvas');
  const before = await workspace.state();
  const viewport = await page.locator('.react-flow__viewport').elementHandle();
  const transform = await viewport!.evaluate(node => getComputedStyle(node).transform);
  await logo.press('Enter');
  await page.getByRole('button', { name: '专注模式', exact: true }).press('Enter');
  await expect(exit).toBeFocused();
  await expect(exit).toBeInViewport({ ratio: 1 });
  await expect(canvas).not.toHaveAttribute('inert');
  await expect(logo).toBeHidden();
  await expect(page.locator('.canvas-quick-tools, .canvas-tool-dock, .canvas-zoom-tools, .connector-style-panel')).toHaveCount(0);
  await page.keyboard.press('Control+k');
  const search = page.getByRole('searchbox', { name: '关键词' });
  await expect(search).toBeFocused();
  await search.press('Escape');
  await expect(search).toBeHidden();
  await exit.press('Enter');
  await expect(logo).toBeFocused();
  for (const selector of ['.canvas-quick-tools', '.canvas-tool-dock', '.canvas-zoom-tools', '.connector-style-panel']) {
    await expect(page.locator(selector)).toBeVisible();
  }
  expect(await viewport!.evaluate(node => node.isConnected && getComputedStyle(node).transform)).toBe(transform);
  expect(await workspace.state()).toEqual(before);
});

test('切换专注模式保留标题输入和选中连线的文字编辑，退出后恢复选区样式', async ({ page, workspace }) => {
  await place(page, '原题', 170, 170);
  const projectId = (await workspace.state()).project.id;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.create', expected: null,
    payload: { id: 'focus-line', start: { kind: 'free', point: { x: 240, y: 380 } }, end: { kind: 'free', point: { x: 640, y: 380 } } } });
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const enter = page.getByRole('button', { name: '专注模式', exact: true });
  const exit = page.getByRole('button', { name: '退出专注模式' });
  const title = page.getByLabel('卡片标题', { exact: true });
  await page.locator('.title-button').dblclick();
  await logo.click();
  await enter.click();
  await expect(title).toBeFocused();
  await title.fill('新题');
  await exit.click();
  await expect(title).toBeFocused();
  await title.press('Enter');
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  await page.getByRole('button', { name: '普通连线', exact: true }).click();
  await page.getByRole('button', { name: '添加文字', exact: true }).click();
  const label = page.getByRole('textbox', { name: '连线文字', exact: true });
  await expect(label).toBeFocused();
  await logo.click();
  await enter.click();
  await expect(label).toBeFocused();
  await expect(page.locator('.connector-style-panel')).toBeHidden();
  await label.fill('线的说明');
  await exit.click();
  await expect(label).toBeFocused();
  await expect(page.getByRole('group', { name: '连线路径' })).toBeVisible();
  await label.press('Control+Enter');
  await expect.poll(async () => (await workspace.state()).connectors![0]!.label?.text).toBe('线的说明');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect.poll(async () => (await workspace.state()).connectors![0]!.label?.text).toBeUndefined();
  expect((await workspace.state()).cards[0]!.title).toBe('新题');
});

import { test, expect, place } from './writing-board-fixture';

test('切换英文保留画布、混合标题与正文，同名内容不翻译，查找与字体保持独立', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '删除 Margin');
  const pose = () => page.locator('.react-flow__viewport').evaluate(el => getComputedStyle(el).transform);
  const before = await pose();
  await button('项目导航').click();
  const nav = page.locator('#project-navigation');
  await nav.getByRole('button', { name: '语言' }).press('Enter');
  await nav.getByRole('button', { name: 'English' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(button('Card')).toBeVisible({ timeout: 2500 });
  await expect(button('Select')).toBeVisible();
  await expect(button('Shape')).toBeVisible();
  await expect(button('Connector')).toBeVisible();
  expect(await pose()).toBe(before);
  await button('Edit body').click();
  const ed = page.getByRole('textbox', { name: 'Card body', exact: true });
  await ed.fill('删除');
  await ed.blur();
  await expect.poll(async () => (await workspace.state()).cards[0]!.body.blocks[0]!.text).toBe('删除');
  await button('Aa').click();
  await expect(page.getByRole('combobox', { name: 'Body font', exact: true })).toHaveCount(1);
  await button('Aa').click();
  await ed.press('Meta+f');
  const find = page.getByRole('searchbox', { name: 'Find in current body' });
  await find.fill('删除');
  await expect(find).toHaveValue('删除');
  await button('Close find').click();
  await button('Back to canvas').click();
  await button('Search cards in this project').click();
  const search = page.getByRole('searchbox', { name: 'Keywords' });
  await search.fill('删除');
  await expect(search).toHaveValue('删除');
  await expect(page.getByText('1 card', { exact: true })).toBeVisible({ timeout: 3000 });
  await expect(page.getByRole('dialog').getByText('删除 Margin').first()).toBeVisible();
  expect((await workspace.state()).cards[0]!.title).toBe('删除 Margin');
});

test('英文失败重试保留原卡草稿，切回中文保留字体、历史和原文', async ({ page, workspace }) => {
  await place(page, '原卡 Alpha');
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await b('编辑正文').click();
  await b('Aa').click();
  await page.getByLabel('正文字体').selectOption('georgia');
  await b('写字板设置').click();
  const settings = page.locator('.workspace-settings');
  await settings.getByRole('button', { name: '外观' }).click();
  await settings.getByRole('switch', { name: '工具提示' }).click();
  await settings.getByRole('button', { name: 'English' }).click();
  await settings.getByRole('button', { name: 'Close', exact: true }).click();
  const ed = page.getByRole('textbox', { name: 'Card body' });
  await page.route('**/api/mapping/execute', route => route.fulfill({ status: 503,
    json: { code: 'TEMPORARY', message: '暂时不可用' } }), { times: 1 });
  const draft = '保存 Revenue 2026';
  await ed.fill(draft);
  await expect(page.locator('.board-status')).toHaveText('Save incomplete');
  await expect(page.getByRole('alert').first()).toContainText(/temporarily unavailable/i);
  await expect(ed).toHaveText(draft);
  await b('Retry save').click();
  await expect(page.locator('.board-status')).toHaveText('Body saved');
  const saved = await workspace.state();
  expect(saved.cards[0]).toMatchObject({ title: '原卡 Alpha', body: { blocks: [{ text: draft }] } });
  await b('Aa').click();
  await expect(page.getByRole('combobox', { name: 'Body font', exact: true })).toHaveValue('georgia');
  await b('Writing board settings').click();
  await settings.getByRole('button', { name: 'Appearance' }).click();
  await settings.getByRole('button', { name: '简体中文' }).click();
  await settings.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.getByLabel('卡片正文', { exact: true })).toHaveCSS('font-family', /Georgia/);
  expect(await workspace.state()).toEqual(saved);
});

test('连线标签、附件原名、正文图片与代码保持原文，英文控件可操作', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const id = 'research-language-line';
  const created = await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.create', expected: null,
    payload: { id, start: { kind: 'free', point: { x: 600, y: 220 } }, end: { kind: 'free', point: { x: 950, y: 220 } } } });
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.label', expected: created.connectorVersions[id],
    payload: { id, label: { text: '删除 Line', position: 0.5, fontSize: 16, color: '#252933', bold: false } } });
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  await place(page, '双语 Alpha');
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await b('更多').click();
  const upload = page.waitForEvent('filechooser');
  await b('添加附件').click();
  await (await upload).setFiles({ name: '删除 Q1.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n') });
  await expect(b('打开 删除 Q1.pdf')).toBeVisible();
  await page.keyboard.press('Escape');
  await b('项目导航').click();
  await b('语言').press('Enter');
  await b('English').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(b('Connector text')).toHaveText('删除 Line');
  await expect(b('Open 删除 Q1.pdf')).toBeVisible();
  await b('Edit body').click();
  await b('Manage tags').click();
  await page.getByLabel('New tag name').fill('删除 Tag');
  await b('Create tag').click();
  await b('Done managing tags').click();
  await expect(page.locator('.board-tags')).toContainText('删除 Tag');
  const ed = page.getByRole('textbox', { name: 'Card body', exact: true });
  await ed.click();
  await b('Insert block').click();
  const file = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Image', exact: true }).click();
  await (await file).setFiles({ name: '删除.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
  await expect(ed.locator('img')).toHaveAttribute('alt', '删除.png');
  await b('View full size').click();
  await expect(page.getByRole('dialog', { name: 'Full-size body image' })).toBeVisible();
  await b('Close image viewer').click();
  await b('Insert block').click();
  await page.getByRole('menuitem', { name: 'Code block', exact: true }).click();
  await page.keyboard.insertText('const title = "删除"');
  await expect(b('Copy code')).toBeVisible();
  await expect(ed.locator('pre')).toHaveText('const title = "删除"');
  await expect.poll(async () => (await workspace.state()).cards[0]!.body.blocks.some(block => block.text === 'const title = "删除"')).toBe(true);
});

test('图片失败原因跟随语言，文件名与保留字节不翻译', async ({ page, workspace }) => {
  await place(page, 'Media 原件');
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await b('编辑正文').click();
  await b('Aa').click();
  await b('写字板设置').click();
  const settings = page.locator('.workspace-settings');
  await settings.getByRole('button', { name: '外观' }).click();
  await settings.getByRole('button', { name: 'English' }).click();
  await settings.getByRole('button', { name: 'Close', exact: true }).click();
  const ed = page.getByRole('textbox', { name: 'Card body', exact: true });
  const name = '删除 {0}.png';
  for (const size of [0, 12]) {
    await ed.click();
    await b('Insert block').click();
    const file = page.waitForEvent('filechooser');
    await page.getByRole('menuitem', { name: 'Image', exact: true }).click();
    await (await file).setFiles({ name, mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a0000000d', 'hex').subarray(0, size) });
    if (!size) await expect(page.getByRole('alert').first()).toContainText(name + ': Empty file', { timeout: 2500 });
  }
  const task = page.locator('.image-progress');
  await expect(task).toContainText(name + ' — Incomplete image file', { timeout: 4000 });
  await b('Aa').click();
  await b('Writing board settings').click();
  await settings.getByRole('button', { name: 'Appearance' }).click();
  await settings.getByRole('button', { name: '简体中文' }).click();
  await settings.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(task).toContainText(name + ' — 图片文件不完整');
});

test('历史与文件失败按界面语言显示，原始名称即使含标点和占位符也不变', async ({ page, workspace }) => {
  await place(page, '删除');
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await b('项目导航').click();
  await b('语言').press('Enter');
  await b('English').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await b('Undo').click();
  await expect(page.locator('.history-notice')).toHaveText('Undone: 删除', { timeout: 2500 });
  await b('Redo').click();
  await expect(page.locator('.history-notice')).toHaveText('Redone: 删除');
  await page.locator('.react-flow__pane').evaluate(pane => {
    const dataTransfer = new DataTransfer();
    for (const name of ['删除：{0}.pdf', '保存；Q1.pdf']) dataTransfer.items.add(new File([], name, { type: 'application/pdf' }));
    const init = { bubbles: true, cancelable: true, clientX: 200, clientY: 200, dataTransfer };
    pane.dispatchEvent(new DragEvent('dragover', init));
    pane.dispatchEvent(new DragEvent('drop', init));
  });
  await expect(page.getByRole('status')).toHaveText('删除：{0}.pdf: Empty file · 保存；Q1.pdf: Empty file');
  expect((await workspace.state()).cards).toHaveLength(1);
});

test('损坏的 JPEG 返回英文失败原因，原名和代码占位符保持原样', async ({ page, workspace }) => {
  await place(page, 'JPEG');
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '语言', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Edit body' }).click();
  await page.getByRole('textbox', { name: 'Card body' }).click();
  await page.getByRole('button', { name: 'Insert block' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Image', exact: true }).click();
  await (await chooser).setFiles({ name: '删除 {0}.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0, 255, 217]) });
  await expect(page.locator('.image-progress')).toContainText('删除 {0}.jpg — Invalid image format or size', { timeout: 4000 });
});

test('画布图片失败只翻译原因，保留文件名和取消入口', async ({ page, workspace: _workspace }) => {
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await b('项目导航').click();
  await b('语言').press('Enter');
  await b('English').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const file = page.waitForEvent('filechooser');
  await b('Image').click();
  await (await file).setFiles({ name: '删除：{0}.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0, 255, 217]) });
  await expect(page.getByRole('alert').first()).toContainText('删除：{0}.jpg: Invalid image format or size', { timeout: 3000 });
  await b('Cancel image import').click();
  await expect(b('Image')).toBeEnabled();
});

test('恢复检查期间继续输入后，切换英文只翻译提醒，保留原草稿和新输入', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '恢复 Margin');
  await button('编辑正文').click();
  const body = page.locator('#card-body');
  await page.route('**/api/mapping/execute', route =>
    route.request().postDataJSON().type === 'body.edit' ? route.abort() : route.continue());
  await body.fill('旧稿 Draft');
  await expect(page.getByRole('alert')).toBeVisible();
  await page.reload();
  await page.unroute('**/api/mapping/execute');
  await button('编辑正文').click();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/cards/*/identity', async route => {
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  });
  try {
    const started = page.waitForRequest('**/cards/*/identity');
    await button('恢复草稿').click();
    await started;
    await body.fill('新稿 Text');
  } finally { release(); }
  await expect(page.getByText(/恢复检查期间内容或编辑对象已变化/)).toBeVisible();
  await button('项目导航').click();
  const nav = page.locator('#project-navigation');
  await nav.getByRole('button', { name: '语言' }).press('Enter');
  await nav.getByRole('button', { name: 'English' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByText('The target changed. Original draft preserved. Select it again.')).toBeVisible({ timeout: 3000 });
  await expect(page.getByText('旧稿 Draft', { exact: false })).toBeVisible();
  await expect.poll(async () => (await workspace.state()).cards[0]!.body.blocks[0]!.text).toBe('新稿 Text');
});

test('表格撤销后切换英文重新显示定位提示，正文和重做仍保留', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '表格 Margin');
  const initial = await workspace.state(), card = initial.cards[0]!;
  const blocks = [{ id: 'table', inlineId: 'cell', type: 'table', header: false,
    columnWidths: [140], rows: [[{ text: '原文' }]] }];
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: initial.project.id,
    type: 'body.edit', expected: card.body.versionId, payload: { id: card.id, blocks } });
  await workspace.open(page);
  await button('表格 Margin').click();
  await button('编辑正文').click();
  const body = page.locator('#card-body');
  await body.locator('[data-cell="0,0"]').press('Tab');
  await expect.poll(async () => (await workspace.state()).cards[0]!.body.blocks[0]!.rows).toHaveLength(2);
  await expect(body).toHaveAttribute('aria-readonly', 'false');
  await body.locator('[data-cell="1,0"]').press('Meta+z');
  await expect(page.getByText(/原单元格已不在表格中/)).toBeVisible({ timeout: 3000 });
  await button('项目导航').click();
  const nav = page.locator('#project-navigation');
  await nav.getByRole('button', { name: '语言' }).press('Enter');
  await nav.getByRole('button', { name: 'English' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByText('Original cell unavailable. Moved to row 1, column 1.')).toBeVisible({ timeout: 3000 });
  expect((await workspace.state()).cards[0]!.body.blocks).toEqual(blocks);
  await expect(button('Redo')).toBeEnabled();
});

test('英文历史翻译两种笔迹、图片和副本，保留与系统名相同的卡片标题', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const notice = page.locator('.history-notice');
  const checkHistory = async (title: string) => {
    await button('Undo').click();
    await expect(notice).toHaveText('Undone: ' + title, { timeout: 3000 });
    await button('Redo').click();
    await expect(notice).toHaveText('Redone: ' + title, { timeout: 3000 });
  };
  const titles = ['笔迹', '荧光笔', '图片', '连线'];
  for (const [index, title] of titles.entries()) await place(page, title, 70 + 310 * index, 180);
  await button('项目导航').click();
  await button('语言').press('Enter');
  await button('English').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await checkHistory('连线');
  for (const title of titles) {
    await button(title).click();
    await button('Duplicate').click();
    await checkHistory(title);
  }
  for (const [tool, title, y] of [['Pen', 'Stroke', 400], ['Highlighter', 'Highlighter', 520]] as const) {
    await button('Draw').click();
    await page.getByRole('menuitem', { name: tool, exact: true }).click();
    await expect(button('Draw')).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.move(125, y);
    await page.mouse.down();
    await page.mouse.move(250, y + 30, { steps: 6 });
    await page.mouse.up();
    await expect(page.getByRole('img', { name: tool + ' stroke', exact: true })).toBeVisible();
    await checkHistory(title);
    await button('Select').click();
    await button('Select ' + tool + ' stroke').press('Enter');
    await button('Duplicate').click();
    await checkHistory(title);
  }
  const chooser = page.waitForEvent('filechooser');
  await button('Image').click();
  await (await chooser).setFiles({ name: '笔迹.svg', mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30"><rect width="60" height="30"/></svg>') });
  const image = page.getByRole('img', { name: '笔迹.svg', exact: true });
  await expect(image).toBeVisible();
  await checkHistory('Image');
  await image.click();
  await button('Duplicate').click();
  await checkHistory('Image');
  const state = await workspace.state();
  expect(state.strokes).toHaveLength(4);
  expect(state.images).toHaveLength(2);
});

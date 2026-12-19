import { createTestProject } from "./project-fixture";
import { expect, place, test, type Workspace } from './writing-board-fixture';
import type { Page } from '@playwright/test';
import { openMapping } from '../../backend/src/mapping/storage';

async function openReplay(page: Page) {
  const navigation = page.getByRole('button', { name: '项目导航', exact: true });
  if (await navigation.getAttribute('aria-expanded') !== 'true') await navigation.click();
  await page.locator('.project-nav').getByRole('button', { name: '画布引导', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '画布引导', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('项目内引导只从导航打开，键盘跳过后可立即在画布创建卡片', async ({ page, workspace }) => {
  const revision = (await workspace.state()).project.revision;
  const invitation = page.getByRole('region', { name: '画布引导' });
  const navigation = page.getByRole('button', { name: '项目导航', exact: true });
  await expect(invitation).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 440 });
  await navigation.press('Enter');
  await expect(invitation).toHaveCount(0);
  const replay = page.locator('.project-nav').getByRole('button', { name: '画布引导', exact: true });
  await replay.press('Enter');
  const dialog = page.getByRole('dialog', { name: '画布引导', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '跳过引导', exact: true }).press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(replay).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(navigation).toHaveAttribute('aria-expanded', 'false');
  await expect(navigation).toBeFocused();
  await page.setViewportSize({ width: 1360, height: 900 });
  expect((await workspace.state()).project.revision).toBe(revision);
  await place(page, '跳过后直接记录');
  expect((await workspace.state()).cards[0]?.title).toBe('跳过后直接记录');
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  await expect(invitation).toHaveCount(0);
});

test('偏好读取及保存失败可重试，首次项目加载失败后也可继续研究', async ({ page, workspace }) => {
  const failed = new Set<string>();
  await page.route('**/api/mapping/projects', route => route.fulfill({ status: 503, json: { message: '项目暂时无法打开' } }), { times: 1 });
  await page.route('**/api/workspace/guide', route => {
    const request = route.request();
    const action = request.method() === 'GET' ? 'read' : request.postDataJSON().preference as string;
    if (failed.has(action)) return route.continue();
    failed.add(action);
    return route.fulfill({ status: 503, json: { message: '偏好服务暂时不可用' } });
  });
  await page.reload();
  const create = page.getByRole('button', { name: '新建研究', exact: true });
  await expect(page.getByRole('status')).toHaveText('保存未完成');
  await expect(create).toBeEnabled({ timeout: 2000 });
  await createTestProject(page);
  await expect(page.getByRole('tab', { selected: true })).toBeVisible();
  await place(page, '偏好服务暂时异常时记录', 390, 210);
  await expect(page.getByRole('button', { name: '偏好服务暂时异常时记录', exact: true })).toBeVisible();
  const failedRead = await openReplay(page);
  await expect(failedRead.getByRole('alert')).toHaveText('暂时无法读取引导偏好。');
  await failedRead.getByRole('button', { name: '重试读取' }).click();
  await expect(failedRead.getByRole('alert')).toHaveCount(0);
  await failedRead.getByRole('button', { name: '跳过引导' }).click();
  await expect(failedRead.getByRole('alert')).toHaveText('暂时无法保存跳过偏好。');
  await failedRead.getByRole('button', { name: '重试跳过' }).click();
  await expect(failedRead).toHaveCount(0);
  const dialog = await openReplay(page);
  await dialog.getByRole('button', { name: '下一步' }).click();
  await dialog.getByRole('button', { name: '下一步' }).click();
  await dialog.getByRole('button', { name: '完成引导' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('暂时无法保存完成偏好。');
  await dialog.getByRole('button', { name: '重试完成' }).click();
  await expect(dialog).toHaveCount(0);
  const preference = await page.request.get(`${workspace.origin}/api/workspace/guide`);
  expect(await preference.json()).toEqual({ preference: 'completed' });
});

test('偏好晚到时不渲染会消失的跳过按钮，引导打开时失焦也不触发研究撤销', async ({ page, workspace }) => {
  await place(page, '仍在原项目', 390, 210);
  const before = await workspace.state();
  const endpoint = `${workspace.origin}/api/workspace/guide`;
  const saved = await page.request.put(endpoint, { headers: { Origin: workspace.origin }, data: { preference: 'completed' } });
  expect(saved.status()).toBe(204);
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route(endpoint, async route => { await pending; await route.continue(); }, { times: 1 });
  const read = page.waitForResponse(response => response.url() === endpoint && response.request().method() === 'GET');
  const dialog = page.getByRole('dialog', { name: '画布引导', exact: true });
  try {
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    await page.getByRole('button', { name: '项目导航', exact: true }).click();
    await expect(page.locator('.project-nav').getByRole('button', { name: '画布引导', exact: true })).toHaveCount(0);
    await expect(dialog).toHaveCount(0);
  } finally {
    release();
  }
  expect(await (await read).json()).toEqual({ preference: 'completed' });
  await openReplay(page);
  await expect(dialog.getByRole('button', { name: '跳过引导' })).toHaveCount(0);
  for (const name of ['简体中文', 'English']) {
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: '下一步' })).toBeFocused();
  const writes: unknown[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/api/mapping/execute')) writes.push(request.postDataJSON());
  });
  await dialog.getByRole('button', { name: '下一步' }).evaluate(button => (button as HTMLButtonElement).blur());
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await workspace.state()).toEqual(before);
  expect(writes).toEqual([]);
});

test('引导的真实步骤可只用键盘浏览，重看带回原项目、选区、焦点和写字板', async ({ page, workspace }) => {
  await place(page, '保持原卡片', 360, 210);
  await page.getByRole('button', { name: '编辑正文', exact: true }).click();
  await page.getByRole('button', { name: '与画布并排', exact: true }).click();
  const editor = page.getByRole('textbox', { name: '卡片正文', exact: true });
  const board = page.getByRole('complementary', { name: '写字板', exact: true });
  const selected = page.locator('.react-flow__node.selected');
  const project = page.getByRole('tab', { selected: true });
  await expect(board).toContainText('保持原卡片');
  await expect(page.getByRole('region', { name: '画布引导' })).toHaveCount(0);
  const state = await workspace.state();
  const projectId = state.project.id;
  const history = async () => {
    const response = await page.request.get(`${workspace.origin}/api/mapping/projects/${projectId}/history`);
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const before = await history();
  expect(before.undo.length).toBeGreaterThan(0);
  const writes: unknown[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/api/mapping/execute')) writes.push(request.postDataJSON());
  });
  await expect(selected).toHaveAttribute('data-id', state.cards[0]!.item.id);
  await expect(project).toHaveAttribute('data-project-id', projectId);
  for (const name of ['新建研究', '卡片', '分区']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();

  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  const replay = page.locator('.project-nav').getByRole('button', { name: '画布引导', exact: true });
  await editor.focus();
  await replay.click();
  const dialog = page.getByRole('dialog', { name: '画布引导', exact: true });
  const close = dialog.getByRole('button', { name: '关闭引导' });
  const next = dialog.getByRole('button', { name: '下一步' });
  await expect(close).toBeFocused();
  await expect(dialog).toContainText(/顶栏点击新建研究.*底部选卡片/);
  await page.keyboard.press('Shift+Tab');
  await expect(next).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  for (const name of ['简体中文', 'English']) {
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: '跳过引导', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toContainText('在底部选分区，在画布上拖出一个框');
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: '上一步' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('heading', { name: '新建研究与卡片' })).toBeVisible();
  await expect(next).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(dialog).toContainText(/附着到卡片.*目标卡片.*解除附着/);
  for (const key of ['Control+z', 'Meta+Shift+z', 'Backspace', 'Delete', 'Control+g', 'Control+d']) {
    await page.keyboard.press(key);
  }
  await dialog.getByRole('button', { name: '完成引导' }).evaluate(button => {
    const text = new DataTransfer();
    text.setData('text/plain', '此剪贴板事件仅供引导测试');
    button.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: text }));
  });
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(editor).toBeFocused();
  await expect(board).toContainText('保持原卡片');
  await expect(selected).toHaveAttribute('data-id', state.cards[0]!.item.id);
  await expect(project).toHaveAttribute('data-project-id', projectId);
  await expect(page.getByRole('region', { name: '画布引导' })).toHaveCount(0);
  await replay.focus();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('heading', { name: '新建研究与卡片' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(replay).toBeFocused();
  expect(writes).toEqual([]);
  expect(await workspace.state()).toEqual(state);
  expect(await history()).toEqual(before);
});

test('从正文表格重看引导，Esc 回到原单元格继续输入', async ({ page, workspace }) => {
  await place(page, '正文表格');
  await page.getByRole('button', { name: '编辑正文', exact: true }).click();
  await page.getByRole('textbox', { name: '卡片正文' }).click();
  await page.getByRole('button', { name: '插入块', exact: true }).click();
  await page.getByRole('menuitem', { name: '简单表格', exact: true }).click();
  const cell = page.getByRole('textbox', { name: '第 1 行第 2 列', exact: true });
  await cell.click();
  await expect(cell).toBeFocused();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  const before = await workspace.state();
  await openReplay(page);
  await page.keyboard.press('Escape');
  await expect(cell).toBeFocused();
  expect(await workspace.state()).toEqual(before);
  await page.keyboard.insertText('继续输入');
  await expect(cell).toHaveText('继续输入');
});

for (const height of [440, 360]) test(`320×${height} 可按引导经项目导航新建研究`, async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 320, height });
  const guide = await openReplay(page);
  await expect(guide).toContainText(/项目导航.*导航底部.*新建研究/, { timeout: 3000 });
  await page.keyboard.press('Escape');
  await expect(guide).toBeHidden();
  const toggle = page.getByRole('button', { name: '项目导航', exact: true });
  const navigation = page.getByRole('dialog', { name: '项目导航', exact: true });
  await navigation.getByRole('button', { name: '关闭项目导航' }).click();
  await expect(navigation).toBeHidden();
  await toggle.click();
  const create = navigation.getByRole('button', { name: '新建研究', exact: true });
  await expect(navigation.getByRole('region', { name: '工作台' }).getByRole('button', { name: '画布引导' }))
    .toBeInViewport({ ratio: 1 });
  await expect(create).toBeInViewport({ ratio: 1, timeout: 3000 });
  await create.click();
  await expect(page.getByRole('dialog', { name: '创建项目', exact: true })).toBeVisible();
});

async function waitForAttachment(page: Page, workspace: Workspace) {
  await place(page, '批注目标', 310, 200);
  await page.getByRole('button', { name: '文字', exact: true }).click();
  await page.locator('.react-flow__pane').click({ position: { x: 650, y: 220 } });
  const text = page.getByRole('textbox', { name: '独立文字', exact: true });
  await text.pressSequentially('独立批注');
  // 退出编辑后才会写入批注的实测尺寸，等布局保存完成再进入附着状态。
  const { project, texts } = await workspace.state();
  const textId = texts![0]!.id;
  const layoutSaved = page.waitForResponse(response => {
    const request = response.request();
    if (request.method() !== 'POST' || !request.url().endsWith('/api/mapping/execute')) return false;
    const command = request.postDataJSON();
    return command.type === 'text.layout' && command.projectId === project.id && command.payload.id === textId;
  });
  await text.press('Escape');
  expect((await layoutSaved).status()).toBe(200);
  await expect(page.locator('.canvas-text-content')).toHaveAttribute('aria-disabled', 'false');
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  const attach = page.getByRole('button', { name: '附着到卡片', exact: true });
  await attach.click();
  const targetPrompt = page.getByText('点击要附着的卡片', { exact: true });
  await expect(targetPrompt).toBeVisible();
  return { attach, targetPrompt };
}

test('批注等待附着时 Esc 只关引导，回到画布后原 Escape 仍可用', async ({ page, workspace }) => {
  const { attach, targetPrompt } = await waitForAttachment(page, workspace);
  const before = await workspace.state();
  const dialog = await openReplay(page);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(targetPrompt).toBeVisible();
  await expect(attach).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(targetPrompt).toHaveCount(0);
  await attach.click();
  await page.getByRole('button', { name: '批注目标', exact: true }).click();
  await expect.poll(async () => (await workspace.state()).attachments?.[0]?.target?.itemId).toBe(before.cards[0]!.item.id);
  await page.locator('.canvas-text-content').click();
  await page.getByRole('button', { name: '解除附着', exact: true }).click();
  await expect.poll(async () => (await workspace.state()).attachments ?? []).toEqual([]);
});

async function leavePhoneNavigation(page: Page, action: string) {
  await page.setViewportSize({ width: 390, height: 700 });
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  await logo.click();
  const sheet = page.getByRole('dialog', { name: '项目导航' });
  if (action === '取消新建') {
    const create = sheet.getByRole('button', { name: '新建研究' });
    await create.click();
    await page.getByRole('dialog', { name: '创建项目' }).getByRole('button', { name: '取消' }).click();
    await expect(create).toBeFocused();
    await page.keyboard.press('Escape');
  } else await sheet.getByRole('button', { name: '关闭项目导航' }).click();
  await expect(logo).toBeFocused();
  await page.setViewportSize({ width: 1360, height: 900 });
}

for (const action of ['关闭导航', '取消新建']) {
  test(`手机${action}不取消批注等待附着，仍能选中原目标`, async ({ page, workspace }) => {
    const { targetPrompt } = await waitForAttachment(page, workspace);
    const before = await workspace.state();
    await leavePhoneNavigation(page, action);
    await expect(targetPrompt).toBeVisible({ timeout: 2000 });
    expect(await workspace.state()).toEqual(before);
    await page.getByRole('button', { name: '批注目标', exact: true }).click();
    await expect.poll(async () => (await workspace.state()).attachments?.[0]?.target?.itemId).toBe(before.cards[0]!.item.id);
  });

  test(`手机${action}不结束连线文字编辑，仍能继续输入`, async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id;
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.create', expected: null,
      payload: { id: 'nav-line', start: { kind: 'free', point: { x: 120, y: 220 } }, end: { kind: 'free', point: { x: 320, y: 220 } } } });
    await page.reload();
    await page.getByRole('button', { name: '普通连线', exact: true }).click();
    await page.getByRole('button', { name: '添加文字', exact: true }).click();
    const input = page.getByRole('textbox', { name: '连线文字', exact: true });
    await input.fill('原连线文字');
    await expect.poll(async () => (await workspace.state()).connectors![0]!.label?.text).toBe('原连线文字');
    const before = await workspace.state();
    await leavePhoneNavigation(page, action);
    await expect(input).toHaveValue('原连线文字', { timeout: 2000 });
    expect(await workspace.state()).toEqual(before);
    await input.fill('继续输入');
    await input.press('Escape');
    await expect.poll(async () => (await workspace.state()).connectors![0]!.label?.text).toBe('继续输入');
  });
}

for (const action of ['画布引导', '设置']) test(`查看${action}不会结束正在输入的卡片标题`, async ({ page, workspace }) => {
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '卡片', exact: true }).click();
  await page.locator('.react-flow__pane').click({ position: { x: 440, y: 180 } });
  const title = page.getByRole('textbox', { name: '卡片标题', exact: true });
  await expect(title).toBeFocused();
  const before = await workspace.state();
  await title.fill('稍后明确保存');
  const open = page.locator('.project-nav').getByRole('button', { name: action, exact: true });
  await expect(open).toBeDisabled();
  await open.click({ force: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('稍后明确保存');
  expect(await workspace.state()).toEqual(before);
  await title.press('Enter');
  await expect.poll(async () => (await workspace.state()).cards[0]?.title).toBe('稍后明确保存');
});

test('在引导里松开空格后，下一次空白拖拽不会继续平移画布', async ({ page, workspace }) => {
  const before = await workspace.state();
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  const replay = page.locator('.project-nav').getByRole('button', { name: '画布引导', exact: true });
  const transform = () => page.locator('.react-flow__viewport').getAttribute('style');
  const dragEmpty = async () => {
    await page.mouse.move(700, 340);
    await page.mouse.down();
    await page.mouse.move(750, 380, { steps: 5 });
    await page.mouse.up();
  };
  await page.getByRole('main').focus();
  const initial = await transform();
  await page.keyboard.down('Space');
  await dragEmpty();
  await expect.poll(transform).not.toBe(initial);
  await replay.click();
  const dialog = page.getByRole('dialog', { name: '画布引导', exact: true });
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    document.addEventListener('keyup', event => {
      if (event.code === 'Space') document.documentElement.dataset.guideSpaceReleased = 'true';
    }, { once: true });
  });
  await page.keyboard.up('Space');
  await expect(page.locator('html')).toHaveAttribute('data-guide-space-released', 'true', { timeout: 3000 });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  const panned = await transform();
  await dragEmpty();
  expect(await transform()).toBe(panned);
  expect(await workspace.state()).toEqual(before);
});

for (const field of ['分区名称', '形状文字']) {
  test(`退出引导和导航时不把 Esc 交给${field}，草稿仍可明确保存`, async ({ page, workspace }) => {
    if (field === '分区名称') {
      await page.getByRole('button', { name: '分区', exact: true }).click();
      await page.mouse.move(580, 240);
      await page.mouse.down();
      await page.mouse.move(910, 520, { steps: 7 });
      await page.mouse.up();
      await page.getByRole('button', { name: '分区1', exact: true }).dblclick();
    } else {
      await page.getByRole('button', { name: '形状', exact: true }).click();
      await page.getByRole('menuitem', { name: '矩形', exact: true }).click();
      await page.locator('.react-flow__pane').click({ position: { x: 650, y: 220 } });
      await page.getByRole('img', { name: '矩形', exact: true }).click();
      await page.getByRole('button', { name: '编辑形状文字' }).click();
    }
    const editor = page.getByRole('textbox', { name: field, exact: true });
    await editor.fill('保留草稿');
    const before = await workspace.state();
    const dialog = await openReplay(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '项目导航', exact: true })).toBeFocused({ timeout: 3000 });
    await expect(editor).toHaveValue('保留草稿');
    expect(await workspace.state()).toEqual(before);
    await page.getByRole('button', { name: field === '分区名称' ? '保存分区' : '保存形状文字' }).click();
    await expect(editor).toBeHidden();
    const saved = await workspace.state();
    expect(field === '分区名称' ? saved.frames?.[0]?.name : saved.shapes?.[0]?.content.shortText).toBe('保留草稿');
  });
}

test('分区键盘伸缩预览期间暂缓打开引导，预览仍可明确保存', async ({ page, workspace }) => {
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '分区', exact: true }).click();
  await page.mouse.move(580, 240);
  await page.mouse.down();
  await page.mouse.move(910, 520, { steps: 7 });
  await page.mouse.up();
  await expect.poll(async () => (await workspace.state()).frames?.length).toBe(1);
  const before = await workspace.state();
  const resize = page.getByRole('button', { name: '调整分区范围：右边缘', exact: true });
  await resize.press('ArrowRight');
  const preview = page.locator('.frame-resize-overlay');
  const width = before.frames![0]!.pose.width + 10;
  await expect(preview).toHaveCSS('width', `${width}px`);
  const open = page.locator('.project-nav').getByRole('button', { name: '画布引导', exact: true });
  await expect(open).toBeDisabled({ timeout: 3000 });
  await open.click({ force: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(resize).toBeFocused();
  await expect(preview).toHaveCSS('width', `${width}px`);
  expect(await workspace.state()).toEqual(before);
  await resize.press('Enter');
  await expect.poll(async () => (await workspace.state()).frames![0]!.pose.width).toBe(width);
  await expect(open).toBeEnabled();
});

async function clearSavedText(page: Page, workspace: Workspace) {
  await page.getByRole('button', { name: '文字', exact: true }).click();
  await page.locator('.react-flow__pane').click({ position: { x: 640, y: 220 } });
  const editor = page.getByRole('textbox', { name: '独立文字', exact: true });
  await editor.fill('原有批注');
  const textId = (await workspace.state()).texts![0]!.id;
  const layoutSaved = page.waitForResponse(response => {
    const request = response.request();
    if (request.method() !== 'POST' || !request.url().endsWith('/api/mapping/execute')) return false;
    const command = request.postDataJSON();
    return command?.type === 'text.layout' && command.payload.id === textId;
  });
  await editor.press('Escape');
  await expect(page.locator('.canvas-text-content')).toHaveText('原有批注');
  expect((await layoutSaved).status()).toBe(200);
  const before = await workspace.state();
  const history = async () => (await page.request.get(`${workspace.origin}/api/mapping/projects/${before.project.id}/history`)).json();
  const beforeHistory = await history();
  const writes: unknown[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/api/mapping/execute')) writes.push(request.postDataJSON());
  });
  await page.locator('.canvas-text-content').dblclick();
  await editor.fill(' ');
  return { editor, before, history, beforeHistory, writes };
}

test('清空独立文字后查看引导，不提交删除或消耗研究撤销', async ({ page, workspace }) => {
  const { editor, before, history, beforeHistory, writes } = await clearSavedText(page, workspace);
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await expect(editor).toBeFocused();
  const replay = page.locator('.project-nav').getByRole('button', { name: '画布引导', exact: true });
  await expect(replay).toBeDisabled({ timeout: 3000 });
  await replay.click({ force: true });
  await expect(editor).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(await workspace.state()).toEqual(before);
  expect(await history()).toEqual(beforeHistory);
  await editor.press('Escape');
  await expect.poll(async () => (await workspace.state()).texts).toEqual([]);
  await expect(replay).toBeEnabled();
});

test.describe('独立文字编辑中的手机导航', () => {
  test.use({ hasTouch: true });
  for (const source of ['手机导航', '桌面导航', '顶栏']) test(`${source}取消新建不删除草稿，确认创建只提交一次原项目删除`, async ({ page, workspace }) => {
    const { editor, before, history, beforeHistory, writes } = await clearSavedText(page, workspace);
    await page.route('**/api/mapping/project-directory/choose', route => route.fulfill({ json: { path: '/fixture/研究' } }));
    await page.setViewportSize({ width: source === '手机导航' ? 390 : 760, height: 700 });
    const logo = page.getByRole('button', { name: '项目导航', exact: true });
    if (source !== '顶栏') await logo.tap();
    const origin = source === '顶栏' ? page.getByRole('banner') : page.locator('#project-navigation');
    const create = origin.getByRole('button', { name: '新建研究', exact: true });
    await create.tap();
    const dialog = page.getByRole('dialog', { name: '创建项目' });
    const name = dialog.getByRole('textbox', { name: '项目名称' });
    await expect(name).toBeFocused();
    expect(writes).toEqual([]);
    await name.tap();
    await name.fill('暂不创建');
    await dialog.getByRole('button', { name: '选择或新建文件夹' }).tap();
    await dialog.getByRole('button', { name: '使用默认目录' }).tap();
    await page.setViewportSize({ width: source === '手机导航' ? 760 : 390, height: 700 });
    await dialog.getByRole('button', { name: '取消' }).tap();
    await expect(dialog).toBeHidden();
    if (source !== '顶栏') {
      await expect(create).toBeFocused();
      await page.keyboard.press('Escape');
    }
    await expect(logo).toBeFocused();
    expect(writes).toEqual([]);
    expect(await workspace.state()).toEqual(before);
    expect(await history()).toEqual(beforeHistory);
    expect(await editor.textContent()).toMatch(/^\s$/);
    await page.setViewportSize({ width: 390, height: 700 });
    await logo.tap();
    await createTestProject(page, '确认创建', page.getByRole('dialog', { name: '项目导航' }).getByRole('button', { name: '新建研究' }));
    await expect(page.getByRole('tab', { selected: true })).toHaveText('确认创建');
    expect(writes).toEqual([expect.objectContaining({ type: 'text.delete', projectId: before.project.id }),
      expect.objectContaining({ type: 'project.create' })]);
    const original = await page.request.get(`${workspace.origin}/api/mapping/projects/${before.project.id}`);
    expect((await original.json()).texts).toEqual([]);
  });

  for (const action of ['关闭', '触屏滚动', '从更多项目进入后关闭']) test(`${action}不提交删除，明确切换项目才结束编辑`, async ({ page, workspace }) => {
    for (let i = 1; i <= 10; i++) {
      await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: crypto.randomUUID(), type: 'project.create',
        expected: null, payload: { name: '另一研究 ' + i, workspaceDirectory: { mode: 'default' } } });
    }
    await page.reload();
    const { editor, before, history, beforeHistory, writes } = await clearSavedText(page, workspace);
    await page.setViewportSize({ width: 390, height: 480 });
    const logo = page.getByRole('button', { name: '项目导航', exact: true });
    if (action === '从更多项目进入后关闭') await page.getByRole('button', { name: /^更多项目/ }).tap();
    else await logo.tap();
    const sheet = page.getByRole('dialog', { name: '项目导航' });
    if (action === '触屏滚动') {
      const list = sheet.getByRole('group', { name: '项目列表' });
      const box = (await list.boundingBox())!;
      const device = await page.context().newCDPSession(page);
      try {
        for (const offset of [0, 30, 75, 120]) {
          await device.send('Input.dispatchTouchEvent', { type: offset ? 'touchMove' : 'touchStart',
            touchPoints: [{ x: box.x + 50, y: box.y + box.height - 35 - offset }] });
        }
        await device.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await expect.poll(() => list.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
      } finally {
        await device.detach();
      }
      await page.keyboard.press('Escape');
    } else await sheet.getByRole('button', { name: '关闭项目导航' }).tap();
    await expect(logo).toBeFocused();
    expect(await workspace.state()).toEqual(before);
    expect(await history()).toEqual(beforeHistory);
    expect(writes).toEqual([]);
    expect(await editor.textContent()).toMatch(/^\s$/);
    await logo.tap();
    await sheet.getByRole('button', { name: /^另一研究 1 / }).tap({ timeout: 3000 });
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('tab', { selected: true })).toHaveText(/另一研究 1/);
    expect(writes).toEqual([expect.objectContaining({ type: 'text.delete', projectId: before.project.id })]);
  });
});

for (const preference of ['跳过引导', '完成引导']) {
  test(`${preference}在工作台重开和全新浏览器上下文中保留，并可从第一步重看`, async ({ browser, workspace }) => {
    const launch = () => browser.newContext({ viewport: { width: 320, height: 440 } });
    const savePreference = (page: Page) => page.waitForResponse(response => response.url().endsWith('/api/workspace/guide') && response.request().method() === 'PUT');
    const initial = await workspace.state();
    const first = await launch();
    try {
      const page = await first.newPage();
      await workspace.open(page);
      const invitation = page.getByRole('region', { name: '画布引导' });
      await expect(invitation).toHaveCount(0);
      const dialog = await openReplay(page);
      const saved = savePreference(page);
      if (preference === '跳过引导') await dialog.getByRole('button', { name: '跳过引导' }).press('Enter');
      else {
        await dialog.getByRole('button', { name: '下一步' }).click();
        await dialog.getByRole('button', { name: '下一步' }).click();
        const box = (await dialog.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(12);
        expect(box.x + box.width).toBeLessThanOrEqual(308);
        expect(box.y).toBeGreaterThanOrEqual(12);
        expect(box.y + box.height).toBeLessThanOrEqual(428);
        await expect(dialog.getByRole('button', { name: '完成引导' })).toBeInViewport();
        await dialog.getByRole('button', { name: '完成引导' }).click();
      }
      await expect(dialog).toHaveCount(0);
      expect((await saved).status()).toBe(204);
    } finally {
      await first.close();
    }
    await workspace.restart();
    const reopened = await launch();
    try {
      const page = await reopened.newPage();
      const read = page.waitForResponse(response => response.url().endsWith('/api/workspace/guide') && response.request().method() === 'GET');
      await workspace.open(page);
      expect(await (await read).json()).toEqual({ preference: preference === '跳过引导' ? 'skipped' : 'completed' });
      const invitation = page.getByRole('region', { name: '画布引导' });
      await expect(invitation).toHaveCount(0);
      const dialog = await openReplay(page);
      await expect(dialog.getByRole('heading', { name: '新建研究与卡片' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole('status')).toHaveText('已保存到本机');
      await expect(invitation).toHaveCount(0);
      expect(await workspace.state(page)).toEqual(initial);
    } finally {
      await reopened.close();
    }
  });
}

for (const scene of ['引导打开', 'Esc 后焦点停在重看按钮']) {
  test(`撤权时，${scene}均把焦点还给项目导航`, async ({ page, workspace }) => {
    const navigation = page.getByRole('button', { name: '项目导航', exact: true });
    await navigation.press('Enter');
    const replay = page.locator('.project-nav').getByRole('button', { name: '画布引导', exact: true });
    await replay.press('Enter');
    const dialog = page.getByRole('dialog', { name: '画布引导', exact: true });
    await expect(dialog.getByRole('button', { name: '关闭引导' })).toBeFocused();
    if (scene.startsWith('Esc')) {
      await page.keyboard.press('Escape');
      await expect(replay).toBeFocused();
    }
    workspace.revoke();
    await expect(dialog).toHaveCount(0);
    await expect(navigation).toBeFocused();
    await expect(page.getByText('授权已失效，请从本机启动入口重新打开；未确认草稿已保留')).toBeVisible();
  });
}

test('项目范围的真实 403 撤下引导，允许原项目继续建卡', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const mapping = openMapping(workspace.directory);
  let token: string;
  try { token = mapping.access.issue('human', [projectId]); }
  finally { mapping.close(); }
  const endpoint = workspace.origin + '/api/workspace/guide';
  const response = page.waitForResponse(result => result.url() === endpoint);
  await page.goto(workspace.origin + '/#' + new URLSearchParams({ token }));
  expect((await response).status()).toBe(403);
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await expect(page.locator('.project-nav').getByRole('button', { name: '画布引导', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { selected: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.project-nav')).toBeHidden();
  await place(page, '授权项目内继续记录', 360, 210);
  expect((await workspace.state()).cards[0]?.title).toBe('授权项目内继续记录');
});

test('左上方对象工具与导航重叠时，真实指针仍可打开引导', async ({ page, workspace }) => {
  await page.getByRole('button', { name: '形状', exact: true }).click();
  await page.getByRole('menuitem', { name: '矩形', exact: true }).click();
  // 画布已延伸至窗口上沿，让形状浮栏仍位于导航的引导入口下方。
  await page.locator('.react-flow__pane').click({ position: { x: 210, y: 267 } });
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  await page.getByRole('img', { name: '矩形', exact: true }).click();
  const tools = page.getByRole('toolbar', { name: '形状操作' });
  await expect(tools).toBeVisible();
  const before = await workspace.state();
  const navigation = page.getByRole('button', { name: '项目导航', exact: true });
  await navigation.click();
  const replay = page.locator('.project-nav').getByRole('button', { name: '画布引导', exact: true });
  const bounds = (await replay.boundingBox())!;
  const floating = (await tools.boundingBox())!;
  const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  expect(point.x).toBeGreaterThan(floating.x);
  expect(point.x).toBeLessThan(floating.x + floating.width);
  expect(point.y).toBeGreaterThan(floating.y);
  expect(point.y).toBeLessThan(floating.y + floating.height);
  const hit = await page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y);
    return { replay: !!element?.closest('.project-nav [data-workspace-guide]'),
      coveredByShape: !!element?.closest('.shape-text-actions--floating') };
  }, point);
  expect(hit).toEqual({ replay: true, coveredByShape: false });
  await page.mouse.click(point.x, point.y);
  const dialog = page.getByRole('dialog', { name: '画布引导', exact: true });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await workspace.state()).toEqual(before);
  await navigation.click();
  await tools.getByRole('button', { name: '编辑形状文字' }).click();
  await expect(page.getByRole('textbox', { name: '形状文字' })).toBeFocused();
});

test('引导 PUT 被真实项目权限拒绝后，晚到的旧偏好不能恢复入口', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const endpoint = workspace.origin + '/api/workspace/guide';
  await page.addInitScript(() => {
    const json = Response.prototype.json;
    Response.prototype.json = async function () {
      const value = await json.call(this);
      if (this.ok && this.url.endsWith('/api/workspace/guide')) {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          document.documentElement.dataset.lateGuideRead = 'received';
        }));
      }
      return value;
    };
  });
  let release!: () => void;
  let received!: (status: number) => void;
  let attempts = 0;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const beforeScopeChange = new Promise<number>(resolve => { received = resolve; });
  await page.route(endpoint, async route => {
    if (route.request().method() !== 'GET') return route.continue();
    if (++attempts === 1) return route.fulfill({ status: 503, json: { message: '先触发读取重试' } });
    const ownerResult = await route.fetch();
    received(ownerResult.status());
    await hold;
    return route.fulfill({ response: ownerResult });
  });
  await page.reload();
  const guide = await openReplay(page);
  const denied = page.waitForResponse(response => response.url() === endpoint && response.request().method() === 'PUT');
  try {
    await guide.getByRole('button', { name: '重试读取', exact: true }).click();
    expect(await beforeScopeChange).toBe(200);
    const mapping = openMapping(workspace.directory);
    let scoped: string;
    try { scoped = mapping.access.issue('human', [projectId]); }
    finally { mapping.close(); }
    const cookie = (await page.context().cookies(workspace.origin)).find(value => value.name.startsWith('forkwise_workspace_'));
    if (!cookie) throw new Error('Expected the isolated workspace session cookie');
    await page.context().addCookies([{ ...cookie, value: scoped }]);
    await guide.getByRole('button', { name: '下一步' }).click();
    await guide.getByRole('button', { name: '下一步' }).click();
    await guide.getByRole('button', { name: '完成引导' }).click();
    expect((await denied).status()).toBe(403);
    await expect(guide).toHaveCount(0);
  } finally { release(); }
  await expect(page.locator('html')).toHaveAttribute('data-late-guide-read', 'received');
  await expect(page.locator('.project-nav').getByRole('button', { name: '画布引导', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { selected: true })).toBeVisible();
});

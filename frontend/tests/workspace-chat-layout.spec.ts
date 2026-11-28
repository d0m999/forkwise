import { createTestProject } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';

test('聊天宽度与主动模式跨项目、服务和浏览器重启保留', async ({ page, browser, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const toggle = button('Codex 对话');
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const main = page.getByRole('main');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(chat).toBeHidden();
  await toggle.click();
  await expect(main).toBeVisible();
  const handle = page.getByRole('separator', { name: '调整聊天宽度' });
  const box = (await handle.boundingBox())!;
  const startWidth = (await chat.boundingBox())!.width;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 90, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await chat.boundingBox())!.width).toBeGreaterThan(startWidth + 80);
  const width = (await chat.boundingBox())!.width;
  await createTestProject(page, '布局乙');
  await expect.poll(async () => (await chat.boundingBox())!.width).toBe(width);
  await button('占满内容区').click();
  await expect(main).toBeHidden();
  await expect.poll(async () => (await chat.boundingBox())!.width).toBe(page.viewportSize()!.width);
  const layout = () => page.request.get(workspace.origin + '/api/workspace/chat-layout').then(r => r.json());
  await expect.poll(layout).toEqual({ visible: true, mode: 'full', width });
  await workspace.restart();
  const fresh = await browser.newContext({ viewport: page.viewportSize()! });
  try {
    const reopened = await fresh.newPage();
    await workspace.open(reopened);
    const restore = reopened.getByRole('button', { name: '还原侧栏', exact: true });
    await expect(restore).toBeVisible();
    await expect(reopened.getByRole('main')).toBeHidden();
    await restore.click();
    await expect(reopened.getByRole('main')).toBeVisible();
    const reopenedChat = reopened.getByRole('complementary', { name: 'Codex 对话' });
    await expect.poll(async () => (await reopenedChat.boundingBox())!.width).toBe(width);
    await reopened.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    await expect.poll(() => reopened.request.get(workspace.origin + '/api/workspace/chat-layout').then(r => r.json()))
      .toEqual({ visible: false, mode: 'sidebar', width });
  } finally {
    await fresh.close();
  }
  await workspace.restart();
  await workspace.open(page);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(chat).toBeHidden();
});

test('缩窄时显示最近操作区，临时切换后回宽窗仍可继续编辑原卡', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const wide = page.viewportSize()!;
  const narrow = { width: 675, height: wide.height };
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const main = page.getByRole('main');
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  await place(page, '布局甲');
  await button('Codex 对话').click();
  await expect(chat).toBeVisible();
  // Reload clears recent input while retaining the deliberate sidebar preference.
  await expect.poll(() => page.request.get(workspace.origin + '/api/workspace/chat-layout').then(r => r.json()))
    .toMatchObject({ visible: true, mode: 'sidebar' });
  await page.reload();
  await expect(chat).toBeVisible();
  await page.setViewportSize(narrow);
  await expect(main).toBeVisible();
  await expect(chat).toBeHidden();
  await button('切换到聊天').click();
  await expect(main).toBeHidden();
  await chat.getByRole('button', { name: '新建对话' }).click();
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  await draft.fill('聊天草稿');
  await page.setViewportSize(wide);
  await expect(main).toBeVisible();
  await draft.press('End');
  await page.setViewportSize(narrow);
  await expect(draft).toHaveValue('聊天草稿');
  await expect(main).toBeHidden();
  await button('切换到主工作区').click();
  await page.setViewportSize(wide);
  await button('布局甲').click();
  await page.setViewportSize(narrow);
  await expect(main).toBeVisible();
  await expect(chat).toBeHidden();
  await page.setViewportSize(wide);
  await button('编辑正文').click();
  const editor = page.getByRole('textbox', { name: '卡片正文' });
  await expect(main).toBeHidden();
  await expect(chat).toBeVisible();
  await editor.fill('保留这段正文');
  await page.setViewportSize(narrow);
  await expect(editor).toBeVisible();
  await expect(chat).toBeHidden();
  await button('切换到聊天').click();
  await expect(draft).toHaveValue('聊天草稿');
  await page.setViewportSize(wide);
  await button('占满内容区').click();
  await expect(editor).toBeHidden();
  await button('还原侧栏').click();
  await expect(editor).toHaveText('保留这段正文');
  await expect(main).toBeHidden();
  await expect.poll(async () => (await workspace.state()).cards[0]?.body.blocks[0]?.text).toBe('保留这段正文');
});

test('聊天占满后隐藏卡片工具，打开旧引用仍能直接读到该卡', async ({ page, workspace }) => {
  await place(page, '正式定位卡');
  const state = await workspace.state();
  const toolbar = page.getByRole('toolbar', { name: '卡片操作' });
  await expect(toolbar).toBeVisible();
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  await page.getByRole('button', { name: '占满内容区', exact: true }).click();
  await expect(toolbar).toBeHidden();
  for (const name of ['撤销', '重做']) await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '打开卡片引用', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '打开卡片引用' });
  await dialog.getByRole('textbox', { name: '卡片引用' }).fill(
    'forkwise:card/' + state.project.id + '/' + state.cards[0]!.id);
  await dialog.getByRole('button', { name: '打开', exact: true }).click();
  const board = page.getByRole('complementary', { name: '写字板' });
  await expect(board).toBeVisible();
  await expect(board.getByRole('heading', { name: '正式定位卡', exact: true })).toBeVisible();
  await expect(toolbar).toBeHidden();
  await board.getByRole('button', { name: '返回画布', exact: true }).click();
  await expect(toolbar).toBeVisible();
  await page.getByRole('button', { name: '返回写字板', exact: true }).click();
  await expect(board).toBeVisible();
  expect((await workspace.state()).project.revision).toBe(state.project.revision);
});

test('本机授权成功但项目列表暂时失败时仍可打开无项目对话', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/mapping/projects', route =>
    route.fulfill({ status: 503, json: { message: '项目列表暂时无法读取' } }));
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
  await page.reload();
  await expect(page.locator('.save-state')).toContainText('保存未完成');
  const list = page.waitForRequest(request => new URL(request.url()).pathname === '/api/agent-chat/conversations');
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  await expect(chat.getByRole('button', { name: '新建对话', exact: true })).toBeEnabled();
  await expect(chat.getByText('无项目', { exact: true })).toBeVisible();
  expect(new URL((await list).url()).searchParams.has('projectId')).toBe(false);
});

test('无权写全局偏好的项目会话仍能打开和收起聊天', async ({ page, workspace }) => {
  const writes: string[] = [];
  await page.route('**/api/workspace/chat-layout', route => {
    if (route.request().method() !== 'GET') writes.push(route.request().method());
    return route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } });
  });
  await page.reload();
  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  await toggle.click();
  await expect(chat).toBeVisible();
  await toggle.click();
  await expect(chat).toBeHidden();
  expect(writes).toEqual([]);
});

test('拖动时 Escape 保留原宽度，窄窗导出仍可操作', async ({ page, workspace }) => {
  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  await toggle.click();
  const handle = page.getByRole('separator', { name: '调整聊天宽度' });
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const width = (await chat.boundingBox())!.width;
  const box = (await handle.boundingBox())!;
  await toggle.focus();
  await page.mouse.move(box.x + box.width / 2, box.y + 70);
  await page.mouse.down();
  await page.mouse.move(box.x - 80, box.y + 70, { steps: 6 });
  await expect.poll(async () => (await chat.boundingBox())!.width).toBeGreaterThan(width + 60);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(async () => (await chat.boundingBox())!.width).toBe(width);
  await page.setViewportSize({ width: 590, height: 720 });
  await page.getByRole('button', { name: '导出', exact: true }).click();
  const item = page.getByRole('menuitem', { name: '下载可读摘要（Markdown）', exact: true });
  const download = page.waitForEvent('download');
  await item.click();
  expect((await download).suggestedFilename()).toMatch(/\.md$/);
});

test('保存显隐的回执稍晚时，刷新仍能恢复最后主动选择的占满模式', async ({ page, workspace }) => {
  let written!: () => void;
  let release!: () => void;
  const ack = new Promise<void>(resolve => { release = resolve; });
  const committed = new Promise<void>(resolve => { written = resolve; });
  let held = false;
  await page.route('**/api/workspace/chat-layout', async route => {
    if (held || route.request().method() !== 'PUT') return route.continue();
    held = true;
    const result = await route.fetch();
    written();
    await ack;
    await route.fulfill({ response: result }).catch(() => {});
  });
  try {
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    await committed;
    await page.getByRole('button', { name: '占满内容区', exact: true }).click();
    await expect(page.getByRole('main')).toBeHidden();
    await page.reload();
    release();
    await expect.poll(() => page.request.get(workspace.origin + '/api/workspace/chat-layout').then(r => r.json()))
      .toMatchObject({ mode: 'full', visible: true });
    await page.reload();
    await expect(page.getByRole('button', { name: '还原侧栏', exact: true })).toBeVisible();
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

for (const narrowSplit of [false, true]) {
  test('搜索另一张卡会显示并选中原卡片 · ' + (narrowSplit ? '940px 手动并排' : '从写字板返回画布'), async ({ page, workspace }) => {
    await place(page, '源卡', 80, 100);
    await place(page, '目标卡', 450, 110);
    const target = (await workspace.state()).cards.find(card => card.title === '目标卡')!;
    await page.getByRole('button', { name: '源卡', exact: true }).click();
    const node = page.locator('.react-flow__node.selected');
    await node.getByRole('button', { name: '编辑正文', exact: true }).click();
    if (narrowSplit) {
      await page.getByRole('button', { name: '与画布并排', exact: true }).click();
      await page.setViewportSize({ width: 940, height: 800 });
    } else {
      await page.getByRole('button', { name: '返回画布', exact: true }).click();
    }
    await page.getByRole('button', { name: '搜索当前项目卡片', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '搜索当前项目卡片' });
    await dialog.getByRole('searchbox', { name: '关键词' }).fill('目标卡');
    await expect(dialog.getByText('1 张卡片', { exact: true })).toBeVisible();
    if (narrowSplit) await dialog.getByRole('button', { name: '查看预览', exact: true }).click();
    await dialog.getByRole('button', { name: '在画布中打开', exact: true }).click();
    await expect(node).toHaveAttribute('data-id', target.item.id);
    await expect(node.getByRole('button', { name: '目标卡', exact: true })).toBeInViewport();
  });
}

test('首次偏好读取尚未返回时打开聊天，刷新保留此次选择', async ({ page, workspace }) => {
  let observed!: () => void;
  let release!: () => void;
  const reading = new Promise<void>(resolve => { observed = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  let held = false;
  const layoutRoute = '**/api/workspace/chat-layout';
  await page.route(layoutRoute, async route => {
    if (held || route.request().method() !== 'GET') return route.continue();
    held = true;
    observed();
    await gate;
    await route.abort().catch(() => {});
  });
  try {
    await page.reload();
    await reading;
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    await expect(page.getByRole('complementary', { name: 'Codex 对话' })).toBeVisible();
    // Leave the first GET held, while allowing the real navigation-time keepalive PUT to reach the server.
    await page.unroute(layoutRoute);
    await page.reload();
    release();
    await expect.poll(() => page.request.get(workspace.origin + '/api/workspace/chat-layout').then(r => r.json()))
      .toMatchObject({ visible: true });
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

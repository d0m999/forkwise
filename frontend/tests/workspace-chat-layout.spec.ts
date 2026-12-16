import { createTestProject, submitTestProject } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';
import { openExportMenu } from './topbar-fixture';

test('旧宽度按可用空间显示，分隔线和更多菜单只保存主动调整', async ({ page, workspace }) => {
  const preferences = workspace.origin + '/api/workspace/chat-layout';
  const stored = () => page.request.get(preferences).then(response => response.json());
  const seeded = await page.evaluate(async () => (await fetch('/api/workspace/chat-layout', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ visible: true, width: 720 }),
  })).ok);
  expect(seeded).toBe(true);
  await page.setViewportSize({ width: 1360, height: 800 });
  await page.reload();

  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const separator = page.getByRole('separator', { name: '调整聊天宽度' });
  await expect(separator).toHaveAttribute('aria-valuemin', '320');
  await expect(separator).toHaveAttribute('aria-valuemax', '520');
  await expect(separator).toHaveAttribute('aria-valuenow', '520');
  await page.setViewportSize({ width: 810, height: 800 });
  await expect(separator).toHaveAttribute('aria-valuemax', '410');
  await expect(separator).toHaveAttribute('aria-valuenow', '410');
  expect(await stored()).toMatchObject({ width: 720 });

  await separator.press('Home');
  await expect(separator).toHaveAttribute('aria-valuenow', '320');
  await separator.press('ArrowLeft');
  await expect(separator).toHaveAttribute('aria-valuenow', '328');
  await separator.press('Shift+ArrowLeft');
  await expect(separator).toHaveAttribute('aria-valuenow', '360');
  await separator.press('ArrowRight');
  await expect(separator).toHaveAttribute('aria-valuenow', '352');
  await separator.press('End');
  await expect(separator).toHaveAttribute('aria-valuenow', '410');
  await separator.dblclick();
  await expect(separator).toHaveAttribute('aria-valuenow', '360');

  await chat.getByRole('button', { name: '更多对话操作' }).click();
  const menu = chat.getByRole('menu', { name: '更多对话操作' });
  for (const width of [320, 360, 420, 520]) {
    await expect(menu.getByRole('menuitem', { name: `聊天宽度 ${width}px`, exact: true })).toBeVisible();
  }
  await menu.getByRole('menuitem', { name: '聊天宽度 520px', exact: true }).click();
  await expect(separator).toHaveAttribute('aria-valuenow', '410');
  await expect.poll(stored).toMatchObject({ width: 410 });
  await page.setViewportSize({ width: 1360, height: 800 });
  await page.reload();
  await expect(separator).toHaveAttribute('aria-valuenow', '410');
});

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

test('800/960 双断点保留主工作区，覆盖态从 760px 收缩到 320px 矮窗', async ({ page, workspace }) => {
  await place(page, '并排验收卡');
  await place(page, '并排场景来源', 430, 130);
  const { project: { id: projectId }, cards } = await workspace.state();
  const source = cards.find(card => card.title === '并排场景来源')!;
  const row = { id: 'coverage-layout', projectId, threadId: null, model: null };
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { workspaceDirectory: '/synthetic', conversations: [row] } });
    if (path.endsWith('/' + row.id)) return route.fulfill({ json: { ...row, busy: false, messages: [
      { id: 'reply', role: 'assistant', text: ('长回答在消息流内逐段阅读。\n\n').repeat(45), sources: [{
        cardId: source.id, title: source.title, reference: `forkwise:card/${projectId}/${source.id}`, version: source.versionId, part: 'title',
      }] },
    ] } });
    return route.continue();
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  const log = panel.getByRole('log');
  const reply = log.getByRole('article', { name: 'AI 回答', exact: true });
  const close = panel.getByRole('button', { name: '关闭对话面板' });
  const composer = panel.getByRole('textbox', { name: '消息', exact: true });
  const separator = page.getByRole('separator', { name: '调整聊天宽度' });
  const main = page.getByRole('main');

  await button('Codex 对话').click();
  await button('占满内容区').click();
  await expect(main).toBeHidden();
  await expect(reply).toBeAttached();
  await expect.poll(async () => (await reply.boundingBox())?.width).toBe(760);
  await expect.poll(async () => {
    const replyBox = (await reply.boundingBox())!;
    return Math.round(replyBox.x + replyBox.width / 2);
  }).toBe(680);
  await button('还原侧栏').click();

  await page.setViewportSize({ width: 800, height: 470 });
  await expect(separator).toHaveAttribute('aria-valuemax', '400');
  await page.setViewportSize({ width: 799, height: 470 });
  await expect(panel).toBeHidden();
  await button('切换到聊天').click();
  await page.setViewportSize({ width: 320, height: 370 });
  await expect(panel).toBeVisible();
  await expect(close).toBeInViewport();
  await expect(composer).toBeInViewport();
  await expect.poll(async () => (await reply.boundingBox())?.width).toBe(296);
  const wheel = (await log.boundingBox())!;
  await page.mouse.move(wheel.x + 50, wheel.y + wheel.height / 2);
  const offset = await log.evaluate(element => element.scrollTop);
  await page.mouse.wheel(0, -180);
  await expect.poll(() => log.evaluate(element => element.scrollTop)).toBeLessThan(offset);
  await expect(close).toBeInViewport();
  await expect(composer).toBeInViewport();
  expect(await panel.evaluate(element => [element.scrollTop, element.scrollWidth - element.clientWidth])).toEqual([0, 0]);

  await button('切换到主工作区').click();
  await page.setViewportSize({ width: 1360, height: 800 });
  await button('并排验收卡').click();
  await main.locator('.react-flow__node.selected').getByRole('button', { name: '编辑正文', exact: true }).click();
  await button('与画布并排').click();
  const board = page.getByRole('complementary', { name: '写字板' });
  await page.setViewportSize({ width: 960, height: 700 });
  await expect(separator).toHaveAttribute('aria-valuemax', '320');
  await expect(main).toBeVisible();
  await expect(board).toBeVisible();
  await page.setViewportSize({ width: 959, height: 700 });
  await expect(separator).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(board).toBeVisible();
  await page.setViewportSize({ width: 799, height: 700 });
  await button('切换到聊天').click();
  const locate = reply.getByRole('button', { name: '定位并排场景来源', exact: true });
  await locate.click();
  await expect(panel).toBeHidden();
  await expect(main.getByRole('button', { name: '并排场景来源', exact: true })).toBeInViewport();
  await button('返回回答').click();
  await expect(locate).toBeFocused();
  await expect(separator).toHaveCount(0);
  await page.setViewportSize({ width: 1360, height: 800 });
  await expect(main).toBeVisible();
  await expect(board.getByRole('heading', { name: '并排验收卡', exact: true })).toBeVisible();

  await page.setViewportSize({ width: 900, height: 700 });
  await locate.click();
  await expect(panel).toBeVisible();
  await main.locator('.react-flow__node.selected').getByRole('button', { name: '编辑正文', exact: true }).click();
  await expect(board.getByRole('heading', { name: '并排场景来源', exact: true })).toBeVisible();
  await expect(main).toBeHidden();
});

test('320px 头部保留直接动作，主动关闭、重开恢复消息焦点和选区', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const row = { id: 'narrow-writing', projectId, threadId: null, model: null };
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { workspaceDirectory: '/合成目录', conversations: [row] } });
    if (path.endsWith('/' + row.id)) return route.fulfill({ json: { ...row, busy: false, messages: [] } });
    throw new Error(`意外的读取路径 ${path}`);
  });
  await page.setViewportSize({ width: 320, height: 600 });
  await expect(page.locator('.workspace')).toHaveAttribute('data-narrow-layout', 'true');
  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  await toggle.press('Enter');
  const more = chat.getByRole('button', { name: '更多对话操作', exact: true });
  const close = chat.getByRole('button', { name: '关闭对话面板', exact: true });
  await expect(close).toBeInViewport();
  await expect(more).toBeInViewport();
  await expect(chat.getByRole('button', { name: '新建对话', exact: true })).toBeInViewport();
  await expect(chat.getByRole('button', { name: '占满内容区', exact: true })).toHaveCount(0);
  await more.press('Enter');
  await expect(chat.getByRole('menuitemcheckbox', { name: '占满内容区', checked: false })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(more).toBeFocused();
  await more.press('Enter');
  await expect(chat.getByRole('menuitemcheckbox', { name: '还原侧栏', checked: true })).toBeFocused();
  await page.keyboard.press('Enter');

  const draft = chat.getByRole('textbox', { name: '消息' });
  await draft.fill('ABCDEF');
  await draft.press('End');
  await draft.press('ArrowLeft');
  await draft.press('Shift+ArrowLeft');
  const selection = () => draft.evaluate(() => window.getSelection()?.toString());
  await expect.poll(selection).toBe('E');
  await close.press('Enter');
  await expect(chat).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.press('Enter');
  await expect(draft).toBeFocused();
  await expect(draft).toHaveText('ABCDEF');
  await expect.poll(selection).toBe('E');

  await page.setViewportSize({ width: 1360, height: 900 });
  const full = chat.getByRole('button', { name: '占满内容区', exact: true });
  await expect(full).toHaveAttribute('aria-pressed', 'false');
  const divider = page.getByRole('separator', { name: '调整聊天宽度' });
  await divider.press('Home');
  await expect(chat).toHaveCSS('width', '320px');
  await expect(full).toHaveCount(0);
  await more.press('Enter');
  await expect(chat.getByRole('menuitemcheckbox', { name: '占满内容区', checked: false })).toBeFocused();
  await page.keyboard.press('Enter');
  const restore = chat.getByRole('button', { name: '还原侧栏', exact: true });
  await expect(restore).toHaveAttribute('aria-pressed', 'true');
  await expect(restore).toBeFocused();
});

test('320px 触屏的头部操作各有可点击空间', async ({ browser, workspace }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 320, height: 600 } });
  try {
    const page = await context.newPage();
    await workspace.open(page);
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
    const entry = page.getByRole('button', { name: 'Codex 对话', exact: true });
    await entry.tap();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const create = chat.getByRole('button', { name: '新建对话' });
    const more = chat.getByRole('button', { name: '更多对话操作', exact: true });
    const close = chat.getByRole('button', { name: '关闭对话面板' });
    for (const button of [create, more, close]) {
      await expect(button).toHaveCSS('width', '40px');
      await expect(button).toHaveCSS('height', '44px');
      await expect(button).toBeInViewport();
    }
    await create.tap();
    await expect(chat.getByRole('textbox', { name: '消息' })).toBeVisible();
    await more.tap();
    await expect(chat.getByRole('menuitemcheckbox', { name: '占满内容区' })).toBeVisible();
    await close.tap();
    await expect(chat).toBeHidden();
    await expect(entry).toBeFocused();
  } finally {
    await context.close();
  }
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
  await expect(draft).toHaveText('聊天草稿');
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
  await expect(draft).toHaveText('聊天草稿');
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
  for (const name of ['撤销', '重做']) await expect(page.locator(`.canvas-history-tools button[aria-label="${name}"]`)).toBeDisabled();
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

test('项目列表不可读时，重试工作台保存不影响无项目回合的读取和中断', async ({ page, workspace }) => {
  const summary = { id: 'unscoped-conversation', threadId: 'unscoped-thread', model: 'gpt-6-luna' };
  const turnId = 'unscoped-turn';
  const reply = { id: 'unscoped-reply', role: 'assistant', text: '仍在生成的合成回答' };
  const updatedReply = { ...reply, text: '工作台重试保存期间继续生成的合成回答' };
  let busy = false;
  let interrupted = false;
  let replayPending = false;
  const replay = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const projectCommands: string[] = [];

  await page.route(url => url.pathname === '/api/mapping/projects', route =>
    route.fulfill({ status: 503, json: { message: '项目列表暂时无法读取' } }));
  await page.route(url => url.pathname === '/api/mapping/execute', async route => {
    const command = route.request().postDataJSON();
    expect(command.type).toBe('project.create');
    projectCommands.push(command.commandId);
    if (projectCommands.length > 1) {
      replayPending = true;
      replay.resolve();
      await release.promise;
      replayPending = false;
    }
    return route.fulfill({ status: 503, json: { message: '合成项目保存暂时不可用' } });
  });
  await page.route('**/api/agent-chat/**', route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    expect(url.searchParams.has('projectId')).toBe(false);
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [summary] } });
    if (path.endsWith('/turns')) {
      expect(route.request().postDataJSON()).toEqual({ text: '开始合成回合' });
      busy = true;
    } else if (path.endsWith('/interrupt')) {
      expect(route.request().postDataJSON()).toEqual({ turnId });
      expect(path).toContain('/' + summary.id + '/');
      busy = false;
      interrupted = true;
    } else expect(path.endsWith('/' + summary.id)).toBe(true);
    return route.fulfill({ json: { ...summary, busy,
      ...(busy && { activeTurnId: turnId }),
      ...(busy || interrupted ? { nativeTurn: { id: turnId, status: busy ? 'inProgress' : 'interrupted' } } : {}),
      messages: busy ? [{ ...(replayPending ? updatedReply : reply), preview: true }] : interrupted ? [updatedReply,
        { id: 'turn-status-' + turnId, role: 'turn-status', turnStatus: 'interrupted', text: '' }] : [],
    } });
  });

  await page.reload();
  await expect(page.locator('.save-state')).toContainText('保存未完成');
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const log = chat.getByRole('log', { name: '对话消息' });
  const stop = chat.getByRole('button', { name: '中断本轮', exact: true });
  await chat.getByRole('textbox', { name: '消息', exact: true }).fill('开始合成回合');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  await expect(log).toContainText(reply.text);
  await expect(stop).toBeEnabled();

  try {
    await submitTestProject(page, '合成延迟研究');
    const dialog = page.getByRole('dialog', { name: '创建项目' });
    await expect(dialog.getByRole('alert')).toHaveText('合成项目保存暂时不可用');
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await page.getByRole('button', { name: '重试保存', exact: true }).click();
    await replay.promise;
    await expect(page.locator('.save-state')).toContainText('正在保存');
    expect(projectCommands).toEqual([projectCommands[0], projectCommands[0]]);
    await expect(log).toContainText(updatedReply.text);
    await expect(stop).toBeEnabled();
    await stop.click();
    await expect(log).toContainText('本轮已中断');
    await expect(page.locator('.save-state')).toContainText('正在保存');
    expect(interrupted).toBe(true);
  } finally {
    release.resolve();
  }
  await expect(page.locator('.save-state')).toContainText('保存未完成');
  await expect(log).toContainText('本轮已中断');
});

test('无权写全局偏好时仍可临时调宽并收起，刷新恢复默认宽度', async ({ page, workspace }) => {
  const writes: string[] = [];
  await page.route('**/api/workspace/chat-layout', route => {
    if (route.request().method() !== 'GET') writes.push(route.request().method());
    return route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } });
  });
  await page.reload();
  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const handle = page.getByRole('separator', { name: '调整聊天宽度' });
  await toggle.click();
  await expect(chat).toBeVisible();
  await handle.press('End');
  await expect(handle).toHaveAttribute('aria-valuenow', '520');
  await toggle.click();
  await expect(chat).toBeHidden();
  await page.reload();
  await toggle.click();
  await expect(handle).toHaveAttribute('aria-valuenow', '360');
  expect(writes).toEqual([]);
});

test('拖动时 Escape 保留原宽度，窄窗导出仍可操作', async ({ page, workspace }) => {
  const widthWrites: number[] = [];
  await page.route('**/api/workspace/chat-layout', route => {
    if (route.request().method() === 'PUT') {
      const { width } = route.request().postDataJSON();
      if (width !== undefined) widthWrites.push(width);
    }
    return route.continue();
  });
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

  await page.mouse.move(box.x + box.width / 2, box.y + 70);
  await page.mouse.down();
  await page.mouse.move(box.x - 50, box.y + 70, { steps: 4 });
  await expect.poll(async () => (await chat.boundingBox())!.width).toBeGreaterThan(width + 40);
  await page.setViewportSize({ width: 590, height: 720 });
  await expect(handle).toHaveCount(0);
  await page.mouse.up();
  await openExportMenu(page);
  const item = page.getByRole('menuitem', { name: '下载可读摘要（Markdown）', exact: true });
  const download = page.waitForEvent('download');
  await item.click();
  expect((await download).suggestedFilename()).toMatch(/\.md$/);
  await page.setViewportSize({ width: 1360, height: 900 });
  await expect(handle).toHaveAttribute('aria-valuenow', String(width));
  expect(widthWrites).toEqual([]);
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

test('偏好迟到时保留刚调的宽度，刷新读回新值', async ({ page, workspace }) => {
  const reading = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let hold = true;
  await page.route('**/api/workspace/chat-layout', async route => {
    if (!hold || route.request().method() !== 'GET') return route.continue();
    hold = false;
    reading.resolve();
    await release.promise;
    return route.fulfill({ json: { visible: false, mode: 'sidebar', width: 720 } });
  });
  try {
    await page.reload();
    await reading.promise;
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const handle = page.getByRole('separator', { name: '调整聊天宽度' });
    await handle.press('Shift+ArrowLeft');
    await expect(handle).toHaveAttribute('aria-valuenow', '392');
    const written = page.waitForResponse(response => response.url().endsWith('/api/workspace/chat-layout') &&
      response.request().method() === 'PUT' && response.ok());
    release.resolve();
    expect((await written).request().postDataJSON()).toEqual({ visible: true, width: 392 });
    await expect(handle).toHaveAttribute('aria-valuenow', '392');
    await page.reload();
    await expect(handle).toHaveAttribute('aria-valuenow', '392');
  } finally {
    release.resolve();
  }
});

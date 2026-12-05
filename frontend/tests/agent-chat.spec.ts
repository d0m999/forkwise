import { chatMenuAction, chooseConversation, chooseConversationScope, conversationSwitcher, openConversationList } from './agent-chat-header-fixture';
import { createTestProject } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';

const threadId = 'bba243c1-12ba-4ed1-98c5-856d14629c3e';
const resumeCommand = `codex --no-daemon resume -C '/tmp/agent-chat-fixture' --model gpt-6-luna '${threadId}'`;
const verifiedCommand = `'/tmp/agent-chat-fixture/forkwise-codex-resume' '${threadId}'`;

test('无项目右栏复用 Codex 登录，保留失败草稿并按原生身份刷新终端续聊', async ({ page, context, workspace }) => {
  const first = { id: 'chat-1', threadId: null as string | null, model: null as string | null };
  const second = { id: 'chat-2', threadId: null, model: null };
  const conversations: (typeof first)[] = [];
  const messages = [{ id: 'user-1', role: 'user', text: '合成问题一' }];
  const requests: string[] = [];
  const modelUnavailableMessage = '当前 Codex 账户没有列出 gpt-6-luna。';
  let loggedIn = false;
  let modelAvailable = true;
  let popupOpened = false;
  let turnRequests = 0;
  let clockOffset = 0;
  let busy = true;
  const firstDetail = () => ({ ...first, busy, messages, resumeCommand: busy ? undefined : resumeCommand });

  page.on('popup', () => { popupOpened = true; });
  await page.route('**/api/mapping/projects', route => route.fulfill({ json: [] }));
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname.slice('/api/agent-chat'.length);
    const method = route.request().method();
    requests.push(`${method} ${path}`);
    if (path === '/status' && method === 'GET') return route.fulfill({ json: {
      loggedIn, modelAvailable: loggedIn && modelAvailable, message: loggedIn && !modelAvailable ? modelUnavailableMessage : undefined,
    } });
    if (path === '/conversations' && method === 'POST') {
      const created = conversations.length === 0 ? first : second;
      expect(conversations).not.toContain(created);
      expect(route.request().postDataJSON()).toEqual({});
      conversations.unshift(created);
      return route.fulfill({ status: 201, json: created });
    }
    if (path === '/conversations') return route.fulfill({ json: { conversations } });
    if (path === '/conversations/chat-1/turns' && method === 'POST') {
      expect(route.request().postDataJSON()).toEqual({ text: '合成问题一' });
      turnRequests += 1;
      if (turnRequests === 1) return route.fulfill({ status: 503, json: { message: '发送暂时失败' } });
      first.threadId = threadId;
      first.model = 'gpt-6-luna';
      return route.fulfill({ status: 202, json: firstDetail() });
    }
    if (path === '/conversations/chat-1/terminal' && method === 'POST') {
      expect(route.request().postDataJSON()).toEqual({});
      return route.fulfill({ json: { command: verifiedCommand, expiresAt: Date.now() + clockOffset + 180_000 } });
    }
    if (path === '/conversations/chat-1') return route.fulfill({ json: first.threadId ? firstDetail() : { ...first, busy: false, messages: [] } });
    if (path === '/conversations/chat-2') return route.fulfill({ json: { ...second, busy: false, messages: [] } });
    throw new Error(`意外的对话请求 ${path}`);
  });

  await page.clock.install();
  await page.reload();
  await expect(page.locator('.save-state')).toContainText('已保存到本机');
  await expect(page.getByRole('tab')).toHaveCount(0);
  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(chat).toHaveCount(0);
  expect(requests).toEqual([]);
  await toggle.press('Enter');
  await expect(chat.getByText('无项目', { exact: true })).toBeVisible();
  await expect(chat.getByRole('status')).toHaveText('请在终端运行 codex login，登录后点击刷新。');
  await expect(await chatMenuAction(chat, '刷新')).toBeVisible();
  await expect(chat.getByRole('button', { name: '发送', exact: true })).toHaveCount(0);
  expect(requests).toEqual(['GET /status']);
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  const send = chat.getByRole('button', { name: '发送', exact: true });
  const refresh = () => chatMenuAction(chat, '刷新');
  const create = chat.getByRole('button', { name: '新建对话', exact: true });
  const conversationsList = conversationSwitcher(chat);
  const transcript = chat.getByRole('log', { name: '对话消息' });
  loggedIn = true;
  await (await refresh()).click();
  await expect(transcript).toHaveText('新建一段对话开始聊天。');
  await create.click();
  await expect(conversationsList).toHaveAttribute('data-conversation-id', first.id);
  await draft.fill('合成问题一');
  await send.click();
  await expect(chat.getByRole('alert')).toHaveText('发送暂时失败');
  await expect(draft).toHaveText('合成问题一');
  await toggle.click();
  await expect(chat).toHaveCount(0);
  await toggle.click();
  await expect(draft).toHaveText('合成问题一');
  await send.click();
  await expect(chat.getByRole('status')).toHaveText('Codex 正在处理当前回合…');
  await expect(send).toBeDisabled();
  await expect(chat.getByText(threadId, { exact: true })).toBeVisible();
  await expect(chat.getByText('gpt-6-luna', { exact: true })).toBeVisible();
  await expect(chat.getByText('终端续聊', { exact: true })).toHaveCount(0);
  busy = false;
  messages.push({ id: 'assistant-1', role: 'assistant', text: '合成回答一' });
  await expect(transcript.getByText('合成回答一', { exact: true })).toBeVisible();
  await expect(draft).toHaveText('');

  messages.push({ id: 'terminal-user', role: 'user', text: '终端追问' }, { id: 'terminal-answer', role: 'assistant', text: '终端回答' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(transcript.getByText('终端追问', { exact: true })).toBeVisible();
  await expect(transcript.getByText('终端回答', { exact: true })).toBeVisible();
  messages.push({ id: 'terminal-latest', role: 'assistant', text: '手动刷新结果' });
  await (await refresh()).click();
  await expect(transcript.getByText('手动刷新结果', { exact: true })).toBeVisible();
  await expect(chat.getByText(threadId, { exact: true })).toBeVisible();
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: workspace.origin });
  const terminal = chat.getByText('终端续聊', { exact: true });
  const generate = chat.getByRole('button', { name: '生成可核验命令', exact: true });
  const copy = chat.getByRole('button', { name: '复制终端命令', exact: true });
  await terminal.click();
  expect(requests).not.toContain('POST /conversations/chat-1/terminal');
  await expect(chat.getByText(resumeCommand, { exact: true })).toBeHidden();
  await generate.click();
  await expect(chat.getByText(verifiedCommand, { exact: true })).toBeVisible();
  await copy.click();
  await expect(chat.getByRole('status')).toHaveText('已复制终端命令。');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(verifiedCommand);
  await expect(chat.getByText('命令只能连接一次。', { exact: false })).toBeVisible();
  await chat.getByText('独立终端续聊', { exact: true }).click();
  await expect(chat.getByText('见岔仅回读独立终端新增的历史。', { exact: true })).toBeVisible();
  await expect(chat.getByText(resumeCommand, { exact: true })).toBeVisible();
  messages.push({ id: 'after-issue', role: 'assistant', text: '生成命令后仍可刷新历史' });
  await (await refresh()).click();
  await expect(transcript.getByText('生成命令后仍可刷新历史', { exact: true })).toBeVisible();
  await expect(chat.getByText(verifiedCommand, { exact: true })).toBeVisible();
  clockOffset = 181_000;
  await page.clock.fastForward(clockOffset);
  await expect(chat.getByRole('status')).toHaveText('未连接的终端命令已过期，请重新生成。已连接的终端可继续使用。');
  await expect(chat.getByText(verifiedCommand, { exact: true })).toBeHidden();
  await expect(copy).toHaveCount(0);
  await generate.click();
  await expect(copy).toBeEnabled();

  await create.click();
  await expect(conversationsList).toHaveAttribute('data-conversation-id', second.id);
  await expect(copy).toHaveCount(0);
  await chooseConversation(chat, first.id);
  await terminal.click();
  await expect(generate).toBeVisible();
  await expect(copy).toHaveCount(0);
  expect(requests.filter(request => request.endsWith('/terminal'))).toHaveLength(2);

  modelAvailable = false;
  await (await refresh()).click();
  await expect(chat.getByRole('alert')).toHaveText(modelUnavailableMessage);
  await expect(transcript.getByText('手动刷新结果', { exact: true })).toBeVisible();
  await expect(chat.getByText('终端续聊', { exact: true })).toHaveCount(0);
  await chooseConversation(chat, second.id);
  await expect(conversationsList).toHaveAttribute('data-conversation-id', second.id);
  await expect(draft).toBeVisible();
  await expect(draft).toHaveText('');
  await expect(transcript.locator('article')).toHaveCount(0);
  await expect(chat.getByText(threadId, { exact: true })).toHaveCount(0);
  await draft.fill('保留给模型恢复后的问题');
  await expect(draft).toHaveText('保留给模型恢复后的问题');
  await expect(send).toBeDisabled();
  expect(requests).not.toContain('POST /conversations/chat-2/turns');
  expect(requests).not.toContain('POST /authorization');
  expect(popupOpened).toBe(false);
});

test('打开右栏保留画布和写字板的操作区域', async ({ page, workspace }) => {
  const message = '请先在终端运行 codex login，完成登录后回来刷新。';
  await page.route(url => url.pathname === '/api/agent-chat/status', route => route.fulfill({ json: { loggedIn: false, modelAvailable: false, message } }));
  await place(page, '并排时保留卡片', 280, 200);
  await page.getByRole('button', { name: '编辑正文', exact: true }).click();
  const board = page.getByRole('complementary', { name: '写字板' });
  const canvas = page.getByRole('main');
  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  await expect(canvas).toBeHidden();
  await page.getByRole('button', { name: '与画布并排', exact: true }).click();
  await toggle.click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  await expect(chat).toBeVisible();
  await expect(chat.getByRole('status')).toHaveText(message);
  await expect(canvas).toBeVisible();
  await expect(board.getByRole('textbox', { name: '卡片正文' })).toBeVisible();
  await expect.poll(async () => {
    const [canvasRect, boardRect, chatRect] = await Promise.all([canvas.boundingBox(), board.boundingBox(), chat.boundingBox()]);
    if (!canvasRect || !boardRect || !chatRect) return false;
    return canvasRect.x + canvasRect.width <= boardRect.x && boardRect.x + boardRect.width <= chatRect.x;
  }).toBe(true);
  const editor = board.getByRole('textbox', { name: '卡片正文' });
  await editor.fill('这段正文在右栏打开时仍可保存。');
  await expect.poll(async () => JSON.stringify((await workspace.state()).cards[0]?.body.blocks)).toContain('这段正文在右栏打开时仍可保存。');
  await canvas.getByRole('button', { name: '并排时保留卡片', exact: true }).click();
  await expect(board.getByRole('heading', { name: '并排时保留卡片', exact: true })).toBeVisible();
  await toggle.click();
  await expect(board).toBeVisible();
  await expect(editor).toHaveText('这段正文在右栏打开时仍可保存。');
});

test('按项目隔离对话列表，真实工作目录在未放行时拦截第一问', async ({ page, workspace }) => {
  // Only the login display is synthetic. Project binding, chat storage and refusal use the real service.
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  const original = (await workspace.state()).project.id;
  const originalTab = page.locator('[role="tab"]').filter({ hasText: '未命名研究' }).first();
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const create = chat.getByRole('button', { name: '新建对话' });
  const list = conversationSwitcher(chat);
  await create.click();
  const message = chat.getByRole('textbox', { name: '消息' });
  await expect(message).toBeVisible();
  const first = await list.getAttribute('data-conversation-id') ?? '';
  const input = '只计算七加四';
  await message.fill(input);
  const refused = page.waitForResponse(res =>
    new URL(res.url()).pathname.endsWith('/' + first + '/turns'));
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const response = await refused;
  expect(response.status()).toBe(403);
  expect((await response.json()).code).toBe('CODEX_PROJECT_CONTEXT_BLOCKED');
  await expect(message).toHaveText(input);
  await expect(chat.getByRole('log').locator('article')).toHaveCount(0);
  await create.click();
  await expect((await openConversationList(chat)).getByRole('option')).toHaveCount(2);
  expect(await list.getAttribute('data-conversation-id')).not.toBe(first);
  await createTestProject(page, '独立研究');
  await expect(page.getByRole('tab', { selected: true })).toContainText('独立研究');
  await expect((await openConversationList(chat)).getByRole('option')).toHaveCount(0);
  const other = new URL(page.url()).searchParams.get('project');
  expect(other).toBeTruthy();
  expect(other).not.toBe(original);
  expect((await page.request.get(workspace.origin + '/api/agent-chat/conversations/' + first + '?projectId=' + other)).status()).toBe(404);
  await originalTab.click();
  await expect(originalTab).toHaveAttribute('aria-selected', 'true');
  await expect((await openConversationList(chat)).getByRole('option')).toHaveCount(2);
  await chooseConversation(chat, first);
  await expect(chat.getByRole('log').locator('article')).toHaveCount(0);
  await expect(message).toHaveText(input);
  await chooseConversationScope(chat, { label: '无项目' });
  await expect(list).toBeFocused();
  await expect((await openConversationList(chat)).getByRole('option')).toHaveCount(0);
  await chooseConversationScope(chat, { value: 'current' });
  await chooseConversation(chat, first);
  await expect(message).toHaveText(input);
});

test('项目首次读取暂不可用时，保留聊天面板并等目标范围恢复', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  const loading = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const chatScopes: (string | null)[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/agent-chat/')) chatScopes.push(url.searchParams.get('projectId'));
  });
  let firstRead = true;
  await page.route(url => url.pathname === '/api/mapping/projects/' + project.id + '/map', async route => {
    if (!firstRead) return route.continue();
    firstRead = false;
    loading.resolve();
    await release.promise;
    await route.fulfill({ status: 503, json: { code: 'UNAVAILABLE', message: '合成项目暂时无法读取' } });
  });
  try {
    await page.reload();
    await loading.promise;
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    await expect(conversationSwitcher(chat)).toBeDisabled();
    await expect(chat.getByRole('button', { name: '新建对话' })).toBeDisabled();
    await expect(chat.getByRole('button', { name: '关闭对话面板' })).toBeEnabled();
    release.resolve();
    await expect(chat.getByText('暂时无法读取项目，请在工作区重新打开项目。', { exact: true })).toBeVisible();
    await expect(conversationSwitcher(chat)).toBeDisabled();
    await expect(chat.getByRole('button', { name: '新建对话' })).toBeDisabled();
    expect(chatScopes).toEqual([]);
    await page.getByRole('tab', { name: project.name, exact: true }).click();
    await openConversationList(chat);
    await expect(chat.getByRole('combobox', { name: '对话范围' })).toHaveValue('current');
    await expect(conversationSwitcher(chat)).toHaveAccessibleDescription(new RegExp(project.name));
    await expect.poll(() => chatScopes).toContain(project.id);
    expect(chatScopes).not.toContain(null);
  } finally {
    release.resolve();
  }
});

test('从头部用键盘浏览长对话列表，只在确认选项时切换', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  const rows = Array.from({ length: 14 }, (_, index) => ({
    id: `会话-${String(index).padStart(2, '0')}`, threadId: null, model: null, projectId: project.id,
  }));
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: rows, workspaceDirectory: '/合成目录' } });
    if (path.endsWith('/' + encodeURIComponent(rows[1]!.id) + '/context'))
      return route.fulfill({ json: { pinnedCards: [], pinnedPdfs: [], pinnedObjects: [] } });
    const row = rows.find(item => item.id === decodeURIComponent(path.split('/').at(-1)!));
    if (!row) throw new Error(`意外的读取路径 ${path}`);
    if (row === rows[1]) return route.fulfill({ status: 503, json: { message: '合成对话暂时不可读' } });
    return route.fulfill({ json: { ...row, busy: false, messages: [] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const trigger = conversationSwitcher(chat);
  const list = chat.getByRole('listbox', { name: '对话列表' });
  const options = list.getByRole('option');
  await expect(trigger).toHaveAccessibleDescription(new RegExp(`对话 会话-00.*${project.name}`));
  await expect(chat.getByText('/合成目录', { exact: true })).toHaveCount(0);
  await expect(chat.locator('header')).toHaveCSS('height', '56px');
  await trigger.press('Enter');
  await expect(options.first()).toBeFocused();
  await page.keyboard.press('End');
  await expect(options.last()).toBeFocused();
  await expect(options.last()).toHaveAccessibleName(new RegExp(`对话 会话-13.*${project.name}`));
  await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(trigger).toHaveAttribute('data-conversation-id', rows[0]!.id);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(list).toHaveCount(0);
  await trigger.press('Enter');
  const log = chat.getByRole('log');
  const logHeight = (await log.boundingBox())!.height;
  await log.click({ position: { x: 8, y: logHeight - 8 } });
  await expect(list).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.press('Enter');
  const send = chat.getByRole('button', { name: '发送', exact: true });
  await expect(send).toBeDisabled();
  const sendBounds = (await send.boundingBox())!;
  await page.mouse.click(sendBounds.x + sendBounds.width / 2, sendBounds.y + sendBounds.height / 2);
  await expect(list).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.press('Enter');
  const draft = chat.getByRole('textbox', { name: '消息' });
  await draft.click();
  await expect(list).toHaveCount(0);
  await expect(draft).toBeFocused();
  await trigger.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(options.nth(1)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(trigger).toHaveAttribute('data-conversation-id', rows[1]!.id);
  await expect(trigger).toBeFocused();
  await expect(list).toHaveCount(0);
  await expect(chat.getByRole('alert')).toHaveText('合成对话暂时不可读');
  await trigger.press('Enter');
  await expect(options.nth(1)).toContainText('读取失败');
});

test('从更多移除时确认项目和会话，取消无写入并归还焦点', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  const removals: { id: string; project: string | null }[] = [];
  await page.route('**/api/agent-chat/status?*', route => route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  await page.route('**/api/agent-chat/conversations/*/remove?*', route => {
    const url = new URL(route.request().url());
    removals.push({ id: url.pathname.split('/').at(-2)!, project: url.searchParams.get('projectId') });
    return route.continue();
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const more = chat.getByRole('button', { name: '更多对话操作', exact: true });
  const dialog = page.getByRole('dialog', { name: '从见岔列表移除对话' });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  await expect(chat.getByRole('textbox', { name: '消息' })).toBeFocused();
  const id = (await conversationSwitcher(chat).getAttribute('data-conversation-id'))!;
  await more.press('Enter');
  await expect(chat.getByRole('menuitem', { name: '刷新' })).toBeFocused();
  await page.keyboard.press('End');
  await expect(chat.getByRole('menuitem', { name: '从见岔列表移除' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toContainText(`对话 ${id.slice(-8)}」（${project.name}）`);
  await expect(dialog.getByText('原始会话文件和画布卡片会保留。')).toBeVisible();
  await expect(dialog.getByRole('button', { name: '保留会话' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(more).toBeFocused();
  expect(removals).toEqual([]);
  await (await chatMenuAction(chat, '从见岔列表移除')).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(more).toBeFocused();
  expect(removals).toEqual([]);
  await expect(conversationSwitcher(chat)).toHaveAttribute('data-conversation-id', id);

  await (await chatMenuAction(chat, '从见岔列表移除')).click();
  await dialog.getByRole('button', { name: '从见岔列表移除' }).click();
  await expect(chat.getByRole('log')).toHaveText('新建一段对话开始聊天。');
  expect(removals).toEqual([{ id, project: project.id }]);
});

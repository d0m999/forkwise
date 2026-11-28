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
  await expect(chat.getByRole('button', { name: '刷新', exact: true })).toBeVisible();
  await expect(chat.getByRole('button', { name: '发送', exact: true })).toHaveCount(0);
  expect(requests).toEqual(['GET /status']);
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  const send = chat.getByRole('button', { name: '发送', exact: true });
  const refresh = chat.getByRole('button', { name: '刷新', exact: true });
  const create = chat.getByRole('button', { name: '新建对话', exact: true });
  const conversationsList = chat.getByRole('combobox', { name: '对话列表' });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  loggedIn = true;
  await refresh.click();
  await expect(transcript).toHaveText('新建一段对话开始聊天。');
  await create.click();
  await expect(conversationsList).toHaveValue(first.id);
  await draft.fill('合成问题一');
  await send.click();
  await expect(chat.getByRole('alert')).toHaveText('发送暂时失败');
  await expect(draft).toHaveValue('合成问题一');
  await toggle.click();
  await expect(chat).toHaveCount(0);
  await toggle.click();
  await expect(draft).toHaveValue('合成问题一');
  await send.click();
  await expect(chat.getByRole('status')).toHaveText('Codex 正在处理当前回合…');
  await expect(send).toBeDisabled();
  await expect(chat.getByText(threadId, { exact: true })).toBeVisible();
  await expect(chat.getByText('gpt-6-luna', { exact: true })).toBeVisible();
  await expect(chat.getByText('终端续聊', { exact: true })).toHaveCount(0);
  busy = false;
  messages.push({ id: 'assistant-1', role: 'assistant', text: '合成回答一' });
  await expect(transcript.getByText('合成回答一', { exact: true })).toBeVisible();
  await expect(draft).toHaveValue('');

  messages.push({ id: 'terminal-user', role: 'user', text: '终端追问' }, { id: 'terminal-answer', role: 'assistant', text: '终端回答' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(transcript.getByText('终端追问', { exact: true })).toBeVisible();
  await expect(transcript.getByText('终端回答', { exact: true })).toBeVisible();
  messages.push({ id: 'terminal-latest', role: 'assistant', text: '手动刷新结果' });
  await refresh.click();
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
  await refresh.click();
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
  await expect(conversationsList).toHaveValue(second.id);
  await expect(copy).toHaveCount(0);
  await conversationsList.selectOption(first.id);
  await terminal.click();
  await expect(generate).toBeVisible();
  await expect(copy).toHaveCount(0);
  expect(requests.filter(request => request.endsWith('/terminal'))).toHaveLength(2);

  modelAvailable = false;
  await refresh.click();
  await expect(chat.getByRole('alert')).toHaveText(modelUnavailableMessage);
  await expect(transcript.getByText('手动刷新结果', { exact: true })).toBeVisible();
  await expect(chat.getByText('终端续聊', { exact: true })).toHaveCount(0);
  await conversationsList.selectOption(second.id);
  await expect(conversationsList).toHaveValue(second.id);
  await expect(draft).toBeVisible();
  await expect(draft).toHaveValue('');
  await expect(transcript.locator('article')).toHaveCount(0);
  await expect(chat.getByText(threadId, { exact: true })).toHaveCount(0);
  await draft.fill('保留给模型恢复后的问题');
  await expect(draft).toHaveValue('保留给模型恢复后的问题');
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
  const list = chat.getByRole('combobox', { name: '对话列表' });
  await create.click();
  const message = chat.getByRole('textbox', { name: '消息' });
  await expect(message).toBeVisible();
  const first = await list.inputValue();
  const input = '只计算七加四';
  await message.fill(input);
  const refused = page.waitForResponse(res =>
    new URL(res.url()).pathname.endsWith('/' + first + '/turns'));
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const response = await refused;
  expect(response.status()).toBe(403);
  expect((await response.json()).code).toBe('CODEX_PROJECT_CONTEXT_BLOCKED');
  await expect(message).toHaveValue(input);
  await expect(chat.getByRole('log').locator('article')).toHaveCount(0);
  await create.click();
  await expect(list.locator('option')).toHaveCount(2);
  expect(await list.inputValue()).not.toBe(first);
  await createTestProject(page, '独立研究');
  await expect(page.getByRole('tab', { selected: true })).toContainText('独立研究');
  await expect(list).toHaveCount(0);
  const other = new URL(page.url()).searchParams.get('project');
  expect(other).toBeTruthy();
  expect(other).not.toBe(original);
  expect((await page.request.get(workspace.origin + '/api/agent-chat/conversations/' + first + '?projectId=' + other)).status()).toBe(404);
  await originalTab.click();
  await expect(list.locator('option')).toHaveCount(2);
  await list.selectOption(first);
  await expect(chat.getByRole('log').locator('article')).toHaveCount(0);
  await expect(message).toHaveValue(input);
  const scope = chat.getByRole('combobox', { name: '对话范围' });
  await scope.selectOption({ label: '无项目' });
  await expect(list).toHaveCount(0);
  await scope.selectOption({ value: 'current' });
  await list.selectOption(first);
  await expect(message).toHaveValue(input);
});

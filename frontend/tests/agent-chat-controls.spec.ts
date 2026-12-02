import { expect, test } from './writing-board-fixture';

const terra = 'gpt-6.1-terra';
const luna = 'gpt-6-luna';

test('无法核验批准范围且原生只允许批准或取消时，仍可从审批卡取消本轮', async ({ page, workspace }) => {
  const id = 'feb52482-5b9b-4ce6-9866-aebbb7997043';
  const turnId = 'cancel-turn';
  const token = '8296184e-f250-4814-83ea-223154889efa';
  const summary = { id, threadId: id, model: luna };
  const scope = { id: 'approval', threadId: id, turnId, itemId: 'command', requestId: 0, type: 'command',
    description: '等待核验的合成操作' };
  const approval = { ...scope, state: 'pending', token, approvalAvailable: false, decisions: ['accept', 'cancel'] };
  let cancelled = false;
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [summary], workspaceDirectory: '/synthetic' } });
    if (route.request().method() === 'POST') {
      expect(path).toBe('/api/agent-chat/conversations/' + id + '/requests/' + token);
      expect(route.request().postDataJSON()).toEqual({ decision: 'cancel' });
      cancelled = true;
    }
    const message = { id: 'approval-' + scope.id, role: 'approval', text: '',
      approval: cancelled ? { ...scope, state: 'confirmed', decision: 'cancel' } : approval };
    return route.fulfill({ json: { ...summary, busy: !cancelled, messages: cancelled
      ? [message, { id: 'end', role: 'turn-status', turnStatus: 'interrupted', text: '' }]
      : [message], ...(!cancelled && { activeTurnId: turnId, pendingApproval: true, request: approval }) } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const card = chat.getByRole('region', { name: '原生工具审批' });
  await expect(card.getByRole('button', { name: '批准', exact: true })).toBeDisabled();
  await expect(card.getByRole('button', { name: '拒绝', exact: true })).toHaveCount(0);
  await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toHaveCount(0);
  await card.getByRole('button', { name: '取消本轮', exact: true }).click({ timeout: 4_000 });
  await expect(card.getByText('已取消', { exact: true })).toBeVisible();
  await expect(chat.getByText('本轮已中断', { exact: true })).toBeVisible();
});

for (const scenario of [
  { name: '接单回合已完成但历史待核', id: 'accepted-turn', status: 'completed', restored: false,
    error: '此轮已完成。原生历史中有见岔无法核实来源的记录，暂无法续发。可在此查看结果。' },
  { name: '接单回合实际失败', id: 'accepted-turn', status: 'failed', draftFailureTurnId: 'accepted-turn', restored: true, error: '此回合未完成。' },
  { name: '其他回合失败', id: 'different-turn', status: 'failed', draftFailureTurnId: 'different-turn', restored: false, error: '其他回合未完成。' },
  { name: '接单回合的原生终态证据互相矛盾', id: 'accepted-turn', status: 'interrupted', restored: false,
    error: '原生历史尚未确认本轮结果，请重新读取会话。' },
  { name: '接单回合被异模拒绝且原生已完成', id: 'previous-turn', status: 'completed', rejectedTurnId: 'accepted-turn', restored: true,
    error: '见岔只允许 gpt-6-luna，已隐藏本轮内容。Codex 已完成本轮。' },
  { name: '接单回合被异模拒绝且原生记录缺失', rejectedTurnId: 'accepted-turn', restored: true,
    error: '见岔只允许 gpt-6-luna，已隐藏本轮内容。原生回合结果未确认。' },
  { name: '历史异模拒绝属于其他回合', rejectedTurnId: 'different-turn', restored: false,
    error: '见岔只允许 gpt-6-luna，已隐藏本轮内容。原生回合结果未确认。' },
  { name: '接单回合结果未知', restored: false, error: 'Codex 连接已结束。请读取原生会话确认回合结果。' },
]) {
  test(`${scenario.name}时，按本次已接单回合的终态或模型拒绝判断是否恢复原题`, async ({ page, workspace }) => {
    const id = '4a2b029d-80a8-4dcb-b7ea-7708affff9ab';
    const summary = { id, threadId: id, model: luna };
    const original = '实际已接单的原题';
    let dispatched = false;
    let terminal = false;
    await page.route('**/api/agent-chat/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [summary], workspaceDirectory: '/synthetic' } });
      if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
      if (path.endsWith('/turns')) dispatched = true;
      const busy = dispatched && !terminal;
      return route.fulfill({ status: path.endsWith('/turns') ? 202 : 200,
        json: { ...summary, busy, messages: [],
          ...(busy ? { activeTurnId: 'accepted-turn', nativeTurn: { id: 'accepted-turn', status: 'inProgress' } } : {}),
          ...(terminal ? { ...(scenario.id && { nativeTurn: { id: scenario.id, status: scenario.status } }),
            rejectedTurnId: scenario.rejectedTurnId, draftFailureTurnId: scenario.draftFailureTurnId, error: scenario.error } : {}),
        } });
    });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const editor = chat.getByRole('textbox', { name: '消息', exact: true });
    await editor.fill(original);
    await chat.getByRole('button', { name: '发送', exact: true }).click();
    await expect(editor).toHaveText('');
    terminal = true;
    await expect(chat.getByRole('alert').filter({hasText:scenario.error})).toBeVisible();
    await expect(editor).toHaveText(scenario.restored ? original : '', { timeout: 4_000 });
  });
}

test('当前回合的模型选择、审批、输入和中断由所属对话处理', async ({ page, workspace }) => {
  const thread = '5bd11865-a772-47ae-81ec-c431c38ceaab';
  const id = 'a4d5571d-3948-4631-84ab-ed303e82d158';
  const token = 'b61c10a3-b265-4c2e-8a47-e0b883ae4c0b';
  const inputToken = 'b9844a2d-1c93-441d-bbc2-739887fb4f39';
  const turnId = 'turn-2';
  const summary = { id, threadId: thread, model: luna };
  const idle = { ...summary, busy: false, messages: [] };
  const busy = { ...idle, model: terra, busy: true, activeTurnId: turnId };
  const approval = { id: 'command-approval', threadId: thread, turnId, itemId: 'tool-item', requestId: 0, type: 'command',
    token, state: 'pending', description: 'touch synthetic-marker', reason: '生成一个合成标记', approvalAvailable: true, decisions: ['decline'] };
  const questionMessage = { id: 'question', role: 'user', text: '给合成标记选一种颜色' };
  const approvalMessage = { id: 'approval-command-approval', role: 'approval', approval, text: '' };
  const rejectedMessage = { ...approvalMessage, approval: { ...approval, state: 'confirmed', decision: 'decline', token: undefined } };
  const question = { id: 'color', header: '颜色', question: '选择合成标记的颜色', isOther: false, isSecret: false,
    options: [{ label: '青色', description: '为标记使用青色' }, { label: '金色', description: '为标记使用金色' }] };
  const posts: { path: string; body: unknown }[] = [];
  let detail: typeof idle & { request?: unknown; activeTurnId?: string; error?: string } = idle;
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/agent-chat'.length);
    if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: [luna, terra] } });
    if (path === '/conversations') return route.fulfill({ json: { conversations: url.searchParams.has('projectId') ? [summary] : [], workspaceDirectory: '/synthetic' } });
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      posts.push({ path, body });
      if (path.endsWith('/turns')) detail = posts.length === 1
        ? { ...busy, messages: [questionMessage, approvalMessage], request: approval }
        : { ...idle, messages: [{ id: 'later', role: 'user', text: '下一条合成草稿' }] };
      else if (path.endsWith('/requests/' + token)) detail = { ...busy, messages: [questionMessage, rejectedMessage], request: { type: 'input', token: inputToken, questions: [question] } };
      else if (path.endsWith('/requests/' + inputToken)) detail = { ...busy, messages: [questionMessage, rejectedMessage] };
      else if (path.endsWith('/interrupt')) detail = { ...idle, model: terra, error: '此回合已中断。', messages: [questionMessage, rejectedMessage,
        { id: 'turn-status-' + turnId, role: 'turn-status', turnStatus: 'interrupted', text: '' }] };
      else throw new Error('意外的聊天写入 ' + path);
    }
    return route.fulfill({ json: detail });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const choice = chat.getByRole('combobox', { name: '本轮模型', exact: true });
  await expect(choice.locator('option')).toHaveCount(2);
  await choice.selectOption(terra);
  await chat.getByRole('checkbox', { name: '计划模式', exact: true }).check();
  await chat.getByRole('textbox', { name: '消息', exact: true }).fill('给合成标记选一种颜色');
  const scope = chat.getByRole('combobox', { name: '对话范围' });
  await scope.selectOption('none');
  await expect(chat.getByText('新建一段对话开始聊天。')).toBeVisible();
  await scope.selectOption('current');
  await expect(chat.getByRole('textbox', { name: '消息', exact: true })).toHaveText('给合成标记选一种颜色');
  await expect(choice).toHaveValue(terra);
  await expect(chat.getByRole('checkbox', { name: '计划模式', exact: true })).toBeChecked();
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const log = chat.getByRole('log', { name: '对话消息' });
  const card = log.getByRole('region', { name: '原生工具审批' });
  await expect(card.getByText('命令待批准')).toBeVisible();
  await expect(card.getByText('touch synthetic-marker')).toBeVisible();
  await expect(card.getByText('生成一个合成标记')).toBeVisible();
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  await expect(editor).toHaveText('');
  await editor.fill('下一条合成草稿');
  await editor.press('Control+Enter');
  await editor.press('Meta+Enter');
  await expect(chat.getByText('先处理待批准请求', { exact: true })).toBeVisible();
  await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeDisabled();
  await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toHaveCount(0);
  expect(posts).toHaveLength(1);
  await expect(chat.getByRole('button', { name: '批准', exact: true })).toHaveCount(0);
  await chat.getByRole('button', { name: '拒绝', exact: true }).click();
  await expect(log.locator('[data-message-id="approval-command-approval"]')).toContainText('已拒绝');
  await chat.getByRole('combobox', { name: question.question, exact: true }).selectOption({ label: '青色' });
  await chat.getByRole('button', { name: '提交回答', exact: true }).click();
  await chat.getByRole('button', { name: '中断本轮', exact: true }).click();
  await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toBeHidden();
  await expect(log.locator('[data-message-id="turn-status-' + turnId + '"]')).toContainText('本轮已中断');
  await expect(editor).toHaveText('下一条合成草稿');
  expect(posts).toHaveLength(4);
  await editor.press('Control+Enter');
  await expect(log.getByText('下一条合成草稿', { exact: true })).toBeVisible();
  await expect(chat.getByText(thread, { exact: true })).toBeVisible();
  const base = '/conversations/' + id;
  expect(posts).toEqual([
    { path: base + '/turns', body: { text: '给合成标记选一种颜色', model: terra, plan: true } },
    { path: base + '/requests/' + token, body: { decision: 'decline' } },
    { path: base + '/requests/' + inputToken, body: { answers: { color: '青色' } } },
    { path: base + '/interrupt', body: { turnId } },
    { path: base + '/turns', body: { text: '下一条合成草稿', model: terra, plan: true } },
  ]);
});

for (const { width, height } of [{ width: 390, height: 500 }, { width: 700, height: 360 }]) {
  test(`窄窗与矮屏可读审批范围，阅读旧消息时回执更新不拉回底部（${width}×${height}）`, async ({ page, workspace }) => {
    const id = '2341cdbd-51e7-436d-8bae-cc6097cff18d';
    const turnId = 'waiting-turn';
    const token = '6a32b3aa-9248-4c5b-b60a-30e4006549e5';
    const summary = { id, threadId: id, model: luna };
    const approval = { id: 'file-approval', threadId: id, turnId, itemId: 'patch', requestId: 0, token, state: 'pending',
      type: 'file', description: 'isolated/marker.txt\n+ 合成标记', reason: '只在隔离目录创建一个标记', approvalAvailable: true, decisions: ['accept', 'decline', 'cancel'] };
    const older = Array.from({ length: 12 }, (_, index) => ({ id: 'older-' + index, role: 'assistant', text: '旧消息第 ' + index + ' 条' }));
    const decision = { ...approval, state: 'confirmed', decision: 'accept', token: undefined };
    const message = { id: 'approval-file-approval', role: 'approval', text: '', approval };
    let accepted = false;
    let streamed = false;
    await page.setViewportSize({ width, height });
    await page.route('**/api/agent-chat/**', async route => {
      const path = new URL(route.request().url()).pathname.slice('/api/agent-chat'.length);
      if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: [luna] } });
      if (path === '/conversations') return route.fulfill({ json: { conversations: [summary], workspaceDirectory: '/synthetic' } });
      if (route.request().method() === 'POST') {
        expect(path).toBe('/conversations/' + id + '/requests/' + token);
        expect(route.request().postDataJSON()).toEqual({ decision: 'accept' });
        accepted = true;
      }
      const messages = accepted ? [...older, { ...message, approval: decision },
        { id: 'tool-result', role: 'tool', text: '工具执行完成' }] : [...older, message,
        ...(streamed ? [{ id: 'new-preview', role: 'assistant', text: '轮询更新的新消息' }] : [])];
      return route.fulfill({ json: { ...summary, messages, busy: !accepted,
        ...(!accepted && { activeTurnId: turnId, pendingApproval: true, request: approval }) } });
    });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Codex 对话' });
    const transcript = panel.getByRole('log', { name: '对话消息' });
    const card = transcript.getByRole('region', { name: '原生工具审批' });
    await card.getByText('文件更改待批准').scrollIntoViewIfNeeded();
    await expect(card.getByText('文件更改待批准')).toBeInViewport();
    await card.getByText('isolated/marker.txt', { exact: false }).scrollIntoViewIfNeeded();
    await expect(card.getByText('isolated/marker.txt', { exact: false })).toBeInViewport();
    await card.getByText('只在隔离目录创建一个标记').scrollIntoViewIfNeeded();
    await expect(card.getByText('只在隔离目录创建一个标记')).toBeInViewport();
    await expect(card.getByRole('button')).toHaveCount(2);
    await expect(panel.getByRole('button', { name: '中断本轮', exact: true })).toHaveCount(0);
    const allow = card.getByRole('button', { name: '批准', exact: true });
    await allow.click({ trial: true });
    await transcript.getByText('旧消息第 0 条').scrollIntoViewIfNeeded();
    const initialScroll = await transcript.evaluate(element => element.scrollTop);
    streamed = true;
    await expect(transcript.getByText('轮询更新的新消息')).toBeAttached();
    expect(await transcript.evaluate(element => element.scrollTop)).toBe(initialScroll);
    await allow.click();
    await expect(card.getByText('已批准', { exact: true })).toBeVisible();
    await expect(transcript.getByText('工具执行完成', { exact: true })).toBeVisible();
  });
}

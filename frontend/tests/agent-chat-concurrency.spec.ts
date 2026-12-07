import { chatMenuAction, chooseConversation, chooseConversationScope, conversationOption, conversationSwitcher, openConversationList } from './agent-chat-header-fixture';
import { expect, test } from './writing-board-fixture';
import type { Request } from '@playwright/test';
import type { ApprovalCard } from '../../backend/src/agent-chat/turn-controls';

test('并发回答、待批准标记和未发草稿始终属于各自的对话', async ({ page, workspace }) => {
  const financials = 'b1b962ed-eb44-4135-bc28-575818c72bd8';
  const valuation = '2bfc1d58-a8c5-4d79-93b2-18dd07279de3';
  const token = '0754495c-447a-445f-9eca-911377ee5ca4';
  const model = 'gpt-6-luna';
  const request: Extract<ApprovalCard, { state: 'pending' }> = { type: 'command', token, id: 'finance-approval', threadId: financials, turnId: 'finance-turn',
    itemId: 'finance-tool', requestId: 0, state: 'pending', description: '合成测试请求', decisions: ['decline'], approvalAvailable: false };
  type Detail = {
    id: string; threadId: string; model: string; busy: boolean;
    messages: { id: string; role: 'assistant' | 'approval'; text: string; approval?: ApprovalCard }[];
    request?: typeof request; activeTurnId?: string;
  };
  const details = new Map<string, Detail>([financials, valuation].map(id =>
    [id, { id, threadId: id, model, busy: false, messages: [] }]));
  const a = details.get(financials)!;
  const b = details.get(valuation)!;
  const decisions: string[] = [];
  let overlap = false;
  let financeUnavailable = false;
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/agent-chat'.length);
    const projectId = url.searchParams.get('projectId');
    if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: [model] } });
    if (path === '/conversations') return route.fulfill({ json: {
      workspaceDirectory: '/synthetic',
      conversations: [a, b].map(({ id, threadId, request }) => ({ projectId, id, threadId, model, ...(request ? { pendingApproval: true } : {}) })),
    } });
    const [, , id, action, requestToken] = path.split('/');
    const detail = details.get(id ?? '');
    if (!detail) throw new Error('意外的对话 ' + path);
    if (detail === a && !action && financeUnavailable)
      return route.fulfill({ status: 503, json: { message: '财报对话暂时不可读' } });
    if (action === 'turns') {
      detail.busy = true;
      detail.messages = [{ id: detail.id + '-answer', role: 'assistant', text: detail === a ? '财报片段甲' : '估值片段乙' }];
      overlap ||= a.busy && b.busy;
    } else if (action === 'requests') {
      expect(id).toBe(financials);
      expect(requestToken).toBe(token);
      decisions.push(route.request().postDataJSON().decision);
      delete detail.request;
      delete detail.activeTurnId;
      detail.busy = false;
      detail.messages[0]!.text = '财报最终全文';
      const { token: _used, decisions: _decisions, approvalAvailable: _available, ...identity } = request;
      detail.messages[1]!.approval = { ...identity, state: 'confirmed', decision: 'decline' };
    }
    return route.fulfill({ json: { ...detail, projectId } });
  });

  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const list = conversationSwitcher(chat);
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  const approvalResult = chat.getByRole('region', { name: '审批结果状态' });
  const expectNativeThread = async (threadId: string) => {
    await (await chatMenuAction(chat, '诊断信息')).click();
    const diagnostics = chat.getByRole('dialog', { name: '诊断信息', exact: true });
    await expect(diagnostics.getByText(threadId, { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(diagnostics).toBeHidden();
    await expect(chat.getByRole('button', { name: '更多对话操作', exact: true })).toBeFocused();
  };
  await expectNativeThread(financials);
  await editor.pressSequentially('finance-report');
  await expect(editor).toHaveText('finance-report');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  await expect(transcript).toContainText('财报片段甲');
  await expect(await chatMenuAction(chat, '从见岔列表移除')).toBeDisabled();
  await page.keyboard.press('Escape');
  await chooseConversation(chat, valuation);
  await expectNativeThread(valuation);
  const runningRows = await openConversationList(chat);
  const financeRow = conversationOption(runningRows, financials);
  await expect(financeRow).toContainText('生成中');
  financeUnavailable = true;
  await expect(financeRow).toContainText('读取失败');
  financeUnavailable = false;
  await expect(financeRow).toContainText('生成中');
  await expect(list).toHaveAttribute('data-conversation-id', valuation);
  await page.keyboard.press('Escape');
  await editor.fill('valuation');
  await expect(editor).toHaveText('valuation');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  await expect(transcript).toContainText('估值片段乙');
  expect(overlap).toBe(true);
  a.messages[0]!.text += '继续增长';
  await chooseConversation(chat, financials);
  await expect(transcript).toContainText('财报片段甲继续增长');
  await expect(transcript).not.toContainText('估值');

  b.busy = false;
  b.messages[0]!.text = '估值最终全文';
  await chooseConversation(chat, valuation);
  await expect(transcript).toContainText('估值最终全文');
  await editor.fill('ABCDEF');
  await editor.press('End');
  await editor.press('ArrowLeft');
  await editor.press('ArrowLeft');
  await editor.press('Shift+ArrowLeft');
  await editor.press('Shift+ArrowLeft');
  const readSelection = () => editor.evaluate(element => {
    const selected = window.getSelection();
    return selected && element.contains(selected.anchorNode) && element.contains(selected.focusNode)
      ? [selected.anchorOffset, selected.focusOffset, selected.toString()] : null;
  });
  await expect.poll(readSelection).toEqual([4, 2, 'CD']);
  a.request = request;
  a.activeTurnId = request.turnId;
  a.messages.push({ id: 'approval-' + request.id, role: 'approval', text: '', approval: request });
  await expect(list).toHaveAccessibleDescription(/后台有 1 项待批准/);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('ABCDEF');
  await expect.poll(readSelection).toEqual([4, 2, 'CD']);
  await expect(chat.getByRole('button', { name: '拒绝', exact: true })).toHaveCount(0);
  const rows = await openConversationList(chat);
  const waitingOption = rows.getByRole('button', { name: /待批准/ }).and(rows.locator('[data-conversation-id]'));
  await expect(waitingOption).toHaveCount(1);
  await expect(waitingOption).toHaveAttribute('data-conversation-id', financials);
  await expect(waitingOption).toContainText('待批准 1');
  await expect(chat.getByRole('region', { name: '待批准请求状态' })).toHaveText('对话 18c72bd8 · 待批准');
  await expect(transcript).toBeHidden();
  await waitingOption.focus();
  await waitingOption.press('Enter');
  await expect(transcript).toHaveAttribute('aria-live', 'off');
  const card = transcript.getByRole('region', { name: '原生工具审批' });
  await expect(card.getByRole('heading', { name: '当前无法批准' })).toBeFocused();
  await expect(list).not.toHaveAccessibleDescription(/后台有.*待批准/);
  await page.keyboard.press('Tab');
  await expect(card.getByLabel('请求范围')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(card.getByRole('button', { name: '拒绝', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(transcript).toContainText('财报最终全文');
  await expect(approvalResult).toHaveText('工具请求已拒绝');
  await expect(list).not.toHaveAccessibleDescription(/后台有.*待批准/);
  await expect(chat.getByRole('region', { name: '待批准请求状态' })).toBeEmpty();
  expect(decisions).toEqual(['decline']);
  const returnToDraft = card.getByRole('button', { name: '返回原草稿', exact: true });
  await expect(editor).toBeFocused();
  await expect(card.getByLabel('请求范围')).toHaveText(request.description);
  await returnToDraft.press('Enter');
  await expect(transcript).toContainText('估值最终全文');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('ABCDEF');
  await expect.poll(readSelection).toEqual([4, 2, 'CD']);
  await expect(approvalResult).toBeEmpty();
  await openConversationList(chat);
  await expect(rows.getByRole('button', { name: /待批准/ }).and(rows.locator('[data-conversation-id]'))).toHaveCount(0);
});

test('后台入口按当前卡片识别多个请求，播报一次，旧入口不会跳到替换请求', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const model = 'gpt-6-luna';
  const conversation = (id: string) => ({ id, projectId, threadId: 'thread-' + id, model });
  const draft = conversation('draft-00000001');
  const finance = conversation('finance-00000002');
  const valuation = conversation('valuation-00000003');
  const submitting = conversation('submitting-00000004');
  type Pending = Extract<ApprovalCard, { state: 'pending' }>;
  const request = (summary: typeof finance, id: string, description: string): Pending => ({
    id, token: 'token-' + id, threadId: summary.threadId, turnId: 'active-turn', itemId: 'item-' + id,
    requestId: 0, type: 'command', state: 'pending', description, approvalAvailable: true, decisions: ['accept', 'decline'],
  });
  const message = (approval: ApprovalCard) => ({ id: 'approval-' + approval.id, role: 'approval', text: '', approval });
  const first = request(finance, 'first', '读取合成财报');
  const second = request(finance, 'second', '生成合成标记');
  const expiring = request(finance, 'expiring', '即将结束的操作');
  const later = { ...request(finance, 'later', '另一回合的操作'), turnId: 'another-turn' };
  const other = request(valuation, 'other', '读取独立估值');
  const waitingForReceipt: ApprovalCard = { ...request(submitting, 'sent', '合成提交中'), state: 'submitting' };
  const input = { type: 'input', token: 'input-ask', questions: [] };
  let showRequests = false;
  let characters = 10;
  let financeCards = [message(first), message(second)];
  let financeTurn = 'active-turn';
  let replaceOnRead = false;
  const decidedTokens: string[] = [];
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/agent-chat'.length);
    if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path === '/conversations') return route.fulfill({ json: { workspaceDirectory: '/synthetic',
      conversations: [draft, finance, valuation, submitting].map(row => ({ ...row, pendingApproval: showRequests && row !== draft })),
    } });
    const [, , id, action, token] = path.split('/');
    if (action === 'requests') {
      expect(id).toBe(finance.id);
      const target = [first, second].find(row => row.token === token);
      expect(target).toBeDefined();
      expect(route.request().postDataJSON()).toEqual({ decision: 'accept' });
      decidedTokens.push(token!);
      const { id: approvalId, itemId, threadId, turnId, requestId, type } = target!;
      financeCards = financeCards.map(row => row.approval.id === approvalId
        ? message({ id: approvalId, itemId, threadId, turnId, requestId, type, state: 'confirmed', decision: 'accept' }) : row);
    }
    if (id === draft.id) return route.fulfill({ json: { ...draft, busy: true, receivedCharacters: characters,
      nativeTurn: { id: 'draft-turn', status: 'inProgress' },
      messages: [{ id: 'stream-draft', role: 'assistant', preview: true, text: '合成流式正文'.repeat(characters) }] } });
    if (id === finance.id) {
      if (replaceOnRead) {
        financeTurn = later.turnId;
        financeCards = [message(later)];
      }
      return route.fulfill({ json: { ...finance, busy: true, activeTurnId: financeTurn, pendingApproval: true, request: input, messages: financeCards } });
    }
    if (id === valuation.id) return route.fulfill({ json: { ...valuation, busy: true, activeTurnId: other.turnId, messages: [message(other)] } });
    if (id === submitting.id) return route.fulfill({ json: { ...submitting, busy: true, activeTurnId: 'active-turn', messages: [message(waitingForReceipt)] } });
    throw new Error('意外的读取路径 ' + path);
  });

  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const log = chat.getByRole('log');
  const picker = conversationSwitcher(chat);
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const notices = chat.getByRole('region', { name: '待批准请求状态' });
  await editor.fill('ABCDEF');
  for (let step = 0; step < 4; step++) await editor.press('ArrowLeft');
  await editor.press('Shift+ArrowRight');
  await editor.press('Shift+ArrowRight');
  const readSelection = () => editor.evaluate(element => {
    const selected = window.getSelection();
    return selected && element.contains(selected.anchorNode) && element.contains(selected.focusNode)
      ? [selected.anchorOffset, selected.focusOffset, selected.toString()] : null;
  });
  await expect.poll(readSelection).toEqual([2, 4, 'CD']);
  await notices.evaluate(node => {
    const record = new MutationObserver(records => {
      node.setAttribute('data-test-announced', String(Number(node.getAttribute('data-test-announced') ?? 0) +
        records.flatMap(record => Array.from(record.addedNodes)).length));
    });
    record.observe(node, { childList: true });
  });
  showRequests = true;
  await expect(picker).toHaveAccessibleDescription(/后台有 3 项待批准/);
  await expect(editor).toBeFocused();
  const rows = await openConversationList(chat);
  const financeOption = conversationOption(rows, finance.id);
  await expect(financeOption).toContainText('待批准 2');
  await expect(rows.getByRole('button', { name: /待批准/ }).and(rows.locator('[data-conversation-id]'))).toHaveCount(3);
  await expect(chat.getByRole('button', { name: '查看待批准请求', exact: true })).toHaveCount(0);
  await expect(notices).toHaveAttribute('aria-live', 'polite');
  await expect(notices).toHaveAttribute('data-test-announced', '3');
  await picker.press('Escape');
  characters = 20;
  await expect(chat.getByText('正在生成 · 已收到 20 个字符')).toBeVisible();
  characters = 30;
  await expect(chat.getByText('正在生成 · 已收到 30 个字符')).toBeVisible();
  await expect(chat.getByRole('status').filter({ hasText: '正在生成' })).toHaveCount(0);
  await expect(log).toHaveAttribute('aria-live', 'off');
  await expect(notices).toHaveAttribute('data-test-announced', '3');

  await openConversationList(chat);
  await financeOption.press('Enter');
  const card = (description: string) => log.getByRole('region', { name: '原生工具审批' }).filter({ hasText: description });
  const firstCard = card(first.description);
  const secondCard = card(second.description);
  await expect(firstCard.getByRole('heading')).toBeFocused();
  await expect(secondCard.getByRole('heading')).not.toBeFocused();
  await expect(firstCard.getByRole('heading')).toHaveText('命令待批准');
  await expect(secondCard.getByRole('heading')).toHaveText('命令待批准');
  await expect(secondCard.getByRole('button', { name: '批准', exact: true })).toBeDisabled();
  await expect(chat.getByRole('button', { name: '返回原草稿' })).toHaveCount(0);
  await openConversationList(chat);
  await rows.getByRole('button', { name: '查看待批准请求 · 对话 00000002' }).press('Enter');
  await expect(firstCard.getByRole('heading')).toBeFocused();
  await firstCard.getByRole('button', { name: '批准', exact: true }).press('Enter');
  await expect(firstCard.getByText('已批准', { exact: true })).toBeVisible();
  await expect(secondCard.getByRole('heading')).toBeFocused();
  await firstCard.getByRole('button', { name: '返回原草稿' }).press('Enter');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('ABCDEF');
  await expect.poll(readSelection).toEqual([2, 4, 'CD']);

  await openConversationList(chat);
  await expect(financeOption).toContainText('待批准 1');
  await financeOption.press('Enter');
  await expect(secondCard.getByRole('heading')).toBeFocused();
  await expect(firstCard.getByText('已批准', { exact: true })).toBeVisible();
  await secondCard.getByRole('button', { name: '批准', exact: true }).press('Enter');
  await expect(chat.getByRole('region', { name: '审批结果状态' })).toHaveText('工具请求已批准');
  await expect(editor).toBeFocused();
  await secondCard.getByRole('button', { name: '返回原草稿' }).press('Enter');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('ABCDEF');
  await expect.poll(readSelection).toEqual([2, 4, 'CD']);
  expect(decidedTokens).toEqual([first.token, second.token]);
  await expect(picker).toHaveAttribute('data-conversation-id', draft.id);
  await openConversationList(chat);
  await conversationOption(rows, valuation.id).press('Enter');
  await expect(card(other.description).getByRole('heading')).toBeFocused();
  await chooseConversation(chat, draft.id);
  await expect(editor).toHaveText('ABCDEF');

  financeCards = [message(expiring)];
  await openConversationList(chat);
  await expect(financeOption).toContainText('待批准 1');
  await financeOption.focus();
  replaceOnRead = true;
  await page.keyboard.press('Enter');
  await expect(chat.getByText('这项待批准请求已结束或暂时不可读取。')).toBeVisible();
  await expect(picker).toHaveAttribute('data-conversation-id', draft.id);
  await expect(log.getByText(later.description)).toHaveCount(0);
  await expect(notices).toHaveAttribute('data-test-announced', '5');
  await openConversationList(chat);
  await financeOption.press('Enter');
  await expect(card(later.description).getByRole('heading')).toBeFocused();
});

test('后台详情加载或暂时不可读时仍标记待批准，只有读到请求身份才提供入口', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const draft = { id: 'writing', projectId, threadId: null, model: 'gpt-6-luna' };
  const waiting = { ...draft, id: 'waiting', threadId: 'waiting-thread', pendingApproval: true };
  const approval: Extract<ApprovalCard, { state: 'pending' }> = {
    type: 'command', id: 'waiting-request', token: 'waiting-token', threadId: waiting.threadId, turnId: 'waiting-turn',
    requestId: 0, itemId: 'waiting-item', state: 'pending', description: '合成请求范围', approvalAvailable: false, decisions: ['decline'],
  };
  let showWaiting = false;
  let offline = false;
  const loading = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [draft, { ...waiting, pendingApproval: showWaiting }] } });
    if (path.endsWith('/' + draft.id)) return route.fulfill({ json: { ...draft, busy: false, messages: [] } });
    if (path.endsWith('/' + waiting.id)) {
      loading.resolve();
      await release.promise;
      if (offline) return route.fulfill({ status: 503, json: { message: '合成详情暂时不可读' } });
      return route.fulfill({ json: { ...waiting, busy: true, activeTurnId: approval.turnId, request: approval,
        messages: [{ id: 'approval-' + approval.id, role: 'approval', text: '', approval }],
      } });
    }
    throw new Error('意外的读取路径 ' + path);
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const picker = conversationSwitcher(chat);
  const option = conversationOption(chat.getByRole('region', { name: '对话列表' }), waiting.id);
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const live = chat.getByRole('region', { name: '待批准请求状态' });
  await editor.fill('ABCDEF');
  await editor.press('ArrowLeft');
  await editor.press('Shift+ArrowLeft');
  const readSelection = () => editor.evaluate(element => {
    const selection = window.getSelection();
    return document.activeElement === element && selection && [selection.anchorOffset, selection.focusOffset, selection.toString()];
  });
  await expect.poll(readSelection).toEqual([5, 4, 'E']);
  showWaiting = true;
  try {
    await loading.promise;
    await expect(picker).toHaveAccessibleDescription(/后台有待批准请求，详情待核验/);
    await expect(picker).not.toHaveAccessibleDescription(/后台有 \d+ 项待批准/);
    await expect(live).toBeEmpty();
    await expect.poll(readSelection).toEqual([5, 4, 'E']);
    await openConversationList(chat);
    await expect(option.getByText('待批准', { exact: true })).toBeVisible({ timeout: 2500 });
    await picker.press('Escape');
    await editor.focus();
  } finally {
    release.resolve();
  }
  await expect(picker).toHaveAccessibleDescription(/后台有 1 项待批准/);
  await expect(live).toHaveText('对话 waiting · 待批准');
  await openConversationList(chat);
  await expect(option.getByText('待批准 1', { exact: true })).toBeVisible();
  await picker.press('Escape');
  await editor.focus();

  offline = true;
  await expect(picker).toHaveAccessibleDescription(/后台有待批准请求，详情待核验/);
  await expect(live).toBeEmpty();
  await expect.poll(readSelection).toEqual([5, 4, 'E']);
  await openConversationList(chat);
  await expect(option.getByText('待批准', { exact: true })).toBeVisible();
  await picker.press('Escape');
  await editor.focus();
  offline = false;
  await expect(picker).toHaveAccessibleDescription(/后台有 1 项待批准/);
  await expect(live).toBeEmpty();
  await expect.poll(readSelection).toEqual([5, 4, 'E']);
  await openConversationList(chat);
  await expect(option.getByText('待批准 1', { exact: true })).toBeVisible();
  await option.press('Enter');
  await expect(chat.getByRole('heading', { name: '当前无法批准' })).toBeFocused();
});

test('无项目窄栏区分已核验和待核验，登录失效后收回对话动作', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const draft = { id: 'unscoped-draft', threadId: 'unscoped-draft-thread', model: 'gpt-6-luna' };
  const known = { ...draft, id: 'unscoped-known', threadId: 'unscoped-known-thread', pendingApproval: true };
  const unknown = { ...draft, id: 'unscoped-unknown', threadId: 'unscoped-unknown-thread', pendingApproval: true };
  const approval: Extract<ApprovalCard, { state: 'pending' }> = {
    type: 'command', id: 'unscoped-request', token: 'unscoped-token', threadId: known.threadId, turnId: 'unscoped-turn',
    requestId: 0, itemId: 'unscoped-item', state: 'pending', description: '合成审批范围', approvalAvailable: false, decisions: ['decline'],
  };
  let loggedIn = true;
  let removeWrites = 0;
  let signedOutListReads = 0;
  await page.route('**/api/agent-chat/**', route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/remove')) { removeWrites++; return route.fulfill({ json: { removed: true } }); }
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn, modelAvailable: loggedIn, message: loggedIn ? undefined : '合成登录已失效' } });
    if (path.endsWith('/conversations')) {
      const scope = url.searchParams.get('projectId');
      expect([null, projectId]).toContain(scope);
      if (!scope && !loggedIn) signedOutListReads++;
      return route.fulfill({ json: { workspaceDirectory: '/合成目录', conversations: scope ? [] : [draft, known, unknown] } });
    }
    if (path.endsWith('/' + draft.id)) return route.fulfill({ json: { ...draft, busy: false, messages: [] } });
    if (path.endsWith('/' + known.id)) return route.fulfill({ json: { ...known, busy: true, activeTurnId: approval.turnId,
      messages: [{ id: 'pending', role: 'approval', text: '', approval }],
    } });
    if (path.endsWith('/' + unknown.id)) return route.fulfill({ status: 503, json: { message: '合成详情暂时不可读' } });
    throw new Error('意外的读取路径 ' + path);
  });
  await page.setViewportSize({ width: 320, height: 620 });
  await expect(page.locator('.workspace')).toHaveAttribute('data-narrow-layout', 'true');
  const entry = page.getByRole('button', { name: 'Codex 对话', exact: true });
  await entry.click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const trigger = conversationSwitcher(chat);
  const close = chat.getByRole('button', { name: '关闭对话面板' });
  await chooseConversationScope(chat, 'none');
  await expect(trigger.getByText('1 待批准', { exact: true })).toBeVisible();
  await expect(trigger.getByText('待核验', { exact: true })).toBeVisible();
  await expect(trigger).toHaveAccessibleDescription(/后台有 1 项待批准。.*详情待核验/);
  await expect(close).toBeInViewport();
  await expect(await chatMenuAction(chat, '归入当前项目')).toBeEnabled();
  await (await chatMenuAction(chat, '从见岔列表移除')).click();
  const dialog = page.getByRole('dialog', { name: '从见岔列表移除对话' });
  const remove = dialog.getByRole('button', { name: '从见岔列表移除' });
  await expect(remove).toBeEnabled();
  loggedIn = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(remove).toBeDisabled();
  await dialog.getByRole('button', { name: '保留会话' }).press('Enter');
  await expect(dialog).toBeHidden();
  expect(removeWrites).toBe(0);
  await expect(chat.getByText('合成登录已失效')).toBeVisible();
  await expect(trigger.getByText('1 待批准', { exact: true })).toHaveCount(0);
  await expect(trigger.getByText('待核验', { exact: true })).toHaveCount(0);
  await expect(trigger).not.toHaveAccessibleDescription(/待批准/);
  await expect((await openConversationList(chat)).locator('li')).toHaveCount(0);
  await expect(await chatMenuAction(chat, '归入当前项目')).toHaveCount(0);

  await page.clock.install();
  const previousReads = signedOutListReads;
  await close.click();
  await expect(entry).toHaveAttribute('aria-expanded', 'false');
  await page.clock.runFor(1200);
  expect(signedOutListReads).toBe(previousReads);
  await expect(entry).not.toHaveAccessibleDescription(/待批准/);
  await entry.press('Enter');
  await expect(chat.getByText('合成登录已失效')).toBeVisible();
  await expect(trigger).not.toHaveAccessibleDescription(/待批准/);
  loggedIn = true;
  await (await chatMenuAction(chat, '刷新')).press('Enter');
  await expect(trigger).toHaveAccessibleDescription(/后台有 1 项待批准。.*详情待核验/);
  await close.click();
  await expect(entry).toHaveAccessibleDescription(/后台有 1 项待批准。.*详情待核验/);
});

for (const older of ['点击验证', '后台刷新']) {
  test(`同一对话的迟到${older}不能覆盖已读到的下一条审批请求`, async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id;
    const draft = { id: 'writing', projectId, threadId: null, model: 'gpt-6-luna' };
    const waiting = { ...draft, id: 'approval', threadId: 'approval-thread', pendingApproval: true };
    const first: Extract<ApprovalCard, { state: 'pending' }> = {
      type: 'command', id: 'first-request', token: 'first-token', threadId: waiting.threadId, turnId: 'first-turn',
      requestId: 0, itemId: 'first-item', state: 'pending', description: '旧范围', approvalAvailable: false, decisions: ['decline'],
    };
    const second: typeof first = { ...first, id: 'second-request', token: 'second-token', turnId: 'second-turn',
      itemId: 'second-item', description: '新范围' };
    let active = first;
    let holdNext = false;
    const captured = Promise.withResolvers<string>();
    const release = Promise.withResolvers<void>();
    const delivered = Promise.withResolvers<void>();
    await page.route('**/api/agent-chat/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [draft, waiting] } });
      if (path.endsWith('/' + draft.id)) return route.fulfill({ json: { ...draft, busy: false, messages: [] } });
      if (path.endsWith('/' + waiting.id)) {
        const approval = active;
        const held = holdNext;
        if (held) {
          holdNext = false;
          captured.resolve(approval.id);
          await release.promise;
        }
        try {
          await route.fulfill({ json: { ...waiting, busy: true, activeTurnId: approval.turnId, request: approval,
            messages: [{ id: 'approval-' + approval.id, role: 'approval', text: '', approval }],
          } });
        } finally {
          if (held) delivered.resolve();
        }
        return;
      }
      throw new Error('意外的读取路径 ' + path);
    });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const picker = conversationSwitcher(chat);
    const editor = chat.getByRole('textbox', { name: '消息', exact: true });
    const log = chat.getByRole('log');
    const entry = conversationOption(chat.getByRole('region', { name: '对话列表' }), waiting.id);
    const live = chat.getByRole('region', { name: '待批准请求状态' });
    const stale = chat.getByText('这项待批准请求已结束或暂时不可读取。');
    await editor.fill('ABCDEF');
    await editor.press('ArrowLeft');
    await editor.press('Shift+ArrowLeft');
    await expect(live).toHaveText('对话 approval · 待批准');
    await openConversationList(chat);
    await expect(entry).toContainText('待批准 1');
    await live.evaluate(node => {
      const monitor = new MutationObserver(records => {
        if (records.some(record => record.addedNodes.length)) node.setAttribute('data-new-request', 'true');
      });
      monitor.observe(node, { childList: true });
    });
    const activateEntry = async () => {
      await openConversationList(chat);
      await entry.click();
    };
    holdNext = true;
    try {
      if (older === '点击验证') await activateEntry();
      expect(await captured.promise).toBe(first.id);
      active = second;
      if (older === '后台刷新') await activateEntry();
      await expect(editor).toBeHidden();
      await expect(live).toHaveAttribute('data-new-request', 'true');
    } finally {
      const oldResponse = page.waitForResponse(async response =>
        new URL(response.url()).pathname.endsWith('/' + waiting.id) && (await response.json()).activeTurnId === first.turnId);
      release.resolve();
      await delivered.promise;
      await oldResponse;
    }
    await expect(stale).toBeVisible();
    await expect(picker).toHaveAttribute('data-conversation-id', draft.id);
    await picker.press('Escape');
    await editor.focus();
    await expect(editor).toBeFocused();
    const selection = await editor.evaluate(() => {
      const selected = window.getSelection();
      return selected && [selected.anchorOffset, selected.focusOffset, selected.toString()];
    });
    expect(selection).toEqual([5, 4, 'E']);
    await expect(log.getByText(first.description)).toHaveCount(0);
    await expect(log.getByText(second.description)).toHaveCount(0);
    await activateEntry();
    await expect(log.getByText(second.description)).toBeVisible();
    await expect(log.getByRole('heading', { name: '当前无法批准' })).toBeFocused();
  });
}

test('主动直达失去原列表待批状态后，迟到详情不能导航到旧卡', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const draft = { id: 'writing', projectId, threadId: null, model: 'gpt-6-luna' };
  const waiting = { ...draft, id: 'approval', threadId: 'approval-thread' };
  const older: Extract<ApprovalCard, { state: 'pending' }> = {
    type: 'command', id: 'old-request', token: 'old-token', threadId: waiting.threadId, turnId: 'old-turn',
    requestId: 0, itemId: 'old-item', state: 'pending', description: '合成旧审批范围', approvalAvailable: false, decisions: ['decline'],
  };
  const latest = { ...older, id: 'new-request', token: 'new-token', turnId: 'new-turn', itemId: 'new-item', description: '合成新审批范围' };
  let active: typeof older | undefined = older;
  let holdNext = false;
  const oldStarted = Promise.withResolvers<Request>();
  const releaseOld = Promise.withResolvers<void>();
  const oldDelivered = Promise.withResolvers<void>();
  const releaseNew = Promise.withResolvers<void>();
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [draft, { ...waiting, pendingApproval: !!active }] } });
    if (path.endsWith('/' + draft.id)) return route.fulfill({ json: { ...draft, busy: false, messages: [] } });
    expect(path.endsWith('/' + waiting.id)).toBe(true);
    const approval = active;
    const held = holdNext;
    if (held) {
      holdNext = false;
      expect(approval?.id).toBe(older.id);
      oldStarted.resolve(route.request());
      await releaseOld.promise;
    }
    if (approval !== older) await releaseNew.promise;
    try {
      await route.fulfill({ json: { ...waiting, busy: !!approval, activeTurnId: approval?.turnId, request: approval,
        messages: approval ? [{ id: 'approval-' + approval.id, role: 'approval', text: '', approval }] : [],
      } });
    } finally {
      if (held) oldDelivered.resolve();
    }
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const picker = conversationSwitcher(chat);
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const log = chat.getByRole('log');
  const selection = () => editor.evaluate(() => {
    const selected = window.getSelection();
    return selected && [selected.anchorOffset, selected.focusOffset, selected.toString()];
  });
  await editor.fill('ABCDEF');
  await editor.press('End');
  await editor.press('ArrowLeft');
  await editor.press('Shift+ArrowLeft');
  const entry = conversationOption(await openConversationList(chat), waiting.id);
  await expect(entry).toContainText('待批准 1');
  try {
    holdNext = true;
    await entry.press('Enter');
    const oldRequest = await oldStarted.promise;
    await expect(editor).toBeHidden();
    active = undefined;
    await expect(picker).not.toHaveAccessibleDescription(/待批准/);
    await expect(chat.getByText('这项待批准请求已结束或暂时不可读取。', { exact: true })).toBeVisible({ timeout: 3000 });
    active = latest;
    await expect(picker).toHaveAccessibleDescription(/后台有待批准请求，详情待核验/);
    releaseOld.resolve();
    await oldDelivered.promise;
    await (await oldRequest.response())?.finished();
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(picker).toHaveAttribute('data-conversation-id', draft.id, { timeout: 3000 });
    await picker.press('Escape');
    await editor.focus();
    await expect(editor).toBeFocused();
    await expect.poll(selection).toEqual([5, 4, 'E']);
    await expect(log.getByText(older.description)).toHaveCount(0);
    releaseNew.resolve();
    await expect(picker).toHaveAccessibleDescription(/后台有 1 项待批准/);
    await conversationOption(await openConversationList(chat), waiting.id).press('Enter');
    await expect(log.getByText(latest.description)).toBeVisible();
    await expect(log.getByRole('heading', { name: '当前无法批准' })).toBeFocused();
  } finally {
    releaseOld.resolve();
    releaseNew.resolve();
  }
});

for (const newer of ['同一请求', '暂时不可读取']) {
  test(`点击读取迟到时只按较新的后台详情处理${newer}`, async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id;
    const draft = { id: 'writing', projectId, threadId: null, model: 'gpt-6-luna' };
    const waiting = { ...draft, id: 'approval', threadId: 'approval-thread', pendingApproval: true };
    const older: Extract<ApprovalCard, { state: 'pending' }> = {
      type: 'command', id: 'same-request', token: 'first-token', threadId: waiting.threadId, turnId: 'same-turn',
      requestId: 0, itemId: 'tool-item', state: 'pending', description: '查证前的范围', approvalAvailable: false, decisions: ['decline'],
    };
    const latest = { ...older, token: 'verified-token', description: '较新详情核实过的范围' };
    let phase: 'initial' | 'hold-click' | 'background' | 'after-background' = 'initial';
    const captured = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const allowLater = Promise.withResolvers<void>();
    await page.route('**/api/agent-chat/**', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [draft, waiting] } });
      if (path.endsWith('/' + draft.id)) return route.fulfill({ json: { ...draft, busy: false, messages: [] } });
      if (!path.endsWith('/' + waiting.id)) throw new Error('意外的读取路径 ' + path);
      const reading = phase;
      if (reading === 'hold-click') {
        phase = 'background';
        captured.resolve();
        await release.promise;
      } else if (reading === 'background') {
        phase = 'after-background';
      } else if (reading === 'after-background') {
        await allowLater.promise;
      }
      if (reading === 'background' && newer === '暂时不可读取')
        return route.fulfill({ status: 503, json: { message: '后台详情暂时未知' } });
      const approval = reading === 'initial' || reading === 'hold-click' ? older : latest;
      return route.fulfill({ json: { ...waiting, busy: true, activeTurnId: approval.turnId, request: approval,
        messages: [{ id: 'approval-' + approval.id, role: 'approval', text: '', approval }],
      } }).catch(error => { if (reading !== 'after-background') throw error; });
    });

    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const list = conversationSwitcher(chat);
    const editor = chat.getByRole('textbox', { name: '消息', exact: true });
    const log = chat.getByRole('log');
    const entry = conversationOption(chat.getByRole('region', { name: '对话列表' }), waiting.id);
    const stale = chat.getByText('这项待批准请求已结束或暂时不可读取。');
    await editor.fill('仍在写草稿');
    await openConversationList(chat);
    await expect(entry).toContainText('待批准 1');
    try {
      phase = 'hold-click';
      await entry.click();
      await captured.promise;
      await expect(editor).toBeHidden();
      const response = await page.waitForResponse(async result => {
        if (!new URL(result.url()).pathname.endsWith('/' + waiting.id)) return false;
        if (newer === '暂时不可读取') return result.status() === 503;
        const detail = await result.json();
        return detail.request?.description === latest.description;
      });
      await response.finished();
      // Let the app consume the newer response before releasing the captured click response.
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      release.resolve();
      if (newer === '同一请求') {
        const heading = log.getByRole('heading', { name: '当前无法批准' });
        await expect(heading).toBeFocused({ timeout: 3000 });
        await expect(log.getByText(latest.description)).toBeVisible();
        await expect(log.getByText(older.description)).toHaveCount(0);
        await expect(stale).toHaveCount(0);
        await expect(list).toHaveAttribute('data-conversation-id', waiting.id);
      } else {
        await expect(stale).toBeVisible();
        await expect(list).toHaveAttribute('data-conversation-id', draft.id);
        await list.press('Escape');
        await editor.focus();
        await expect(editor).toBeFocused();
        await expect(editor).toHaveText('仍在写草稿');
        await openConversationList(chat);
        await expect(entry.getByText('待批准', { exact: true })).toBeVisible();
      }
    } finally {
      release.resolve();
      allowLater.resolve();
    }
  });
}

for (const newer of ['列表撤回待批准', '旧详情读回明确撤权']) {
  test(`当前会话审批直达尊重${newer}`, async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id;
    const row = { id: 'current-authority', title: '合成当前会话', projectId, threadId: 'current-authority-thread', model: 'gpt-6-luna' };
    const pending: Extract<ApprovalCard, { state: 'pending' }> = {
      id: 'current-authority-approval', threadId: row.threadId, turnId: 'current-authority-turn', itemId: 'synthetic-item',
      requestId: 0, type: 'command', token: 'synthetic-token', description: '合成当前审批', state: 'pending',
      approvalAvailable: false, decisions: ['decline'],
    };
    let waiting = true;
    const holds: { started: () => void; until: Promise<void>; done: () => void; deny: boolean }[] = [];
    const holdDetail = (deny = false) => {
      const started = Promise.withResolvers<void>();
      const reply = Promise.withResolvers<void>();
      const done = Promise.withResolvers<void>();
      holds.push({ started: started.resolve, until: reply.promise, done: done.resolve, deny });
      return { started: started.promise, release: reply.resolve, done: done.promise };
    };
    await page.route('**/api/agent-chat/**', async route => {
      const url = new URL(route.request().url());
      const path = url.pathname.slice('/api/agent-chat'.length);
      if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (path === '/conversations') return route.fulfill({ json: { workspaceDirectory: '/synthetic',
        conversations: [{ ...row, title: waiting ? row.title : '已刷新当前会话', pendingApproval: waiting }],
      } });
      if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
      expect(path).toBe('/conversations/' + row.id);
      const hold = holds.shift();
      hold?.started();
      await hold?.until;
      try {
        if (hold?.deny) return await route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED', message: '合成范围已经撤权' } });
        return await route.fulfill({ json: { ...row, pendingApproval: true, busy: true, activeTurnId: pending.turnId,
          messages: [{ id: 'current-approval', role: 'approval', text: '', approval: pending }],
        } });
      } finally { hold?.done(); }
    });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const picker = conversationSwitcher(chat);
    const editor = chat.getByRole('textbox', { name: '消息' });
    await editor.fill('合成原草稿');
    const list = await openConversationList(chat);
    const action = list.getByRole('button', { name: /查看待批准请求/ });
    await expect(action).toBeVisible();
    await page.clock.install();
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 100));
    const firstRead = holdDetail(newer === '旧详情读回明确撤权');
    const secondRead = newer === '列表撤回待批准' ? holdDetail() : undefined;
    const refresh = async () => (await chatMenuAction(chat, '刷新')).press('Enter');
    try {
      if (secondRead) {
        await action.press('Enter');
        await firstRead.started;
        waiting = false;
        await refresh();
        await secondRead.started;
        await expect(picker).toHaveAccessibleDescription(/已刷新当前会话/);
        firstRead.release();
        await firstRead.done;
        await page.clock.runFor(32);
        await expect(list).toBeVisible();
        await expect(action).toHaveCount(0);
        await expect(conversationOption(list, row.id)).not.toContainText('待批准');
        await expect(chat.getByRole('alert')).toContainText('这项待批准请求已结束或暂时不可读取。');
        await picker.press('Escape');
        await expect(picker).toBeFocused();
        await expect(editor).toHaveText('合成原草稿');
      } else {
        await refresh();
        await firstRead.started;
        await action.press('Enter');
        await expect(chat.getByRole('heading', { name: '当前无法批准' })).toBeFocused();
        firstRead.release();
        await firstRead.done;
        await expect(picker).not.toHaveAttribute('data-conversation-id');
        await expect(picker).not.toHaveAccessibleDescription(/合成当前会话/);
        await expect(editor).toBeHidden();
      }
    } finally {
      firstRead.release();
      secondRead?.release();
    }
  });
}

test('取消列表、主动导航、关闭面板或移除目标会取消迟到的审批跳转', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const model = 'gpt-6-luna';
  const draft = { id: 'draft-original', projectId, threadId: null, model };
  const other = { id: 'draft-other', projectId, threadId: null, model };
  const waiting = { id: 'waiting', projectId, threadId: 'native-thread', model, pendingApproval: true };
  const filler = Array.from({ length: 18 }, (_, i) => ({ ...draft, id: 'draft-filler-' + i }));
  const approval: Extract<ApprovalCard, { state: 'pending' }> = {
    id: 'waiting-approval', threadId: waiting.threadId, turnId: 'active-turn', itemId: 'item', requestId: 0,
    type: 'command', state: 'pending', token: 'waiting-token', description: '会迟到的合成请求', approvalAvailable: false, decisions: ['decline'],
  };
  let waitingListed = true;
  let longList = false;
  let delay: { signal: () => void; until: Promise<void>; done: () => void } | undefined;
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/agent-chat'.length);
    if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path === '/external') return route.fulfill({ json: { sessions: [], nextCursor: null } });
    if (path === '/conversations') return route.fulfill({ json: { workspaceDirectory: '/synthetic',
      conversations: url.searchParams.get('projectId') === projectId
        ? [draft, other, ...(longList ? filler : []), ...(waitingListed ? [waiting] : [])] : [],
    } });
    if (path.endsWith('/' + draft.id)) return route.fulfill({ json: { ...draft, busy: false, messages: [] } });
    if (path.endsWith('/' + other.id)) return route.fulfill({ json: { ...other, busy: false, messages: [] } });
    if (path.endsWith('/' + waiting.id)) {
      const held = delay;
      delay = undefined;
      held?.signal();
      await held?.until;
      return route.fulfill({ json: { ...waiting, busy: true, activeTurnId: approval.turnId, request: approval,
        messages: [{ id: 'approval-' + approval.id, role: 'approval', text: '', approval }],
      } }).catch(error => { if (!held) throw error; }).finally(() => held?.done());
    }
    throw new Error('意外的读取路径 ' + path);
  });

  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  await toggle.click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const picker = conversationSwitcher(chat);
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const entry = conversationOption(chat.getByRole('region', { name: '对话列表' }), waiting.id);
  const heading = chat.getByRole('heading', { name: '当前无法批准' });
  await editor.fill('原草稿');

  async function whileReading(change: () => Promise<void>) {
    await openConversationList(chat);
    await expect(entry).toContainText('待批准 1');
    await entry.focus();
    const started = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<void>();
    const settled = Promise.withResolvers<void>();
    delay = { signal: started.resolve, until: reply.promise, done: settled.resolve };
    await page.keyboard.press('Enter');
    await started.promise;
    try {
      await change();
    } finally {
      reply.resolve();
      await settled.promise;
    }
  }
  await whileReading(async () => {
    await chooseConversation(chat, other.id);
    await expect(editor).toBeEmpty();
  });
  await expect(picker).toHaveAttribute('data-conversation-id', other.id);
  await expect(heading).toHaveCount(0);
  await chooseConversation(chat, draft.id);
  await expect(editor).toHaveText('原草稿');

  await whileReading(async () => {
    await page.keyboard.press('Escape');
    await expect(picker).toBeFocused();
    await expect(editor).toHaveText('原草稿');
  });
  await expect(picker).toHaveAttribute('data-conversation-id', draft.id);
  await expect(heading).toHaveCount(0);

  const external = chat.getByRole('region', { name: '外部 Codex 会话' });
  await whileReading(async () => {
    await (await chatMenuAction(chat, '打开外部会话')).press('Enter');
    await expect(external).toBeVisible();
  });
  await expect(picker).toHaveAttribute('data-conversation-id', draft.id);
  await expect(heading).toHaveCount(0);
  await expect(editor).toHaveText('原草稿');
  await external.getByRole('button', { name: '取消' }).click();

  await whileReading(async () => {
    await toggle.click();
    await expect(chat).toBeHidden();
  });
  await toggle.click();
  await expect(picker).toHaveAttribute('data-conversation-id', draft.id);
  await expect(editor).toHaveText('原草稿');
  await expect(heading).toHaveCount(0);

  await whileReading(async () => {
    await chooseConversationScope(chat, 'none');
    await expect(chat.getByText('新建一段对话开始聊天。')).toBeVisible();
  });
  await expect(heading).toHaveCount(0);
  await chooseConversationScope(chat, 'current');
  await expect(editor).toHaveText('原草稿');
  await expect(picker).toHaveAttribute('data-conversation-id', draft.id);
  await expect(heading).toHaveCount(0);

  await whileReading(async () => {
    waitingListed = false;
    const rows = await openConversationList(chat);
    await expect(conversationOption(rows, waiting.id)).toHaveCount(0);
  });
  await expect(picker).toHaveAttribute('data-conversation-id', draft.id);
  await expect(heading).toHaveCount(0);

  longList = true;
  waitingListed = true;
  const rows = await openConversationList(chat);
  const search = rows.getByRole('searchbox', { name: '查找对话' });
  await expect(entry).toContainText('待批准 1');
  await entry.focus();
  await expect(entry).toBeFocused();
  await expect(search).not.toBeInViewport();
  waitingListed = false;
  await expect(entry).toHaveCount(0);
  await expect(search).toBeFocused();
  await expect(search).toBeInViewport();
  await expect(rows).toBeVisible();
});

test('后台列表刷新保留原生登录检查错误，手动刷新后能恢复', async ({ page, workspace }) => {
  let available = false;
  let listsRead = 0;
  let statusReads = 0;
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) {
      statusReads++;
      return available
        ? route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } })
        : route.fulfill({ status: 503, json: { message: '暂时无法检查原生登录' } });
    }
    if (path.endsWith('/conversations')) {
      listsRead++;
      return route.fulfill({ json: { conversations: [], workspaceDirectory: '/synthetic' } });
    }
    throw new Error('意外的读取路径 ' + path);
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  await expect.poll(() => listsRead).toBeGreaterThan(1);
  await expect(chat.getByText('暂时无法检查原生登录')).toBeVisible();
  expect(statusReads).toBe(1);
  available = true;
  await (await chatMenuAction(chat, '刷新')).click();
  await expect(chat.getByRole('button', { name: '新建对话' })).toBeEnabled();
  await expect(chat.getByText('暂时无法检查原生登录')).toHaveCount(0);
});

for (const interrupting of [false, true]) test(`选中回合${interrupting ? '请求中断后' : ''}暂时无法读取时撤回预览，连接恢复后自动显示终态`, async ({ page, workspace }) => {
  const id = '9a9166bf-92dc-47cf-a24d-cd7727d27510';
  const projectId = (await workspace.state()).project.id;
  const conversation = { projectId, id, threadId: id, model: 'gpt-6-luna' };
  const previous = { role: 'assistant', id: 'old', text: '上一轮已确认' };
  let phase: 'running' | 'offline' | 'complete' = 'running';
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: [conversation.model] } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [conversation], workspaceDirectory: '/synthetic' } });
    if (route.request().method() === 'GET' && path === '/api/agent-chat/conversations/' + id + '/context')
      return route.fulfill({json:{pendingCards:[],pinnedCards:[],pendingObjects:[],pinnedObjects:[],pinnedPdfs:[]}});
    if (path.endsWith('/interrupt')) {
      expect(route.request().postDataJSON()).toEqual({ turnId: 'current-turn' });
      phase = 'offline';
      return route.fulfill({ json: { ...conversation, busy: true, activeTurnId: 'current-turn', interrupting: true, messages: [previous] } });
    }
    if (!path.endsWith('/' + id)) throw new Error('意外的读取路径 ' + path);
    if (phase === 'offline') return route.fulfill({ status: 503, json: { message: '合成服务暂时离线' } });
    const running = phase === 'running';
    return route.fulfill({ json: { ...conversation, busy: running, ...(running ? { activeTurnId: 'current-turn' } : {}),
      nativeTurn: { id: 'current-turn', status: running ? 'inProgress' : interrupting ? 'interrupted' : 'completed' },
      messages: [previous, ...(running || !interrupting ? [{ role: 'assistant', id: 'current', text: running ? '临时回答内容' : '已确认的全文',
        preview: running }] : [])] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  await expect(chat.getByText('临时回答内容')).toBeVisible();
  if (interrupting) await chat.getByRole('button', { name: '中断本轮', exact: true }).click();
  else phase = 'offline';
  await expect(chat.getByText('合成服务暂时离线')).toBeVisible();
  await expect(chat.getByText('临时回答内容')).toHaveCount(0);
  await expect(chat.getByText('上一轮已确认')).toBeVisible();
  await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toHaveCount(0);
  if (interrupting) await expect(chat.getByRole('button', { name: '正在中断…', exact: true })).toBeDisabled();
  phase = 'complete';
  if (interrupting) {
    await expect(chat.getByText('本轮已中断', { exact: true }).first()).toBeVisible();
    await expect(chat.getByText('中断前已显示的片段')).toBeVisible();
    await expect(chat.getByText('临时回答内容')).toBeVisible();
  } else await expect(chat.getByText('已确认的全文')).toBeVisible();
  await expect(chat.getByText('合成服务暂时离线')).toHaveCount(0);
  await expect(chat.getByRole('button', { name: '正在中断…', exact: true })).toHaveCount(0);
});

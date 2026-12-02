import { expect, test } from './writing-board-fixture';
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
  const list = chat.getByRole('combobox', { name: '对话列表' });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  const approvalResult = chat.getByRole('region', { name: '审批结果状态' });
  await expect(chat.getByText(financials, { exact: true })).toBeVisible();
  await editor.pressSequentially('finance-report');
  await expect(editor).toHaveText('finance-report');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  await expect(transcript).toContainText('财报片段甲');
  await list.selectOption(valuation);
  await expect(chat.getByText(valuation, { exact: true })).toBeVisible();
  await editor.fill('valuation');
  await expect(editor).toHaveText('valuation');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  await expect(transcript).toContainText('估值片段乙');
  expect(overlap).toBe(true);
  a.messages[0]!.text += '继续增长';
  await list.selectOption(financials);
  await expect(transcript).toContainText('财报片段甲继续增长');
  await expect(transcript).not.toContainText('估值');

  b.busy = false;
  b.messages[0]!.text = '估值最终全文';
  await list.selectOption(valuation);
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
  await expect(list.locator('option', { hasText: '待批准' })).toHaveCount(1);
  await expect(list.locator('option', { hasText: '待批准' })).toHaveAttribute('value', financials);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('ABCDEF');
  await expect.poll(readSelection).toEqual([4, 2, 'CD']);
  await expect(chat.getByRole('button', { name: '拒绝', exact: true })).toHaveCount(0);
  const entry = chat.getByRole('button', { name: '查看待批准请求', exact: true });
  await expect(entry).toBeVisible({ timeout: 4000 });
  await expect(chat.getByRole('region', { name: '待批准请求状态' })).toHaveText('对话 18c72bd8 · 待批准');
  await expect(transcript).toHaveAttribute('aria-live', 'off');
  await entry.focus();
  await entry.press('Enter');
  const card = transcript.getByRole('region', { name: '原生工具审批' });
  await expect(card.getByRole('heading', { name: '命令待批准' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(card.getByLabel('请求范围')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(card.getByRole('button', { name: '拒绝', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(transcript).toContainText('财报最终全文');
  await expect(approvalResult).toHaveText('工具请求已拒绝');
  await expect(list.locator('option', { hasText: '待批准' })).toHaveCount(0);
  await expect(chat.getByRole('region', { name: '待批准请求状态' })).toBeEmpty();
  expect(decisions).toEqual(['decline']);
  const returnToDraft = card.getByRole('button', { name: '返回原草稿', exact: true });
  await page.keyboard.press('Tab');
  await expect(returnToDraft).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(transcript).toContainText('估值最终全文');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('ABCDEF');
  await expect.poll(readSelection).toEqual([4, 2, 'CD']);
  await expect(approvalResult).toBeEmpty();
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
  const later = { ...request(finance, 'later', '另一回合的操作'), turnId: 'another-turn' };
  const other = request(valuation, 'other', '读取独立估值');
  const waitingForReceipt: ApprovalCard = { ...request(submitting, 'sent', '合成提交中'), state: 'submitting' };
  const input = { type: 'input', token: 'input-ask', questions: [] };
  let showRequests = false;
  let characters = 10;
  let financeCards = [message(first), message(second)];
  let financeTurn = 'active-turn';
  let replaceOnRead = false;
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
      expect(token).toBe(second.token);
      expect(route.request().postDataJSON()).toEqual({ decision: 'accept' });
      financeCards = [message(first), message({ ...second, state: 'confirmed', decision: 'accept' })];
    }
    if (id === draft.id) return route.fulfill({ json: { ...draft, busy: true, receivedCharacters: characters,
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
  const picker = chat.getByRole('combobox', { name: '对话列表' });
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
  const entries = chat.getByRole('list', { name: '后台待批准请求' });
  const view = (text: string) => entries.getByRole('listitem').filter({ hasText: text })
    .getByRole('button', { name: '查看待批准请求' });
  await expect(entries.getByRole('button')).toHaveCount(3);
  await expect(editor).toBeFocused();
  await expect(picker.locator('option', { hasText: '待批准' })).toHaveCount(3);
  await expect(notices).toHaveAttribute('aria-live', 'polite');
  await expect(notices).toHaveAttribute('data-test-announced', '3');
  characters = 20;
  await expect(chat.getByText('正在生成 · 已收到 20 个字符')).toBeVisible();
  characters = 30;
  await expect(chat.getByText('正在生成 · 已收到 30 个字符')).toBeVisible();
  await expect(chat.getByRole('status').filter({ hasText: '正在生成' })).toHaveCount(0);
  await expect(log).toHaveAttribute('aria-live', 'off');
  await expect(notices).toHaveAttribute('data-test-announced', '3');

  await view('00000002 · 待批准（请求 2）').press('Enter');
  const card = (description: string) => log.getByRole('region', { name: '原生工具审批' }).filter({ hasText: description });
  await expect(card(second.description).getByRole('heading')).toBeFocused();
  await expect(card(first.description).getByRole('heading')).not.toBeFocused();
  await expect(chat.getByRole('button', { name: '返回原草稿' })).toHaveCount(0);
  await card(second.description).getByRole('button', { name: '批准', exact: true }).press('Enter');
  const approved = log.getByRole('region', { name: '原生工具审批' }).filter({ hasText: '已批准' });
  await expect(chat.getByRole('region', { name: '审批结果状态' })).toHaveText('工具请求已批准');
  await approved.getByRole('button', { name: '返回原草稿' }).press('Enter');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('ABCDEF');
  await expect.poll(readSelection).toEqual([2, 4, 'CD']);
  await expect(picker).toHaveValue(draft.id);
  await view('00000003').press('Enter');
  await expect(card(other.description).getByRole('heading')).toBeFocused();
  await picker.selectOption(draft.id);
  await expect(editor).toHaveText('ABCDEF');

  const oldEntry = view('00000002');
  await oldEntry.focus();
  replaceOnRead = true;
  await page.keyboard.press('Enter');
  await expect(chat.getByText('这项待批准请求已结束或暂时不可读取。')).toBeVisible();
  await expect(picker).toHaveValue(draft.id);
  await expect(log.getByText(later.description)).toHaveCount(0);
  await expect(notices).toHaveAttribute('data-test-announced', '4');
  await view('00000002').press('Enter');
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
  const option = chat.getByRole('combobox', { name: '对话列表' }).locator('option[value="waiting"]');
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const action = chat.getByRole('button', { name: '查看待批准请求', exact: true });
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
    await expect(option).toContainText('待批准', { timeout: 2500 });
    await expect(action).toHaveCount(0);
    await expect(live).toBeEmpty();
    await expect.poll(readSelection).toEqual([5, 4, 'E']);
  } finally {
    release.resolve();
  }
  await expect(action).toBeVisible();
  await expect(live).toHaveText('对话 waiting · 待批准');

  offline = true;
  await expect(action).toHaveCount(0);
  await expect(option).toContainText('待批准');
  await expect(live).toBeEmpty();
  await expect.poll(readSelection).toEqual([5, 4, 'E']);
  offline = false;
  await expect(action).toBeVisible();
  await expect(live).toBeEmpty();
  await expect.poll(readSelection).toEqual([5, 4, 'E']);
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
    const picker = chat.getByRole('combobox', { name: '对话列表' });
    const editor = chat.getByRole('textbox', { name: '消息', exact: true });
    const log = chat.getByRole('log');
    const entry = chat.getByRole('button', { name: '查看待批准请求', exact: true });
    const live = chat.getByRole('region', { name: '待批准请求状态' });
    const stale = chat.getByText('这项待批准请求已结束或暂时不可读取。');
    await editor.fill('ABCDEF');
    await editor.press('ArrowLeft');
    await editor.press('Shift+ArrowLeft');
    await expect(entry).toBeVisible();
    await expect(live).toHaveText('对话 approval · 待批准');
    await live.evaluate(node => {
      const monitor = new MutationObserver(records => {
        if (records.some(record => record.addedNodes.length)) node.setAttribute('data-new-request', 'true');
      });
      monitor.observe(node, { childList: true });
    });
    const activateEntry = () => entry.evaluate(button => button.click());
    holdNext = true;
    try {
      if (older === '点击验证') await activateEntry();
      expect(await captured.promise).toBe(first.id);
      active = second;
      if (older === '后台刷新') await activateEntry();
      await expect(live).toHaveAttribute('data-new-request', 'true');
    } finally {
      const oldResponse = page.waitForResponse(async response =>
        new URL(response.url()).pathname.endsWith('/' + waiting.id) && (await response.json()).activeTurnId === first.turnId);
      release.resolve();
      await delivered.promise;
      await oldResponse;
    }
    await expect(stale).toBeVisible();
    await expect(picker).toHaveValue(draft.id);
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
    await expect(log.getByRole('heading', { name: '命令待批准' })).toBeFocused();
  });
}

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
    const list = chat.getByRole('combobox', { name: '对话列表' });
    const editor = chat.getByRole('textbox', { name: '消息', exact: true });
    const log = chat.getByRole('log');
    const entry = chat.getByRole('button', { name: '查看待批准请求', exact: true });
    const stale = chat.getByText('这项待批准请求已结束或暂时不可读取。');
    await editor.fill('仍在写草稿');
    await expect(entry).toBeVisible();
    try {
      phase = 'hold-click';
      await entry.evaluate(button => button.click());
      await captured.promise;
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
        const heading = log.getByRole('heading', { name: '命令待批准' });
        await expect(heading).toBeFocused({ timeout: 3000 });
        await expect(log.getByText(latest.description)).toBeVisible();
        await expect(log.getByText(older.description)).toHaveCount(0);
        await expect(stale).toHaveCount(0);
        await expect(list).toHaveValue(waiting.id);
      } else {
        await expect(stale).toBeVisible();
        await expect(entry).toHaveCount(0);
        await expect(list).toHaveValue(draft.id);
        await expect(editor).toBeFocused();
        await expect(editor).toHaveText('仍在写草稿');
      }
    } finally {
      release.resolve();
      allowLater.resolve();
    }
  });
}

test('主动切换会话、关闭面板、切换范围或移除目标会取消迟到的审批跳转', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const model = 'gpt-6-luna';
  const draft = { id: 'draft-original', projectId, threadId: null, model };
  const other = { id: 'draft-other', projectId, threadId: null, model };
  const waiting = { id: 'waiting', projectId, threadId: 'native-thread', model, pendingApproval: true };
  const approval: Extract<ApprovalCard, { state: 'pending' }> = {
    id: 'waiting-approval', threadId: waiting.threadId, turnId: 'active-turn', itemId: 'item', requestId: 0,
    type: 'command', state: 'pending', token: 'waiting-token', description: '会迟到的合成请求', approvalAvailable: false, decisions: ['decline'],
  };
  let waitingListed = true;
  let delay: { signal: () => void; until: Promise<void>; done: () => void } | undefined;
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/agent-chat'.length);
    if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path === '/conversations') return route.fulfill({ json: { workspaceDirectory: '/synthetic',
      conversations: url.searchParams.get('projectId') === projectId ? [draft, other, ...(waitingListed ? [waiting] : [])] : [],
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
  const picker = chat.getByRole('combobox', { name: '对话列表' });
  const scope = chat.getByRole('combobox', { name: '对话范围' });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const entry = chat.getByRole('button', { name: '查看待批准请求', exact: true });
  const heading = chat.getByRole('heading', { name: '命令待批准' });
  await editor.fill('原草稿');

  async function whileReading(change: () => Promise<void>) {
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
    await picker.selectOption(other.id);
    await expect(editor).toBeEmpty();
  });
  await expect(picker).toHaveValue(other.id);
  await expect(heading).toHaveCount(0);
  await picker.selectOption(draft.id);
  await expect(editor).toHaveText('原草稿');

  await whileReading(async () => {
    await toggle.click();
    await expect(chat).toBeHidden();
  });
  await toggle.click();
  await expect(picker).toHaveValue(draft.id);
  await expect(editor).toHaveText('原草稿');
  await expect(heading).toHaveCount(0);

  await whileReading(async () => {
    await scope.selectOption('none');
    await expect(chat.getByText('新建一段对话开始聊天。')).toBeVisible();
  });
  await expect(heading).toHaveCount(0);
  await scope.selectOption('current');
  await expect(editor).toHaveText('原草稿');
  await expect(picker).toHaveValue(draft.id);
  await expect(heading).toHaveCount(0);

  await whileReading(async () => {
    waitingListed = false;
    await expect(picker.locator('option[value="waiting"]')).toHaveCount(0);
  });
  await expect(picker).toHaveValue(draft.id);
  await expect(heading).toHaveCount(0);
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
  await chat.getByRole('button', { name: '刷新', exact: true }).click();
  await expect(chat.getByRole('button', { name: '新建对话' })).toBeEnabled();
  await expect(chat.getByText('暂时无法检查原生登录')).toHaveCount(0);
});

test('选中回合暂时无法读取时撤回预览，连接恢复后自动显示终态', async ({ page, workspace }) => {
  const id = '9a9166bf-92dc-47cf-a24d-cd7727d27510';
  const conversation = { id, threadId: id, model: 'gpt-6-luna' };
  const previous = { role: 'assistant', id: 'old', text: '上一轮已确认' };
  let phase: 'running' | 'offline' | 'complete' = 'running';
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: [conversation.model] } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [conversation], workspaceDirectory: '/synthetic' } });
    if (route.request().method() === 'GET' && path === '/api/agent-chat/conversations/' + id + '/context')
      return route.fulfill({json:{pendingCards:[],pinnedCards:[],pendingObjects:[],pinnedObjects:[],pinnedPdfs:[]}});
    if (!path.endsWith('/' + id)) throw new Error('意外的读取路径 ' + path);
    if (phase === 'offline') return route.fulfill({ status: 503, json: { message: '合成服务暂时离线' } });
    const running = phase === 'running';
    return route.fulfill({ json: { ...conversation, busy: running, ...(running ? { activeTurnId: 'current-turn' } : {}),
      messages: [previous, { role: 'assistant', id: 'current', text: running ? '临时回答内容' : '已确认的全文', preview: running }] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  await expect(chat.getByText('临时回答内容')).toBeVisible();
  phase = 'offline';
  await expect(chat.getByText('合成服务暂时离线')).toBeVisible();
  await expect(chat.getByText('临时回答内容')).toHaveCount(0);
  await expect(chat.getByText('上一轮已确认')).toBeVisible();
  await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toHaveCount(0);
  phase = 'complete';
  await expect(chat.getByText('已确认的全文')).toBeVisible();
  await expect(chat.getByText('合成服务暂时离线')).toHaveCount(0);
});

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
    const path = new URL(route.request().url()).pathname.slice('/api/agent-chat'.length);
    if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: [model] } });
    if (path === '/conversations') return route.fulfill({ json: {
      workspaceDirectory: '/synthetic',
      conversations: [a, b].map(({ id, threadId, request }) => ({ id, threadId, model, ...(request ? { pendingApproval: true } : {}) })),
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
    return route.fulfill({ json: detail });
  });

  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const list = chat.getByRole('combobox', { name: '对话列表' });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const transcript = chat.getByRole('log', { name: '对话消息' });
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
  await editor.fill('估值草稿');
  a.request = request;
  a.activeTurnId = request.turnId;
  a.messages.push({ id: 'approval-' + request.id, role: 'approval', text: '', approval: request });
  await expect(list.locator('option', { hasText: '待批准' })).toHaveCount(1);
  await expect(list.locator('option', { hasText: '待批准' })).toHaveAttribute('value', financials);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('估值草稿');
  await expect(chat.getByRole('button', { name: '拒绝', exact: true })).toHaveCount(0);
  await list.selectOption(financials);
  await chat.getByRole('button', { name: '拒绝', exact: true }).click();
  await expect(transcript).toContainText('财报最终全文');
  await expect(list.locator('option', { hasText: '待批准' })).toHaveCount(0);
  expect(decisions).toEqual(['decline']);
  await list.selectOption(valuation);
  await expect(transcript).toContainText('估值最终全文');
  await expect(editor).toHaveText('估值草稿');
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

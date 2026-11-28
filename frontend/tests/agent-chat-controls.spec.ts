import { expect, test } from './writing-board-fixture';

const terra = 'gpt-6.1-terra';
const luna = 'gpt-6-luna';

test('当前回合的模型选择、审批、输入和中断由所属对话处理', async ({ page, workspace }) => {
  const thread = '5bd11865-a772-47ae-81ec-c431c38ceaab';
  const id = 'a4d5571d-3948-4631-84ab-ed303e82d158';
  const token = 'b61c10a3-b265-4c2e-8a47-e0b883ae4c0b';
  const inputToken = 'b9844a2d-1c93-441d-bbc2-739887fb4f39';
  const turnId = 'turn-2';
  const summary = { id, threadId: thread, model: luna };
  const idle = { ...summary, busy: false, messages: [] };
  const busy = { ...idle, model: terra, busy: true, activeTurnId: turnId };
  const approval = { type: 'command', token, description: 'touch synthetic-marker', approvalAvailable: true, decisions: ['decline'] };
  const question = { id: 'color', header: '颜色', question: '选择合成标记的颜色', isOther: false, isSecret: false,
    options: [{ label: '青色', description: '为标记使用青色' }, { label: '金色', description: '为标记使用金色' }] };
  const posts: { path: string; body: unknown }[] = [];
  let detail: typeof idle & { request?: unknown; activeTurnId?: string } = idle;
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/agent-chat'.length);
    if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: [luna, terra] } });
    if (path === '/conversations') return route.fulfill({ json: { conversations: url.searchParams.has('projectId') ? [summary] : [], workspaceDirectory: '/synthetic' } });
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      posts.push({ path, body });
      if (path.endsWith('/turns')) detail = { ...busy, request: approval };
      else if (path.endsWith('/requests/' + token)) detail = { ...busy, request: { type: 'input', token: inputToken, questions: [question] } };
      else if (path.endsWith('/requests/' + inputToken)) detail = busy;
      else if (path.endsWith('/interrupt')) detail = { ...idle, model: terra };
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
  await expect(chat.getByRole('textbox', { name: '消息', exact: true })).toHaveValue('给合成标记选一种颜色');
  await expect(choice).toHaveValue(terra);
  await expect(chat.getByRole('checkbox', { name: '计划模式', exact: true })).toBeChecked();
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  await expect(chat.getByText('touch synthetic-marker')).toBeVisible();
  await expect(chat.getByRole('button', { name: '批准', exact: true })).toHaveCount(0);
  await chat.getByRole('button', { name: '拒绝', exact: true }).click();
  await chat.getByRole('combobox', { name: question.question, exact: true }).selectOption({ label: '青色' });
  await chat.getByRole('button', { name: '提交回答', exact: true }).click();
  await chat.getByRole('button', { name: '中断本轮', exact: true }).click();
  await expect(chat.getByRole('button', { name: '中断本轮', exact: true })).toBeHidden();
  await expect(chat.getByText(thread, { exact: true })).toBeVisible();
  const base = '/conversations/' + id;
  expect(posts).toEqual([
    { path: base + '/turns', body: { text: '给合成标记选一种颜色', model: terra, plan: true } },
    { path: base + '/requests/' + token, body: { decision: 'decline' } },
    { path: base + '/requests/' + inputToken, body: { answers: { color: '青色' } } },
    { path: base + '/interrupt', body: { turnId } },
  ]);
});

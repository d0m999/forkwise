import { expect, test } from './writing-board-fixture';

test('切语言保持当前请求、草稿和回答，不替用户处理审批', async ({ page, workspace }) => {
  const row = { projectId: (await workspace.state()).project.id, id: 'chat', threadId: 'thread', model: 'gpt-6-luna' };
  const approval = { id: 'request', threadId: row.threadId, turnId: 'turn', itemId: 'item', requestId: 0,
    type: 'command', token: 'pending', state: 'pending', description: 'echo 发送', reason: '取消',
    approvalAvailable: true, decisions: ['decline'] };
  const writes: string[] = [];
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== 'GET') writes.push(path);
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: [row.model] } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row] } });
    if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
    return route.fulfill({ json: { ...row, busy: true, activeTurnId: 'turn', request: approval, messages: [
      { id: 'answer', role: 'assistant', text: '计划模式' },
      { id: 'approval', role: 'approval', approval, text: '' },
    ] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const draft = page.getByRole('textbox', { name: '消息', exact: true });
  await draft.fill('发送之前');
  await draft.press('ArrowLeft');
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.locator('#project-navigation').getByRole('button', { name: '语言' }).press('Enter');
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const chat = page.getByRole('complementary', { name: 'Codex chat' });
  await expect(chat.getByRole('textbox', { name: 'Message', exact: true })).toHaveText('发送之前');
  await expect(chat.getByRole('switch', { name: 'Plan mode' })).toBeVisible();
  const status = chat.getByRole("group", { name: "Codex status" });
  await expect(status).toContainText("Awaiting tool approval");
  expect(await status.evaluate(row => row.scrollWidth <= row.clientWidth && row.clientHeight < 120)).toBe(true);
  await expect(chat.getByRole('log')).toContainText('计划模式');
  await expect(chat).toContainText('echo 发送');
  await expect(chat.getByRole('button', { name: 'Decline', exact: true })).toBeEnabled();
  const message = chat.getByRole('textbox', { name: 'Message', exact: true });
  await message.focus();
  await page.keyboard.insertText('X');
  await expect(message).toHaveText('发送之X前');
  await page.getByRole('button', { name: 'Project navigation', exact: true }).click();
  await page.locator('#project-navigation').getByRole('button', { name: 'Language' }).press('Enter');
  await page.getByRole('button', { name: '简体中文', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(draft).toHaveText('发送之X前');
  await expect(page.getByRole('button', { name: '拒绝', exact: true })).toBeEnabled();
  expect(writes).toEqual([]);
});

test('中断等待时切换英文不重复提交，未确认回执和下条草稿保留', async ({ page, workspace }) => {
  const row = { projectId: (await workspace.state()).project.id, id: 'active', threadId: 'thread', model: 'gpt-6-luna' };
  const writes: string[] = [];
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [row] } });
    if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (route.request().method() !== 'GET') writes.push(path.split('/').at(-1)!);
    if (path.endsWith('/interrupt')) {
      await gate;
      return route.abort();
    }
    return route.fulfill({ json: { ...row, busy: true, activeTurnId: 'turn', receivedCharacters: 5,
      nativeTurn: { id: 'turn', status: 'inProgress' },
      approvalWarning: '部分审批回执未能保存或读取。', toolActivityWarning: '部分工具活动未能保存或读取。',
      messages: [{ id: 'progress', role: 'assistant', text: '工作目录', preview: true }] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.locator('#agent-chat');
  try {
    await chat.getByRole('textbox', { name: '消息', exact: true }).fill('取消');
    await chat.getByRole('button', { name: '中断本轮' }).click();
    await expect(chat.getByRole('button', { name: '正在中断…' })).toBeDisabled();
    await page.getByRole('button', { name: '项目导航', exact: true }).click();
    await page.locator('#project-navigation').getByRole('button', { name: '语言' }).press('Enter');
    await page.getByRole('button', { name: 'English', exact: true }).click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(chat.getByRole('button', { name: 'Stopping…' })).toBeDisabled();
    await expect(chat).toContainText('Some approval receipts could not be saved or read.');
    await expect(chat).toContainText('Some tool activity could not be saved or read.');
  } finally {
    finish();
  }
  await expect(chat).toContainText('Stop unconfirmed.');
  await expect(chat.getByRole('textbox', { name: 'Message', exact: true })).toHaveText('取消');
  expect(writes).toEqual(['interrupt']);
});

test('聊天宽度选项出现或消失时键盘焦点仍在打开外部会话', async ({ page, workspace }) => {
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: path.endsWith('/status') ? { loggedIn: true, modelAvailable: true } : { conversations: [] } });
  });
  await page.setViewportSize({ width: 760, height: 800 });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  await page.getByRole('button', { name: '更多对话操作' }).click();
  const external = page.getByRole('menuitem', { name: '打开外部会话' });
  const width = page.getByRole('menuitem', { name: '聊天宽度 320px' });
  await external.focus();
  await expect(width).toHaveCount(0);
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(width).toBeVisible();
  await expect(external).toBeFocused();
  await page.setViewportSize({ width: 760, height: 800 });
  await expect(width).toHaveCount(0);
  await expect(external).toBeFocused();
});

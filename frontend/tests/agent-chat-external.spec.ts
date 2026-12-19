import { chatMenuAction, chooseConversation, conversationSwitcher, openConversationList } from './agent-chat-header-fixture';
import { expect, place, test } from './writing-board-fixture';

test('浏览外部终端候选、翻页和取消均不接入会话，明确选择后打开在无项目范围', async ({ page, workspace }) => {
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const localId = crypto.randomUUID();
  const opened: string[] = [];
  const turns: unknown[] = [];
  const entry = { id: localId, threadId: ids[1], model: 'gpt-6-luna', external: true, nativeCwd: '/fixture/B/work' };
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (url.pathname.endsWith('/conversations')) {
      const conversations = !url.searchParams.has('projectId') && opened.length ? [entry] : [];
      return route.fulfill({ json: { conversations, workspaceDirectory: '/fixture/A/work' } });
    }
    if (url.pathname.endsWith('/external') && route.request().method() === 'GET') {
      const next = url.searchParams.has('cursor');
      return route.fulfill({ json: {
        sessions: [{ threadId: ids[next ? 1 : 0], cwd: next ? '/fixture/B/work' : '/fixture/A/work' }],
        nextCursor: next ? null : 'page-two',
      } });
    }
    if (url.pathname.endsWith('/external') && route.request().method() === 'POST') {
      opened.push(route.request().postDataJSON().threadId);
      return route.fulfill({ json: entry });
    }
    expect(url.searchParams.has('projectId')).toBe(false);
    if (url.pathname.endsWith('/turns')) turns.push(route.request().postDataJSON());
    else expect(url.pathname).toBe('/api/agent-chat/conversations/' + localId);
    return route.fulfill({ json: { ...entry, busy: false, messages: turns.length
      ? [{ id: 'reply', role: 'assistant', text: '无项目的合成续聊' }]
      : [{ id: 'answer', role: 'assistant', text: '第二个目录的合成回答' }] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const discover = () => chatMenuAction(chat, '打开外部会话');
  await (await discover()).click();
  const picker = chat.getByRole('region', { name: '外部 Codex 会话' });
  const select = picker.getByRole('combobox');
  await select.selectOption(ids[0]!);
  await picker.getByRole('button', { name: '取消' }).click();
  await expect(picker).toBeHidden();
  await (await discover()).click();
  await picker.getByRole('button', { name: '下一页' }).click();
  await expect(select).toHaveValue('');
  await expect(picker.getByRole('button', { name: '接入所选会话' })).toBeDisabled();
  await expect(select.locator('option').last()).toContainText('/fixture/B/work');
  expect(opened).toEqual([]);
  await select.selectOption(ids[1]!);
  await picker.getByRole('button', { name: '接入所选会话' }).click();
  await expect(conversationSwitcher(chat)).toHaveAccessibleDescription(/无项目/);
  await openConversationList(chat);
  await expect(chat.getByLabel('对话范围')).toHaveValue('none');
  await conversationSwitcher(chat).press('Escape');
  await expect(chat.getByRole('log')).toContainText('第二个目录的合成回答');
  expect(opened).toEqual([ids[1]]);
  const draft = chat.getByRole('textbox', { name: '消息' });
  await draft.fill('无项目只发这段文字');
  await draft.press('Enter');
  const review = chat.getByRole('region', { name: '确认材料外传' });
  await expect(review).toContainText('本轮发送文字提问');
  expect(turns).toEqual([]);
  await review.getByRole('checkbox').check();
  await review.getByRole('button', { name: '确认并发送', exact: true }).click();
  await expect(chat.getByRole('log')).toContainText('无项目的合成续聊');
  expect(turns).toEqual([{ text: '无项目只发这段文字' }]);
});

for (const result of ['本机未派发标记', '无派发标记', '网络回执丢失'] as const) {
  test(`无项目外部文字重试仅信任本机未派发证据（${result}）`, async ({ page, workspace }) => {
    const projectId = (await workspace.state()).project.id;
    const row = { id: 'external-text', threadId: 'external-text-thread', external: true, model: 'gpt-6-luna' };
    const question = '无项目重试的合成问题';
    const timeout = '本机 Codex 等待超时。请先重新读取原生会话，再决定是否重发。';
    const writes: unknown[] = [];
    const canRetry = result === '本机未派发标记';
    await page.route('**/api/agent-chat/**', async route => {
      const url = new URL(route.request().url());
      const endpoint = url.pathname.split('/').at(-1);
      if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (endpoint === 'conversations') {
        const scope = url.searchParams.get('projectId');
        if (scope) expect(scope).toBe(projectId);
        return route.fulfill({ json: { conversations: scope ? [] : [row] } });
      }
      expect(url.searchParams.has('projectId')).toBe(false);
      if (endpoint === 'turns') {
        writes.push(route.request().postDataJSON());
        if (writes.length === 1) {
          if (result === '网络回执丢失') return route.abort('failed');
          return route.fulfill({ status: 503, json: { code: 'CODEX_TIMEOUT', message: timeout },
            ...(canRetry && { headers: { 'X-Forkwise-Codex-Dispatch': 'not-started' } }) });
        }
      } else expect(endpoint).toBe(row.id);
      const turnId = writes.length > 1 ? 'confirmed-retry' : 'earlier-round';
      return route.fulfill({ json: { ...row, busy: false, nativeTurn: { id: turnId, status: 'completed' },
        messages: [{ id: turnId, role: 'assistant', text: writes.length > 1 ? '明确重新确认后的合成回答' : '已有的上一轮回答' }] } });
    });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    await (await openConversationList(chat)).waitFor();
    await chat.getByRole('combobox', { name: '对话范围' }).selectOption('none');
    await conversationSwitcher(chat).press('Escape');
    await expect(chat.getByRole('log')).toContainText('已有的上一轮回答');
    const draft = chat.getByRole('textbox', { name: '消息' });
    const review = chat.getByRole('region', { name: '确认材料外传' });
    const agree = review.getByRole('checkbox');
    const confirm = review.getByRole('button', { name: '确认并发送', exact: true });
    const verify = review.getByRole('button', { name: '刷新并核对会话', exact: true });
    await draft.fill(question);
    await draft.press('Enter');
    await agree.check();
    await confirm.click();
    await expect(review.getByRole('alert')).toContainText(result === '网络回执丢失' ? '暂时无法发送消息。' : timeout);
    await expect(draft).toHaveText(question);
    await expect(agree).not.toBeChecked();
    await expect(confirm).toBeDisabled();
    await draft.press('Enter');
    expect(writes).toEqual([{ text: question }]);
    if (canRetry) {
      await expect(verify).toHaveCount(0, { timeout: 5000 });
      await agree.check();
      expect(writes).toEqual([{ text: question }]);
      await confirm.click();
      await expect(chat.getByRole('log')).toContainText('明确重新确认后的合成回答');
      expect(writes).toEqual([{ text: question }, { text: question }]);
    } else {
      await expect(agree).toBeDisabled();
      await verify.click();
      await expect(chat.getByText(/尚未读到上一轮之后经核对的回合结果/)).toBeVisible();
      await expect(confirm).toBeDisabled();
      expect(writes).toEqual([{ text: question }]);
    }
  });
}

test('外部项目会话只在单次确认后发送去重材料', async ({ page, workspace }) => {
  await place(page, '合成财报', 240, 220);
  const { project, cards: [card] } = await workspace.state();
  const row = { id: 'external-project', projectId: project.id, threadId: 'synthetic-thread',
    external: true, model: 'gpt-6-luna', nativeCwd: '/fixture/work' };
  const other = { ...row, id: 'external-alternate', threadId: 'synthetic-alternate' };
  const reference = { cardId: card!.id, title: card!.title, reference: `forkwise:card/${project.id}/${card!.id}` };
  const turns: unknown[] = [];
  const staleVersions: string[] = [];
  let materialStatus: { state: 'blocked'; reason: string } | { state: 'pending'; count?: number } = { state: 'pending', count: 1 };
  let messages: unknown[] = [];
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const endpoint = url.pathname.split('/').at(-1);
    expect(url.searchParams.get('projectId')).toBe(project.id);
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true,
      availableModels: ['gpt-6-luna', 'gpt-6.1-terra'] } });
    if (endpoint === 'conversations') return route.fulfill({ json: { conversations: [row, other], workspaceDirectory: row.nativeCwd } });
    if (endpoint === 'material-status') return route.fulfill({ json: materialStatus });
    if (endpoint === other.id) return route.fulfill({ json: { ...other, busy: false, messages: [] } });
    if (endpoint === 'turns') {
      const payload = route.request().postDataJSON();
      const current = (await workspace.state()).cards.find(item => item.id === card!.id)!;
      const supplied = payload.confirmedMaterials[0].body;
      if (supplied !== current.body.versionId) {
        staleVersions.push(supplied);
        return route.fulfill({ status: 409, json: { code: 'CODEX_DISCLOSURE_CHANGED', message: '本轮确认的外传材料已变化，请重新核对后发送。' } });
      }
      turns.push(payload);
      messages = [{ id: 'external-reply', role: 'assistant', text: '已核对合成财报。' }];
    } else expect(endpoint).toBe(row.id);
    return route.fulfill({ json: { ...row, busy: false, messages, pinnedCards: [reference] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息' });
  const send = chat.getByRole('button', { name: '发送', exact: true });
  await draft.fill('请核对');
  await draft.press('End');
  await chat.getByRole('button', { name: '引用画布卡片' }).click();
  await page.getByRole('option', { name: /^合成财报/ }).click();
  await expect(draft).toHaveText('请核对合成财报');
  await draft.press('Enter');
  const review = chat.getByRole('region', { name: '确认材料外传' });
  await expect(review).toBeVisible({ timeout: 2000 });
  expect(turns).toEqual([]);
  const agree = review.getByRole('checkbox');
  const confirm = review.getByRole('button', { name: '确认并发送', exact: true });
  await expect(agree).not.toBeChecked();
  await expect(confirm).toBeDisabled();
  await expect(send).toBeDisabled();
  await expect(review).toContainText('1 份材料');
  await expect(review).toContainText('发送时核验');
  await agree.check();
  await draft.press('Enter');
  expect(turns).toEqual([]);
  await chat.getByRole('button', { name: '本轮模型' }).click();
  const modelMenu = chat.getByRole('menu', { name: '本轮模型选项' });
  await expect(modelMenu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modelMenu).toHaveCount(0);
  await expect(review).toBeVisible();
  await expect(agree).toBeChecked();
  await draft.press('Escape');
  await expect(review).toHaveCount(0);
  await expect(draft).toHaveText('请核对合成财报');
  await send.click();
  await expect(agree).not.toBeChecked();
  await agree.check();
  await draft.press('End');
  await page.keyboard.insertText('现在');
  await expect(agree).not.toBeChecked();
  await expect(confirm).toBeDisabled();
  await agree.check();
  const changes = (url: URL) => url.pathname === `/api/mapping/projects/${project.id}/changes`;
  const writer = await page.context().newPage();
  let updatedRevision = project.revision;
  try {
    await workspace.open(writer);
    await page.route(changes, route => route.abort('blockedbyclient'));
    const before = await workspace.state();
    await workspace.execute(writer, { type: 'body.edit', projectId: project.id, commandId: crypto.randomUUID(), expected: card!.body.versionId,
      payload: { id: card!.id, blocks: [{ id: 'revised-report', type: 'text', text: '新版本合成正文' }] } });
    const after = await workspace.state();
    updatedRevision = after.project.revision;
    expect(after.cards.find(item => item.id === card!.id)?.body.versionId).not.toBe(card!.body.versionId);
    await expect(page.locator('.workspace')).toHaveAttribute('data-revision', String(before.project.revision));
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(review.getByRole('alert')).toHaveText('本轮确认的外传材料已变化，请重新核对后发送。');
    await expect(page.locator('.workspace')).toHaveAttribute('data-revision', String(before.project.revision));
    expect(staleVersions).toEqual([card!.body.versionId]);
    expect(turns).toEqual([]);
  } finally {
    await page.unroute(changes);
    await writer.close();
  }
  await expect(page.locator('.workspace')).toHaveAttribute('data-revision', String(updatedRevision));
  await expect(agree).not.toBeChecked();
  await expect(confirm).toBeDisabled();

  materialStatus = { state: 'pending' };
  await (await chatMenuAction(chat, '刷新')).click();
  await expect(review).toContainText('尚未核对本轮材料清单');
  await expect(agree).toBeDisabled();
  materialStatus = { state: 'pending', count: 2 };
  await (await chatMenuAction(chat, '刷新')).click();
  await expect(agree).toBeDisabled();
  materialStatus = { state: 'blocked', reason: '本轮模型尚未获准读取合成财报。' };
  await (await chatMenuAction(chat, '刷新')).click();
  await expect(review).toContainText(materialStatus.reason);
  await expect(confirm).toBeDisabled();
  await draft.press('Enter');
  expect(turns).toEqual([]);

  materialStatus = { state: 'pending', count: 1 };
  await (await chatMenuAction(chat, '刷新')).click();
  await agree.check();
  await chooseConversation(chat, other.id);
  await expect(review).toHaveCount(0);
  await expect(draft).toBeEmpty();
  await chooseConversation(chat, row.id);
  await expect(draft).toHaveText('请核对合成财报现在');
  await send.click();
  await expect(agree).not.toBeChecked();
  await agree.check();
  await confirm.click();
  await expect(chat.getByRole('log')).toContainText('已核对合成财报。');
  const approved = (await workspace.state()).cards.find(item => item.id === card!.id)!;
  expect(turns).toEqual([{ questionParts: ['请核对', { kind: 'card', projectId: project.id, cardId: card!.id }, '现在'],
    raisedCards: [card!.item.id], confirmedMaterials: [{ kind: 'card', id: approved.id, version: approved.versionId,
      body: approved.body.versionId, attachments: approved.attachments?.versionId ?? null }] }]);
});

test('320px 矮窗同时展开固定材料、长草稿和外传确认，各项仍可操作', async ({ page, workspace }) => {
  await place(page, '固定的合成财报', 240, 220);
  const { project, cards: [card] } = await workspace.state();
  const row = { id: 'compact-disclosure', projectId: project.id, threadId: 'synthetic',
    external: true, model: 'gpt-6-luna', nativeCwd: '/fixture/work' };
  const pinned = { cardId: card!.id, title: card!.title, reference: `forkwise:card/${project.id}/${card!.id}` };
  let sent = false;
  await page.route('**/api/agent-chat/**', route => {
    const endpoint = new URL(route.request().url()).pathname.split('/').at(-1);
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (endpoint === 'conversations') return route.fulfill({ json: { conversations: [row], workspaceDirectory: row.nativeCwd } });
    if (endpoint === 'material-status') return route.fulfill({ json: { state: 'pending', count: 1 } });
    if (endpoint === 'turns') sent = true;
    return route.fulfill({ json: { ...row, pinnedCards: [pinned], busy: false, messages: [
      { id: 'reply', role: 'assistant', text: sent ? '已核对该财报。' : '先前研究记录。' },
    ] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const pins = chat.getByRole('region', { name: '本对话固定' });
  const draft = chat.getByRole('textbox', { name: '消息' });
  const close = chat.getByRole('button', { name: '关闭对话面板' });
  await pins.getByText('已固定 1 项', { exact: true }).click();
  await draft.fill(Array.from({ length: 12 }, (_, n) => `请核对合成财报的第 ${n + 1} 行。`).join('\n'));
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const review = chat.getByRole('region', { name: '确认材料外传' });
  await expect(review).toBeVisible();
  await page.setViewportSize({ width: 320, height: 370 });
  await expect(close).toBeInViewport();
  await expect(draft).toBeInViewport({ ratio: 0.8 });
  await expect(chat.getByRole('log')).toBeInViewport();
  await expect(pins.locator('details')).toHaveAttribute('open', '');
  await review.getByRole('checkbox').check();
  await review.getByRole('button', { name: '确认并发送', exact: true }).click();
  await expect(chat.getByRole('log')).toContainText('已核对该财报。');
  await expect(close).toBeInViewport();
  await expect(draft).toBeInViewport();
});

for (const inputRejection of [
  { status: 400, code: 'INVALID_COMMAND', message: '合成校验明确退回，未创建回合。' },
  { status: 413, code: 'TOO_LARGE', message: '内容超过本次保存上限' },
]) test(`外部会话明确退回可在确认卡重试，回执未知须先核对历史（${inputRejection.status}）`, async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const row = { id: 'external-recovery', threadId: 'recovery-thread', external: true, model: 'gpt-6-luna', projectId };
  const writes: unknown[] = [];
  const setupFailures = [
    { code: 'CODEX_CWD_MISMATCH', message: 'Codex 回报的工作目录与项目不符。' },
    { code: 'CODEX_THREAD_UNAVAILABLE', message: '无法启动或恢复这段原生 Codex 会话。' },
  ];
  let stage: 'previous' | 'conflicting' | 'failed' = 'previous';
  let lunaAvailable = true;
  await page.route('**/api/agent-chat/**', async route => {
    const endpoint = new URL(route.request().url()).pathname.split('/').at(-1);
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: lunaAvailable,
      availableModels: lunaAvailable ? ['gpt-6-luna', 'gpt-6.1-terra'] : ['gpt-6.1-terra'] } });
    if (endpoint === 'conversations') return route.fulfill({ json: { conversations: [row] } });
    if (endpoint === 'material-status') return route.fulfill({ json: { state: 'pending', count: 0 } });
    if (endpoint === 'turns') {
      writes.push(route.request().postDataJSON());
      if (writes.length === 1) return route.fulfill({ status: inputRejection.status, json: { code: inputRejection.code, message: inputRejection.message } });
      if (writes.length === 2) {
        lunaAvailable = false;
        return route.fulfill({ status: 503, json: { code: 'CODEX_MODEL_UNAVAILABLE', message: '当前 Codex 模型列表未提供 gpt-6-luna。' } });
      }
      if (writes.length === 3) return route.fulfill({ status: 503, json: { code: 'CODEX_MODEL_MISMATCH', message: '见岔只允许 gpt-6.1-terra，本轮未发送。' } });
      const setupFailure = setupFailures[writes.length - 4];
      if (setupFailure) return route.fulfill({ status: 503, json: setupFailure });
      if (writes.length === 6) return route.fulfill({ status: 503, json: { code: 'CODEX_DISPATCH_NOT_STARTED', message: '合成原生连接暂不可用。' } });
      if (writes.length === 7) return route.fulfill({ status: 503, json: { code: 'CODEX_UNAVAILABLE', message: '合成发送回执未知。' } });
    } else expect(endpoint).toBe(row.id);
    return route.fulfill({ headers: { 'x-test-stage': stage }, json: { ...row, busy: false,
      messages: [{ id: 'turn-status-earlier', role: 'turn-status', text: '较早一轮已中断。', turnStatus: 'interrupted' },
        ...(stage === 'failed' ? [{ id: 'recorded-reply', role: 'assistant', text: '回读已找到本轮保留的合成内容。' }] : [])],
      ...(stage === 'previous' && { nativeTurn: { id: 'previous-terminal', status: 'completed' } }),
      ...(stage === 'conflicting' && { error: '新回合的合成终态正在核验。' }),
      ...(stage === 'failed' && { nativeTurn: { id: 'new-terminal', status: 'failed' }, error: '本轮合成生成失败。' }),
    } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息' });
  const review = chat.getByRole('region', { name: '确认材料外传' });
  const confirm = review.getByRole('button', { name: '确认并发送', exact: true });
  const agree = review.getByRole('checkbox');
  const meta = chat.getByRole('group', { name: 'Codex 运行状态' });
  await draft.fill('回执核对的合成问题');
  await draft.press('Enter');
  await review.getByRole('button', { name: '拒绝外传', exact: true }).click();
  await expect(chat.getByRole('status').filter({ hasText: '已拒绝外传，本次未发送。' })).toBeVisible();
  expect(writes).toEqual([]);
  await draft.press('Enter');
  await agree.check();
  await confirm.click();
  await expect(review.getByRole('alert')).toHaveText(inputRejection.message);
  await expect(draft).toHaveText('回执核对的合成问题');
  await expect(agree).toBeChecked();
  const verifyReceipt = review.getByRole('button', { name: '刷新并核对会话' });
  await expect(verifyReceipt).toHaveCount(0);
  await confirm.click();
  await expect(review.getByRole('alert')).toContainText('当前 Codex 模型列表未提供 gpt-6-luna。');
  await expect(draft).toHaveText('回执核对的合成问题');
  await expect(verifyReceipt).toHaveCount(0, { timeout: 2500 });
  await expect(agree).not.toBeChecked();
  await chat.getByRole('button', { name: '本轮模型' }).click();
  await chat.getByRole('menuitemradio', { name: 'Terra' }).click();
  await agree.check();
  await confirm.click();
  await expect(review.getByRole('alert')).toHaveText('见岔只允许 gpt-6.1-terra，本轮未发送。');
  await expect(verifyReceipt).toHaveCount(0);
  await expect(agree).not.toBeChecked();
  for (const failure of setupFailures) {
    await agree.check();
    await confirm.click();
    await expect(review.getByRole('alert')).toHaveText(failure.message);
    await expect(verifyReceipt).toHaveCount(0);
    await expect(agree).not.toBeChecked();
    await expect(draft).toHaveText('回执核对的合成问题');
  }
  await agree.check();
  await confirm.click();
  await expect(review.getByRole('alert')).toHaveText('合成原生连接暂不可用。');
  await expect(verifyReceipt).toHaveCount(0);
  await expect(agree).toBeChecked();
  await expect(draft).toHaveText('回执核对的合成问题');
  await confirm.click();
  await expect(review.getByRole('alert')).toContainText('合成发送回执未知。');
  await expect(meta.getByText('发送结果未确认', { exact: true })).toBeVisible();
  await expect(confirm).toBeDisabled();
  await draft.press('Escape');
  await draft.press('Enter');
  await expect(confirm).toBeDisabled();
  await draft.press('Enter');
  expect(writes).toEqual([
    { text: '回执核对的合成问题', confirmedMaterials: [] }, { text: '回执核对的合成问题', confirmedMaterials: [] },
    ...Array.from({ length: 5 }, () => ({ text: '回执核对的合成问题', model: 'gpt-6.1-terra', confirmedMaterials: [] })),
  ]);
  await verifyReceipt.click();
  await expect(chat.getByRole('alert').filter({ hasText: '尚未读到上一轮之后经核对的回合结果' })).toBeVisible();
  await expect(confirm).toBeDisabled();
  stage = 'conflicting';
  // 前一阶段的后台回读可能仍在途。只核对本阶段的响应，正文单独断言。
  const conflictingRead = page.waitForResponse(response =>
    new URL(response.url()).pathname.endsWith('/' + row.id) && response.headers()['x-test-stage'] === 'conflicting');
  await verifyReceipt.click();
  expect(await (await conflictingRead).json()).not.toHaveProperty('nativeTurn');
  await expect(chat.getByRole('alert').filter({ hasText: '尚未读到上一轮之后经核对的回合结果' })).toBeVisible();
  await expect(verifyReceipt).toBeEnabled();
  await expect(confirm).toBeDisabled();
  stage = 'failed';
  await verifyReceipt.click();
  await expect(chat.getByRole('log')).toContainText('回读已找到本轮保留的合成内容。');
  await expect(meta.getByText('本轮失败', { exact: true })).toBeVisible({ timeout: 5000 });
  await expect(meta.getByText('发送结果未确认', { exact: true })).toHaveCount(0);
  await expect(agree).toBeEnabled();
  await expect(agree).not.toBeChecked();
  await expect(confirm).toBeDisabled();
  await expect(draft).toHaveText('回执核对的合成问题');
  await agree.check();
  await expect(confirm).toBeEnabled();
  expect(writes).toHaveLength(7);
});

test('外部确认回读发现固定材料同数替换时收回旧授权', async ({ page, workspace }) => {
  await place(page, '旧固定卡', 160, 210);
  await place(page, '新分区的成员卡', 565, 240);
  const { project, cards } = await workspace.state();
  const old = cards.find(card => card.title === '旧固定卡')!;
  const member = cards.find(card => card.title === '新分区的成员卡')!;
  const { x, y, width, height } = member.item.pose;
  const frameId = 'synthetic-review-frame';
  await workspace.execute(page, { type: 'frame.create', projectId: project.id, commandId: crypto.randomUUID(),
    expected: { frame: null, groups: {}, containment: { [member.item.id]: null }, poses: { [member.item.id]: member.item.versionId } },
    payload: { id: frameId, itemIds: [member.item.id], pose: { x: x - 10, y: y - 10, width: width + 20, height: height + 20 } } });
  const frame = (await workspace.state()).frames!.find(item => item.id === frameId)!;
  // 先让画布同步新分区，避免初次回读在确认点击前切换固定材料。
  await expect(page.getByRole('group', { name: `分区：${frame.name}`, exact: true })).toBeVisible();
  const row = { id: 'changed-pin', threadId: 'change-thread', external: true, model: 'gpt-6-luna', projectId: project.id };
  let pinned = old.id;
  let holdCheck = false;
  const readStarted = Promise.withResolvers<void>(), readRelease = Promise.withResolvers<void>();
  const sentPins: string[] = [];
  await page.route('**/api/agent-chat/**', async route => {
    const endpoint = new URL(route.request().url()).pathname.split('/').at(-1);
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (endpoint === 'conversations') return route.fulfill({ json: { conversations: [row] } });
    if (endpoint === 'material-status') return route.fulfill({ json: { state: 'pending', count: 1 } });
    if (endpoint === 'turns') sentPins.push(pinned);
    else {
      expect(endpoint).toBe(row.id);
      if (holdCheck) {
        holdCheck = false;
        readStarted.resolve();
        await readRelease.promise;
      }
    }
    return route.fulfill({ json: { ...row, busy: false,
      messages: sentPins.length ? [{ id: 'updated-reply', role: 'assistant', text: '合成回合已记录。' }] : [],
      ...(pinned === frameId ? { pinnedObjects: [{ kind: 'frame', id: frameId, title: frame.name }] } :
        { pinnedCards: [{ cardId: old.id, title: old.title, reference: `forkwise:card/${project.id}/${old.id}` }] }) } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息' });
  await draft.fill('只使用本轮经核对的固定卡');
  await draft.press('Enter');
  const review = chat.getByRole('region', { name: '确认材料外传' });
  const materialList = review.getByRole('list', { name: '本轮选定材料' });
  const agree = review.getByRole('checkbox');
  const confirm = review.getByRole('button', { name: '确认并发送', exact: true });
  await expect(materialList).toHaveText(old.title);
  await agree.check();
  pinned = frameId;
  await confirm.click();
  await expect(review.getByRole('alert')).toContainText('目标会话或本轮材料已变化');
  await expect(materialList).toHaveText(frame.name);
  await expect(agree).not.toBeChecked();
  await expect(confirm).toBeDisabled();
  await expect(draft).toHaveText('只使用本轮经核对的固定卡');
  expect(sentPins).toEqual([]);
  try {
    await agree.check();
    holdCheck = true;
    await confirm.click();
    await readStarted.promise;
    await review.getByRole('button', { name: '取消', exact: true }).click();
  } finally { readRelease.resolve(); }
  await expect(review).toHaveCount(0);
  await expect(draft).toHaveText('只使用本轮经核对的固定卡');
  expect(sentPins).toEqual([]);
  await draft.press('Enter');
  await expect(agree).not.toBeChecked();
  await agree.check();
  await workspace.execute(page, { type: 'body.edit', projectId: project.id, commandId: crypto.randomUUID(), expected: member.body.versionId,
    payload: { id: member.id, blocks: [{ id: 'frame-member-revision', type: 'text', text: '分区成员正文换版' }] } });
  expect((await workspace.state()).frames!.find(item => item.id === frameId)!.versionId).toBe(frame.versionId);
  await expect(agree).not.toBeChecked();
  await expect(confirm).toBeDisabled();
  await agree.check();
  await confirm.click();
  await expect(chat.getByRole('log')).toContainText('合成回合已记录。');
  expect(sentPins).toEqual([frameId]);
});

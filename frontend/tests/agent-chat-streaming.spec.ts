import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chatMenuAction, chooseConversation, conversationSwitcher, openConversationList } from './agent-chat-header-fixture';
import { createTestProject, projectFixtureHome } from './project-fixture';
import { expect, test } from './writing-board-fixture';

test.use({ codexStreamingFixture: true });

const detailPath = (url: URL) => /^\/api\/agent-chat\/conversations\/[a-f0-9-]+$/u.test(url.pathname);
const previewPath = /\/preview\?projectId=/u;

test('正式右栏在原回合更新工具活动，展开时保留焦点和阅读位置', async ({ page, workspace }) => {
  await page.setViewportSize({ width: 390, height: 650 });
  const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
  const settings = join(nativeHome, 'fixture-models.json');
  writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), contextUsage: 100_000 }), { mode: 0o600 });
  await page.evaluate(() => {
    const fetchWithNetwork = window.fetch;
    window.fetch = (input, init) => {
      if (typeof input !== 'string' || !input.includes('/preview?projectId=')) return fetchWithNetwork(input, init);
      const controller = new AbortController();
      const signal = init?.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
      window.addEventListener('fixture-tool-disconnected', () => controller.abort(), { once: true, signal });
      return fetchWithNetwork(input, { ...init, signal });
    };
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  const sent = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/turns?projectId='));
  const subscribed = page.waitForResponse(response => previewPath.test(response.url()) && response.ok());
  await chat.getByRole('textbox', { name: '消息', exact: true }).fill('查看本轮工具活动');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const { id, threadId } = await (await sent).json();
  await subscribed;
  const signal = join(nativeHome, threadId + '-context-events');
  const command = { type: 'commandExecution', id: 'browser-tool', command: 'printf synthetic', status: 'inProgress' };
  const start = { method: 'item/started', params: { item: command } };
  const emit = (...events: object[]) => {
    writeFileSync(signal + '.tmp', JSON.stringify(events), { mode: 0o600 });
    renameSync(signal + '.tmp', signal);
  };
  emit(start);
  const row = transcript.getByRole('button', { name: /命令执行.*printf synthetic/u });
  await expect(row).toHaveAttribute('aria-expanded', 'false', { timeout: 5_000 });
  await expect(row).toContainText('执行中');
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(row).toBeFocused();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  const detail = row.locator('..').getByLabel('完整工具记录');
  await expect(detail).toContainText(command.command);
  await detail.focus();
  const scrollTop = await transcript.evaluate(node => node.scrollTop);
  const completion = { method: 'item/completed', persist: true, params: { item: {
    ...command, status: 'failed', exitCode: 7, aggregatedOutput: '合成工具失败输出\n' + '合成输出行\n'.repeat(30),
  } } };
  emit(start, completion, start);
  await expect(row).toContainText('失败');
  await expect(row).toHaveCount(1);
  await expect(detail).toContainText('合成工具失败输出');
  await expect(detail).toBeFocused();
  expect(await transcript.evaluate(node => node.scrollTop)).toBe(scrollTop);
  await detail.evaluate(node => { node.scrollTop = 140; });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  await editor.focus();

  const release = Promise.withResolvers<void>();
  await page.route(detailPath, async route => {
    await release.promise;
    await route.continue();
  });
  try {
    const disconnected = page.waitForEvent('requestfailed', { predicate: request => previewPath.test(request.url()) });
    await page.evaluate(() => window.dispatchEvent(new Event('fixture-tool-disconnected')));
    await disconnected;
    await expect(row).toHaveCount(0);
  } finally { release.resolve(); }
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(editor).toBeFocused();
  await expect.poll(() => detail.evaluate(node => node.scrollTop)).toBe(140);
  await page.unroute(detailPath);

  const file = { type: 'fileChange', id: 'browser-file-tool', status: 'completed', changes: [
    { path: 'synthetic-before.txt', kind: { type: 'update', move_path: 'synthetic-after.txt' }, diff: '+synthetic' },
  ] };
  emit(start, completion, start, { method: 'item/completed', persist: true, params: { item: file } });
  const fileRow = transcript.getByRole('button', { name: /文件变更.*synthetic-before.txt.*已完成/u });
  await expect(fileRow).toHaveAttribute('aria-expanded', 'false');
  await detail.focus();
  writeFileSync(join(nativeHome, threadId + '-second'), '', { mode: 0o600 });
  writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
  await expect(transcript.getByRole('separator', { name: '本轮已完成' })).toBeVisible();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(detail).toBeFocused();
  await expect(fileRow).toBeVisible();

  await workspace.restart();
  await page.reload();
  await page.getByRole('button', { name: '切换到聊天', exact: true }).click();
  await chooseConversation(chat, id);
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  await expect(row).toContainText('失败');
  await fileRow.press('Enter');
  await expect(fileRow.locator('..').getByLabel('完整工具记录')).toContainText('移动至 synthetic-after.txt');
  await (await chatMenuAction(chat, '搜索本对话')).click();
  const search = chat.getByRole('search', { name: '搜索本对话' });
  await search.getByRole('searchbox').fill('printf synthetic');
  await search.getByRole('option', { name: /printf synthetic/u }).click();
  await expect(row.locator('..')).toBeFocused();
  await expect(row.locator('..')).toHaveAttribute('data-search-highlight', 'true');
});

test('正式右栏的原生上下文余量随回合、模型、对话、重连和压缩更新', async ({ page, workspace }) => {
  await page.setViewportSize({ width: 390, height: 650 });
  const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
  const settings = join(nativeHome, 'fixture-models.json');
  const defaults = JSON.parse(readFileSync(settings, 'utf8'));
  const terra = { model: 'gpt-6.1-terra', hidden: false, isDefault: false };
  writeFileSync(settings, JSON.stringify({ ...defaults, models: [...defaults.models, terra], contextUsage: 100_000 }), { mode: 0o600 });

  await page.evaluate(() => {
    const fetchWithNetwork = window.fetch;
    window.fetch = (input, init) => {
      if (typeof input !== 'string' || !input.includes('/preview?projectId=')) return fetchWithNetwork(input, init);
      const controller = new AbortController();
      const signal = init?.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
      window.addEventListener('fixture-context-disconnected', () => controller.abort(), { once: true, signal });
      return fetchWithNetwork(input, { ...init, signal });
    };
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const context = chat.getByRole('group', { name: '上下文余量', exact: true });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const firstQuestion = '读取合成模型的上下文余量';
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  await expect(context).toHaveText('未报告', { timeout: 4_000 });
  const stream = page.waitForResponse(response => previewPath.test(response.url()) && response.ok(), { timeout: 10_000 });
  const sent = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/turns?projectId='));
  await editor.fill(firstQuestion);
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const { id, threadId } = await (await sent).json();
  await stream;
  const log = chat.getByRole('log', { name: '对话消息' });
  await expect(log.getByText('正在生成的合成片段', { exact: true })).toBeVisible();
  const last = { totalTokens: 40_000, inputTokens: 30_000, outputTokens: 10_000,
    cachedInputTokens: 0, cacheWriteInputTokens: 0, reasoningOutputTokens: 0 };
  const total = { ...last, totalTokens: 260_000, inputTokens: 250_000 };
  const usage = { total_tokens: 40_000, input_tokens: 30_000, output_tokens: 10_000, cached_input_tokens: 0,
    cache_write_input_tokens: 0, reasoning_output_tokens: 0 };
  const threadUsage = { ...usage, total_tokens: 260_000, input_tokens: 250_000 };
  const signal = join(nativeHome, threadId + '-context-events');
  let events: object[] = [];
  function emit(...next: object[]) {
    events.push(...next);
    writeFileSync(signal + '.tmp', JSON.stringify(events), { mode: 0o600 });
    renameSync(signal + '.tmp', signal);
  }
  const firstReport = {
    method: 'thread/tokenUsage/updated', params: { tokenUsage: { last, total, modelContextWindow: 100_000 } },
    record: { response_id: 'resp_context_browser', usage, turn_token_usage: usage, thread_token_usage: threadUsage },
    count: { last_token_usage: usage, total_token_usage: threadUsage, model_context_window: 100_000, last_usage_includes_reasoning: true },
  };
  emit(firstReport);
  await expect(context).toHaveText('60%');
  await expect(context).toHaveAccessibleDescription(/余量 60%.*占用 40,000 \/ 100,000.*原生累计报告 260,000/u);
  await chat.locator('summary').filter({ hasText: '权限详情' }).focus({ timeout: 5_000 });
  await page.keyboard.press('Tab');
  await expect(context).toBeFocused();

  const release = Promise.withResolvers<void>();
  await page.route(detailPath, async route => {
    await release.promise;
    await route.continue();
  });
  const disconnected = page.waitForEvent('requestfailed', { predicate: request => previewPath.test(request.url()), timeout: 5_000 });
  try {
    await page.evaluate(() => window.dispatchEvent(new Event('fixture-context-disconnected')));
    await disconnected;
    await expect(context).toHaveText('未报告');
  } finally { release.resolve(); }
  await expect(context).toHaveText('60%');
  await page.unroute(detailPath);
  writeFileSync(join(nativeHome, threadId + '-second'), '', { mode: 0o600 });
  writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
  await expect(log.getByRole('separator', { name: '本轮已完成' })).toBeVisible();
  await expect(context).toHaveText('60%');

  await chat.getByRole('button', { name: '本轮模型', exact: true }).click();
  await chat.getByRole('menuitemradio', { name: 'Terra', exact: true }).click();
  await expect(context).toHaveText('未报告');
  await expect(context).toHaveAccessibleDescription(/原生累计报告 260,000/u);
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  await expect(context).toHaveAccessibleDescription('未报告');
  await chooseConversation(chat, id);
  await expect(log.getByText(firstQuestion, { exact: true })).toBeVisible();
  await expect(context).toHaveText('未报告');
  await chat.getByRole('button', { name: '本轮模型', exact: true }).click();
  await chat.getByRole('menuitemradio', { name: 'Luna', exact: true }).click();
  await expect(context).toHaveText('60%');

  const allowRejection = Promise.withResolvers<void>();
  const nextTurn = (url: URL) => url.pathname.endsWith('/' + id + '/turns');
  await page.route(nextTurn, async route => {
    await allowRejection.promise;
    await route.fulfill({ status: 503, json: { code: 'CODEX_DISPATCH_NOT_STARTED', message: '合成派发拒绝' } });
  });
  const dispatch = page.waitForRequest(request => nextTurn(new URL(request.url())), { timeout: 5_000 });
  try {
    await editor.fill('同模型合成新回合');
    await chat.getByRole('button', { name: '发送', exact: true }).click();
    await dispatch;
    await expect(context).toHaveText('未报告', { timeout: 4_000 });
  } finally { allowRejection.resolve(); }
  await expect(context).toHaveText('60%');
  await page.unroute(nextTurn);

  await page.route(nextTurn, route => route.fulfill({ status: 503,
    json: { code: 'CODEX_TURN_UNKNOWN', message: '无法确认发送结果，请重新读取会话后再试。' } }));
  const unknownDispatch = page.waitForResponse(response => response.request().method() === 'POST' &&
    nextTurn(new URL(response.url())), { timeout: 10_000 });
  await editor.fill('同模型合成回执未确认');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const unknownReceipt = await unknownDispatch;
  expect(unknownReceipt.status()).toBe(503);
  expect(unknownReceipt.headers()['x-forkwise-codex-dispatch']).toBeUndefined();
  expect(unknownReceipt.request().postDataJSON().nativeRequestId).toEqual(expect.any(String));
  await expect(chat.getByRole('group', { name: 'Codex 运行状态' }).getByText('发送结果未确认', { exact: true })).toBeVisible();
  await expect(context).toHaveText('未报告', { timeout: 4_000 });
  await page.unroute(nextTurn);

  for (const file of [signal, join(nativeHome, threadId + '-second'), join(nativeHome, threadId + '-finish')]) unlinkSync(file);
  events = [];
  const compactTurn = page.waitForResponse(response => response.request().method() === 'POST' && nextTurn(new URL(response.url())), { timeout: 10_000 });
  await editor.fill('压缩合成对话上下文');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const compactReceipt = await compactTurn;
  expect(compactReceipt.status()).toBe(202);
  expect(await compactReceipt.json()).toMatchObject({ threadId });
  await expect(context).toHaveText('未报告');
  const secondReport = { ...firstReport, record: { ...firstReport.record, response_id: 'resp_context_browser_second' } };
  emit(secondReport);
  await expect(context).toHaveText('60%');
  const item = { id: 'context-compact', type: 'contextCompaction' };
  emit({ method: 'item/started', params: { item } });
  await expect(context).toHaveText('未报告');
  emit({
    method: 'thread/tokenUsage/updated',
    params: { tokenUsage: { last: { totalTokens: 25_000, inputTokens: 0, outputTokens: 0,
      cachedInputTokens: 0, cacheWriteInputTokens: 0, reasoningOutputTokens: 0 }, total, modelContextWindow: 100_000 } },
    compacted: true,
    count: { ...firstReport.count, last_token_usage: { total_tokens: 25_000, input_tokens: 0, output_tokens: 0,
      cached_input_tokens: 0, cache_write_input_tokens: 0, reasoning_output_tokens: 0 } },
  }, { method: 'item/completed', params: { item } });
  await expect(context).toHaveText('75%');
  await expect(context).toHaveAccessibleDescription(/压缩后估计占用 25,000/u);
  writeFileSync(join(nativeHome, threadId + '-second'), '', { mode: 0o600 });
  writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
  await expect(chat.getByText(/原生历史中有见岔无法核实来源的记录/u)).toBeVisible();
  await expect(context).toHaveText('未报告');
  await expect(log.getByText(firstQuestion, { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: '切换到聊天', exact: true }).click();
  await chooseConversation(chat, id);
  await expect(log.getByText(firstQuestion, { exact: true })).toBeVisible();
  await expect(context).toHaveText('未报告');
});

test('正式右栏只允许取消未核验的原生请求，断线后回查同一回执', async ({ page, workspace }) => {
  await page.setViewportSize({ width: 390, height: 650 });
  const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
  const settings = join(nativeHome, 'fixture-models.json');
  writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), streaming: false,
    interactive: 'command', commandApproval: { availableDecisions: ['accept', 'cancel', 'acceptForSession'],
      networkApprovalContext: { host: 'example.test', protocol: 'https' } },
  }), { mode: 0o600 });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  const sent = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/turns?projectId='));
  await chat.getByRole('textbox', { name: '消息', exact: true }).fill('核对这次合成请求');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const turn = await sent;
  expect(turn.status()).toBe(202);
  const { id, projectId, threadId, request, nativeProjectPermissions } = await turn.json();
  const requestPath = '/api/agent-chat/conversations/' + id + '/requests/' + request.token;
  const card = chat.getByRole('region', { name: '原生工具审批' });
  await expect(card.getByRole('heading', { name: '当前无法批准' })).toBeVisible({ timeout: 5_000 });
  const operation = card.getByLabel('原始命令');
  const directory = card.getByLabel('工作目录', { exact: true });
  const reason = card.getByLabel('请求理由');
  const scope = card.getByLabel('请求范围');
  await expect(operation).toHaveText('create synthetic marker');
  await expect(directory).toHaveText(nativeProjectPermissions.cwd);
  await expect(reason).toHaveText('合成工具操作');
  await expect(scope).toContainText('example.test');
  await expect(scope).toContainText('尚未核验');
  await operation.focus();
  for (const field of [directory, reason, scope]) {
    await page.keyboard.press('Tab');
    await expect(field).toBeFocused();
  }
  const forged = await page.request.post(workspace.origin + requestPath,
    { params: { projectId }, headers: { Origin: workspace.origin }, data: { decision: 'accept' } });
  expect(forged.status()).toBe(403);
  expect(await forged.json()).toMatchObject({ code: 'CODEX_TOOL_CONTEXT_BLOCKED' });

  let checkAfterDisconnect = false;
  let submissions = 0;
  const releaseReadback = Promise.withResolvers<void>();
  await page.route(detailPath, async route => {
    if (checkAfterDisconnect) await releaseReadback.promise;
    await route.continue();
  });
  await page.route(url => url.pathname === requestPath, async route => {
    submissions++;
    checkAfterDisconnect = true;
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await route.abort('internetdisconnected');
  });
  try {
    const cancel = card.getByRole('button', { name: '取消本轮' });
    await expect(card.getByRole('button')).toHaveCount(1);
    await page.keyboard.press('Tab');
    await expect(cancel).toBeFocused();
    await cancel.press('Enter');
    await expect(card.getByRole('alert')).toBeVisible();
    await expect(cancel).toBeDisabled();
    expect(submissions).toBe(1);
  } finally {
    releaseReadback.resolve();
  }
  await expect(card.getByText('已提交取消，本轮已中断', { exact: true })).toBeVisible();
  await expect(chat.getByRole('separator', { name: '本轮已中断' })).toBeVisible();
  const history = await page.request.get(workspace.origin + '/api/agent-chat/conversations/' + id, { params: { projectId } });
  expect(await history.json()).toMatchObject({ threadId, messages: expect.arrayContaining([expect.objectContaining({
    approval: { id: request.id, threadId, turnId: request.turnId, itemId: request.itemId,
      requestId: request.requestId, type: 'command', state: 'confirmed', decision: 'cancel' },
  })]) });
  expect(submissions).toBe(1);
});

test('原生未发审批的工具阻断留在正式右栏工具记录', async ({ page, workspace }) => {
  const settings = join(projectFixtureHome(workspace.directory), '.codex', 'fixture-models.json');
  writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), streaming: false, blockedCommand: true }), { mode: 0o600 });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  await chat.getByRole('textbox', { name: '消息', exact: true }).fill('查看被阻止的工具');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  await expect(chat.getByRole('button', { name: /命令执行.*执行被阻止/ })).toBeVisible();
  await expect(chat.getByRole('region', { name: '原生工具审批' })).toHaveCount(0);
  await expect(chat.getByRole('button', { name: '取消本轮' })).toHaveCount(0);
});

test('普通项目真实预检拒绝保留原稿可再发送，已派发回执丢失锁定同一次发送', async ({ page, workspace }) => {
  const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
  const settings = join(nativeHome, 'fixture-models.json');
  const defaults = JSON.parse(readFileSync(settings, 'utf8'));
  const countStarts = () => readFileSync(join(nativeHome, 'fixture-requests'), 'utf8').split('\n')
    .filter(method => method === 'turn/start').length;
  const chatToggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  await chatToggle.click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const status = chat.getByRole('group', { name: 'Codex 运行状态' });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const send = chat.getByRole('button', { name: '发送', exact: true });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  const question = '区分派发前失败和回执丢失';
  await editor.fill(question);
  await expect(send).toBeEnabled();
  const submit = async () => {
    const receipt = page.waitForResponse(response => response.request().method() === 'POST' &&
      response.url().includes('/turns?projectId='));
    await send.click();
    return receipt;
  };
  writeFileSync(settings, JSON.stringify({ ...defaults, inheritedTurn: true }), { mode: 0o600 });
  const rejected = await submit();
  expect(rejected.status()).toBe(503);
  expect(await rejected.json()).toMatchObject({ code: 'CODEX_THREAD_NOT_NEW' });
  expect(countStarts()).toBe(0);
  await expect(status.getByText('发送失败', { exact: true })).toBeVisible({ timeout: 5000 });
  expect(rejected.headers()['x-forkwise-codex-dispatch']).toBe('not-started');
  await expect(editor).toHaveText(question);
  await expect(send).toBeEnabled();

  writeFileSync(settings, JSON.stringify({ ...defaults, loseNativeStartReply: 'beforeRecord' }), { mode: 0o600 });
  const lost = await submit();
  expect(lost.status()).toBe(503);
  expect(await lost.json()).toMatchObject({ code: 'CODEX_NATIVE_DISPATCH_UNCONFIRMED' });
  expect(lost.headers()['x-forkwise-codex-dispatch']).toBeUndefined();
  expect(lost.request().postDataJSON().nativeRequestId).not.toBe(rejected.request().postDataJSON().nativeRequestId);
  await expect(status.getByText('发送结果未确认', { exact: true })).toBeVisible();
  await expect(editor).toHaveText(question);
  await expect(send).toBeDisabled();
  await editor.press('Enter');
  expect(countStarts()).toBe(1);
});

test('正式右栏从原生回合显示实际权限，详情断线时只保留项目绑定目录', async ({ page, workspace }) => {
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  const status = chat.getByRole('group', { name: 'Codex 运行状态' });
  const permissions = status.locator('summary').filter({ hasText: '权限详情' });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  await expect(status.getByText('尚未发送')).toBeVisible({ timeout: 5000 });
  await expect(status.getByText('权限未核验', { exact: true })).toBeVisible();
  const resize = page.getByRole('separator', { name: '调整聊天宽度' });
  await resize.press('Home');
  await expect(resize).toHaveAttribute('aria-valuenow', '320');
  await draft.focus();
  for (let index = 0; index < 8 && !await permissions.evaluate(node => node === document.activeElement); index++)
    await page.keyboard.press('Tab');
  await expect(permissions).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(permissions.locator('..')).toHaveAttribute('open', '');
  const bound = status.getByText('项目绑定目录', { exact: true }).locator('+ dd');
  await expect(bound).toHaveText(/\/Documents\/见岔\/未命名研究$/u);
  await expect(status.getByText('实际权限未核验')).toBeVisible();
  await expect(status.getByText('项目对话默认只读，发送时核验。')).toBeVisible();
  const selection = status.getByRole('combobox', { name: '下一轮权限' });
  expect(await selection.inputValue()).toBe('on-request');
  await selection.selectOption('never');
  await expect(status.getByText('实际权限未核验')).toBeVisible();
  await expect(status.getByText('项目默认', { exact: true }).locator('+ dd')).toHaveText('默认只读 · 按请求审核');
  await expect(status.getByText('下一轮可读范围', { exact: true }).locator('+ dd')).toHaveText('本项目工作目录与必要的运行文件');
  await expect(status.getByText('下一轮工具权限', { exact: true }).locator('+ dd')).toHaveText('禁止写入与联网');
  await expect(status.getByText('下一轮询问规则', { exact: true }).locator('+ dd')).toHaveText('不申请提升权限');
  await page.keyboard.press('Escape');
  await expect(bound).toBeHidden();
  await chat.getByRole('button', { name: '更多对话操作' }).click();
  await chat.getByRole('menuitemcheckbox', { name: '占满内容区' }).click();
  await expect(status.getByText('尚未发送')).toBeVisible();
  await chat.getByRole('button', { name: '还原侧栏' }).click();
  await expect(resize).toHaveAttribute('aria-valuenow', '320');

  let offline = false;
  await page.route(detailPath, route => offline ? route.abort('internetdisconnected') : route.continue());
  await draft.fill('核验合成回合的权限');
  const sent = page.waitForResponse(response => response.request().method() === 'POST' &&
    response.url().includes('/turns?projectId='));
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const receipt = await sent;
  expect(receipt.status()).toBe(202);
  expect(receipt.request().postDataJSON().approvalPolicy).toBe('never');
  const { threadId, activeTurnId, nativeProjectPermissions } = await receipt.json();
  expect(nativeProjectPermissions).toMatchObject({ threadId, turnId: activeTurnId, profile: 'project-read-only', approvalPolicy: 'never' });
  await expect(status.getByText('已核验 · 只读', { exact: true })).toBeVisible();
  await permissions.click();
  await expect(bound).toHaveText(nativeProjectPermissions.cwd);
  await expect(status.getByText('实际工作目录', { exact: true }).locator('+ dd')).toHaveText(nativeProjectPermissions.cwd);
  await expect(status.getByText('工作目录与必要的运行文件', { exact: true })).toBeVisible();
  await expect(status.getByText('禁止写入', { exact: true })).toBeVisible();
  await expect(status.getByText('禁止工具沙箱联网', { exact: true })).toBeVisible();
  await expect(status.getByText('本轮实际权限', { exact: true }).locator('+ dd')).toHaveText('严格只读 · 不申请提升权限');
  await expect(status.getByText('询问', { exact: true }).locator('+ dd')).toHaveText('不申请提升权限');
  await expect(selection).toBeDisabled();
  await expect(transcript.getByText('正在生成的合成片段', { exact: true })).toBeVisible();
  await draft.fill('等待期间保留的草稿');
  await draft.focus();
  const before = await transcript.evaluate(node => node.scrollTop);

  offline = true;
  await expect(status.getByText('回合状态未确认', { exact: true })).toBeVisible();
  await expect(status.getByText('实际权限未核验')).toBeVisible();
  await expect(bound).toBeVisible();
  await expect(status.getByText('已核验 · 只读')).toHaveCount(0);
  await expect(draft).toBeFocused();
  await expect(draft).toHaveText('等待期间保留的草稿');
  expect(await transcript.evaluate(node => node.scrollTop)).toBe(before);

  offline = false;
  await expect(status.getByText('已核验 · 只读', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 340 });
  await expect(permissions).toBeVisible();
  await permissions.focus();
  if (await permissions.locator('..').getAttribute('open') === null)
    await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  const details = status.getByRole('region', { name: '权限范围' });
  await expect(details).toBeFocused({ timeout: 5000 });
  await page.keyboard.press('End');
  await expect.poll(() => details.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(permissions).toBeFocused();
  await expect(details).toBeHidden();
  const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
  writeFileSync(join(nativeHome, threadId + '-second'), '', { mode: 0o600 });
  writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
  await expect(status.getByText('本轮已完成', { exact: true })).toBeVisible();
  await expect(draft).toHaveText('等待期间保留的草稿');
  await page.reload();
  await page.getByRole('button', { name: '切换到聊天', exact: true }).click();
  await expect(status.getByText('本轮已完成', { exact: true })).toBeVisible();
  await expect(status.getByText('已核验 · 只读', { exact: true })).toBeVisible();
  await permissions.click();
  await expect(status.getByText('上轮实际权限', { exact: true }).locator('+ dd')).toHaveText('严格只读 · 不申请提升权限');
  await expect(selection).toBeEnabled();
  await expect(selection).toHaveValue('on-request');
});

test('项目右栏在详情正文更新前接收两段原生正文，最终只保留一条正式回复', async ({ page, workspace }) => {
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  await expect(draft).toBeEditable();

  let releaseDetail = false;
  const first = '正在生成的合成片段';
  let staleDetails = 0;
  let olderDetail: Record<string, unknown> | undefined;
  let serveOlderDetail = false;
  const olderDetailWarning = '收到较早的合成详情';
  await page.route(detailPath, async route => {
    const response = await route.fetch();
    if (!response.ok() || releaseDetail) return route.fulfill({ response });
    const detail = await response.json();
    if (detail.messages.some((message: { text: string }) => message.text === first) && !olderDetail)
      olderDetail = detail;
    if (serveOlderDetail && olderDetail) {
      return route.fulfill({ response, json: { ...olderDetail, approvalWarning: olderDetailWarning } });
    }
    const messages = detail.messages.filter((message: { role: string }) => message.role !== 'assistant');
    if (detail.busy) staleDetails++;
    return route.fulfill({ response, json: { ...detail, messages } });
  });
  const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
  const sent = page.waitForResponse(response => response.request().method() === 'POST' &&
    response.url().includes('/turns?projectId='));
  await draft.fill('合成问题');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const receipt = await sent;
  expect(receipt.status()).toBe(202);
  const { threadId, busy } = await receipt.json();
  expect(busy).toBe(true);
  expect(threadId).toMatch(/^[a-f0-9-]{36}$/u);
  await expect.poll(() => staleDetails).toBeGreaterThan(0);
  const transcript = chat.getByRole('log', { name: '对话消息' });
  const answer = transcript.locator('article[data-message-id]').filter({ hasText: first });
  await expect(answer.locator('.agent-chat-reply')).toHaveText(first, { timeout: 7000 });
  const messageId = await answer.getAttribute('data-message-id');
  await expect.poll(() => !!olderDetail).toBe(true);
  writeFileSync(join(nativeHome, threadId + '-second'), '', { mode: 0o600 });
  await expect(answer).toHaveAttribute('data-message-id', messageId!);
  await expect(answer.locator('.agent-chat-reply')).toHaveText(first + '，第二段。');

  serveOlderDetail = true;
  await expect(chat.getByText(olderDetailWarning, { exact: true })).toBeVisible();
  await expect(answer.locator('.agent-chat-reply')).toHaveText(first + '，第二段。');

  releaseDetail = true;
  writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
  await expect(transcript.getByRole('separator', { name: '本轮已完成' })).toBeVisible();
  await expect(transcript.locator('article[data-role="assistant"]')).toHaveCount(1);
  await expect(answer).toHaveAttribute('data-message-id', messageId!);
  await expect(answer.locator('.agent-chat-reply')).toHaveText(first + '，第二段。');
  expect(readFileSync(join(nativeHome, 'fixture-requests'), 'utf8').split('\n').filter(method => method === 'turn/start')).toHaveLength(1);
  await page.unrouteAll({ behavior: 'wait' });
});

for (const outcome of ['权限已核验', '权限失配'] as const) {
  test('丢失 HTTP 回执后按已完成的严格只读回合结算：' + outcome, async ({ page, workspace }) => {
    const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
    if (outcome === '权限失配') {
      const settings = join(nativeHome, 'fixture-models.json');
      writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), nativeTurnPermission: 'mismatch' }), { mode: 0o600 });
    }
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const status = chat.getByRole('group', { name: 'Codex 运行状态' });
    const editor = chat.getByRole('textbox', { name: '消息', exact: true });
    const selection = status.getByRole('combobox', { name: '下一轮权限' });
    const permissions = status.locator('summary').filter({ hasText: '权限详情' });
    await chat.getByRole('button', { name: '新建对话', exact: true }).click();
    await permissions.click();
    await selection.selectOption('never');
    await permissions.press('Escape');

    let threadId: string | undefined;
    await page.route(url => url.pathname.endsWith('/turns'), async route => {
      const response = await route.fetch();
      expect(response.status()).toBe(202);
      expect(route.request().postDataJSON().approvalPolicy).toBe('never');
      ({ threadId } = await response.json());
      await route.fulfill({ status: 503, json: { code: 'CODEX_NATIVE_DISPATCH_UNCONFIRMED', message: '合成 HTTP 回执未知' } });
    });
    await editor.fill('核对只使用一次的严格权限');
    await chat.getByRole('button', { name: '发送', exact: true }).click();
    await expect.poll(() => threadId).toBeDefined();
    await permissions.click();
    await expect(selection).toBeDisabled();
    await expect(selection).toHaveValue('never');
    writeFileSync(join(nativeHome, threadId + '-second'), '', { mode: 0o600 });
    writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
    await expect(status.getByText('本轮已完成', { exact: true })).toBeVisible();
    if (outcome === '权限失配') {
      await expect(status.getByText('实际权限与所选权限不符')).toBeVisible();
      await expect(selection).toBeDisabled();
      await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeDisabled();
    } else {
      await expect(status.getByText('上轮实际权限', { exact: true }).locator('+ dd')).toHaveText('严格只读 · 不申请提升权限');
      await expect(selection).toBeEnabled();
    }
    await expect(editor).toHaveText('');
    await expect(selection).toHaveValue('on-request');
    expect(readFileSync(join(nativeHome, 'fixture-requests'), 'utf8').split('\n').filter(method => method === 'turn/start')).toHaveLength(1);
    await page.unrouteAll({ behavior: 'wait' });
  });
}

test('原生版本资格未知时仍可使用默认只读', async ({ page, workspace }) => {
  await expect(page).toHaveURL(url => url.origin === workspace.origin);
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  await chat.locator('summary').filter({ hasText: '权限详情' }).click();
  const selection = chat.getByRole('combobox', { name: '下一轮权限' });
  await expect(selection).toBeEnabled();
  await expect(selection).toHaveValue('on-request');
  await expect(selection.getByRole('option', { name: '严格只读 · 不申请提升权限' })).toBeDisabled();
  await expect(chat.getByText('当前仅可选默认只读，严格权限待核验。')).toBeVisible();
});

test('两段独立对话分别恢复自己的预览，跨项目或关闭右栏后读回原会话', async ({ page, workspace }) => {
  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  const status = chat.getByRole('group', { name: 'Codex 运行状态' });
  const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
  const start = async (label: '甲' | '乙') => {
    const created = page.waitForResponse(response => response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/agent-chat/conversations');
    await chat.getByRole('button', { name: '新建对话', exact: true }).click();
    const creation = await created;
    expect(creation.status()).toBe(201);
    const { id } = await creation.json();
    await expect(chat.getByRole('button', { name: '对话列表', exact: true })).toHaveAttribute('data-conversation-id', id);
    await expect(draft).toBeEditable();
    await draft.fill(label + '的合成问题');
    const sent = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/turns?projectId='));
    await chat.getByRole('button', { name: '发送', exact: true }).click();
    const response = await sent;
    expect(response.status()).toBe(202);
    return await response.json() as { id: string; threadId: string };
  };
  const first = (label: string) => '正在生成的合成片段' + label;
  const second = (label: string) => first(label) + '，第二段。';
  const release = (threadId: string, stage: 'second' | 'finish') =>
    writeFileSync(join(nativeHome, threadId + '-' + stage), '', { mode: 0o600 });

  await toggle.click();
  const a = await start('甲');
  await expect(transcript.getByText(first('甲'), { exact: true })).toBeVisible();
  const b = await start('乙');
  expect(b.threadId).not.toBe(a.threadId);
  await expect(transcript.getByText(first('乙'), { exact: true })).toBeVisible();
  await expect(transcript.getByText(first('甲'), { exact: true })).toHaveCount(0);
  release(a.threadId, 'second');
  await draft.fill('乙的下一轮草稿');

  await chooseConversation(chat, a.id);
  await expect(transcript.getByText(second('甲'), { exact: true })).toBeVisible();
  await expect(transcript.getByText(first('乙'), { exact: true })).toHaveCount(0);

  await createTestProject(page, '另一合成项目');
  await expect(transcript.getByText(second('甲'), { exact: true })).toHaveCount(0);
  release(b.threadId, 'second');
  await page.getByRole('tab', { name: '未命名研究' }).click();
  await expect(transcript.getByText(second('甲'), { exact: true })).toBeVisible();

  await toggle.click();
  await expect(chat).toHaveCount(0);
  release(a.threadId, 'finish');
  await toggle.click();
  await expect(transcript.getByRole('separator', { name: '本轮已完成' })).toBeVisible();
  await expect(status.getByText('本轮已完成', { exact: true })).toBeVisible();
  await expect(status.getByText('权限未核验', { exact: true })).toBeVisible();
  await expect(transcript.getByText(second('甲'), { exact: true })).toBeVisible();
  await chooseConversation(chat, b.id);
  await expect(transcript.getByText(second('乙'), { exact: true })).toBeVisible();
  await expect(status.getByText('已核验 · 只读', { exact: true })).toBeVisible();
  await expect(status.getByText('本轮已完成', { exact: true })).toHaveCount(0);
  await expect(draft).toHaveText('乙的下一轮草稿');
  release(b.threadId, 'finish');
  await expect(transcript.getByRole('separator', { name: '本轮已完成' })).toBeVisible();
  expect(readFileSync(join(nativeHome, 'fixture-requests'), 'utf8').split('\n').filter(method => method === 'turn/start')).toHaveLength(2);
});

test('活动 SSE 断线后先用详情读回，重连补最新正文且终态仍从详情确定', async ({ page, workspace }) => {
  await page.evaluate(() => {
    const fetchWithNetwork = window.fetch;
    window.fetch = (input, init) => {
      if (typeof input !== 'string' || !input.includes('/preview?projectId=')) return fetchWithNetwork(input, init);
      const controller = new AbortController();
      const signal = init?.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
      window.addEventListener('fixture-preview-disconnected', () => controller.abort(), { once: true, signal });
      return fetchWithNetwork(input, { ...init, signal });
    };
  });
  let holdDetail = true;
  await page.route(detailPath, async route => {
    const response = await route.fetch();
    if (!holdDetail || !response.ok()) return route.fulfill({ response });
    const detail = await response.json();
    return route.fulfill({ response, json: { ...detail, messages: detail.messages.filter((message: { preview?: boolean }) => !message.preview) } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  await draft.fill('断线中的合成问题');
  const firstStream = page.waitForResponse(response => previewPath.test(response.url()) && response.ok());
  const sent = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/turns?projectId='));
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const receipt = await sent;
  expect(receipt.status()).toBe(202);
  const { threadId } = await receipt.json();
  const prefix = '正在生成的合成片段';
  await expect(transcript.getByText(prefix, { exact: true })).toBeVisible();
  await firstStream;

  const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
  const firstFailure = page.waitForEvent('requestfailed', request => previewPath.test(request.url()));
  const refreshed = page.waitForResponse(response => response.ok() && /\/conversations\/[a-f0-9-]+\?projectId=/u.test(response.url()));
  const resumed = page.waitForResponse(response => response.ok() && previewPath.test(response.url()));
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-preview-disconnected')));
  await firstFailure;
  writeFileSync(join(nativeHome, threadId + '-second'), '', { mode: 0o600 });
  await refreshed;
  const restored = await resumed;
  expect(restored.headers()['content-type']).toBe('text/event-stream');
  await expect(transcript.getByText(prefix + '，第二段。', { exact: true })).toBeVisible();

  holdDetail = false;
  await page.route(previewPath, route => route.abort());
  const secondFailure = page.waitForEvent('requestfailed', request => previewPath.test(request.url()));
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-preview-disconnected')));
  await secondFailure;
  writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
  await expect(transcript.getByRole('separator', { name: '本轮已完成' })).toBeVisible();
  await expect(transcript.getByText(prefix + '，第二段。', { exact: true })).toBeVisible();
  expect(readFileSync(join(nativeHome, 'fixture-requests'), 'utf8').split('\n').filter(method => method === 'turn/start')).toHaveLength(1);
});

const interruptionCases = {
  before: '中断前较早的详情不能截短已经显示的第二段',
  during: '等待中断回执时收到并显示的第二段在确认后仍保留',
  background: '等待中断回执时列表遮住的第二段不会留作已显示片段',
  unverified: '等待中断回执时核验失败的片段在确认后不会复活',
};
for (const [scenario, title] of Object.entries(interruptionCases)) test(title, async ({ page, workspace }) => {
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();

  const first = '正在生成的合成片段';
  const second = first + '，第二段。';
  let olderDetail: object | undefined;
  let holdOldDetail = false;
  let delivered = 0;
  let activeDetails = 0;
  await page.route(detailPath, async route => {
    activeDetails++;
    try {
      const response = await route.fetch();
      if (!response.ok()) return await route.fulfill({ response });
      const detail = await response.json();
      if (detail.messages.some((row: { text: string }) => row.text === first) && !olderDetail) olderDetail = detail;
      if (holdOldDetail && detail.busy && olderDetail) {
        delivered++;
        await route.fulfill({ response, json: olderDetail });
      } else await route.fulfill({ response });
    } finally {
      activeDetails--;
    }
  });
  let sendInterrupt!: () => void;
  const waitForOldRead = new Promise<void>(resolve => { sendInterrupt = resolve; });
  let interruptWaiting = false;
  await page.route('**/interrupt?projectId=*', async route => {
    interruptWaiting = true;
    await waitForOldRead;
    await route.continue();
  });

  const sent = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/turns?projectId='));
  await draft.fill('中断的合成问题');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const receipt = await sent;
  expect(receipt.status()).toBe(202);
  const { threadId } = await receipt.json();
  await expect(transcript.getByText(first, { exact: true })).toBeVisible();
  await expect.poll(() => !!olderDetail).toBe(true);
  const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
  const releaseSecond = () => writeFileSync(join(nativeHome, threadId + '-second'), '', { mode: 0o600 });
  if (scenario === 'before') {
    releaseSecond();
    await expect(transcript.getByText(second, { exact: true })).toBeVisible();
  }

  const assistants = transcript.locator('article[data-role="assistant"]');
  try {
    holdOldDetail = true;
    await chat.getByRole('button', { name: '中断本轮' }).click();
    await expect.poll(() => interruptWaiting).toBe(true);
    if (scenario === 'during') {
      releaseSecond();
      await expect(transcript.getByText(second, { exact: true })).toBeVisible();
    } else if (scenario === 'background') {
      await openConversationList(chat);
      releaseSecond();
      const hiddenReply = chat.locator('.agent-chat-conversation .agent-chat-reply').filter({ hasText: second });
      await expect(hiddenReply).toHaveCount(1);
      await expect(hiddenReply).toBeHidden();
    } else if (scenario === 'unverified') {
      writeFileSync(join(nativeHome, 'fixture-reject-preview-read'), '', { mode: 0o600 });
      releaseSecond();
      await expect(assistants).toHaveCount(0);
    }
    await expect.poll(() => delivered).toBeGreaterThan(1);
  } finally { sendInterrupt(); }
  if (scenario === 'background') {
    await expect(chat.getByRole('separator', { name: '本轮已中断', includeHidden: true })).toHaveCount(1);
    await conversationSwitcher(chat).click();
  }
  await expect(transcript.getByRole('separator', { name: '本轮已中断' })).toBeVisible({ timeout: 10_000 });
  const retained = transcript.getByText('中断前已显示的片段');
  if (scenario === 'unverified') {
    await expect(retained).toHaveCount(0);
    await expect(assistants).toHaveCount(0);
  } else {
    await expect(retained).toBeVisible({ timeout: 4000 });
    if (scenario === 'background') {
      await expect(transcript.getByText(first, { exact: true })).toBeVisible({ timeout: 4000 });
      await expect(transcript.getByText(second, { exact: true })).toHaveCount(0);
    } else await expect(transcript.getByText(second, { exact: true })).toBeVisible({ timeout: 4000 });
  }
  // 终态可先于最后一次详情读取呈现。等在途响应发完再撤拦截，避免与 fulfill 争用同一路由。
  await expect.poll(() => activeDetails).toBe(0);
  await page.unrouteAll({ behavior: 'wait' });
});

test('无新片段时，详情核验失败隐藏旧预览，同一回合恢复后重新显示', async ({ page, workspace }) => {
  const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
  const failRead = join(nativeHome, 'fixture-reject-preview-read');
  let stripPreview = true;
  await page.route(detailPath, async route => {
    if (!stripPreview) return route.continue();
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const detail = await response.json();
    return route.fulfill({ response, json: { ...detail, messages: detail.messages.filter((message: { preview?: boolean }) => !message.preview) } });
  });

  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  const status = chat.getByRole('group', { name: 'Codex 运行状态' });
  const announcements = chat.getByRole('region', { name: '回合状态', exact: true });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  const sent = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/turns?projectId='));
  await chat.getByRole('textbox', { name: '消息', exact: true }).fill('详情核验的合成问题');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const receipt = await sent;
  expect(receipt.status()).toBe(202);
  const { threadId } = await receipt.json();
  const first = transcript.getByText('正在生成的合成片段', { exact: true });
  await expect(first).toBeVisible();
  await expect(status.getByText('已核验 · 只读', { exact: true })).toBeVisible();
  await expect(announcements).toHaveText('Codex 正在处理当前回合…');
  stripPreview = false;
  await page.unrouteAll({ behavior: 'wait' });

  try {
    writeFileSync(failRead, '', { mode: 0o600 });
    await expect(first).toHaveCount(0, { timeout: 4000 });
    await expect(status.getByText('回合状态未确认', { exact: true })).toBeVisible({ timeout: 5000 });
    await expect(status.getByText('权限未核验', { exact: true })).toBeVisible();
    await expect(announcements).toBeEmpty();
    await expect(chat.getByRole('button', { name: '中断本轮' })).toBeVisible();
  } finally {
    unlinkSync(failRead);
  }
  await expect(first).toBeVisible({ timeout: 5000 });
  await expect(status.getByText('已核验 · 只读', { exact: true })).toBeVisible();
  writeFileSync(join(nativeHome, threadId + '-second'), '', { mode: 0o600 });
  writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
  await expect(transcript.getByRole('separator', { name: '本轮已完成' })).toBeVisible();
});

test('原生预览暂时缺少模型时隐藏正文，核验恢复后由详情接续同一回合', async ({ page, workspace }) => {
  const firstText = '正在生成的合成片段';
  let firstDetail: object | undefined;
  let holdDetail = false;
  await page.route(detailPath, async route => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    if (holdDetail && firstDetail) return route.fulfill({ response, json: firstDetail });
    const detail = await response.json();
    if (!firstDetail && detail.messages.some((message: { text: string }) => message.text === firstText)) firstDetail = detail;
    return route.fulfill({ response });
  });

  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  const sent = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/turns?projectId='));
  await chat.getByRole('textbox', { name: '消息', exact: true }).fill('临时缺少模型的合成问题');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const receipt = await sent;
  expect(receipt.status()).toBe(202);
  const { threadId } = await receipt.json();
  const first = transcript.getByText(firstText, { exact: true });
  await expect(first).toBeVisible();
  await expect.poll(() => !!firstDetail).toBe(true);

  const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
  const header = join(nativeHome, threadId + '.json');
  const original = readFileSync(header, 'utf8');
  holdDetail = true;
  try {
    writeFileSync(header, JSON.stringify({ ...JSON.parse(original), model: null }), { mode: 0o600 });
    writeFileSync(join(nativeHome, threadId + '-second'), '', { mode: 0o600 });
    await expect(first).toHaveCount(0);
  } finally {
    writeFileSync(header, original, { mode: 0o600 });
    holdDetail = false;
  }

  await expect(transcript.getByText(firstText + '，第二段。', { exact: true })).toBeVisible({ timeout: 5000 });
  await expect(chat.getByRole('button', { name: '中断本轮' })).toBeVisible();
  writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
  await expect(transcript.getByRole('separator', { name: '本轮已完成' })).toBeVisible();
  await page.unrouteAll({ behavior: 'wait' });
});

for (const scenario of ['失败', '模型改派', '访问失效', '先待批准', '正文后待批准'] as const) {
  test(`正式右栏保持正文订阅时处理${scenario}`, async ({ page, workspace }) => {
    const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
    const settings = join(nativeHome, 'fixture-models.json');
    const behaviors = {
      失败: { failedTurn: true, nativeFailureReason: 'usageLimitExceeded' },
      模型改派: { reroutedModel: 'gpt-6.1-terra' },
      访问失效: {},
      先待批准: { interactive: 'command' },
      正文后待批准: { interactive: 'command', approvalAfterPreview: true },
    };
    writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), ...behaviors[scenario] }), { mode: 0o600 });
    const first = '正在生成的合成片段';
    let holdDetail = false;
    let firstDetail: object | undefined;
    let holdAfterFailedCheck = false;
    const releaseDetail = Promise.withResolvers<void>();
    if (scenario !== '先待批准') await page.route(detailPath, async route => {
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      const detail = await response.json();
      if (holdAfterFailedCheck) await releaseDetail.promise;
      if (holdDetail && firstDetail) return route.fulfill({ response, json: firstDetail });
      const messages = detail.messages.filter((message: { preview?: boolean }) => !message.preview);
      if (detail.messages.some((message: { text: string }) => message.text === first) && !firstDetail)
        firstDetail = { ...detail, messages };
      return route.fulfill({ response, json: { ...detail, messages } });
    });

    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const transcript = chat.getByRole('log', { name: '对话消息' });
    await chat.getByRole('button', { name: '新建对话', exact: true }).click();
    const stream = page.waitForResponse(response => previewPath.test(response.url()) && response.ok());
    const sent = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/turns?projectId='));
    await chat.getByRole('textbox', { name: '消息', exact: true }).fill(scenario + '的合成问题');
    await chat.getByRole('button', { name: '发送', exact: true }).click();
    const receipt = await sent;
    expect(receipt.status()).toBe(202);
    const { threadId } = await receipt.json();
    const opened = await stream;
    expect(opened.headers()['content-type']).toBe('text/event-stream');
    const partial = transcript.getByText(first, { exact: true });
    const status = chat.getByRole('group', { name: 'Codex 运行状态' });

    if (scenario === '先待批准' || scenario === '正文后待批准') {
      if (scenario === '正文后待批准') {
        await expect(partial).toBeVisible();
        writeFileSync(join(nativeHome, threadId + '-approval'), '', { mode: 0o600 });
      }
      const card = transcript.getByRole('region', { name: '原生工具审批' });
      await expect(card.getByRole('heading', { name: '当前无法批准' })).toBeVisible();
      await expect(status.getByText('等待工具审批', { exact: true })).toBeVisible({ timeout: 5000 });
      if (scenario === '先待批准') await expect(transcript.locator('article[data-role="assistant"]')).toHaveCount(0);
      else await expect(partial).toBeVisible();
      await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeDisabled();
      await expect(chat.getByRole('button', { name: '中断本轮' })).toHaveCount(0);
      if (scenario === '正文后待批准') {
        const failRead = join(nativeHome, 'fixture-reject-preview-read');
        writeFileSync(failRead, '', { mode: 0o600 });
        try {
          await expect(partial).toHaveCount(0, { timeout: 4000 });
          holdAfterFailedCheck = true;
          const accepted = page.waitForResponse(response => response.request().method() === 'POST' &&
            new URL(response.url()).pathname.includes('/requests/'));
          await card.getByRole('button', { name: '拒绝', exact: true }).click();
          const action = await accepted;
          expect(action.status()).toBe(200);
          expect(await action.json()).not.toHaveProperty('nativePreviewCheck');
          await expect(card.getByText('正在等待原生确认…', { exact: true })).toBeVisible({ timeout: 4000 });
          await expect(partial).toHaveCount(0);
        } finally {
          unlinkSync(failRead);
          holdAfterFailedCheck = false;
          releaseDetail.resolve();
        }
        await expect(card.getByText('已拒绝')).toBeVisible();
        await expect(partial).toBeVisible({ timeout: 5000 });
      } else {
        await card.getByRole('button', { name: '拒绝', exact: true }).click();
        await expect(card.getByText('已拒绝')).toBeVisible();
      }
      const answer = transcript.getByText(first + '，第二段。', { exact: true });
      if (scenario === '正文后待批准') {
        writeFileSync(join(nativeHome, threadId + '-second'), '', { mode: 0o600 });
        await expect(answer).toBeVisible();
        writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
      }
      await expect(transcript.getByRole('separator', { name: '本轮已完成' })).toBeVisible();
      await expect(answer).toBeVisible();
      await page.unrouteAll({ behavior: 'wait' });
      expect(readFileSync(join(nativeHome, 'fixture-requests'), 'utf8').split('\n').filter(method => method === 'turn/start')).toHaveLength(1);
      return;
    }

    await expect(partial).toBeVisible();
    if (scenario === '访问失效') {
      await page.unrouteAll({ behavior: 'wait' });
      workspace.revoke();
      expect((await page.request.get(opened.url())).status()).toBe(401);
      await expect(page.getByRole('button', { name: 'Codex 对话', exact: true })).toBeDisabled();
      await expect(partial).toHaveCount(0);
      await expect(chat.getByRole('button', { name: '中断本轮' })).toHaveCount(0);
    } else if (scenario === '模型改派') {
      await expect.poll(() => !!firstDetail).toBe(true);
      holdDetail = true;
      try {
        writeFileSync(join(nativeHome, 'fixture-reroute'), '', { mode: 0o600 });
        await expect(partial).toHaveCount(0);
      } finally { holdDetail = false; }
      await expect(chat.getByRole('alert').filter({ hasText: '已隐藏本轮内容' }).first()).toBeVisible();
      await expect(chat.getByRole('button', { name: '中断本轮' })).toHaveCount(0);
      await expect(chat.getByRole('textbox', { name: '消息', exact: true })).toBeEditable();
      await expect(transcript.locator('article[data-role="assistant"]')).toHaveCount(0);
    } else {
      writeFileSync(join(nativeHome, threadId + '-second'), '', { mode: 0o600 });
      writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
      await expect(transcript.getByRole('separator', { name: '本轮失败' })).toBeVisible();
      await expect(status.getByText('本轮失败', { exact: true })).toBeVisible();
      await expect(partial).toHaveCount(0);
      await expect(chat.getByRole('button', { name: '发送', exact: true })).toBeEnabled();
    }
    await page.unrouteAll({ behavior: 'wait' });
    expect(readFileSync(join(nativeHome, 'fixture-requests'), 'utf8').split('\n').filter(method => method === 'turn/start')).toHaveLength(1);
  });
}

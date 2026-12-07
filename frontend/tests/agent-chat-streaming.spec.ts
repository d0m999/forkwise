import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chooseConversation } from './agent-chat-header-fixture';
import { createTestProject, projectFixtureHome } from './project-fixture';
import { expect, test } from './writing-board-fixture';

test.use({ codexStreamingFixture: true });

test('项目右栏在详情正文更新前接收两段原生正文，最终只保留一条正式回复', async ({ page, workspace }) => {
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  await expect(draft).toBeEditable();

  let releaseDetail = false;
  const first = '正在生成的合成片段';
  let staleDetails = 0;
  let olderDetail: object | undefined;
  let serveOlderDetail = false;
  let olderDetailDelivered = false;
  await page.route(url => /^\/api\/agent-chat\/conversations\/[a-f0-9-]+$/u.test(url.pathname), async route => {
    const response = await route.fetch();
    if (!response.ok() || releaseDetail) return route.fulfill({ response });
    const detail = await response.json();
    if (detail.messages.some((message: { text: string }) => message.text === first) && !olderDetail)
      olderDetail = detail;
    if (serveOlderDetail && olderDetail) {
      olderDetailDelivered = true;
      return route.fulfill({ response, json: olderDetail });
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
  await expect.poll(() => olderDetailDelivered).toBe(true);
  await expect(answer.locator('.agent-chat-reply')).toHaveText(first + '，第二段。');

  releaseDetail = true;
  writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
  await expect(transcript.getByRole('separator', { name: '本轮已完成' })).toBeVisible();
  await expect(transcript.locator('article[data-role="assistant"]')).toHaveCount(1);
  await expect(answer).toHaveAttribute('data-message-id', messageId!);
  await expect(answer.locator('.agent-chat-reply')).toHaveText(first + '，第二段。');
  expect(readFileSync(join(nativeHome, 'fixture-requests'), 'utf8').split('\n').filter(method => method === 'turn/start')).toHaveLength(1);
});

test('两段独立对话分别恢复自己的预览，跨项目或关闭右栏后读回原会话', async ({ page, workspace }) => {
  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  const nativeHome = join(projectFixtureHome(workspace.directory), '.codex');
  const start = async (label: '甲' | '乙') => {
    await chat.getByRole('button', { name: '新建对话', exact: true }).click();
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
  await expect(transcript.getByText(second('甲'), { exact: true })).toBeVisible();
  await chooseConversation(chat, b.id);
  await expect(transcript.getByText(second('乙'), { exact: true })).toBeVisible();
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
  const previewPath = /\/preview\?projectId=/u;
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

  await page.route(previewPath, route => route.abort());
  const secondFailure = page.waitForEvent('requestfailed', request => previewPath.test(request.url()));
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-preview-disconnected')));
  await secondFailure;
  writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
  await expect(transcript.getByRole('separator', { name: '本轮已完成' })).toBeVisible();
  await expect(transcript.getByText(prefix + '，第二段。', { exact: true })).toBeVisible();
  expect(readFileSync(join(nativeHome, 'fixture-requests'), 'utf8').split('\n').filter(method => method === 'turn/start')).toHaveLength(1);
});

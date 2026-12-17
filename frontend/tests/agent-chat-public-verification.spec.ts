import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { chatMenuAction, chooseConversation } from './agent-chat-header-fixture';
import { createTestProject, projectFixtureHome } from './project-fixture';
import { expect, test } from './writing-board-fixture';

test.use({ codexStreamingFixture: true, verificationTransport: true });

async function reopenChat(page: Page, chat: Locator) {
  await expect(page.locator('.save-state').getByRole('status', { includeHidden: true })).toHaveText('已保存到本机');
  const toggle = page.getByRole('button', { name: 'Codex 对话', exact: true });
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await expect(chat).toBeVisible();
}

async function sendNativeTurn(page: Page, chat: Locator, fixtureHome: string, text: string) {
  const sent = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/turns?projectId='));
  await chat.getByRole('textbox', { name: '消息', exact: true }).fill(text);
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const result = await (await sent).json() as { id: string; threadId: string; activeTurnId: string };
  expect(result.threadId).toMatch(/^[a-f0-9-]{36}$/u);
  writeFileSync(join(fixtureHome, '.codex', result.threadId + '-second'), '', { mode: 0o600 });
  writeFileSync(join(fixtureHome, '.codex', result.threadId + '-finish'), '', { mode: 0o600 });
  await expect(chat.locator(`[data-message-id="turn-status-${result.activeTurnId}"]`)).toBeVisible();
  return result;
}

function localAccess(directory: string, origin: string) {
  const { url } = JSON.parse(readFileSync(join(directory, 'local-access.json'), 'utf8'));
  return { Origin: origin, Authorization: 'Bearer ' + new URLSearchParams(new URL(url).hash.slice(1)).get('token') };
}

test('正式右栏按次批准 SEC 查证并在同一原生对话读回', async ({ page, workspace, request }) => {
  const before = await workspace.state();
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const fixtureHome = projectFixtureHome(workspace.directory);
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  const { id, threadId } = await sendNativeTurn(page, chat, fixtureHome, '本地提问哨兵');
  await editor.fill('要保留的聊天草稿');
  const secLog = join(fixtureHome, 'sec-requests.jsonl');
  const requests = () => existsSync(secLog) ? readFileSync(secLog, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  const receivedUrl = 'https://data.sec.gov/api/xbrl/companyfacts/CIK0000001234.json';
  const scopePath = (projectId: string, suffix = '') =>
    `${workspace.origin}/api/agent-chat/conversations/${id}/public-verifications${suffix}?projectId=${projectId}`;
  const authentication = () => localAccess(workspace.directory, workspace.origin);
  const preview = async ({ cik = '1234', tag = 'Assets', end = '2024-12-31', known = '2025-03-19' } = {}) => {
    const entry = await chatMenuAction(chat, '公开查证');
    await expect(entry).toBeEnabled();
    await entry.click();
    const form = chat.getByRole('region', { name: '公开查证', exact: true });
    await form.getByLabel('公司 CIK').fill(cik);
    await form.getByLabel('分类体系（taxonomy）').fill('us-gaap');
    await form.getByLabel('指标标签（tag）').fill(tag);
    await form.getByLabel('单位', { exact: true }).fill('USD');
    await form.getByLabel('业务期间末日或时点').fill(end);
    await form.getByLabel('已知截止日（含当天）').fill(known);
    const response = page.waitForResponse(row => row.request().method() === 'POST' && row.url() === scopePath(before.project.id));
    await form.getByRole('button', { name: '预览请求', exact: true }).click();
    const receipt = await (await response).json();
    await expect(form.getByRole('button', { name: '批准并发送一次', exact: true })).toBeEnabled();
    return { form, receiptId: receipt.id as string };
  };

  const refused = await preview();
  await expect(refused.form).toContainText(receivedUrl);
  await expect(refused.form).toContainText('data.sec.gov');
  await expect(refused.form).toContainText('User-Agent');
  await expect(refused.form).toContainText('Accept');
  await expect(refused.form).toContainText('本机匹配范围');
  await expect(refused.form).toContainText('us-gaap:Assets');
  expect(requests()).toEqual([]);
  const invalidDecision = await request.post(scopePath(before.project.id, '/' + refused.receiptId),
    { headers: authentication(), data: { decision: 'approve', url: 'https://example.test/' } });
  expect(invalidDecision.status()).toBe(400);
  expect(requests()).toEqual([]);
  await refused.form.getByRole('button', { name: '拒绝本次查证', exact: true }).click();
  await expect(transcript.getByRole('button', { name: /公开查证.*已拒绝/u })).toBeVisible();
  expect(requests()).toEqual([]);

  const abandoned = await preview();
  await abandoned.form.getByRole('button', { name: '取消查证', exact: true }).click();
  await expect(transcript.getByRole('button', { name: /公开查证.*已取消/u })).toBeVisible();
  expect(requests()).toEqual([]);
  const refusedReplay = await request.post(scopePath(before.project.id, '/' + refused.receiptId), { headers: authentication(), data: { decision: 'approve' } });
  expect(refusedReplay.status()).toBe(409);

  const approved = await preview();
  const approvePath = scopePath(before.project.id, '/' + approved.receiptId);
  // Lose the decision response after the service receives it. Readback must never resubmit it.
  await page.route(approvePath, async route => {
    expect((await route.fetch()).ok()).toBe(true);
    await route.abort('internetdisconnected');
  }, { times: 1 });
  await approved.form.getByRole('button', { name: '批准并发送一次', exact: true }).click();
  const matched = transcript.getByRole('button', { name: /公开查证.*已取得披露/u });
  await expect(matched).toBeVisible();
  await expect(matched).toHaveAttribute('aria-expanded', 'false');
  await matched.click();
  const details = matched.locator('..').getByRole('region', { name: '公开查证结果' });
  await expect(details).toContainText('9007199254740993');
  await details.getByText('披露版本与位置', { exact: true }).click();
  await expect(details).toContainText('0000001234-25-000001');
  await expect(details).toContainText('/facts/us-gaap/Assets/units/USD/0/val');
  await expect(editor).toHaveText('要保留的聊天草稿');
  const replay = await request.post(approvePath, { headers: authentication(), data: { decision: 'approve' } });
  expect(replay.ok()).toBe(true);
  expect(requests()).toEqual([{ url: receivedUrl, method: 'GET', redirect: 'error',
    headers: { accept: 'application/json', 'user-agent': 'Forkwise fixture contact@example.test' }, body: null }]);
  expect(await workspace.state()).toEqual(before);

  for (const [input, outcome] of [
    [{ tag: 'UnknownConcept' }, '无覆盖'],
    [{ end: '2022-12-31' }, '无结果'],
    [{ end: '2025-12-31' }, '证据不足'],
    [{ cik: '9999' }, '访问失败'],
  ] as const) {
    const draft = await preview(input);
    await draft.form.getByRole('button', { name: '批准并发送一次', exact: true }).click();
    await expect(transcript.getByRole('button', { name: new RegExp(`公开查证.*${outcome}`, 'u') })).toBeVisible();
  }
  expect(requests()).toHaveLength(5);
  expect(await workspace.state()).toEqual(before);

  const neverApproved = await preview();
  await page.reload();
  await reopenChat(page, chat);
  await chooseConversation(chat, id);
  await expect(transcript.getByRole('button', { name: /公开查证.*已预览/u })).toBeVisible();
  expect(requests()).toHaveLength(5);

  await createTestProject(page, '另一项目');
  const projects = await (await request.get(workspace.origin + '/api/mapping/projects', { headers: authentication() })).json() as { id: string }[];
  const other = projects.find(row => row.id !== before.project.id)?.id;
  expect(other).toBeDefined();
  expect((await request.get(scopePath(other!), { headers: authentication() })).status()).toBe(404);
  expect((await request.post(scopePath(other!, '/' + approved.receiptId),
    { headers: authentication(), data: { decision: 'approve' } })).status()).toBe(404);
  expect((await request.get(scopePath(other!, '/' + approved.receiptId + '/source'),
    { headers: authentication() })).status()).toBe(404);
  expect(requests()).toHaveLength(5);
  await page.getByRole('tab', { name: '未命名研究', exact: false }).click();
  await reopenChat(page, chat);
  await chooseConversation(chat, id);
  const removePath = `${workspace.origin}/api/agent-chat/conversations/${id}/remove?projectId=${before.project.id}`;
  expect((await request.post(removePath, { headers: authentication(), data: {} })).ok()).toBe(true);
  expect((await request.get(scopePath(before.project.id), { headers: authentication() })).status()).toBe(404);
  const restored = await request.post(`${workspace.origin}/api/agent-chat/external?projectId=${before.project.id}`,
    { headers: authentication(), data: { threadId } });
  expect(restored.ok()).toBe(true);
  expect(await restored.json()).toMatchObject({ id, threadId, projectId: before.project.id });
  const revoked = await request.post(scopePath(before.project.id, '/' + neverApproved.receiptId),
    { headers: authentication(), data: { decision: 'approve' } });
  expect(revoked.status()).toBe(409);
  const afterRestore = await request.get(scopePath(before.project.id), { headers: authentication() });
  expect(await afterRestore.json()).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: neverApproved.receiptId, state: 'expired' }),
    expect.objectContaining({ id: approved.receiptId, state: 'finished' }),
  ]));
  expect((await request.get(scopePath(before.project.id, '/' + approved.receiptId + '/source'),
    { headers: authentication() })).ok()).toBe(true);
  expect(requests()).toHaveLength(5);

  // 移除和恢复由测试直接调用 API。若界面在两者之间读到 404，须从界面刷新已恢复的对话。
  await (await chatMenuAction(chat, '刷新')).click();
  await expect(transcript.getByText('本地提问哨兵', { exact: true })).toBeVisible();
  await expect(transcript.getByRole('button', { name: /公开查证.*预览已失效/u })).toBeVisible();
  expect(requests()).toHaveLength(5);
  const pendingAtRestart = await request.post(scopePath(before.project.id), { headers: authentication(), data: {
    cik: '1234', taxonomy: 'us-gaap', tag: 'Assets', unit: 'USD', periodStart: null,
    periodEnd: '2024-12-31', knownByDate: '2025-03-19',
  } });
  expect(pendingAtRestart.ok()).toBe(true);
  const { id: pendingAtRestartId } = await pendingAtRestart.json();
  writeFileSync(join(fixtureHome, 'sec-hold-request'), '', { mode: 0o600 });
  const interrupted = await preview();
  await interrupted.form.getByRole('button', { name: '批准并发送一次', exact: true }).click();
  await expect.poll(requests).toHaveLength(6);
  await expect(transcript.getByRole('button', { name: /公开查证.*查证中/u })).toBeVisible();
  const removing = await request.post(removePath, { headers: authentication(), data: {} });
  expect(removing.status()).toBe(409);
  expect((await removing.json()).code).toBe('PUBLIC_VERIFICATION_ACTIVE');

  await workspace.restart();
  await workspace.open(page);
  await page.getByRole('tab', { name: '未命名研究', exact: false }).click();
  await reopenChat(page, chat);
  await chooseConversation(chat, id);
  await expect(transcript.getByText('本地提问哨兵', { exact: true })).toBeVisible();
  await matched.click();
  await expect(details).toContainText('9007199254740993');
  const link = await details.getByRole('link', { name: '下载查证原文' }).getAttribute('href');
  const source = await request.get(new URL(link!, workspace.origin).href, { headers: authentication() });
  expect(source.ok()).toBe(true);
  expect(source.headers()['content-disposition']).toBe('attachment; filename="SEC-companyfacts-CIK0000001234.json"');
  const bytes = await source.body();
  expect(bytes.toString()).toContain('9007199254740993');
  await details.getByText('访问回执', { exact: true }).click();
  await expect(details).toContainText(createHash('sha256').update(bytes).digest('hex'));
  await expect(transcript.getByRole('button', { name: /公开查证.*查证结果未确认/u })).toBeVisible();
  await expect(transcript.getByRole('button', { name: /公开查证.*预览已失效/u })).toHaveCount(2);
  const repeat = await request.post(scopePath(before.project.id, '/' + interrupted.receiptId),
    { headers: authentication(), data: { decision: 'approve' } });
  expect(repeat.ok()).toBe(true);
  expect((await repeat.json()).state).toBe('unconfirmed');
  const expired = await request.post(scopePath(before.project.id, '/' + pendingAtRestartId),
    { headers: authentication(), data: { decision: 'approve' } });
  expect(expired.status()).toBe(409);
  expect(requests()).toHaveLength(6);
});

test('同一预览在断线后可继续审批，查证保持第一轮的位置和展开状态', async ({ page, workspace, request }) => {
  const { project } = await workspace.state();
  const fixtureHome = projectFixtureHome(workspace.directory);
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  await reopenChat(page, chat);
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  const first = await sendNativeTurn(page, chat, fixtureHome, '首轮查证相关问题');
  const api = `${workspace.origin}/api/agent-chat/conversations/${first.id}/public-verifications`;
  const projectScope = '?projectId=' + project.id;
  const headers = localAccess(workspace.directory, workspace.origin);
  const prepared = await request.post(api + projectScope, { headers, data: {
    cik: '1234', taxonomy: 'us-gaap', tag: 'Assets', unit: 'USD', periodStart: null,
    periodEnd: '2024-12-31', knownByDate: '2025-03-19',
  } });
  expect(prepared.ok()).toBe(true);
  const receipt = await prepared.json();
  const sent: string[] = [];
  page.on('request', row => {
    if (row.method() === 'POST' && row.url().startsWith(api)) sent.push(row.url());
  });

  await page.reload();
  await reopenChat(page, chat);
  await chooseConversation(chat, first.id);
  // 先等原回合读回，避免在查证记录还未归入该回合时展开临时的对话级记录。
  await expect(transcript.locator(`[data-message-id="turn-status-${first.activeTurnId}"]`)).toBeVisible();
  const pending = transcript.getByRole('button', { name: /公开查证.*已预览/u });
  const resume = pending.locator('..').getByRole('button', { name: '继续确认原预览' });
  await pending.click();
  await expect(resume).toBeEnabled();
  const readFailed = page.waitForEvent('requestfailed', { predicate: row => row.url() === api + projectScope && row.method() === 'GET' });
  const restoreRead = Promise.withResolvers<void>();
  let reads = 0;
  const failOneRead = async (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET') return route.continue();
    if (++reads === 1) return route.abort('internetdisconnected');
    await restoreRead.promise;
    return route.continue();
  };
  await page.route(api + projectScope, failOneRead);
  try {
    await (await chatMenuAction(chat, '刷新')).click();
    await readFailed;
    await expect(transcript.getByText('暂时无法读取公开查证回执。')).toBeVisible();
    await expect(pending).toHaveAttribute('aria-expanded', 'true');
    await expect(resume).toBeDisabled();
  } finally { restoreRead.resolve(); }
  await expect(resume).toBeEnabled();
  await page.unroute(api + projectScope, failOneRead);

  const decision = api + '/' + receipt.id + projectScope;
  await page.route(decision, route => route.abort('internetdisconnected'), { times: 1 });
  await resume.click();
  const form = chat.getByRole('region', { name: '公开查证', exact: true });
  await expect(form).toContainText('https://data.sec.gov/api/xbrl/companyfacts/CIK0000001234.json');
  await form.getByRole('button', { name: '批准并发送一次', exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(resume).toBeEnabled();
  expect(existsSync(join(fixtureHome, 'sec-requests.jsonl'))).toBe(false);
  await resume.click();
  await form.getByRole('button', { name: '批准并发送一次', exact: true }).click();
  const matched = transcript.getByRole('button', { name: /公开查证.*已取得披露/u });
  await expect(matched).toBeVisible();
  expect(sent).toEqual([decision, decision]);
  expect(readFileSync(join(fixtureHome, 'sec-requests.jsonl'), 'utf8').trim().split('\n')).toHaveLength(1);

  const second = await sendNativeTurn(page, chat, fixtureHome, '第二轮原生问题');
  expect(second.threadId).toBe(first.threadId);
  await page.reload();
  await reopenChat(page, chat);
  await chooseConversation(chat, first.id);
  await expect(matched).toBeVisible();
  await expect(transcript.getByText('第二轮原生问题', { exact: true })).toBeVisible();
  const text = await transcript.innerText();
  expect(text.indexOf('首轮查证相关问题')).toBeLessThan(text.indexOf('已取得披露'));
  expect(text.indexOf('已取得披露')).toBeLessThan(text.indexOf('第二轮原生问题'));
  await matched.click();
  await expect(matched).toHaveAttribute('aria-expanded', 'true');
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  await chooseConversation(chat, first.id);
  await expect(matched).toHaveAttribute('aria-expanded', 'true');
});

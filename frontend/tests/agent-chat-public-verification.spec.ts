import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { chatMenuAction, chooseConversation } from './agent-chat-header-fixture';
import { createTestProject, projectFixtureHome } from './project-fixture';
import { expect, test } from './writing-board-fixture';

test.use({ codexStreamingFixture: true, verificationTransport: true });

test('正式右栏按次批准 SEC 查证并在同一原生对话读回', async ({ page, workspace, request }) => {
  const before = await workspace.state();
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const transcript = chat.getByRole('log', { name: '对话消息' });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  await chat.getByRole('button', { name: '新建对话', exact: true }).click();
  const sent = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes('/turns?projectId='));
  await editor.fill('本地提问哨兵');
  await chat.getByRole('button', { name: '发送', exact: true }).click();
  const { id, threadId } = await (await sent).json();
  expect(threadId).toMatch(/^[a-f0-9-]{36}$/u);
  const fixtureHome = projectFixtureHome(workspace.directory);
  const nativeHome = join(fixtureHome, '.codex');
  writeFileSync(join(nativeHome, threadId + '-second'), '', { mode: 0o600 });
  writeFileSync(join(nativeHome, threadId + '-finish'), '', { mode: 0o600 });
  await expect(transcript.getByRole('separator', { name: '本轮已完成' })).toBeVisible();
  await editor.fill('要保留的聊天草稿');
  const secLog = join(fixtureHome, 'sec-requests.jsonl');
  const requests = () => existsSync(secLog) ? readFileSync(secLog, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  const receivedUrl = 'https://data.sec.gov/api/xbrl/companyfacts/CIK0000001234.json';
  const scopePath = (projectId: string, suffix = '') =>
    `${workspace.origin}/api/agent-chat/conversations/${id}/public-verifications${suffix}?projectId=${projectId}`;
  const authentication = () => {
    const { url } = JSON.parse(readFileSync(join(workspace.directory, 'local-access.json'), 'utf8'));
    return { Origin: workspace.origin, Authorization: 'Bearer ' + new URLSearchParams(new URL(url).hash.slice(1)).get('token') };
  };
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
  if (!await chat.isVisible()) await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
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
  if (!await chat.isVisible()) await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  await chooseConversation(chat, id);
  writeFileSync(join(fixtureHome, 'sec-hold-request'), '', { mode: 0o600 });
  const interrupted = await preview();
  await interrupted.form.getByRole('button', { name: '批准并发送一次', exact: true }).click();
  await expect.poll(requests).toHaveLength(6);
  await expect(transcript.getByRole('button', { name: /公开查证.*查证中/u })).toBeVisible();
  const removing = await request.post(`${workspace.origin}/api/agent-chat/conversations/${id}/remove?projectId=${before.project.id}`,
    { headers: authentication(), data: {} });
  expect(removing.status()).toBe(409);
  expect((await removing.json()).code).toBe('PUBLIC_VERIFICATION_ACTIVE');

  await workspace.restart();
  await workspace.open(page);
  await page.getByRole('tab', { name: '未命名研究', exact: false }).click();
  if (!await chat.isVisible()) await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  await chooseConversation(chat, id);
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
  await expect(transcript.getByRole('button', { name: /公开查证.*预览已失效/u })).toBeVisible();
  const repeat = await request.post(scopePath(before.project.id, '/' + interrupted.receiptId),
    { headers: authentication(), data: { decision: 'approve' } });
  expect(repeat.ok()).toBe(true);
  expect((await repeat.json()).state).toBe('unconfirmed');
  const expired = await request.post(scopePath(before.project.id, '/' + neverApproved.receiptId),
    { headers: authentication(), data: { decision: 'approve' } });
  expect(expired.status()).toBe(409);
  expect(requests()).toHaveLength(6);
});

import { createTestProject } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';

test('仅明确加入的卡出现在本次提问，项目外传被拒后保留草稿与附加项', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true, availableModels: ['gpt-6-luna'] } }));
  await place(page, '合成附加卡', 200, 220);
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  await panel.getByRole('button', { name: '新建对话' }).click();
  await page.getByRole('button', { name: '合成附加卡', exact: true }).click();
  await expect(panel.getByText('本次提问', { exact: true })).toBeHidden();
  await page.getByRole('button', { name: '加入本次提问', exact: true }).click();
  await expect(panel.getByText('本次提问', { exact: true })).toBeVisible();
  await expect(panel.getByText('合成附加卡', { exact: true }).first()).toBeVisible();
  const draft = panel.getByRole('textbox', { name: '消息' });
  await draft.fill('这张合成卡的标题是什么？');
  await expect(draft).toHaveValue('这张合成卡的标题是什么？', { timeout: 2000 });
  await expect(panel.getByRole('button', { name: '发送', exact: true })).toBeEnabled({ timeout: 2000 });
  const result = page.waitForResponse(res => new URL(res.url()).pathname.endsWith('/turns') && res.request().method() === 'POST');
  await panel.getByRole('button', { name: '发送', exact: true }).click();
  expect((await result).status()).toBe(403);
  await expect(draft).toHaveValue('这张合成卡的标题是什么？');
  await expect(panel.getByText('合成附加卡', { exact: true }).first()).toBeVisible();
  await expect(panel.getByRole('log').locator('article')).toHaveCount(0);
});

test('回答只列本轮实际来源，第三项就地展开，用户消息仍能打开原附加卡的最新正文', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const titles = ['主动附加但未被引用', '合成来源甲', '合成来源乙', '合成来源丙'];
  for (const [n, title] of titles.entries()) {
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'thought.create', expected: null,
      payload: { id: 'card-' + n, title, text: '已保存正文 ' + n, x: 100 + n * 200, y: 120 } });
  }
  const cards = (await workspace.state()).cards;
  const label = (i: number) => {
    const card = cards.find(value => value.title === titles[i])!;
    return { cardId: card.id, title: card.title, reference: 'forkwise:card/' + projectId + '/' + card.id, version: card.body.versionId, part: 'body' };
  };
  const chat = { id: crypto.randomUUID(), threadId: crypto.randomUUID(), projectId, model: 'gpt-6-luna' };
  const messages = [
    { id: 'question', role: 'user', text: '合成问题', attached: [label(0)] },
    { id: 'no-source', role: 'assistant', text: '无引用的合成答复' },
    { id: 'answer', role: 'assistant', text: '有三项引用的合成答复', sources: [label(1), label(2), label(3)] },
  ];
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [chat], workspaceDirectory: '/synthetic' } });
    expect(path).toBe('/api/agent-chat/conversations/' + chat.id);
    return route.fulfill({ json: { ...chat, busy: false, messages, pendingCards: [] } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const transcript = page.getByRole('log');
  const user = transcript.locator('article').filter({ hasText: '合成问题' });
  const answer = transcript.locator('article').filter({ hasText: '有三项引用的合成答复' });
  await expect(user.getByText(titles[0]!, { exact: true })).toBeVisible();
  await expect(transcript.locator('article').filter({ hasText: '无引用的合成答复' }).getByText('引用来源')).toHaveCount(0);
  await expect(answer.getByText(titles[0]!, { exact: true })).toHaveCount(0);
  await expect(answer.getByText(titles[1]!, { exact: true })).toBeVisible();
  await expect(answer.getByText(titles[2]!, { exact: true })).toBeVisible();
  await expect(answer.getByText(titles[3]!, { exact: true })).toBeHidden();
  await answer.getByRole('button', { name: /展开其余/ }).click();
  await expect(answer.getByText(titles[3]!, { exact: true })).toBeVisible();
  await user.getByText(titles[0]!, { exact: true }).click();
  await expect(page.getByLabel('卡片正文', { exact: true })).toHaveText('已保存正文 0');
});

test('从收起的聊天加入卡片时切换项目，迟到列表不会在原项目建空对话', async ({ page, workspace }) => {
  const from = (await workspace.state()).project.id;
  await place(page, '留在原项目的卡', 190, 200);
  await createTestProject(page, '另一份合成研究');
  await page.getByRole('tab').filter({ hasText: '未命名研究' }).first().click();
  await page.getByRole('button', { name: '留在原项目的卡', exact: true }).click();
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const oldListServed = Promise.withResolvers<void>();
  const writes: string[] = [];
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (route.request().method() === 'POST') {
      writes.push(url.pathname);
      return route.fulfill({ status: 409, json: { message: '本用例不应创建对话' } });
    }
    if (url.searchParams.get('projectId') === from && url.pathname.endsWith('/conversations')) {
      held.resolve();
      await release.promise;
      try { await route.fulfill({ json: { conversations: [] } }); } finally { oldListServed.resolve(); }
      return;
    }
    return route.continue();
  });
  try {
    await page.getByRole('button', { name: '加入本次提问', exact: true }).click();
    await held.promise;
    await page.getByRole('tab').filter({ hasText: '另一份合成研究' }).click();
    await expect(page.getByRole('tab', { selected: true })).toContainText('另一份合成研究');
    release.resolve();
    await oldListServed.promise;
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(writes).toEqual([]);
  } finally { release.resolve(); }
});

import { chatMenuAction, conversationSwitcher, openConversationList } from './agent-chat-header-fixture';
import { expect, test } from './writing-board-fixture';

test('浏览外部终端候选、翻页和取消均不接入会话，明确选择后打开在无项目范围', async ({ page, workspace }) => {
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const localId = crypto.randomUUID();
  const opened: string[] = [];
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
    expect(url.pathname).toBe('/api/agent-chat/conversations/' + localId);
    expect(url.searchParams.has('projectId')).toBe(false);
    return route.fulfill({ json: { ...entry, busy: false, messages: [{ id: 'answer', role: 'assistant', text: '第二个目录的合成回答' }] } });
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
});

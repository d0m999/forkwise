import { formatCardReference } from '../../backend/src/mapping/card-reference';
import type { ApprovalCard } from '../../backend/src/agent-chat/turn-controls';
import { chooseConversation, conversationSwitcher, openConversationList } from './agent-chat-header-fixture';
import { expect, place, test } from './writing-board-fixture';

for (const source of ['查找对话', '外部筛选']) {
  test(`从${source}用鼠标重看画布引导，Esc 逐层退出并保留对话列表`, async ({ page, workspace }) => {
    const before = await workspace.state();
    await page.route('**/api/agent-chat/**', route => route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith('/status')
        ? { loggedIn: true, modelAvailable: true } : { workspaceDirectory: '/synthetic', conversations: [] },
    }));
    await page.setViewportSize({ width: 1360, height: 900 });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const list = await openConversationList(page.getByRole('complementary', { name: 'Codex 对话' }));
    const search = list.getByRole('searchbox', { name: '查找对话' });
    const external = list.getByRole('checkbox', { name: '外部' });
    await search.fill('保留查询');
    if (source === '外部筛选') {
      await list.getByRole('button', { name: '状态筛选' }).click();
      await external.check();
    }
    await expect(source === '外部筛选' ? external : search).toBeFocused();
    const logo = page.getByRole('button', { name: '项目导航', exact: true });
    const guide = page.getByRole('button', { name: '画布引导', exact: true });
    await logo.click();
    await guide.click();
    await page.getByRole('dialog', { name: '画布引导' }).getByRole('button', { name: '下一步' }).click();
    await page.keyboard.press('Escape');
    await expect(guide).toBeFocused({ timeout: 3000 });
    await page.keyboard.press('Escape');
    await expect(logo).toBeFocused();
    await expect(logo).toHaveAttribute('aria-expanded', 'false');
    await expect(search).toHaveValue('保留查询');
    if (source === '外部筛选') await expect(external).toBeChecked();
    expect(await workspace.state()).toEqual(before);
  });
}

test('320px 矮窗从正式右栏查找对话，组合状态并区分列表反馈', async ({ page, workspace }) => {
  const project = (await workspace.state()).project;
  const first = { id: 'list-history-00000123', title: '供应链 Review', threadId: 'thread-first', projectId: project.id, model: 'gpt-6-luna' };
  const external = { id: 'list-external-00000456', external: true, pendingApproval: true, threadId: 'thread-external', projectId: project.id, model: 'gpt-6-luna' };
  const unscoped = { id: 'list-unscoped-00000789', threadId: null, model: null };
  let status = 200;
  let rows = [first, external];
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const [, , , endpoint, id, action] = url.pathname.split('/');
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (!id) {
      const projectId = url.searchParams.get('projectId');
      expect([null, project.id]).toContain(projectId);
      return route.fulfill({ status: projectId ? status : 200, json: {
        workspaceDirectory: '/synthetic', conversations: projectId ? [...rows, unscoped] : [unscoped, first],
      } });
    }
    if (action === 'material-status') return route.fulfill({ json: { state: 'ready', count: 0 } });
    if (id === external.id) return route.fulfill({ status: 503, json: { message: '合成详情不可用' } });
    return route.fulfill({ json: { ...(id === first.id ? first : unscoped), busy: false, messages: [] } });
  });
  await page.setViewportSize({ width: 320, height: 390 });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const title = chat.getByRole('button', { name: '对话列表', exact: true });
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  await editor.fill('项目草稿');
  await title.press('Enter');
  const list = chat.getByRole('region', { name: '对话列表', exact: true });
  const search = list.getByRole('searchbox', { name: '查找对话' });
  const filters = list.getByRole('button', { name: '状态筛选' });
  const reset = list.getByRole('button', { name: '重置筛选' });
  const row = list.locator('li');
  await expect(search).toBeFocused();
  await expect(title).toHaveAccessibleDescription(new RegExp(first.title));
  await expect(editor).toHaveCount(0);
  await expect(chat.getByRole('log')).toHaveCount(0);
  await expect(row).toHaveCount(2);
  await expect(row.first()).toContainText(first.title);
  await expect(row.first()).toContainText('有草稿');
  await expect(row.last()).toContainText('待核验');
  await expect(row.last()).toContainText('读取失败');
  await expect(row.last()).toContainText('外部');
  await search.fill(' REVIEW ');
  await expect(row).toHaveCount(1);
  await filters.click();
  await list.getByRole('checkbox', { name: '外部' }).check();
  await expect(list.getByText('没有符合筛选条件的对话。')).toBeVisible();
  await list.getByRole('checkbox', { name: '有草稿' }).check();
  await expect(row).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(filters).toBeFocused();
  await reset.click();
  await expect(row).toHaveCount(2);
  await search.fill('list-external');
  await expect(row).toHaveCount(1);
  await expect(row.first()).toContainText('对话 00000456');
  await reset.click();

  const scope = list.getByRole('combobox', { name: '对话范围' });
  await scope.selectOption('none');
  await expect(scope).toBeFocused();
  await expect(row).toHaveCount(1);
  await expect(row.first()).toContainText('对话 00000789');
  await expect(title).toHaveAccessibleDescription(/无项目/);
  await scope.selectOption('current');
  await expect(row).toHaveCount(2);
  await expect(chat).toHaveCSS('width', '320px');

  status = 503;
  await expect(list.getByText('暂时无法读取对话列表。')).toBeVisible();
  await expect(row).toHaveCount(0);
  status = 403;
  await expect(list.getByText('当前对话范围访问受限。')).toBeVisible();
  await expect(title).not.toHaveAttribute('data-conversation-id', first.id);
  await expect(title).not.toHaveAccessibleDescription(new RegExp(first.title));
  await expect(row).toHaveCount(0);
  status = 200;
  rows = [];
  await expect(list.getByText('当前范围暂无对话。')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(title).toBeFocused();
  await expect(list).toHaveCount(0);
});

test('列表往返保留句中引用、反选、固定项和两段对话的阅读位置', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  await workspace.execute(page, { type: 'thought.create', projectId: project.id, commandId: crypto.randomUUID(), expected: null,
    payload: { id: 'list-card', title: '合成财报卡', text: '合成财报正文', x: 80, y: 180 } });
  await page.reload();
  const beta = { id: 'list-draft-beta', projectId: project.id, threadId: 'beta-thread', model: 'gpt-6-luna', title: '项目乙' };
  const alpha = { ...beta, id: 'list-draft-alpha', threadId: 'alpha-thread', title: '项目甲' };
  const pinned = { cardId: 'list-card', reference: formatCardReference(project.id, 'list-card'), title: '固定财报' };
  await page.route('**/api/agent-chat/**', route => {
    const url = new URL(route.request().url());
    const [, , , endpoint, id, action] = url.pathname.split('/');
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (!id) return route.fulfill({ json: { workspaceDirectory: '/synthetic', conversations: [beta, alpha] } });
    if (action === 'material-status') return route.fulfill({ json: { state: 'ready', count: 1 } });
    const row = id === beta.id ? beta : alpha;
    return route.fulfill({ json: { ...row, busy: false, pinnedCards: row === beta ? [pinned] : [],
      messages: Array.from({ length: 44 }, (_, index) => row === beta && (index === 3 || index === 4)
        ? { id: row.id + '-' + index, role: 'tool', text: Array.from({ length: 50 }, (_, line) =>
          '合成工具 ' + index + ' 的输出第 ' + (line + 1) + ' 行').join('\n') }
        : { id: row.id + '-' + index, role: 'assistant', text: row.title + '历史第 ' + (index + 1) + ' 条',
          ...(row === beta && index === 0 && { fixedSnapshot: [{ ...pinned, kind: 'card' }] }),
        }),
    } });
  });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const switcher = conversationSwitcher(chat);
  const draft = chat.getByRole('textbox', { name: '消息', exact: true });
  const log = chat.getByRole('log');
  const pin = chat.getByRole('region', { name: '本对话固定' });
  const fixedSnapshot = log.getByText('本轮固定 1 项', { exact: true });
  const tool = log.getByRole('button', { name: /合成工具 3 的输出第 1 行/ });
  const closedTool = log.getByRole('button', { name: /合成工具 4 的输出第 1 行/ });
  const toolOutput = log.getByLabel('完整工具记录').filter({ hasText: '合成工具 3' });
  const selection = () => draft.evaluate(element => {
    const range = getSelection();
    return range && element.contains(range.anchorNode) && element.contains(range.focusNode)
      ? [range.toString(), range.anchorOffset, range.focusOffset] : null;
  });
  const readFrom = async (top: number) => {
    await log.evaluate(async (element, target) => {
      element.scrollTop = target;
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }, top);
    await expect.poll(() => log.evaluate(element => element.scrollTop)).toBe(top);
  };

  await draft.fill('前文ABCDEF');
  for (let index = 0; index < 6; index++) await draft.press('ArrowLeft');
  await expect.poll(selection).toEqual(['', 2, 2]);
  await chat.getByRole('button', { name: '引用画布卡片' }).click();
  await page.getByRole('listbox', { name: '引用项目卡片' }).getByRole('option', { name: /^合成财报卡/ }).click();
  await expect(draft).toHaveText('前文合成财报卡ABCDEF');
  await expect(pin).toContainText('固定财报');
  await draft.evaluate(element => {
    const trailingText = element.lastChild!;
    getSelection()!.setBaseAndExtent(trailingText, 4, trailingText, 2);
  });
  await expect.poll(selection).toEqual(['CD', 4, 2]);
  await fixedSnapshot.click();
  await tool.click();
  await toolOutput.evaluate(element => { element.scrollTop = 150; });
  await draft.focus();
  await readFrom(180);
  const list = await openConversationList(chat);
  const search = list.getByRole('searchbox', { name: '查找对话' });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: '项目乙', selectionStart: 3, selectionEnd: 3 });
  await page.keyboard.press('Enter');
  await expect(search).toBeFocused();
  await expect(switcher).toHaveAttribute('data-conversation-id', beta.id);
  await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
  await cdp.detach();
  await search.press('Escape');
  await expect(switcher).toBeFocused();
  await expect.poll(() => log.evaluate(element => element.scrollTop)).toBe(180);
  await draft.focus();
  await expect.poll(selection).toEqual(['CD', 4, 2]);
  await expect(pin).toContainText('固定财报');
  await expect(tool).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => toolOutput.evaluate(element => element.scrollTop)).toBe(150);

  await chooseConversation(chat, alpha.id);
  await expect(log.getByText('项目甲历史第 44 条')).toBeInViewport();
  await expect(pin).toHaveCount(0);
  await draft.fill('甲的草稿');
  await readFrom(300);
  await chooseConversation(chat, beta.id);
  await expect(draft).toHaveText('前文合成财报卡ABCDEF');
  await expect(pin).toContainText('固定财报');
  await expect.poll(() => log.evaluate(element => element.scrollTop)).toBe(180);
  await expect(tool).toHaveAttribute('aria-expanded', 'true');
  await expect(closedTool).toHaveAttribute('aria-expanded', 'false');
  await expect(fixedSnapshot.locator('..')).toHaveAttribute('open', '');
  await expect.poll(() => toolOutput.evaluate(element => element.scrollTop)).toBe(150);
  await tool.click();
  await fixedSnapshot.click();
  await readFrom(180);
  await chat.getByRole('button', { name: '关闭对话面板' }).click();
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  await expect(tool).toHaveAttribute('aria-expanded', 'false');
  await expect(fixedSnapshot.locator('..')).not.toHaveAttribute('open');
  await expect.poll(() => log.evaluate(element => element.scrollTop)).toBe(180);
  await draft.focus();
  await expect.poll(selection).toEqual(['CD', 4, 2]);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.insertText('回');
  await expect(draft).toHaveText('前文合成财报卡ABCD回EF');
  await chooseConversation(chat, alpha.id);
  await expect(draft).toHaveText('甲的草稿');
  await expect.poll(() => log.evaluate(element => element.scrollTop)).toBe(300);
});

for (const height of [390, 340]) {
  test(`320×${height} 矮窗当前会话也可直达最早审批，处理后无返回自身入口`, async ({ page, workspace }, testInfo) => {
    const { project } = await workspace.state();
    const row = { id: 'list-current', projectId: project.id, threadId: 'thread-current', model: 'gpt-6-luna', title: '合成审批会话' };
    const first = { id: 'first-current', type: 'command', token: 'checked-first', threadId: row.threadId,
      turnId: 'active-turn', itemId: 'first-item', requestId: 0, state: 'pending',
      description: '合成第一项审批', decisions: ['decline'], approvalAvailable: false,
    } satisfies ApprovalCard;
    const second = { ...first, id: 'second-current', token: 'checked-second', itemId: 'second-item', requestId: 1, description: '合成第二项审批' };
    const decisions: string[] = [];
    let approvals: ApprovalCard[] = [first, second];
    await page.route('**/api/agent-chat/**', async route => {
      const url = new URL(route.request().url());
      const [, , , endpoint, id, action, token] = url.pathname.split('/');
      expect(url.searchParams.get('projectId')).toBe(project.id);
      if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
      if (!id) return route.fulfill({ json: { workspaceDirectory: '/synthetic', conversations: [{ ...row, pendingApproval: !decisions.length }] } });
      if (action === 'requests') {
        expect(token).toBe(first.token);
        expect(route.request().postDataJSON()).toEqual({ decision: 'decline' });
        decisions.push(token);
        const { token: _token, decisions: _decisions, approvalAvailable: _available, ...identity } = first;
        approvals = [{ ...identity, state: 'confirmed', decision: 'decline' }];
      }
      return route.fulfill({ json: { ...row, busy: !decisions.length, activeTurnId: first.turnId,
        messages: approvals.map(approval => ({ id: approval.id, role: 'approval', text: '', approval })),
      } });
    });
    await page.setViewportSize({ width: 320, height });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const list = await openConversationList(chat);
    const action = list.getByRole('button', { name: '查看待批准请求 · 合成审批会话' });
    await expect(list.getByText('待批准 2', { exact: true })).toBeVisible();
    if (height === 340) {
      const filters = list.getByRole('button', { name: '状态筛选' });
      await filters.press('Enter');
      await expect(filters).toHaveAttribute('aria-expanded', 'true');
      await list.getByRole('checkbox', { name: '有草稿' }).focus();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(action).toBeFocused();
    }
    await expect(action).toBeInViewport();
    if (process.env.FORKWISE_119_SCREENSHOTS === '1') await page.screenshot({ path: testInfo.outputPath(`320x${height}-list.png`) });
    await action.press('Enter');
    const firstCard = chat.getByRole('region', { name: '原生工具审批' }).filter({ hasText: first.description });
    await expect(firstCard.getByRole('heading')).toBeFocused();
    await expect(firstCard.getByRole('heading')).toBeInViewport();
    if (process.env.FORKWISE_119_SCREENSHOTS === '1') await page.screenshot({ path: testInfo.outputPath(`320x${height}-approval.png`) });
    await firstCard.getByRole('button', { name: '拒绝', exact: true }).press('Enter');
    await expect(firstCard.getByText('已拒绝', { exact: true })).toBeVisible();
    expect(decisions).toEqual([first.token]);
    await expect(chat.getByRole('button', { name: '返回原草稿' })).toHaveCount(0);
  });
}

test('列表打开时从画布插入引用，去输入区会回到原编辑器', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  await place(page, '合成画布引用', 200, 220);
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const editor = chat.getByRole('textbox', { name: '消息' });
  await chat.getByRole('button', { name: '新建对话' }).click();
  await editor.fill('保留原文');
  await openConversationList(chat);
  await page.getByRole('button', { name: '合成画布引用', exact: true }).click();
  await page.getByRole('button', { name: '加入本次提问', exact: true }).click();
  const go = page.getByRole('button', { name: '去输入区', exact: true });
  await expect(go).toBeVisible();
  await expect(editor).toBeHidden();
  await go.press('Enter');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('保留原文合成画布引用');
  await expect(conversationSwitcher(chat)).toHaveAttribute('aria-expanded', 'false');
});

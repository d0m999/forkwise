import type { Page } from '@playwright/test';
import { chatMenuAction, chooseConversation, conversationSwitcher } from './agent-chat-header-fixture';
import { createTestProject } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';

async function readContext(page: Page, origin: string, projectId: string, conversationId: string) {
  const response = await page.request.get(origin + '/api/agent-chat/conversations/' + conversationId + '/context', { params: { projectId } });
  expect(response.status()).toBe(200);
  return await response.json();
}

test('固定条位于头部下方，取消固定真实保存并能在五秒内恢复原卡', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  await place(page, '本轮财报', 160, 240);
  const state = await workspace.state();
  const cardId = state.cards.find(card => card.title === '本轮财报')!.id;
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  await panel.getByRole('button', { name: '新建对话' }).click();
  const switcher = conversationSwitcher(panel);
  await expect(panel.getByRole('textbox', { name: '消息' })).toBeVisible();
  const id = await switcher.getAttribute('data-conversation-id');
  const persisted = async () => (await readContext(page, workspace.origin, state.project.id, id!)).pinnedCards;
  await page.getByRole('button', { name: '本轮财报', exact: true }).click();
  await page.getByRole('button', { name: '固定到本对话' }).click();
  const pins = panel.getByRole('region', { name: '本对话固定' });
  const summary = pins.locator('summary');
  await expect(summary).toHaveText(/已固定 1 项.*本轮财报/);
  await expect(pins.locator('details')).not.toHaveAttribute('open');
  const header = (await panel.locator('.agent-chat-header').boundingBox())!;
  const bar = (await summary.boundingBox())!;
  expect(bar.height).toBe(36);
  expect(bar.y).toBeCloseTo(header.y + header.height, 0);
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(pins.locator('details')).toHaveAttribute('open', '');
  const remove = pins.getByRole('button', { name: '取消固定本轮财报' });
  await remove.focus();
  await page.keyboard.press('Enter');
  const undo = panel.getByRole('button', { name: '撤销取消固定本轮财报' });
  await expect(undo).toBeFocused({ timeout: 2500 });
  await expect(pins).toHaveCount(0);
  expect(await persisted()).toEqual([]);
  await page.keyboard.press('Space');
  await expect(pins).toContainText('本轮财报');
  expect(await persisted()).toMatchObject([{ cardId }]);
  await expect.poll(async () => await summary.evaluate(node => node === document.activeElement) ||
    await switcher.evaluate(node => node === document.activeElement)).toBe(true);
  await expect(switcher).toHaveAttribute('data-conversation-id', id!);
  await remove.focus();
  await page.keyboard.press('Space');
  await expect(undo).toBeFocused({ timeout: 2500 });
  await expect(undo).toHaveCount(0);
  await expect(switcher).toBeFocused();
  expect(await persisted()).toEqual([]);
});

test('固定区长列表独立滚动，PDF 撤销恢复同一原件及版本并可打开', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  await place(page, '附件所在卡', 160, 240);
  const { project, cards } = await workspace.state();
  const cardId = cards.find(card => card.title === '附件所在卡')!.id;
  const projectId = project.id;
  const command = (type: string, payload: unknown, expected: unknown = null) =>
    workspace.execute(page, { type, payload, expected, projectId, commandId: crypto.randomUUID() });
  const assetId = 'immutable-report-pdf';
  const name = '合成财报原件.pdf';
  await command('asset.save', { id: assetId, name, mime: 'application/pdf', kind: 'file',
    base64: Buffer.from('%PDF-1.4\n').toString('base64') });
  await command('card.attachment.add', { id: cardId, name, assetId }, { attachments: null });
  const extra = Array.from({ length: 7 }, (_, index) => 'fixed-row-' + index);
  for (const [index, id] of extra.entries()) {
    await command('thought.create', { id, title: '合成资料 ' + index, text: '正文', x: 400 + index * 100, y: 240 });
  }
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  await panel.getByRole('button', { name: '新建对话' }).click();
  await expect(panel.getByRole('textbox', { name: '消息' })).toBeVisible();
  const id = (await conversationSwitcher(panel).getAttribute('data-conversation-id'))!;
  const contextPath = '/api/agent-chat/conversations/' + id + '/context';
  const seed = await page.request.post(workspace.origin + contextPath, {
    params: { projectId }, headers: { Origin: workspace.origin }, data: { pin: extra },
  });
  expect(seed.status()).toBe(200);
  await page.locator('.canvas').getByRole('button', { name: '附件所在卡', exact: true }).click();
  await page.getByRole('button', { name: '固定 ' + name + ' 到本对话' }).click();
  const pins = panel.getByRole('region', { name: '本对话固定' });
  await pins.getByText('已固定 8 项', { exact: true }).click();
  const list = pins.getByRole('list');
  await expect(list.getByRole('listitem')).toHaveCount(8);
  const geometry = await list.evaluate(element => {
    element.scrollTop = element.scrollHeight;
    return { height: element.getBoundingClientRect().height, scrollTop: element.scrollTop };
  });
  expect(geometry.height).toBeLessThanOrEqual(160);
  expect(geometry.scrollTop).toBeGreaterThan(0);
  const persisted = async () => (await readContext(page, workspace.origin, projectId, id)).pinnedPdfs;
  const saved = await persisted();
  expect(saved).toMatchObject([{ assetId, name, version: expect.any(String) }]);
  await pins.getByRole('button', { name: '取消固定' + name }).click();
  const undo = panel.getByRole('button', { name: '撤销取消固定' + name });
  await expect(undo).toBeVisible();
  expect(await persisted()).toEqual([]);
  const restored = page.waitForResponse(response => new URL(response.url()).pathname === contextPath &&
    response.request().method() === 'POST' && response.request().postDataJSON().pinPdf === assetId);
  await undo.click();
  expect((await restored).status()).toBe(200);
  expect(await persisted()).toEqual(saved);
  const popupEvent = page.waitForEvent('popup');
  await pins.getByRole('button', { name, exact: true }).click();
  const popup = await popupEvent;
  await expect(panel.getByText(/弹窗被拦截|无法打开原件/)).toHaveCount(0);
  await popup.close();
});

test('失效项只暂移，恢复原卡时仍暂停发送，撤销后带原卡，过期后真实取消', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  const writes: unknown[] = [];
  let turns = 0;
  page.on('request', request => {
    if (request.method() !== 'POST') return;
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/context')) writes.push(request.postDataJSON());
    if (path.endsWith('/turns')) turns++;
  });
  const { project } = await workspace.state();
  const projectId = project.id;
  const cardId = 'recover-fixed-card';
  await workspace.execute(page, { type: 'thought.create', projectId, commandId: crypto.randomUUID(), expected: null,
    payload: { id: cardId, title: '可恢复的财报', text: '合成正文', x: 160, y: 240 } });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  await panel.getByRole('button', { name: '新建对话' }).click();
  const draft = panel.getByRole('textbox', { name: '消息' });
  const send = panel.getByRole('button', { name: '发送', exact: true });
  await expect(draft).toBeVisible();
  const id = (await conversationSwitcher(panel).getAttribute('data-conversation-id'))!;
  const persisted = async () => (await readContext(page, workspace.origin, projectId, id)).pinnedCards;
  const summary = panel.getByRole('region', { name: '本对话固定' }).locator('summary');
  const remove = panel.getByRole('button', { name: '取消固定可恢复的财报', exact: true });
  const undo = panel.getByRole('button', { name: '撤销取消固定可恢复的财报' });
  const canvasCard = page.locator('.canvas').getByRole('button', { name: '可恢复的财报', exact: true });
  await canvasCard.click();
  await page.getByRole('button', { name: '固定到本对话' }).click();

  async function deleteAndCancel() {
    const card = (await workspace.state()).cards.find(row => row.id === cardId)!;
    await workspace.execute(page, { type: 'thought.delete', projectId, commandId: crypto.randomUUID(), payload: { id: cardId },
      expected: { thought: card.versionId, body: card.body.versionId, pose: card.item.versionId,
        appearance: card.appearance?.versionId ?? null, cardTags: card.cardTags?.versionId ?? null } });
    await expect(summary).toContainText('已固定 1 项 · 1 项已删除');
    if (!await remove.isVisible()) await summary.click();
    await expect(panel.getByText('可恢复的财报 · 已删除', { exact: true })).toBeVisible();
    await remove.click();
    await expect(undo).toBeVisible();
    await expect(summary).toHaveCount(0);
    expect(await persisted()).toMatchObject([{ cardId, deleted: true }]);
  }

  async function recoverCard() {
    await workspace.execute(page, { type: 'history.undo', projectId, commandId: crypto.randomUUID(),
      expected: (await workspace.state()).project.revision, payload: {} });
    await expect(canvasCard).toBeVisible();
    expect(await persisted()).toMatchObject([{ cardId }]);
    expect((await persisted())[0].deleted).toBeUndefined();
  }

  await deleteAndCancel();
  await draft.fill('分析这轮固定材料');
  await recoverCard();
  await expect(send).toBeDisabled();
  await expect(panel.getByText(/取消固定保存前暂缓发送/)).toBeVisible();
  await draft.press('ControlOrMeta+Enter');
  expect(turns).toBe(0);
  await expect(draft).toHaveText('分析这轮固定材料');
  await undo.click();
  await expect(summary).toContainText('已固定 1 项');
  await expect(summary).not.toContainText('已删除');
  await expect(send).toBeEnabled();
  expect(writes).toEqual([{ pin: [cardId] }]);

  await deleteAndCancel();
  await recoverCard();
  await expect(send).toBeDisabled();
  await expect.poll(persisted).toEqual([]);
  await expect(undo).toHaveCount(0);
  await expect(send).toBeEnabled();
  expect(writes).toEqual([{ pin: [cardId] }, { unpin: cardId }]);
  const sent = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/turns') && request.method() === 'POST');
  await send.click();
  expect((await sent).postDataJSON().text).toBe('分析这轮固定材料');
});

test('失效项到期只写原项目和原对话，保存失败只在原对话显示', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  const originalProject = project.id;
  const cardId = 'discarded-original';
  const title = '甲项目旧财报';
  await workspace.execute(page, { type: 'thought.create', projectId: originalProject, commandId: crypto.randomUUID(), expected: null,
    payload: { id: cardId, title, text: '合成正文', x: 160, y: 240 } });
  await createTestProject(page, '另一份研究');
  await page.getByRole('tab', { name: '未命名研究', exact: true }).click();
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  const switcher = conversationSwitcher(panel);
  const draft = panel.getByRole('textbox', { name: '消息' });
  const create = panel.getByRole('button', { name: '新建对话' });
  await create.click();
  await expect(draft).toBeVisible();
  const originalId = (await switcher.getAttribute('data-conversation-id'))!;
  await page.locator('.canvas').getByRole('button', { name: title, exact: true }).click();
  await page.getByRole('button', { name: '固定到本对话' }).click();
  const pins = panel.getByRole('region', { name: '本对话固定' });
  await expect(pins).toBeVisible();
  await create.click();
  await expect(switcher).not.toHaveAttribute('data-conversation-id', originalId);
  await expect(draft).toBeVisible();
  const otherId = (await switcher.getAttribute('data-conversation-id'))!;
  await draft.fill('另一段对话草稿');
  await chooseConversation(panel, originalId);
  const card = (await workspace.state()).cards.find(row => row.id === cardId)!;
  await workspace.execute(page, { type: 'thought.delete', projectId: originalProject, commandId: crypto.randomUUID(), payload: { id: cardId },
    expected: { thought: card.versionId, body: card.body.versionId, pose: card.item.versionId,
      appearance: card.appearance?.versionId ?? null, cardTags: card.cardTags?.versionId ?? null } });
  const failed = '测试夹具拒绝保存这条固定记录';
  const writes: { projectId: string | null; path: string; body: unknown }[] = [];
  let shouldFail = true;
  await page.route(url => url.pathname.endsWith('/context'), async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.continue();
    const url = new URL(request.url());
    writes.push({ projectId: url.searchParams.get('projectId'), path: url.pathname, body: request.postDataJSON() });
    if (shouldFail) return route.fulfill({ status: 409, json: { message: failed } });
    return route.continue();
  });
  const remove = pins.getByRole('button', { name: '取消固定' + title });
  const undo = panel.getByRole('button', { name: '撤销取消固定' + title });
  async function cancel() {
    await pins.getByText('已固定 1 项 · 1 项已删除', { exact: true }).click();
    await remove.click();
    await expect(undo).toBeVisible();
  }
  const persisted = async () => (await readContext(page, workspace.origin, originalProject, originalId)).pinnedCards;
  await cancel();
  await chooseConversation(panel, otherId);
  await expect(draft).toHaveText('另一段对话草稿');
  await expect(panel.getByRole('button', { name: '发送', exact: true })).toBeEnabled();
  await expect(undo).toHaveCount(0);
  const secondProject = page.getByRole('tab', { name: '另一份研究', exact: true });
  await secondProject.click();
  await expect(secondProject).toHaveAttribute('aria-selected', 'true');
  await expect(switcher).not.toHaveAttribute('data-conversation-id', originalId);
  await expect.poll(() => writes.length).toBe(1);
  await expect(panel.getByText(failed, { exact: false })).toHaveCount(0);
  expect(await persisted()).toMatchObject([{ cardId, deleted: true }]);

  const firstProject = page.getByRole('tab', { name: '未命名研究', exact: true });
  await firstProject.click();
  await chooseConversation(panel, originalId);
  await expect(panel.getByRole('alert').filter({ hasText: failed })).toBeVisible();
  shouldFail = false;
  await cancel();
  await secondProject.click();
  await expect(secondProject).toHaveAttribute('aria-selected', 'true');
  await expect.poll(persisted).toEqual([]);
  expect(writes).toEqual(Array(2).fill({ projectId: originalProject,
    path: '/api/agent-chat/conversations/' + originalId + '/context', body: { unpin: cardId } }));
  const other = await readContext(page, workspace.origin, originalProject, otherId);
  expect(other.pinnedCards).toEqual([]);
  await expect(switcher).not.toHaveAttribute('data-conversation-id', originalId);
});

test('取消固定在途时切换再返回，原项目仍等待读回当轮材料', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const a = { id: 'fixed-a', projectId, threadId: null, model: 'gpt-6-luna' };
  const b = { ...a, id: 'fixed-b' };
  const before = { pinnedCards: [], pinnedObjects: [{ kind: 'image', id: 'old-object', title: '原图' }],
    pinnedPdfs: [], pendingCards: [], pendingObjects: [] };
  const after = { ...before, pinnedObjects: [] };
  let save: () => void;
  let read: () => void;
  const saveGate = new Promise<void>(resolve => { save = resolve; });
  const readGate = new Promise<void>(resolve => { read = resolve; });
  let removed = false;
  let waitingForFreshRead = false;
  let requestedTurns = 0;
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { conversations: [a, b], workspaceDirectory: '/synthetic' } });
    if (path.endsWith('/material-status')) return route.fulfill({ json: { state: 'ready', count: removed ? 0 : 1 } });
    if (path.endsWith('/turns')) {
      requestedTurns++;
      return route.fulfill({ status: 403, json: { message: '合成验证不启动回合' } });
    }
    if (path.endsWith('/fixed-a/context')) {
      await saveGate;
      removed = true;
      return route.fulfill({ json: after });
    }
    if (path.endsWith('/fixed-b')) return route.fulfill({ status: 400, json: { message: '另一会话详情暂不可用' } });
    if (removed) {
      waitingForFreshRead = true;
      await readGate;
    }
    return route.fulfill({ json: { ...a, ...(removed ? after : before), busy: false, messages: [] } });
  });
  try {
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Codex 对话' });
    const draft = panel.getByRole('textbox', { name: '消息' });
    const send = panel.getByRole('button', { name: '发送', exact: true });
    await draft.fill('原会话继续提问');
    const pins = panel.getByRole('region', { name: '本对话固定' });
    await pins.getByText('已固定 1 项', { exact: true }).click();
    const removeResponse = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/fixed-a/context'));
    await pins.getByRole('button', { name: '取消固定原图' }).click();
    await chooseConversation(panel, b.id);
    await expect(panel.getByText('另一会话详情暂不可用')).toBeVisible();
    save!();
    expect((await removeResponse).status()).toBe(200);
    await chooseConversation(panel, a.id);
    await expect.poll(() => waitingForFreshRead).toBe(true);
    await expect(panel.getByText('另一会话详情暂不可用')).toHaveCount(0);
    await expect(pins).toHaveCount(0);
    await expect(draft).toHaveCount(0);
    await expect(send).toHaveCount(0);
    expect(requestedTurns).toBe(0);
    read!();
    await expect(draft).toHaveText('原会话继续提问');
    await expect(send).toBeEnabled();
    await expect(pins).toHaveCount(0);
  } finally {
    save!();
    read!();
  }
});

test('失效项的期限与失败独立，另一项保存中仍能撤销', async ({ page, workspace }) => {
  await page.clock.install();
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  const projectId = (await workspace.state()).project.id;
  const items = [{ id: 'expired-a', title: '待失败' }, { id: 'expired-b', title: '待撤销' }, { id: 'expired-c', title: '待成功' }];
  const execute = (type: string, payload: unknown, expected: unknown = null) =>
    workspace.execute(page, { type, payload, expected, projectId, commandId: crypto.randomUUID() });
  for (const [index, item] of items.entries())
    await execute('thought.create', { ...item, text: '合成正文', x: 160 + index * 240, y: 240 });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  const switcher = conversationSwitcher(panel);
  const draft = panel.getByRole('textbox', { name: '消息' });
  const create = panel.getByRole('button', { name: '新建对话' });
  await create.click();
  await expect(draft).toBeVisible();
  const id = (await switcher.getAttribute('data-conversation-id'))!;
  const path = '/api/agent-chat/conversations/' + id + '/context';
  const seed = await page.request.post(workspace.origin + path,
    { params: { projectId }, headers: { Origin: workspace.origin }, data: { pin: items.map(item => item.id) } });
  expect(seed.status()).toBe(200);
  for (const item of items) {
    const card = (await workspace.state()).cards.find(row => row.id === item.id)!;
    await execute('thought.delete', { id: item.id }, { thought: card.versionId, body: card.body.versionId, pose: card.item.versionId,
      appearance: card.appearance?.versionId ?? null, cardTags: card.cardTags?.versionId ?? null });
  }
  await create.click();
  await expect(switcher).not.toHaveAttribute('data-conversation-id', id);
  const other = (await switcher.getAttribute('data-conversation-id'))!;
  await chooseConversation(panel, id);
  let release: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const writes: string[] = [];
  const error = '第一条固定记录未成功保存';
  await page.route(url => url.pathname === path, async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.continue();
    const { unpin } = request.postDataJSON();
    writes.push(unpin);
    if (unpin !== items[0]!.id) return route.continue();
    await gate;
    return route.fulfill({ status: 503, json: { message: error } });
  });
  try {
    const pins = panel.getByRole('region', { name: '本对话固定' });
    await pins.getByText('已固定 3 项 · 3 项已删除', { exact: true }).click();
    const firstWrite = page.waitForRequest(request => new URL(request.url()).pathname === path && request.method() === 'POST');
    await pins.getByRole('button', { name: '取消固定待失败' }).click();
    await expect(panel.getByRole('button', { name: '撤销取消固定待失败' })).toBeVisible();
    // Stagger deadlines so the first write is pending during the other undo windows.
    await page.clock.fastForward(2300);
    await pins.getByRole('button', { name: '取消固定待撤销' }).click();
    await pins.getByRole('button', { name: '取消固定待成功' }).click();
    await page.clock.fastForward(2800);
    expect((await firstWrite).postDataJSON()).toEqual({ unpin: items[0]!.id });
    const undo = panel.getByRole('button', { name: '撤销取消固定待撤销' });
    await expect(undo).toBeEnabled({ timeout: 1600 });
    await undo.click();
    await expect(pins.getByText('待撤销 · 已删除', { exact: true })).toBeVisible();
    await chooseConversation(panel, other);
    release!();
    await page.clock.fastForward(2600);
    const readIds = async () => (await readContext(page, workspace.origin, projectId, id)).pinnedCards.map((item: { cardId: string }) => item.cardId);
    await expect.poll(readIds).toEqual([items[0]!.id, items[1]!.id]);
    await chooseConversation(panel, id);
    await expect(panel.getByRole('alert').filter({ hasText: '「待失败」仍在固定材料中。' })).toBeVisible();
    await expect(pins.getByText('已固定 2 项 · 2 项已删除', { exact: true })).toBeVisible();
    expect(writes).toEqual([items[0]!.id, items[2]!.id]);
  } finally {
    release!();
  }
});

for (const mode of ['取消已保存', '取消未保存', '恢复已保存', '到期已保存'] as const) {
  test(`固定材料${mode}时丢失回执，回读前暂缓发送并保留草稿`, async ({ page, workspace }) => {
    await page.clock.install();
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
    const title = '待确认财报';
    await place(page, title, 160, 200);
    const { project, cards } = await workspace.state();
    const card = cards.find(row => row.title === title)!;
    const projectId = project.id;
    const restoring = mode === '恢复已保存';
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Codex 对话' });
    await panel.getByRole('button', { name: '新建对话' }).click();
    const draft = panel.getByRole('textbox', { name: '消息' });
    await draft.fill('核对原草稿');
    const switcher = conversationSwitcher(panel);
    const id = (await switcher.getAttribute('data-conversation-id'))!;
    let otherId: string | undefined;
    if (restoring) {
      await panel.getByRole('button', { name: '新建对话' }).click();
      await expect(switcher).not.toHaveAttribute('data-conversation-id', id);
      otherId = (await switcher.getAttribute('data-conversation-id'))!;
      await chooseConversation(panel, id);
      await expect(draft).toHaveText('核对原草稿');
    }
    const path = '/api/agent-chat/conversations/' + id + '/context';
    const persisted = async () => (await readContext(page, workspace.origin, projectId, id)).pinnedCards;
    await page.locator('.canvas').getByRole('button', { name: title, exact: true }).click();
    await page.getByRole('button', { name: '固定到本对话' }).click();
    const pins = panel.getByRole('region', { name: '本对话固定' });
    await expect(pins).toBeVisible();
    const send = panel.getByRole('button', { name: '发送', exact: true });
    const preview = panel.locator('.agent-chat-material-preview');
    const undo = panel.getByRole('button', { name: '撤销取消固定' + title });
    const deleted = mode === '到期已保存';
    if (deleted) {
      await workspace.execute(page, { type: 'thought.delete', projectId, commandId: crypto.randomUUID(), payload: { id: card.id },
        expected: { thought: card.versionId, body: card.body.versionId, pose: card.item.versionId,
          appearance: card.appearance?.versionId ?? null, cardTags: card.cardTags?.versionId ?? null } });
    }
    await pins.getByText(deleted ? '已固定 1 项 · 1 项已删除' : '已固定 1 项', { exact: true }).click();
    let release: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let releaseRetry: () => void;
    const retryGate = new Promise<void>(resolve => { releaseRetry = resolve; });
    let lost = false;
    let reads = 0;
    let turns = 0;
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/turns')) turns++;
    });
    await page.route(url => url.pathname === path, async route => {
      if (route.request().method() === 'GET') {
        if (!lost) return route.continue();
        reads++;
        if (reads === 1) {
          await gate;
          if (restoring) return route.fulfill({ status: 503, json: { message: '合成回读暂不可用' } });
        }
        if (restoring && reads === 2) {
          await retryGate;
          return route.fulfill({ status: 503, json: { message: '合成第二次回读仍不可用' } });
        }
        return route.continue();
      }
      const body = route.request().postDataJSON();
      const loseReceipt = restoring ? body.pin?.[0] === card.id : body.unpin === card.id;
      if (!loseReceipt || lost) return route.continue();
      if (mode !== '取消未保存') expect((await route.fetch()).status()).toBe(200);
      lost = true;
      return route.abort('failed');
    });
    try {
      await pins.getByRole('button', { name: '取消固定' + title }).click();
      if (restoring) await undo.click();
      if (deleted) await page.clock.fastForward(5100);
      const uncertain = panel.getByRole('alert').filter({ hasText: /未能确认.*待确认财报/ });
      await expect(uncertain).toBeVisible();
      await expect(send).toBeDisabled({ timeout: 1600 });
      await expect(preview).toHaveCount(0);
      await draft.press('ControlOrMeta+Enter');
      expect(turns).toBe(0);
      await expect(draft).toHaveText('核对原草稿');
      const remainsPinned = restoring || mode === '取消未保存';
      expect((await persisted()).map((row: { cardId: string }) => row.cardId)).toEqual(remainsPinned ? [card.id] : []);
      await expect.poll(() => reads).toBe(1);
      if (otherId) {
        await chooseConversation(panel, otherId);
        await draft.fill('另一会话继续提问');
        await expect(send).toBeEnabled();
        await chooseConversation(panel, id);
        await expect(draft).toHaveText('核对原草稿');
        await expect(send).toBeDisabled();
        await expect(preview).toHaveCount(0);
      }
      release!();
      if (restoring) {
        const retry = panel.getByRole('button', { name: '重新读取「' + title + '」的固定状态' });
        await expect(retry).toBeVisible();
        await expect(send).toBeDisabled();
        await retry.focus();
        await page.keyboard.press('Enter');
        await expect(retry).toHaveAttribute('aria-disabled', 'true', { timeout: 2000 });
        await expect(retry).toBeFocused();
        releaseRetry!();
        await expect(retry).toBeEnabled();
        await expect(retry).toBeFocused();
        await page.keyboard.press('Space');
      }
      await expect(send).toBeEnabled();
      if (remainsPinned) await expect(pins).toContainText(title);
      else await expect(pins).toHaveCount(0);
      await expect(uncertain).toHaveCount(0);
      if (mode === '取消未保存') await expect(panel.getByRole('alert').filter({ hasText: '「待确认财报」仍在固定材料中。' })).toBeVisible();
      if (restoring) {
        const summary = pins.locator('summary');
        await expect.poll(async () => await summary.evaluate(node => node === document.activeElement) ||
          await switcher.evaluate(node => node === document.activeElement)).toBe(true);
      }
      if (mode === '取消已保存') {
        await undo.click();
        await expect.poll(persisted).toMatchObject([{ cardId: card.id }]);
      } else await expect(undo).toHaveCount(0);
    } finally { release!(); releaseRetry!(); }
  });
}

for (const resolution of ['登出和恢复', '后来一次保存', '菜单刷新'] as const) {
  test(`固定材料未确认时处理${resolution}`, async ({ page, workspace }) => {
    await page.clock.install();
    let loggedIn = true;
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn, modelAvailable: loggedIn, ...(loggedIn ? {} : { message: '测试账户已登出' }) } }));
    const projectId = (await workspace.state()).project.id;
    const visible = { id: 'pin-visible', title: '当前财报' };
    const uncertain = { id: 'pin-unconfirmed', title: '待核对财报' };
    const other = { id: 'pin-other', title: '另一项财报' };
    const items = [visible, uncertain, other];
    const execute = (type: string, payload: unknown, expected: unknown = null) =>
      workspace.execute(page, { type, payload, expected, projectId, commandId: crypto.randomUUID() });
    for (const [index, item] of items.entries())
      await execute('thought.create', { ...item, text: '合成正文', x: 160 + index * 210, y: 200 });
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const panel = page.getByRole('complementary', { name: 'Codex 对话' });
    await panel.getByRole('button', { name: '新建对话' }).click();
    const draft = panel.getByRole('textbox', { name: '消息' });
    await draft.fill('继续核对财报');
    const id = (await conversationSwitcher(panel).getAttribute('data-conversation-id'))!;
    const path = '/api/agent-chat/conversations/' + id + '/context';
    const seed = await page.request.post(workspace.origin + path,
      { params: { projectId }, headers: { Origin: workspace.origin }, data: { pin: items.map(item => item.id) } });
    expect(seed.status()).toBe(200);
    if (resolution === '后来一次保存') {
      const card = (await workspace.state()).cards.find(row => row.id === other.id)!;
      await execute('thought.delete', { id: other.id }, { thought: card.versionId, body: card.body.versionId, pose: card.item.versionId,
        appearance: card.appearance?.versionId ?? null, cardTags: card.cardTags?.versionId ?? null });
    }
    await (await chatMenuAction(panel, '刷新')).click();
    const pins = panel.getByRole('region', { name: '本对话固定' });
    await pins.getByText(resolution === '后来一次保存' ? '已固定 3 项 · 1 项已删除' : '已固定 3 项', { exact: true }).click();
    let lost = false;
    let canRead = false;
    let reads = 0;
    const requestedWrites: unknown[] = [];
    await page.route(url => url.pathname === path, async route => {
      const request = route.request();
      if (request.method() === 'GET') {
        reads++;
        if (!canRead) return route.fulfill({ status: 503, json: { message: '合成回读失败' } });
        return route.continue();
      }
      const body = request.postDataJSON();
      requestedWrites.push(body);
      if (body.unpin !== uncertain.id || lost) return route.continue();
      expect((await route.fetch()).status()).toBe(200);
      lost = true;
      return route.abort('failed');
    });
    if (resolution !== '菜单刷新') {
      await pins.getByRole('button', { name: '取消固定' + other.title }).click();
      await expect(panel.getByRole('button', { name: '撤销取消固定' + other.title })).toBeVisible();
    }
    await pins.getByRole('button', { name: '取消固定' + uncertain.title }).click();
    const retry = panel.getByRole('button', { name: '重新读取「' + uncertain.title + '」的固定状态' });
    const error = panel.getByRole('alert').filter({ hasText: /未能确认.*待核对财报/ });
    const send = panel.getByRole('button', { name: '发送', exact: true });
    await expect(retry).toBeVisible();
    await expect(error).toBeVisible();
    await expect(send).toBeDisabled();
    expect(reads).toBe(1);

    if (resolution === '登出和恢复') {
      loggedIn = false;
      await (await chatMenuAction(panel, '刷新')).click();
      await expect(panel.getByText('测试账户已登出', { exact: true })).toBeVisible();
      await expect(pins).toHaveCount(0, { timeout: 2000 });
      await expect(panel.getByText(visible.title, { exact: true })).toHaveCount(0);
      await expect(panel.getByRole('button', { name: '撤销取消固定' + other.title })).toHaveCount(0);
      await expect(retry).toHaveCount(0);
      await expect(error).toHaveCount(0);
      expect(reads).toBe(1);
      expect(requestedWrites).toEqual([{ unpin: other.id }, { unpin: uncertain.id }]);

      loggedIn = true;
      await (await chatMenuAction(panel, '刷新')).click();
      await expect(pins.getByRole('button', { name: visible.title, exact: true })).toBeVisible();
      await expect(retry).toBeVisible();
      expect(reads).toBe(1);
      return;
    }

    if (resolution === '后来一次保存') {
      const nextWrite = page.waitForResponse(response => new URL(response.url()).pathname === path &&
        response.request().method() === 'POST' && response.request().postDataJSON().unpin === other.id);
      await page.clock.fastForward(5100);
      const response = await nextWrite;
      expect(response.status()).toBe(200);
      expect((await response.json()).pinnedCards).toMatchObject([{ cardId: visible.id }]);
      expect(requestedWrites).toEqual([{ unpin: uncertain.id }, { unpin: other.id }]);
      expect(reads).toBe(1);
    } else {
      canRead = true;
      await (await chatMenuAction(panel, '刷新')).click();
    }
    await expect(send).toBeEnabled({ timeout: 2400 });
    await expect(draft).toHaveText('继续核对财报');
    await expect(retry).toHaveCount(0);
    await expect(error).toHaveCount(0);
    const undo = panel.getByRole('button', { name: '撤销取消固定' + uncertain.title });
    await expect(undo).toBeVisible();
    await undo.click();
    await expect.poll(async () => (await readContext(page, workspace.origin, projectId, id)).pinnedCards.some(
      (row: { cardId: string }) => row.cardId === uncertain.id)).toBe(true);
  });
}

for (const checkManual of [false, true]) test(checkManual
  ? '手动保存另一项时，失效项仍可只恢复展示'
  : '失效项慢写跨过普通项期限，键盘撤销在期限内按原身份排队', async ({ page, workspace }) => {
  await page.clock.install();
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: true, modelAvailable: true } }));
  await place(page, '失效甲', 160, 200);
  await place(page, '正常乙', 400, 200);
  const { project, cards } = await workspace.state();
  const projectId = project.id;
  const a = cards.find(row => row.title === '失效甲')!;
  const b = cards.find(row => row.title === '正常乙')!;
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Codex 对话' });
  await panel.getByRole('button', { name: '新建对话' }).click();
  await expect(panel.getByRole('textbox', { name: '消息' })).toBeVisible();
  const id = (await conversationSwitcher(panel).getAttribute('data-conversation-id'))!;
  const path = '/api/agent-chat/conversations/' + id + '/context';
  const seed = await page.request.post(workspace.origin + path,
    { params: { projectId }, headers: { Origin: workspace.origin }, data: { pin: [a.id, b.id] } });
  expect(seed.status()).toBe(200);
  await workspace.execute(page, { type: 'thought.delete', projectId, commandId: crypto.randomUUID(), payload: { id: a.id },
    expected: { thought: a.versionId, body: a.body.versionId, pose: a.item.versionId,
      appearance: a.appearance?.versionId ?? null, cardTags: a.cardTags?.versionId ?? null } });
  await (await chatMenuAction(panel, '刷新')).click();
  const pins = panel.getByRole('region', { name: '本对话固定' });
  await pins.getByText('已固定 2 项 · 1 项已删除', { exact: true }).click();
  const writes: unknown[] = [];
  let release: () => void;
  let releaseManual: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const manualGate = new Promise<void>(resolve => { releaseManual = resolve; });
  await page.route(url => url.pathname === path, async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const body = route.request().postDataJSON();
    writes.push(body);
    if (checkManual && body.pin?.[0] === b.id) await manualGate;
    if (body.unpin === a.id) await gate;
    return route.continue();
  });
  try {
    if (checkManual) {
      const manualWrite = page.waitForRequest(request => request.method() === 'POST' &&
        new URL(request.url()).pathname === path && request.postDataJSON().pin?.[0] === b.id);
      const manualResponse = page.waitForResponse(response => response.request().method() === 'POST' &&
        new URL(response.url()).pathname === path && response.request().postDataJSON().pin?.[0] === b.id);
      await pins.getByRole('button', { name: '取消固定失效甲' }).click();
      await page.locator('.canvas').getByRole('button', { name: '正常乙', exact: true }).click();
      await page.getByRole('button', { name: '固定到本对话' }).click();
      await manualWrite;
      const undoA = panel.getByRole('button', { name: '撤销取消固定失效甲' });
      await expect(undoA).toBeEnabled({ timeout: 1600 });
      await undoA.click();
      await expect(pins.getByText('失效甲 · 已删除', { exact: true })).toBeVisible();
      releaseManual!();
      expect((await manualResponse).status()).toBe(200);
      expect(writes).toEqual([{ pin: [b.id] }]);
      return;
    }
    await pins.getByRole('button', { name: '取消固定失效甲' }).click();
    await page.clock.fastForward(2300);
    await pins.getByRole('button', { name: '取消固定正常乙' }).focus();
    await page.keyboard.press('Enter');
    const undo = panel.getByRole('button', { name: '撤销取消固定正常乙' });
    await expect(undo).toBeFocused();
    await page.clock.fastForward(2800);
    await expect.poll(() => writes).toEqual([{ unpin: b.id }, { unpin: a.id }]);
    await expect(undo).toBeEnabled({ timeout: 1600 });
    await expect(undo).toBeFocused();
    await page.keyboard.press('Space');
    await expect(undo).toHaveCount(0);
    await page.clock.fastForward(2900);
    expect(writes).toEqual([{ unpin: b.id }, { unpin: a.id }]);
    release!();
    await expect.poll(async () => (await readContext(page, workspace.origin, projectId, id)).pinnedCards)
      .toMatchObject([{ cardId: b.id }]);
    expect(writes).toEqual([{ unpin: b.id }, { unpin: a.id }, { pin: [b.id] }]);
    await expect(pins).toContainText('正常乙');
  } finally { releaseManual!(); release!(); }
});

test('材料预览对句中三处提及与固定去重，移除和撤销分别更新可用份数', async ({page,workspace}) => {
  await page.route(url=>url.pathname === '/api/agent-chat/status',route=>
    route.fulfill({json:{loggedIn:true,modelAvailable:true}}));
  await page.route(url=>url.pathname.endsWith('/material-status'),async route=>{
    const url = new URL(route.request().url());
    url.pathname = url.pathname.replace(/material-status$/,'context');
    const context = await (await page.request.get(url.href)).json() as {pinnedCards:{cardId:string;deleted?:boolean}[]};
    const cardIds = route.request().postDataJSON().cardIds as string[];
    const count = new Set([...cardIds,...context.pinnedCards.filter(card=>!card.deleted).map(card=>card.cardId)]).size;
    await route.fulfill({json:{state:'ready',count}});
  });
  await place(page,'财报',160,240);
  await place(page,'指引',470,240);
  const state = await workspace.state(), projectId = state.project.id;
  const financial = state.cards.find(card=>card.title === '财报')!;
  const guidance = state.cards.find(card=>card.title === '指引')!;
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  const panel = page.getByRole('complementary',{name:'Codex 对话'});
  await panel.getByRole('button',{name:'新建对话'}).click();
  await page.getByRole('button',{name:'财报',exact:true}).click();
  await page.getByRole('button',{name:'固定到本对话'}).click();
  const pins = panel.getByRole('region',{name:'本对话固定'});
  await expect(pins.getByText('已固定 1 项',{exact:true})).toBeVisible();
  const draft = panel.getByRole('textbox',{name:'消息'});
  const marker = (title:string)=>draft.getByRole('button',{name:`打开${title}正文`,exact:true});
  const preview = (count:number)=>panel.getByText(`本次发送将使用 ${count} 份材料`,{exact:true});
  async function mention(title:string) {
    await panel.getByRole('button',{name:'在提问中引用卡片'}).click();
    await page.getByRole('listbox',{name:'引用项目卡片'}).getByRole('option',{name:new RegExp('^'+title)}).click();
  }
  async function deleteMention(title:string) {
    await draft.focus();
    await marker(title).first().evaluate(chip=>{
      const range = document.createRange();
      range.setStartBefore(chip);
      range.collapse(true);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
    });
    await page.keyboard.press('Delete');
  }
  await draft.fill('用');
  await mention('财报');
  await page.keyboard.insertText('核对');
  await mention('指引');
  await page.keyboard.insertText('，再总结');
  await mention('财报');
  await expect(draft).toHaveText('用财报核对指引，再总结财报');
  await expect(marker('财报')).toHaveCount(2);
  await expect(preview(2)).toBeVisible();
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(preview(2)).toBeVisible();
  await draft.press('End');
  await draft.press('Backspace');
  await expect(marker('财报')).toHaveCount(1);
  await expect(preview(2)).toBeVisible();
  await deleteMention('财报');
  await expect(marker('财报')).toHaveCount(0);
  await expect(preview(2)).toBeVisible();
  await draft.press('ControlOrMeta+z');
  await expect(marker('财报')).toHaveCount(1);
  await pins.getByRole('button',{name:'取消固定财报'}).click();
  await expect(pins).toHaveCount(0);
  await expect(marker('财报')).toHaveCount(1);
  await expect(preview(2)).toBeVisible();
  await deleteMention('财报');
  await expect(preview(1)).toBeVisible();
  await deleteMention('指引');
  await expect(marker('指引')).toHaveCount(0);
  await expect(preview(0)).toBeVisible();
  await draft.press('ControlOrMeta+z');
  await expect(marker('指引')).toHaveCount(1);
  await expect(preview(1)).toBeVisible();

  await page.getByRole('button',{name:'财报',exact:true}).click();
  await page.getByRole('button',{name:'固定到本对话'}).click();
  await expect(preview(2)).toBeVisible();
  await workspace.execute(page,{type:'thought.delete',projectId,commandId:crypto.randomUUID(),payload:{id:financial.id},
    expected:{thought:financial.versionId,body:financial.body.versionId,pose:financial.item.versionId,
      appearance:financial.appearance?.versionId ?? null,cardTags:financial.cardTags?.versionId ?? null}});
  await expect(pins.getByText('已固定 1 项 · 1 项已删除',{exact:true})).toBeVisible();
  await expect(preview(1)).toBeVisible();
  await workspace.execute(page,{type:'history.undo',projectId,commandId:crypto.randomUUID(),expected:(await workspace.state()).project.revision,payload:{}});
  await expect(pins.getByText('已固定 1 项',{exact:true})).toBeVisible();
  await expect(preview(2)).toBeVisible();
  const sent = page.waitForRequest(req=>new URL(req.url()).pathname.endsWith('/turns'));
  await panel.getByRole('button',{name:'发送',exact:true}).click();
  expect((await sent).postDataJSON().questionParts).toContainEqual({kind:'card',projectId,cardId:guidance.id});
});

test('固定与本次提问按对话独立，退出工作台清空草稿与临时项并保留固定', async ({ page, workspace }) => {
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({json:{loggedIn:true,modelAvailable:true,availableModels:['gpt-6-luna']}}));
  await place(page,'固定财报',180,220);
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  const panel = page.getByRole('complementary',{name:'Codex 对话'});
  const conversations = conversationSwitcher(panel);
  const pins = panel.getByRole('region',{name:'本对话固定'});
  const pending = panel.getByRole('region',{name:'本次提问'});
  const draft = panel.getByRole('textbox',{name:'消息'});
  await panel.getByRole('button',{name:'新建对话'}).click();
  await expect(draft).toBeVisible();
  const first = await conversations.getAttribute('data-conversation-id') ?? '';
  await page.getByRole('button',{name:'固定财报',exact:true}).click();
  await page.getByRole('button',{name:'固定到本对话'}).click();
  await expect(pins.locator('summary')).toContainText('固定财报');
  await expect(pins.getByRole('button', { name: '固定财报', exact: true })).toBeHidden();
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins.getByText('固定财报')).toBeVisible();
  await expect(pending).toHaveCount(0);
  await draft.fill('ABCDEF');
  await draft.press('End');
  for (let i = 0; i < 4; i++) await draft.press('ArrowLeft');
  const add = page.getByRole('button',{name:'加入本次提问'});
  await add.click();
  await expect(add).toBeFocused();
  await expect(draft).toHaveText('AB固定财报CDEF');
  await expect(pending).toHaveCount(0);
  await panel.getByRole('button',{name:'新建对话'}).click();
  await expect(conversations).not.toHaveAttribute('data-conversation-id', first);
  await expect(draft).toHaveText('');
  await expect(pins).toHaveCount(0);
  await expect(pending).toHaveCount(0);
  await chooseConversation(panel, first);
  await expect(draft).toHaveText('AB固定财报CDEF');
  await draft.press('x');
  await expect(draft).toHaveText('AB固定财报xCDEF');
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins.getByText('固定财报')).toBeVisible();
  await expect(pending).toHaveCount(0);

  await workspace.restart();
  await workspace.open(page);
  if (!await panel.isVisible()) await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  await chooseConversation(panel, first);
  await expect(draft).toHaveText('');
  await expect(pending).toHaveCount(0);
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins.getByText('固定财报')).toBeVisible();
  await pins.getByRole('button',{name:'取消固定固定财报'}).click();
  await expect(pins).toHaveCount(0);
});

test('中断本轮后即使暂时无法刷新详情，固定项仍在原对话中', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id, id = crypto.randomUUID(), turnId = crypto.randomUUID();
  const chat = {id,threadId:crypto.randomUUID(),projectId,model:'gpt-6-luna'};
  const detail = {...chat,busy:true,activeTurnId:turnId,messages:[],pendingCards:[]};
  let interrupted = false;
  await page.route('**/api/agent-chat/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({json:{loggedIn:true,modelAvailable:true}});
    if (path.endsWith('/conversations')) return route.fulfill({json:{conversations:[chat],workspaceDirectory:'/synthetic'}});
    if (path.endsWith('/interrupt')) {
      interrupted = true;
      return route.fulfill({json:{...detail,interrupting:true}});
    }
    if (interrupted) return route.fulfill({status:503,json:{message:'暂时无法刷新合成对话'}});
    return route.fulfill({json:{...detail,pinnedCards:[{cardId:'card',title:'已固定财报',reference:'forkwise:card/'+projectId+'/card'}]}});
  });
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  const pins = page.getByRole('region',{name:'本对话固定'});
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins.getByText('已固定财报')).toBeVisible();
  await expect(pins.getByRole('button',{name:'取消固定已固定财报'})).toBeDisabled();
  await expect(pins.getByRole('button',{name:'已固定财报',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'中断本轮'}).click();
  await expect(page.getByText('暂时无法刷新合成对话')).toBeVisible();
  await expect(pins.getByText('已固定财报')).toBeVisible();
});

test('重新打开时原生详情返回 503，仍能从本地查看固定项，恢复后回读正常详情', async ({page,workspace}) => {
  await page.route(url => url.pathname === '/api/agent-chat/status',route =>
    route.fulfill({json:{loggedIn:true,modelAvailable:true}}));
  await place(page,'本地固定的卡',150,190);
  await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  const panel = page.getByRole('complementary',{name:'Codex 对话'});
  await panel.getByRole('button',{name:'新建对话'}).click();
  await expect(panel.getByRole('textbox', { name: '消息' })).toBeVisible();
  const id = await conversationSwitcher(panel).getAttribute('data-conversation-id') ?? '';
  await page.getByRole('button',{name:'本地固定的卡',exact:true}).click();
  await page.getByRole('button',{name:'固定到本对话'}).click();
  const pins = panel.getByRole('region',{name:'本对话固定'});
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins.getByText('本地固定的卡')).toBeVisible();
  let unavailable = true;
  await page.route(url => url.pathname === '/api/agent-chat/conversations/'+id,route =>
    unavailable ? route.fulfill({status:503,json:{code:'CODEX_UNAVAILABLE',message:'原生历史暂不可用'}}) : route.continue());
  await workspace.open(page);
  if (!await panel.isVisible()) await page.getByRole('button',{name:'Codex 对话',exact:true}).click();
  await expect(panel.getByText('原生历史暂不可用')).toBeVisible();
  await pins.getByText('已固定 1 项',{exact:true}).click();
  await expect(pins.getByText('本地固定的卡')).toBeVisible();
  await expect(panel.getByRole('textbox',{name:'消息'})).toHaveCount(0);
  unavailable = false;
  await expect(panel.getByRole('textbox',{name:'消息'})).toBeVisible();
  await expect(panel.getByText('原生历史暂不可用')).toBeHidden();
  await expect(pins.getByText('本地固定的卡')).toBeVisible();
});

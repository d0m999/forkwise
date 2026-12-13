import type { ApprovalCard } from '../../backend/src/agent-chat/turn-controls';
import { chooseConversationScope, conversationOption, conversationSwitcher, openConversationList } from './agent-chat-header-fixture';
import { createTestProject } from './project-fixture';
import { expect, test } from './writing-board-fixture';

type PendingApproval = Extract<ApprovalCard, { state: 'pending' }>;
const model = 'gpt-6-luna';
const conversation = (id: string, projectId?: string) => ({ id, projectId, threadId: 'thread-' + id, model });
const approval = (row: ReturnType<typeof conversation>, id: string): PendingApproval => ({
  id, threadId: row.threadId, turnId: 'active-' + row.id, itemId: 'item-' + id,
  token: 'token-' + id, requestId: 0, type: 'command', state: 'pending',
  description: '合成审批 ' + id, approvalAvailable: false, decisions: ['decline'],
});
const message = (card: ApprovalCard) => ({ id: 'approval-' + card.id, role: 'approval', text: '', approval: card });

test('顶栏以 32px 正式品牌标识打开原项目导航，窄窗保留语义', async ({ page, workspace: _workspace }, info) => {
  const brand = page.getByRole('button', { name: '项目导航', exact: true });
  const label = brand.getByText('见岔', { exact: true });
  const logo = brand.locator('img');
  const chevron = brand.locator('svg');
  const pointsUp = () => chevron.evaluate(svg => (svg as SVGSVGElement).getScreenCTM()!.d < 0);
  const nav = page.locator('#project-navigation');
  await expect(brand).toHaveAccessibleDescription('见岔');
  await expect(page.locator('.topbar button').first()).toHaveAttribute('aria-label', '项目导航');
  await expect(logo).toHaveAttribute('src', /logo-mark|data:image\/svg\+xml/);
  await expect(logo).toHaveCSS('width', '32px');
  await expect(logo).toHaveCSS('height', '32px');
  await expect(brand).toHaveAttribute('aria-expanded', 'false');
  await expect(brand.getByText('Forkwise', { exact: true })).toHaveCount(0);
  await expect(label).toBeVisible({ timeout: 3000 });
  await expect(chevron).toBeVisible();
  await expect(chevron).toHaveAttribute('aria-hidden', 'true');
  expect(await chevron.boundingBox()).toMatchObject({ width: 20, height: 20 });
  const closed = await brand.boundingBox();
  const appearance = () => brand.evaluate(button => ({
    hovered: button.matches(':hover'), background: getComputedStyle(button).backgroundColor,
  }));
  // 有窗口运行时，上一轮的指针可能已经停在品牌按钮上。
  const moveOffBrand = () => page.mouse.move(750, 550);
  await moveOffBrand();
  await expect.poll(appearance).toMatchObject({ hovered: false });
  const { background } = await appearance();
  // 截图可能触发额外的 pointerout，先完整验证移入和移出。
  await brand.hover();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect.poll(async () => {
    const current = await appearance();
    return current.hovered && current.background !== background;
  }).toBe(true);
  expect(await pointsUp()).toBe(false);
  await moveOffBrand();
  await expect.poll(appearance).toEqual({ hovered: false, background });
  await page.screenshot({ path: info.outputPath('brand.png') });
  await chevron.click();
  await expect(brand).toHaveAttribute('aria-expanded', 'true');
  await expect(brand).toHaveAttribute('aria-controls', 'project-navigation');
  await expect(nav).toHaveRole('complementary');
  expect(await pointsUp()).toBe(true);
  expect(await brand.boundingBox()).toEqual(closed);
  const current = nav.locator('[aria-current="true"]');
  const pin = nav.getByRole('button', { name: '保持展开' });
  await expect(current.getByText('当前', { exact: true })).toBeVisible();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await page.screenshot({ path: info.outputPath('brand-open.png') });
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await current.hover();
  await expect(current.getByText('当前', { exact: true })).toBeVisible();
  expect(await pointsUp()).toBe(true);
  expect(await brand.boundingBox()).toEqual(closed);
  await page.screenshot({ path: info.outputPath('brand-open-pinned.png') });
  await pin.click();
  await page.keyboard.press('Escape');
  await expect(brand).toBeFocused();
  expect(await pointsUp()).toBe(false);

  await page.setViewportSize({ width: 320, height: 360 });
  await expect(label).toBeHidden();
  await expect(chevron).toBeVisible();
  await expect(logo).toHaveCSS('width', '32px');
  await expect(logo).toHaveCSS('height', '32px');
  const brandBounds = (await brand.boundingBox())!;
  expect(brandBounds.width).toBeGreaterThanOrEqual(40);
  expect(brandBounds.height).toBeGreaterThanOrEqual(40);
  await expect(brand).toHaveAccessibleDescription('见岔');
  await brand.press('Enter');
  await expect(brand).toHaveAttribute('aria-expanded', 'true');
  await expect(nav).toHaveRole('dialog');
  await expect(nav).toHaveAttribute('aria-modal', 'true');
  await expect(nav).toBeVisible();
  await nav.getByRole('button', { name: '关闭项目导航' }).click();
  await expect(brand).toBeFocused();
  await expect(brand).toHaveAttribute('aria-expanded', 'false');
});

test('关闭后同范围审批从无到已核验或未知，再重开原选区并主动直达', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const draft = conversation('draft-00000001', projectId);
  const known = conversation('known-00000002', projectId);
  const unknown = conversation('unknown-00000003', projectId);
  const running = conversation('running-00000004', projectId);
  const first = approval(known, 'first');
  const second = approval(known, 'second');
  let cards: ApprovalCard[] = [];
  let showPending = false;
  let terminal = false;
  let statuses = 0;
  let lists = 0;
  const detailReads: string[] = [];
  const decisions: string[] = [];
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('projectId')).toBe(projectId);
    const [, , , endpoint, id, action, token] = url.pathname.split('/');
    if (endpoint === 'status') {
      statuses++;
      return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    }
    if (!id) {
      lists++;
      return route.fulfill({ json: { workspaceDirectory: '/synthetic',
        conversations: [draft, known, unknown, running].map(row => ({ ...row,
          pendingApproval: showPending && (row === draft || row === unknown || row === known && !terminal),
        })),
      } });
    }
    if (action === 'requests') {
      expect(id).toBe(known.id);
      expect(token).toBe(first.token);
      decisions.push(route.request().postDataJSON().decision);
      const { token: _token, decisions: _decisions, approvalAvailable: _available, ...identity } = first;
      cards = [{ ...identity, state: 'confirmed', decision: 'decline' }];
      terminal = true;
    } else if (!action) detailReads.push(id);
    else if (action === 'material-status') return route.fulfill({ json: { state: 'ready', count: 0 } });
    const row = [draft, known, unknown, running].find(item => item.id === id)!;
    if (row === unknown) return route.fulfill({ status: 503, json: { message: '合成详情不可用' } });
    const busy = row === known && showPending && !terminal || row === running;
    return route.fulfill({ json: { ...row, busy, activeTurnId: busy ? first.turnId : undefined,
      messages: row === known ? cards.map(message) : [],
    } });
  });
  const entry = page.getByRole('button', { name: 'Codex 对话', exact: true });
  const chat = page.getByRole('complementary', { name: 'Codex 对话' });
  const picker = conversationSwitcher(chat);
  const editor = chat.getByRole('textbox', { name: '消息', exact: true });
  const notices = chat.getByRole('region', { name: '待批准请求状态' });
  const selection = () => editor.evaluate(element => {
    const selected = getSelection();
    return selected && element.contains(selected.anchorNode) && element.contains(selected.focusNode)
      ? [selected.anchorOffset, selected.focusOffset, selected.toString()] : null;
  });
  await expect(entry).toHaveAttribute('aria-expanded', 'false');
  expect(statuses).toBe(0);
  await entry.press('Enter');
  await conversationOption(await openConversationList(chat), running.id).press('Enter');
  await expect(picker).toHaveAttribute('data-conversation-id', running.id);
  await expect(chat.getByText('Codex 正在处理当前回合…')).toBeVisible();
  await conversationOption(await openConversationList(chat), draft.id).press('Enter');
  await editor.fill('ABCDEF');
  await editor.press('End');
  await editor.press('ArrowLeft');
  await editor.press('ArrowLeft');
  await editor.press('Shift+ArrowLeft');
  await editor.press('Shift+ArrowLeft');
  await expect.poll(selection).toEqual([4, 2, 'CD']);
  const close = chat.getByRole('button', { name: '关闭对话面板', exact: true });
  await close.click();
  await expect(entry).toBeFocused();
  await expect(entry).toHaveAttribute('aria-expanded', 'false');
  const backgroundStart = detailReads.length;
  const beforeStatuses = statuses;
  const beforeLists = lists;
  cards = [first, second];
  showPending = true;
  await expect(entry).toHaveAccessibleDescription('后台有 2 项待批准。 后台有待批准请求，详情待核验。');
  await expect(entry.getByText('2 待批准', { exact: true })).toBeVisible();
  await expect(entry.getByText('待核验', { exact: true })).toBeVisible();
  expect(lists).toBeGreaterThan(beforeLists);
  expect(statuses).toBe(beforeStatuses);
  expect(new Set(detailReads.slice(backgroundStart))).toEqual(new Set([known.id, unknown.id]));
  await expect(entry).toBeFocused();
  await expect(chat).toBeHidden();
  await expect(entry.locator('[aria-live], [role="status"], [role="alert"]')).toHaveCount(0);
  await expect(notices).toBeHidden();

  const projectMenu = page.getByRole('button', { name: '项目菜单', exact: true });
  for (const width of [320, 390, 850, 851, 900]) {
    await page.setViewportSize({ width, height: 550 });
    const workspaceShell = page.locator('.workspace');
    if (width <= 850) await expect(workspaceShell).toHaveAttribute('data-compact-topbar', 'true');
    else await expect(workspaceShell).not.toHaveAttribute('data-compact-topbar', 'true');
    await expect.poll(async () => {
      const [menu, codex] = await Promise.all([projectMenu.boundingBox(), entry.boundingBox()]);
      return !!menu && !!codex && (menu.x + menu.width <= codex.x || menu.y + menu.height <= codex.y);
    }, { message: `${width}px 下 Codex 待批准状态不能遮挡项目菜单` }).toBe(true);
    await projectMenu.click({ trial: true });
  }
  await page.setViewportSize({ width: 390, height: 550 });
  await expect(page.locator('.workspace')).toHaveAttribute('data-compact-topbar', 'true');
  await expect(entry).toHaveAccessibleDescription(/后台有 2 项待批准/);
  const badge = entry.getByText('2 待批准', { exact: true });
  await expect(badge).toBeInViewport();
  const badgeBounds = (await badge.boundingBox())!;
  await page.mouse.click(badgeBounds.x + badgeBounds.width / 2, badgeBounds.y + badgeBounds.height / 2);
  await expect(entry).toHaveAttribute('aria-expanded', 'true');
  await expect(entry).not.toHaveAccessibleDescription(/待批准/);
  await expect(picker).toHaveAttribute('data-conversation-id', draft.id);
  await expect(picker).toHaveAccessibleDescription(/后台有 2 项待批准。 后台有待批准请求，详情待核验。/);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('ABCDEF');
  await expect.poll(selection).toEqual([4, 2, 'CD']);
  await expect(notices.locator('p')).toHaveCount(2);

  const switchMain = page.getByRole('button', { name: '切换到主工作区', exact: true });
  await switchMain.press('Enter');
  await expect(chat).toBeHidden();
  await expect(entry).toHaveAttribute('aria-expanded', 'true');
  await expect(entry).not.toHaveAccessibleDescription(/待批准/);
  await page.getByRole('button', { name: '切换到聊天', exact: true }).press('Enter');
  await expect(picker).toHaveAccessibleDescription(/后台有 2 项待批准/);
  await expect(notices).toBeEmpty();
  const option = conversationOption(await openConversationList(chat), known.id);
  await option.press('Enter');
  const firstCard = chat.getByRole('region', { name: '原生工具审批' }).filter({ hasText: first.description });
  await expect(firstCard.getByRole('heading')).toBeFocused();
  await firstCard.getByRole('button', { name: '拒绝', exact: true }).press('Enter');
  await expect(firstCard.getByText('已拒绝', { exact: true })).toBeVisible();
  expect(decisions).toEqual(['decline']);
  await firstCard.getByRole('button', { name: '返回原草稿', exact: true }).press('Enter');
  await expect(editor).toBeFocused();
  await expect.poll(selection).toEqual([4, 2, 'CD']);
  await close.click();
  await expect(entry).toHaveAccessibleDescription('后台有待批准请求，详情待核验。');
  await expect(entry.getByText('待批准', { exact: true })).toBeVisible();
  showPending = false;
  await expect(entry).not.toHaveAccessibleDescription(/待批准/);
  await expect(entry).toBeFocused();
});

test('恢复已打开面板后可在关闭时读新范围，忽略迟到详情和撤权前证据', async ({ page, workspace }) => {
  const a = (await workspace.state()).project;
  await createTestProject(page, '审批范围乙');
  const inProjectA = page.getByRole('tab', { name: a.name, exact: true });
  const inProjectB = page.getByRole('tab', { name: '审批范围乙', exact: true });
  const projectB = (await inProjectB.getAttribute('data-project-id'))!;
  expect(projectB).not.toBe(a.id);
  await inProjectA.click();
  await expect(inProjectA).toHaveAttribute('aria-selected', 'true');
  const seeded = await page.evaluate(async () => (await fetch('/api/workspace/chat-layout', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ visible: true }),
  })).ok);
  expect(seeded).toBe(true);

  const selected = 'draft-1';
  const target = 'queue-2';
  const scopeCounts = new Map([[a.id, 3], [projectB, 2], [null, 1]]);
  const aPending = Promise.withResolvers<void>();
  const aArrived = Promise.withResolvers<void>();
  let bPending = Promise.withResolvers<void>();
  let bArrived = Promise.withResolvers<void>();
  let holdA = true;
  let holdNextB = false;
  let listStatus = 200;
  let detailStatus = 200;
  let pendingA = false;
  let pendingB = true;
  let pendingNone = false;
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const scope = url.searchParams.get('projectId');
    const draft = conversation(selected, scope ?? undefined);
    const queued = conversation(target, scope ?? undefined);
    const count = scopeCounts.get(scope)!;
    const statusCode = scope === projectB ? listStatus : 200;
    const enabled = scope === a.id ? pendingA : scope === projectB ? pendingB : pendingNone;
    const [, , , endpoint, id] = url.pathname.split('/');
    if (endpoint === 'status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (!id) return route.fulfill({ status: statusCode, json: statusCode === 200
      ? { workspaceDirectory: '/synthetic', conversations: [draft, { ...queued, pendingApproval: enabled }] }
      : { message: '合成范围访问已撤销' } });
    if (id === selected) return route.fulfill({ json: { ...draft, busy: false, messages: [] } });
    expect(id).toBe(target);
    const native = {
      ...queued, busy: enabled, activeTurnId: 'active-' + queued.id,
      messages: Array.from({ length: count }, (_, index) => message(approval(queued, `scope-${count}-${index}`))),
    };
    if (scope === a.id && holdA) {
      aArrived.resolve();
      await aPending.promise;
    }
    if (scope === projectB && holdNextB) {
      holdNextB = false;
      bArrived.resolve();
      const release = bPending.promise;
      await release;
      return route.fulfill({ json: native });
    }
    const responseStatus = scope === projectB ? detailStatus : 200;
    return route.fulfill({ status: responseStatus, json: responseStatus === 200 ? native : {
      message: '合成详情不可用', ...(responseStatus === 401 ? { code: 'UNAUTHORIZED' } : {}),
    } });
  });
  try {
    await page.reload();
    const entry = page.getByRole('button', { name: 'Codex 对话', exact: true });
    const chat = page.getByRole('complementary', { name: 'Codex 对话' });
    const picker = conversationSwitcher(chat);
    const close = chat.getByRole('button', { name: '关闭对话面板', exact: true });
    await expect(inProjectA).toHaveAttribute('aria-selected', 'true');
    await expect(entry).toHaveAttribute('aria-expanded', 'true');
    await expect(chat.getByRole('textbox', { name: '消息', exact: true })).toBeVisible();
    await close.click();
    pendingA = true;
    await aArrived.promise;
    await expect(entry).toHaveAccessibleDescription('后台有待批准请求，详情待核验。');
    await inProjectB.click();
    await expect(inProjectB).toHaveAttribute('aria-selected', 'true');
    await expect(entry).toHaveAccessibleDescription('后台有 2 项待批准。');
    await expect(inProjectB).toBeFocused();
    holdA = false;
    aPending.resolve();

    holdNextB = true;
    await bArrived.promise;
    pendingB = false;
    await expect(entry).not.toHaveAccessibleDescription(/待批准/);
    pendingB = true;
    detailStatus = 503;
    await page.waitForResponse(response =>
      response.url().includes('/api/agent-chat/conversations/' + target) && response.status() === 503, { timeout: 7000 });
    await expect(entry).toHaveAccessibleDescription('后台有待批准请求，详情待核验。');
    bPending.resolve();
    detailStatus = 200;
    await expect(entry).toHaveAccessibleDescription('后台有 2 项待批准。');
    bPending = Promise.withResolvers<void>();
    bArrived = Promise.withResolvers<void>();
    holdNextB = true;
    await bArrived.promise;
    listStatus = 403;
    const denied = page.waitForResponse(response => response.url().includes('/api/agent-chat/conversations?') && response.status() === 403);
    await denied;
    await expect(entry).not.toHaveAccessibleDescription(/待批准/);
    listStatus = 200;
    detailStatus = 503;
    await expect(entry).toHaveAccessibleDescription('后台有待批准请求，详情待核验。');
    const afterLateDetail = page.waitForResponse(response =>
      response.url().includes('/api/agent-chat/conversations/' + target) && response.status() === 503);
    bPending.resolve();
    await afterLateDetail;
    await expect(entry).toHaveAccessibleDescription('后台有待批准请求，详情待核验。');
    detailStatus = 200;
    await expect(entry).toHaveAccessibleDescription('后台有 2 项待批准。');
    detailStatus = 401;
    const detailDenied = page.waitForResponse(response => response.url().includes('/api/agent-chat/conversations/' + target) && response.status() === 401);
    await detailDenied;
    await expect(entry).not.toHaveAccessibleDescription(/待批准/);
    detailStatus = 200;

    await entry.press('Enter');
    await expect(picker).toHaveAccessibleDescription(/后台有 2 项待批准/);
    await chooseConversationScope(chat, 'none');
    await expect(picker).not.toHaveAccessibleDescription(/待批准/);
    await expect(chat.getByRole('textbox', { name: '消息', exact: true })).toBeVisible();
    await close.click();
    pendingNone = true;
    await expect(entry).toHaveAccessibleDescription('后台有 1 项待批准。');
    await expect(entry).toHaveAttribute('aria-expanded', 'false');
    await expect(entry).toBeFocused();
  } finally {
    aPending.resolve();
    bPending.resolve();
  }
});

test('重新加载已关闭的工作台只读取同项目既有后台审批', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const current = conversation('refresh-current', projectId);
  const pending = conversation('refresh-pending', projectId);
  const card = approval(pending, 'refresh-approval');
  const paths: string[] = [];
  let restoredOpen = false;
  await page.route('**/api/agent-chat/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/agent-chat'.length);
    paths.push(path);
    if (path === '/status') return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (url.searchParams.get('projectId') !== projectId) return route.fulfill({ json: { conversations: [] } });
    if (path === '/conversations') return route.fulfill({ json: {
      conversations: [{ ...current, pendingApproval: true }, { ...pending, pendingApproval: true }],
    } });
    if (restoredOpen && path === '/conversations/' + current.id)
      return route.fulfill({ json: { ...current, busy: false, messages: [] } });
    expect(path).toBe('/conversations/' + pending.id);
    return route.fulfill({ json: { ...pending, busy: true, activeTurnId: card.turnId, messages: [message(card)] } });
  });
  await page.reload();
  const entry = page.getByRole('button', { name: 'Codex 对话', exact: true });
  await expect(entry).toHaveAttribute('aria-expanded', 'false');
  await expect(entry).toHaveAccessibleDescription('后台有 1 项待批准。', { timeout: 5000 });
  expect(new Set(paths)).toEqual(new Set(['/conversations', '/conversations/' + pending.id]));

  const preferenceRead = Promise.withResolvers<void>();
  const releasePreference = Promise.withResolvers<void>();
  await page.route('**/api/workspace/chat-layout', async route => {
    preferenceRead.resolve();
    await releasePreference.promise;
    return route.fulfill({ json: { visible: true, mode: 'sidebar', width: 360 } });
  });
  try {
    await page.clock.install();
    paths.length = 0;
    await page.reload();
    await preferenceRead.promise;
    await expect(page.locator('.save-state')).toHaveText('已保存到本机');
    await expect(entry).toBeEnabled();
    await page.clock.runFor(1200);
    expect(paths).toEqual([]);
    await expect(entry).not.toHaveAccessibleDescription(/待批准/);
    restoredOpen = true;
    releasePreference.resolve();
    await expect(entry).toHaveAttribute('aria-expanded', 'true');
    await expect(entry).not.toHaveAccessibleDescription(/待批准/);
  } finally {
    releasePreference.resolve();
  }
});

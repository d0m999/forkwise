import { expect, place, test } from './writing-board-fixture';
import { createTestProject } from './project-fixture';

test('全部卡片按内容排序，拖动同名卡不写研究，阅读顺序按研究保留', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const execute = (type: string, payload: object) =>
    workspace.execute(page, { type, payload, projectId, commandId: crypto.randomUUID(), expected: null });
  for (let i = 0; i < 3; i++) await execute('thought.create', {
    id: 'order-' + i, title: i ? '同名' : '起点', text: '内容' + i, x: 80 + 340 * i, y: 170,
  });
  const { cards } = await workspace.state();
  const end = (i: number) => ({ kind: 'bound', itemId: cards.find(c => c.id === 'order-' + i)!.item.id, side: 'left' });
  await execute('connector.create', { id: 'link', start: end(0), end: end(1) });
  await page.reload();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const list = page.getByRole('navigation', { name: '全部卡片' });
  const rows = list.locator('[aria-current]');
  const mode = list.getByRole('combobox', { name: '排序方式' });
  const recent = ['同名 · order-2', '同名 · order-1', '起点'];
  const manual = [recent[1]!, recent[2]!, recent[0]!];
  const searchResults = async () => {
    const res = await page.request.post(workspace.origin + '/api/mapping/projects/' + projectId + '/search',
      { data: { text: '内容' }, headers: { Origin: workspace.origin } });
    expect(res.ok()).toBe(true);
    return (await res.json()).results;
  };
  await button('起点').click();
  await button('切换到写字板').click();
  await button('与画布并排').click();
  await button('卡片列表').click();
  await expect(mode).toHaveValue('recent', { timeout: 3000 });
  await expect(rows).toHaveText(recent);
  const beforeSearch = await searchResults();
  expect(beforeSearch).toHaveLength(3);
  await rows.nth(1).click();
  await button('在画布中定位').click();
  await button('卡片列表').click();
  await expect(rows).toHaveText(recent);
  const before = await workspace.state();
  const selected = page.locator('.react-flow__node.selected');
  await expect(selected).toHaveAttribute('data-id', end(1).itemId);
  await mode.selectOption('manual');
  await rows.first().dragTo(rows.last());
  await expect(rows).toHaveText(manual);
  await expect(selected).toHaveAttribute('data-id', end(1).itemId);
  expect(await workspace.state()).toEqual(before);
  expect(await searchResults()).toEqual(beforeSearch);
  await mode.selectOption('recent');
  await expect(rows).toHaveText(recent);
  await mode.selectOption('manual');
  await expect(rows).toHaveText(manual);
  await rows.first().click();
  const editor = page.getByRole('textbox', { name: '卡片正文' });
  await expect(editor).toContainText('内容1');
  await editor.click();
  await page.keyboard.insertText('修改');
  await expect.poll(async () => (await searchResults())[0].cardId).toBe('order-1');
  if (!await list.isVisible()) await button('卡片列表').click();
  await expect(rows).toHaveText(manual);
  await mode.selectOption('recent');
  await expect(rows).toHaveText([manual[0]!, manual[2]!, manual[1]!]);
  await mode.selectOption('manual');
  const tab = page.locator('[role=tab][data-project-id="' + projectId + '"]');
  await createTestProject(page, '研究乙');
  await place(page, '另一张', 120, 180);
  await button('切换到写字板').click();
  await button('卡片列表').click();
  await expect(mode).toHaveValue('recent');
  await expect(rows).toHaveText(['另一张']);
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(tab).toBeVisible();
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  await button('起点').click();
  await button('切换到写字板').click();
  await button('卡片列表').click();
  await expect(mode).toHaveValue('manual');
  await expect(rows).toHaveText(manual);
});

test('排序失败可重试，迟到的最近编辑结果不会改动手动顺序', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  await place(page, '甲卡');
  await place(page, '乙卡', 480, 120);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const list = page.getByRole('navigation', { name: '全部卡片' });
  const rows = list.locator('[aria-current]');
  const mode = list.getByRole('combobox');
  await button('切换到写字板').click();
  await page.route('**/projects/' + projectId + '/search', route => route.abort(), { times: 1 });
  await button('卡片列表').click();
  await button('暂时无法排序，重试').click();
  await expect(rows).toHaveText(['乙卡', '甲卡']);
  await mode.selectOption('manual');
  await rows.last().focus();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(rows).toHaveText(['甲卡', '乙卡'], { timeout: 2000 });
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(rows.last()).toBeFocused();
  await rows.last().dragTo(rows.first());
  await expect(rows).toHaveText(['甲卡', '乙卡']);
  const held = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  await page.route('**/projects/' + projectId + '/search', async route => {
    started.resolve();
    await held.promise;
    await route.continue();
  });
  const response = page.waitForResponse('**/projects/' + projectId + '/search');
  try {
    await mode.selectOption('recent');
    await started.promise;
    await mode.selectOption('manual');
  } finally { held.resolve(); }
  await response;
  await expect(rows).toHaveText(['甲卡', '乙卡']);
});

for (const changeProject of [false, true]) test('排序迟到撤权' + (changeProject ? '不影响新研究' : '仍清空原研究'), async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '原卡');
  await button('切换到写字板').click();
  const held = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const path = '**/projects/' + projectId + '/search';
  await page.route(path, async route => {
    started.resolve();
    await held.promise;
    await route.fulfill({ status: 403, json: { code: 'PROJECT_FORBIDDEN', message: '已撤权' } });
  });
  const response = page.waitForResponse(path);
  try {
    await button('卡片列表').click();
    await started.promise;
    await page.getByRole('combobox', { name: '排序方式' }).selectOption('manual');
    if (changeProject) await createTestProject(page, '新研究');
  } finally { held.resolve(); }
  await (await response).finished();
  if (changeProject) {
    await place(page, '新研究卡');
    await expect(button('新研究卡')).toBeVisible();
  } else await expect(page.locator('.board-title')).toHaveCount(0, { timeout: 2500 });
});

test('联验：手动调换同名邻卡不改相连顺序，视野外换卡后避开右侧占位新建', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  const execute = (type: string, payload: object) =>
    workspace.execute(page, { type, payload, projectId, commandId: crypto.randomUUID(), expected: null });
  for (const [id, title, x] of [['a', '起点', 60], ['b', '同名', 4000], ['c', '同名', 4320]] as const)
    await execute('thought.create', { id, title, text: '正文' + id, x, y: 160 });
  const { cards } = await workspace.state();
  const end = (id: string) => ({ kind: 'bound', itemId: cards.find(c => c.id === id)!.item.id, side: 'left' });
  for (const [from, to] of [['a', 'b'], ['b', 'a'], ['b', 'c'], ['c', 'a']] as const)
    await execute('connector.create', { id: from + to, start: end(from), end: end(to) });
  await page.reload();
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await b('起点').click();
  await b('切换到写字板').click();
  await b('与画布并排').click();
  await b('Codex 对话').click();
  const view = () => page.locator('.react-flow__viewport').evaluate(el => getComputedStyle(el).transform);
  const matrix = await view();
  const width = () => page.locator('.board-scroll').evaluate(node => node.clientWidth);
  const originalWidth = await width();
  const links = page.getByRole('navigation', { name: '相连卡片' });
  const rows = links.locator('[aria-current]');
  await b('相连 2 张').click();
  await expect(rows).toHaveCount(2);
  const order = await rows.allTextContents();
  expect(order.slice().sort()).toEqual(['同名 · b', '同名 · c']);
  await expect(links.getByText('2 条线')).toBeVisible();
  await b('全部卡片').click();
  const all = page.getByRole('navigation', { name: '全部卡片' });
  const twins = all.locator('[aria-current]').filter({ hasText: '同名' });
  await expect(twins).toHaveCount(2);
  await all.getByRole('combobox').selectOption('manual');
  // 先排成与相连列表相同的顺序，再明确反转。
  if (await twins.first().textContent() !== order[0]) await twins.first().dragTo(twins.last());
  await expect(twins).toHaveText(order);
  await twins.first().dragTo(twins.last());
  await expect(twins).toHaveText(order.slice().reverse());
  await b('相连 2 张').click();
  await expect(rows).toHaveText(order);
  const search = links.getByRole('searchbox');
  await search.fill('同名 · b');
  await rows.click();
  await expect(page.locator('#card-body')).toContainText('正文b');
  await expect(page.locator('.react-flow__node[data-id="' + end('b').itemId + '"]')).not.toBeInViewport();
  await b('卡片列表').click();
  expect(await width()).toBe(originalWidth);
  await expect(links.locator('strong')).toHaveText('起点');
  await expect(search).toHaveValue('同名 · b');
  await expect(links.locator('[aria-current=true]')).toHaveText('同名 · b');
  const before = await workspace.state();
  await b('＋ 新建卡片').click();
  const title = page.getByRole('textbox', { name: '卡片标题' });
  await title.fill('新卡');
  await title.press('Enter');
  await expect.poll(async () => (await workspace.state()).cards.some(c => c.title === '新卡')).toBe(true);
  const after = await workspace.state();
  expect(after.cards).toHaveLength(4);
  expect(after.connectors).toEqual(before.connectors);
  const next = after.cards.find(c => c.title === '新卡')!.item.pose;
  expect(Math.hypot(next.x - 4000, next.y - 160)).toBeLessThan(700);
  for (const old of before.cards) {
    expect(after.cards.find(c => c.id === old.id)).toEqual(old);
    const pose = old.item.pose;
    expect(next.x + next.width <= pose.x || pose.x + pose.width <= next.x ||
      next.y + next.height <= pose.y || pose.y + pose.height <= next.y).toBe(true);
  }
  expect(await view()).toBe(matrix);
  await expect(page.locator('.react-flow__node.selected')).toHaveAttribute('data-id', end('a').itemId);
  await b('卡片列表').click();
  await search.clear();
  await expect(rows).toHaveText(order);
  await b('全部卡片').click();
  await expect(twins).toHaveText(order.slice().reverse());
});

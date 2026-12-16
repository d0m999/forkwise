import { expect, place, test } from './writing-board-fixture';

test('三栏卡片列表浮出，换卡不改选区，明确定位才选中并居中', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '第一张', 80, 125);
  await place(page, '第二张', 720, 100);
  const state = await workspace.state();
  const first = state.cards.find(c => c.title === '第一张')!;
  const second = state.cards.find(c => c.title === '第二张')!;
  await button('切换到写字板').click();
  await button('与画布并排').click();
  await button('Codex 对话').click();
  const toggle = button('卡片列表');
  await expect(toggle).toHaveAttribute('title', '卡片列表', { timeout: 3000 });
  await expect(toggle).toHaveText('');
  const body = page.locator('.board-scroll');
  const width = (await body.boundingBox())!.width;
  const transform = () => page.locator('.react-flow__viewport').evaluate(e => getComputedStyle(e).transform);
  const before = await transform();
  await toggle.click();
  const list = page.getByRole('navigation', { name: '全部卡片' });
  await expect(list).toBeVisible();
  expect((await body.boundingBox())!.width).toBe(width);
  await expect(list.getByRole('button', { name: '第二张' })).toHaveAttribute('aria-current', 'true');
  await list.getByRole('button', { name: '第一张' }).click();
  await expect(page.locator('.board-title')).toHaveText('第一张');
  await expect(list).toBeHidden();
  const selected = page.locator('.react-flow__node.selected');
  await expect(selected).toHaveAttribute('data-id', second.item.id);
  expect(await transform()).toBe(before);
  await button('在画布中定位').click();
  await expect(selected).toHaveAttribute('data-id', first.item.id);
  const pane = (await page.locator('.react-flow').boundingBox())!;
  await expect.poll(async () => {
    const box = (await selected.boundingBox())!;
    return Math.abs(box.x + box.width / 2 - pane.x - pane.width / 2);
  }).toBeLessThan(2);
  expect((await transform()).split(',')[0]).toEqual(before.split(',')[0]);
  expect((await workspace.state()).cards).toEqual(state.cards);
});

test('原卡回执未到即可从列表切卡，两张正文各自保存', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '新阅读对象', 80, 130);
  await place(page, '原阅读对象', 520, 130);
  await button('切换到写字板').click();
  const held = Promise.withResolvers<void>();
  let received = false;
  await page.route('**/api/mapping/execute', async route => {
    if (received || route.request().postDataJSON().type !== 'body.edit') return route.continue();
    const response = await route.fetch();
    received = true;
    await held.promise;
    await route.fulfill({ response });
  });
  const editor = page.getByRole('textbox', { name: '卡片正文' });
  try {
    await editor.click();
    await page.keyboard.insertText('原稿');
    await expect.poll(() => received).toBe(true);
    await button('卡片列表').click();
    const list = page.getByRole('navigation', { name: '全部卡片' });
    await list.getByRole('button', { name: '新阅读对象' }).click();
    await expect(page.locator('.board-title')).toHaveText('新阅读对象', { timeout: 3000 });
    await expect(list.getByRole('button', { name: '新阅读对象' })).toHaveAttribute('aria-current', 'true');
    await expect(editor).toHaveText('');
    await editor.click();
    await page.keyboard.insertText('新稿');
  } finally { held.resolve(); }
  await expect.poll(async () => (await workspace.state()).cards.map(card => card.body.blocks[0])).toMatchObject([
    { text: '新稿' }, { text: '原稿' },
  ]);
});

test('当前卡重复选择保留滚动，换卡从开头读，画布再次单选后跟随', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '短文');
  await place(page, '长文', 435, 135);
  const state = await workspace.state();
  const card = state.cards.find(row => row.title === '长文')!;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: state.project.id, type: 'body.edit',
    expected: card.body.versionId, payload: { id: card.id, text: '长段落原文。'.repeat(2000) } });
  await button('切换到写字板').click();
  await button('卡片列表').click();
  const list = page.getByRole('navigation', { name: '全部卡片' });
  const scroll = page.locator('.board-scroll');
  await expect(scroll).toContainText('长段落原文。');
  await scroll.evaluate(el => { el.scrollTop = 770; });
  await expect(scroll).toHaveJSProperty('scrollTop', 770);
  await list.getByRole('button', { name: '长文' }).click();
  await expect(scroll).toHaveJSProperty('scrollTop', 770);
  await list.getByRole('button', { name: '短文' }).click();
  await expect(page.locator('.board-title')).toHaveText('短文');
  await expect(scroll).toHaveJSProperty('scrollTop', 0);
  await button('与画布并排').click();
  await page.locator('.react-flow__pane').click({ position: { x: 340, y: 440 } });
  await expect(page.locator('.board-title')).toHaveText('短文');
  await page.getByRole('main').getByRole('button', { name: '长文', exact: true }).click();
  await expect(page.locator('.board-title')).toHaveText('长文');
  await expect(scroll).toHaveJSProperty('scrollTop', 0);
});

test('定位拒绝已删除目标，撤权时关闭研究视图', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '权限目标');
  await button('切换到写字板').click();
  await page.route('**/cards/*/identity', route => route.fulfill({ json: { availability: 'deleted' } }), { times: 1 });
  await button('在画布中定位').click();
  await expect(page.getByText('这张卡片已删除', { exact: true })).toBeVisible();
  await expect(page.locator('.board-title')).toHaveText('权限目标');
  await expect(page.getByRole('main')).toBeHidden();
  workspace.revoke();
  await button('在画布中定位').click();
  await expect(page.locator('.board-title')).toHaveCount(0);
  await expect(page.getByText(/授权已失效，请从本机启动入口重新打开/)).toBeVisible();
});

test('列表换卡后重试仍归原草稿', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '乙');
  await place(page, '甲', 480, 120);
  await button('切换到写字板').click();
  let fail = true;
  const ids = new Set<string>();
  await page.route('**/api/mapping/execute', route => {
    const command = route.request().postDataJSON();
    if (command.type === 'body.edit') {
      ids.add(command.commandId);
      if (fail) return route.abort();
    }
    return route.continue();
  });
  await page.getByRole('textbox', { name: '卡片正文' }).fill('甲稿');
  await expect(button('重试保存')).toBeVisible();
  await button('卡片列表').click();
  await page.getByRole('navigation', { name: '全部卡片' }).getByRole('button', { name: '乙' }).click();
  await expect(page.locator('.board-title')).toHaveText('乙');
  fail = false;
  await button('重试保存').click();
  await expect.poll(async () => (await workspace.state()).cards.map(c => c.body.blocks[0])).toMatchObject([{ text: '' }, { text: '甲稿' }]);
  expect(ids.size).toBe(1);
});

test.describe('未打开对话时的画布操作', () => {
  test.use({ codexStreamingFixture: true });
  test('打开 Codex 输入后退到双栏仍显示刚操作的画布', async ({ page, workspace }) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await place(page, '并排');
    await button('切换到写字板').click();
    await button('与画布并排').click();
    await page.locator('.react-flow__pane').click({ position: { x: 420, y: 440 } });
    await button('Codex 对话').click();
    await button('新建对话').click();
    await page.getByRole('textbox', { name: '消息' }).fill('对话中');
    await page.setViewportSize({ width: 900, height: 760 });
    await expect(page.getByRole('separator', { name: '调整写字板宽度' })).toHaveCount(0);
    await expect(page.getByRole('main')).toBeVisible({ timeout: 3000 });
    await button('关闭对话面板').click();
    await expect(page.getByRole('complementary', { name: 'Codex 对话' })).toBeHidden();
    await expect(page.getByRole('main')).toBeVisible({ timeout: 3000 });
  });
});

for (const denied of [false, true]) test('迟到的卡片身份回执' + (denied ? '撤权仍清空工作区' : '不能抢回画布'), async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await place(page, '目标卡');
  await place(page, '原卡', 480, 140);
  await button('切换到写字板').click();
  const hold = Promise.withResolvers<void>();
  const arrived = Promise.withResolvers<void>();
  await page.route('**/cards/*/identity', async route => {
    const response = await route.fetch();
    arrived.resolve();
    await hold.promise;
    if (denied) await route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED', message: '已撤权' } });
    else await route.fulfill({ response });
  });
  await button('卡片列表').click();
  const result = page.getByRole('navigation', { name: '全部卡片' });
  const returned = page.waitForResponse('**/cards/*/identity');
  try {
    await result.getByRole('button', { name: '目标卡' }).click();
    await arrived.promise;
    if (denied) await result.getByRole('button', { name: '原卡' }).click();
    else await button('切换到画布').click();
  } finally { hold.resolve(); }
  await (await returned).finished();
  if (denied) await expect(page.locator('.board-title')).toHaveCount(0, { timeout: 3000 });
  else {
    await expect(page.getByRole('main')).toBeVisible({ timeout: 3000 });
    await button('切换到写字板').click();
    await expect(page.locator('.board-title')).toHaveText('原卡', { timeout: 3000 });
  }
});

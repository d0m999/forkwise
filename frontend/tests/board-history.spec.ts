import { expect, test, type Workspace } from './writing-board-fixture';
import type { Page } from '@playwright/test';
import { createTestProject } from './project-fixture';

async function reading(page: Page, workspace: Workspace) {
  const projectId = (await workspace.state()).project.id;
  const execute = (type: string, payload: object, expected: unknown = null) =>
    workspace.execute(page, { projectId, type, payload, expected, commandId: crypto.randomUUID() });
  for (const [i, id] of ['甲', '乙', '丙', '丁'].entries()) {
    await execute('thought.create', { id, title: id, text: '', x: 50 + i % 2 * 340, y: 150 + Math.floor(i / 2) * 240 });
    const card = (await workspace.state()).cards.find(c => c.id === id)!;
    const blocks = Array.from({ length: 32 }, (_, j) => ({
      id: id + j, type: 'text', inlineId: id + 'inline' + j, text: id + '第' + j + '段。' + '阅读位置随段落保留。'.repeat(8),
    }));
    await execute('body.edit', { id, blocks }, card.body.versionId);
  }
  const { cards } = await workspace.state();
  const end = (id: string) => ({ kind: 'bound', itemId: cards.find(c => c.id === id)!.item.id, side: 'left' });
  await execute('connector.create', { id: 'line', start: end('甲'), end: end('乙') });
  await page.reload();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const title = page.locator('.board-title');
  const scroll = page.locator('.board-scroll');
  const canvas = async (name: string) => {
    await page.getByRole('main').getByRole('button', { name, exact: true }).click();
    await expect(title).toHaveText(name);
  };
  const choose = async (name: string) => {
    await button('卡片列表').click();
    await page.getByRole('navigation', { name: '全部卡片' }).getByRole('button', { name, exact: true }).click();
    await expect(title).toHaveText(name);
  };
  const at = (id: string) => scroll.locator('[data-block-id="' + id + '"]');
  const readAt = async (id: string) => {
    await at(id).evaluate(element => element.scrollIntoView({ block: 'start' }));
    await expect(at(id)).toBeInViewport();
  };
  const back = button('后退'), forward = button('前进');
  const matrix = () => page.locator('.react-flow__viewport').evaluate(e => getComputedStyle(e).transform);
  const history = async () => (await page.request.get(workspace.origin + '/api/mapping/projects/' + projectId + '/history')).json();
  await button('甲').click();
  await button('切换到写字板').click();
  await button('与画布并排').click();
  await expect(title).toHaveText('甲');
  return { button, title, scroll, canvas, choose, at, readAt, back, forward, matrix, history, end };
}

test('相连卡片后退前进恢复调宽前的段落与阅读焦点，重选当前卡不多记', async ({ page, workspace }) => {
  const { button, title, scroll, at, readAt, back, forward, matrix, history, end } = await reading(page, workspace);
  await expect(back).toBeDisabled({ timeout: 2000 });
  const before = await history(), view = await matrix();
  await readAt('甲15');
  const connected = page.getByRole('navigation', { name: '相连卡片' });
  await button('相连 1 张').click();
  await connected.getByRole('button', { name: '乙', exact: true }).click();
  await expect(title).toHaveText('乙');
  await expect(scroll).toHaveJSProperty('scrollTop', 0);
  await readAt('乙21');
  await button('卡片列表').click();
  await connected.getByRole('button', { name: '乙', exact: true }).click();
  await expect(at('乙21')).toBeInViewport();
  const resize = page.getByRole('separator', { name: '调整写字板宽度' });
  for (let i = 0; i < 4; i++) await resize.press('ArrowLeft');
  await expect(at('乙21')).toBeInViewport();
  await back.click();
  await expect(title).toHaveText('甲');
  await expect(scroll).toBeFocused();
  await expect(at('甲15')).toBeInViewport();
  await expect(back).toBeDisabled();
  await forward.press('Enter');
  await expect(scroll).toBeFocused();
  await expect(at('乙21')).toBeInViewport();
  await expect(forward).toBeDisabled();
  expect(await matrix()).toBe(view);
  await expect(page.locator('.react-flow__node.selected')).toHaveAttribute('data-id', end('甲').itemId);
  expect(await history()).toEqual(before);
  await button('相连 1 张').click();
  await connected.getByRole('button', { name: '甲', exact: true }).click();
  await expect(title).toHaveText('甲');
  await expect(scroll).toHaveJSProperty('scrollTop', 0);
});

test('连续单选合并，滚动、正文编辑和主动列表逐步中断合并', async ({ page, workspace }) => {
  const { title, canvas, choose, at, readAt, back, forward, matrix, history, end } = await reading(page, workspace);
  const before = await history(), view = await matrix();
  await readAt('甲15');
  for (const name of ['乙', '丙', '丁']) await canvas(name);
  await back.click();
  await expect(at('甲15')).toBeInViewport();
  await expect(back).toBeDisabled();
  await forward.click();
  await expect(title).toHaveText('丁');
  await expect(page.locator('.react-flow__node.selected')).toHaveAttribute('data-id', end('丁').itemId);
  expect(await matrix()).toBe(view);
  expect(await history()).toEqual(before);
  await canvas('乙');
  await readAt('乙16');
  await canvas('丙');
  await canvas('丁');
  await back.click();
  await expect(at('乙16')).toBeInViewport();
  await canvas('丙');
  await at('丙0').click();
  await page.keyboard.insertText('丙卡草稿');
  await canvas('丁');
  await back.click();
  await expect(at('丙0')).toContainText('丙卡草稿');
  const edited = await history();
  await choose('甲');
  await choose('乙');
  await expect(forward).toBeDisabled();
  await back.click();
  await expect(title).toHaveText('甲');
  await back.click();
  await expect(title).toHaveText('丙');
  expect((await workspace.state()).cards.find(c => c.id === '丙')!.body.blocks[0]!.text).toContain('丙卡草稿');
  expect(await history()).toEqual(edited);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(at('丙0')).not.toContainText('丙卡草稿');
  const undone = await history();
  await forward.click();
  await expect(title).toHaveText('甲');
  await back.click();
  await expect(title).toHaveText('丙');
  expect(await history()).toEqual(undone);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect(at('丙0')).toContainText('丙卡草稿');
});

test('跨卡保存未返回也可后退，草稿仍归原卡，另一研究无阅读记录', async ({ page, workspace }) => {
  const { button, title, choose, at, back, forward } = await reading(page, workspace);
  await choose('乙');
  const held = Promise.withResolvers<void>(), sent = Promise.withResolvers<void>();
  await page.route('**/api/mapping/execute', async route => {
    if (route.request().postDataJSON().type !== 'body.edit') return route.continue();
    const response = await route.fetch();
    sent.resolve();
    await held.promise;
    await route.fulfill({ response });
  });
  try {
    await at('乙0').click();
    await page.keyboard.insertText('未确认改动');
    await sent.promise;
    await back.click();
    await expect(title).toHaveText('甲', { timeout: 2500 });
    await expect(at('甲0')).not.toContainText('未确认改动');
    await forward.click();
    await expect(at('乙0')).toContainText('未确认改动');
  } finally { held.resolve(); }
  await expect.poll(async () => (await workspace.state()).cards.find(c => c.id === '乙')!.body.blocks[0]!.text).toContain('未确认改动');
  await createTestProject(page, '隔离研究');
  await button('卡片').click();
  await page.locator('.react-flow__pane').click({ position: { x: 150, y: 160 } });
  await page.getByLabel('卡片标题', { exact: true }).fill('甲');
  await page.getByLabel('卡片标题', { exact: true }).press('Enter');
  await button('切换到写字板').click();
  await expect(back).toBeDisabled();
  await expect(forward).toBeDisabled();
});

for (const selected of [true, false]) test('历史中的已删除卡不能堵住更早的阅读位置' + (selected ? '（仍选中）' : '（未选中）'), async ({ page, workspace }) => {
  const { choose, canvas, back, title, forward } = await reading(page, workspace);
  await (selected ? canvas : choose)('丙');
  await choose('丁');
  const state = await workspace.state(), card = state.cards.find(c => c.id === '丙')!;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: state.project.id, type: 'thought.delete',
    expected: { thought: card.versionId, body: card.body.versionId, pose: card.item.versionId,
      appearance: card.appearance?.versionId ?? null, cardTags: card.cardTags?.versionId ?? null, connectors: {} },
    payload: { id: card.id } });
  await back.click();
  await expect(title).toHaveText('甲', { timeout: 2500 });
  await expect(back).toBeDisabled();
  await forward.click();
  await expect(title).toHaveText('丁');
});

test('长单段中部经浮层打开另一卡，改变宽度后回到同一段内文字', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  for (const [i, name] of ['长段', '短段'].entries()) await workspace.execute(page, {
    type: 'thought.create', commandId: crypto.randomUUID(), projectId, expected: null,
    payload: { id: name, title: name, x: 50 + i * 350, y: 160, text: name.repeat(i ? 1 : 1600) },
  });
  await page.reload();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('长段').click();
  await button('切换到写字板').click();
  await button('与画布并排').click();
  const scroll = page.locator('.board-scroll');
  const offset = () => scroll.locator('[data-block-id]').first().evaluate(p => {
    const range = document.createRange();
    range.setStart(p.firstChild!, 1540);
    range.setEnd(p.firstChild!, 1541);
    return range.getBoundingClientRect().top - p.closest('.board-scroll')!.getBoundingClientRect().top;
  });
  const box = (await scroll.boundingBox())!;
  await page.mouse.move(box.x + 140, box.y + 130);
  await page.mouse.wheel(0, await offset() - 60);
  await expect.poll(offset).toBeLessThan(90);
  await button('卡片列表').click();
  await page.getByRole('navigation', { name: '全部卡片' }).getByRole('button', { name: '短段' }).click();
  await expect(page.locator('.board-title')).toHaveText('短段');
  const separator = page.getByRole('separator', { name: '调整写字板宽度' });
  for (let i = 0; i < 8; i++) await separator.press('ArrowLeft');
  await button('后退').click();
  await expect(page.locator('.board-title')).toHaveText('长段');
  await expect(scroll).toBeFocused();
  expect(await offset()).toBeGreaterThanOrEqual(0);
  expect(await offset()).toBeLessThan(150);
});

test('连续单选绕回原卡，后退恢复离开时的段落', async ({ page, workspace }) => {
  const { canvas, back, forward, at, scroll, readAt } = await reading(page, workspace);
  await readAt('甲15');
  await canvas('乙');
  await canvas('甲');
  await expect(scroll).toHaveJSProperty('scrollTop', 0);
  await back.click({ timeout: 2000 });
  await expect(at('甲15')).toBeInViewport();
  await forward.click();
  await expect(scroll).toHaveJSProperty('scrollTop', 0);
});

test('恢复另一卡的草稿也能回到刚离开的正文', async ({ page, workspace }) => {
  const { choose, button, back, at, title, readAt } = await reading(page, workspace);
  await choose('丙');
  await page.route('**/api/mapping/execute', route => route.request().postDataJSON().type === 'body.edit' ? route.abort() : route.continue());
  await at('丙0').click();
  await page.keyboard.insertText('待恢复');
  await expect(button('重试保存')).toBeVisible();
  await page.reload();
  await page.unroute('**/api/mapping/execute');
  await expect(button('恢复草稿')).toBeVisible();
  await button('甲').click();
  await button('切换到写字板').click();
  await button('与画布并排').click();
  await choose('乙');
  await readAt('乙14');
  await button('恢复草稿').click();
  await expect(title).toHaveText('丙');
  await expect(at('丙0')).toContainText('待恢复');
  await back.click();
  await expect(title).toHaveText('乙', { timeout: 2000 });
  await expect(at('乙14')).toBeInViewport();
});

test('关闭固定列表后按离开时实际可见段落恢复', async ({ page, workspace }) => {
  const { choose, button, back, forward, readAt, scroll, at } = await reading(page, workspace);
  await choose('乙');
  await button('仅显示写字板').click();
  await page.setViewportSize({ width: 810, height: 780 });
  await button('卡片列表').click();
  await readAt('乙11');
  await button('卡片列表').click();
  const id = await scroll.evaluate(node => Array.from(node.querySelectorAll<HTMLElement>('[data-block-id]'))
    .find(p => p.getBoundingClientRect().top >= node.getBoundingClientRect().top)!.dataset.blockId!);
  await back.click();
  await expect(at('甲0')).toBeInViewport();
  await forward.click();
  await expect(at(id)).toBeInViewport({ timeout: 2000 });
});

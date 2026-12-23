import type { Page } from '@playwright/test';
import { expect, place, test, type Workspace } from './writing-board-fixture';
import { openExportMenu, openProjectMenu, openRename } from './topbar-fixture';

test('创作工具从指针或 Tab 显示名称，Escape 取消放置后恢复选择', async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 760, height: 900 });
  const select = page.getByRole('button', { name: '选择', exact: true });
  const move = page.getByRole('button', { name: '移动', exact: true });
  const card = page.getByRole('button', { name: '卡片', exact: true });
  await select.hover();
  await expect(page.getByRole('tooltip', { name: '选择', exact: true })).toBeVisible({ timeout: 3000 });
  await page.mouse.move(5, 150);
  await select.focus();
  await page.keyboard.press('Tab');
  await expect(move).toBeFocused();
  await expect(page.getByRole('tooltip', { name: '移动 · 空格', exact: true })).toBeVisible();
  await card.press('Enter');
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('点击画布放置卡片', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(select).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('点击画布放置卡片', { exact: true })).toBeHidden();
});

test('侧栏打开且画布收窄时，历史、缩放和创作入口均可实际操作', async ({ page, workspace }) => {
  await place(page, '与工具栏并排阅读');
  await page.getByRole('button', { name: '写字板', exact: true }).click();
  await page.getByRole('button', { name: '与画布并排', exact: true }).click();
  const board = page.getByRole('complementary', { name: '写字板' });
  const viewport = page.locator('.react-flow__viewport');
  const dock = page.getByRole('group', { name: '创作工具', exact: true });
  const history = page.getByRole('group', { name: '项目历史', exact: true });
  const zoomTools = page.getByLabel('画布视图', { exact: true });
  for (const width of [1360, 960]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(board.getByText('与工具栏并排阅读', { exact: true })).toBeVisible();
    if (width === 960) {
      const resizer = board.getByRole('separator', { name: '调整写字板宽度' });
      await resizer.press('ArrowLeft');
      await resizer.press('ArrowLeft');
      await expect(resizer).toHaveAttribute('aria-valuenow', '480');
    }
    const [dockBox, historyBox, zoomBox] = await Promise.all([dock.boundingBox(), history.boundingBox(), zoomTools.boundingBox()]);
    expect(dockBox).not.toBeNull();
    expect(historyBox).not.toBeNull();
    expect(zoomBox).not.toBeNull();
    for (const [first, second] of [[dockBox!, historyBox!], [dockBox!, zoomBox!], [historyBox!, zoomBox!]]) {
      const overlaps = first.x < second.x + second.width && second.x < first.x + first.width &&
        first.y < second.y + second.height && second.y < first.y + first.height;
      expect(overlaps).toBe(false);
    }
    const zoom = () => viewport.evaluate(node => new DOMMatrix(getComputedStyle(node).transform).a);
    const before = await zoom();
    await page.getByRole('button', { name: '缩小', exact: true }).click({ timeout: 3000 });
    await expect.poll(zoom).toBeLessThan(before);
    await page.getByRole('button', { name: '放大', exact: true }).click({ timeout: 3000 });
    await expect.poll(zoom).toBeCloseTo(before);
    await page.getByRole('button', { name: '缩小', exact: true }).click({ timeout: 3000 });
    await expect.poll(zoom).toBeLessThan(before);
    const unfitted = await zoom();
    await page.getByRole('button', { name: '适应画布', exact: true }).click({ timeout: 3000 });
    await expect.poll(zoom).not.toBeCloseTo(unfitted);
    await page.getByRole('button', { name: '图片', exact: true }).hover({ timeout: 3000 });
    await page.getByRole('button', { name: '移动', exact: true }).click({ timeout: 3000 });
    await expect(page.getByRole('button', { name: '移动', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: '选择', exact: true }).click({ timeout: 3000 });
    await expect(board.getByText('与工具栏并排阅读', { exact: true })).toBeVisible();
  }
  await board.getByRole('button', { name: '仅显示写字板', exact: true }).click();
  await expect(dock).toBeHidden();
  await expect(zoomTools).toBeHidden();
  await expect(history).toBeVisible();
  await board.getByRole('button', { name: '与画布并排', exact: true }).click();
  await expect(board.getByRole('separator', { name: '调整写字板宽度' })).toHaveAttribute('aria-valuenow', '480');
  await expect(dock).toBeVisible();
  await expect(zoomTools).toBeVisible();
  await expect(history).toBeVisible();
  await page.getByRole('button', { name: '撤销', exact: true }).click({ timeout: 3000 });
  await expect.poll(async () => (await workspace.state()).cards.length).toBe(0);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect.poll(async () => (await workspace.state()).cards.length).toBe(1);
});

test('建卡等待落点时，Escape 先关闭形状或画笔菜单，下一次才取消放置', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  for (const [label, menuName] of [['形状', '形状预设'], ['画笔', '画笔类型']]) {
    await button('卡片').click();
    await button(label).click();
    const menu = page.getByRole('menu', { name: menuName, exact: true });
    await expect(menu).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(menu.getByRole('menuitem').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(button(label)).toBeFocused();
    await expect(button('卡片')).toHaveAttribute('aria-pressed', 'true', { timeout: 2000 });
    await expect(page.getByText('点击画布放置卡片', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(button('选择')).toHaveAttribute('aria-pressed', 'true');
  }
  expect((await workspace.state()).cards).toHaveLength(0);
});

test('建卡时用 Enter 打开预设后立即按 Tab，焦点进入第一项', async ({ page, workspace: _workspace }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const dock = page.getByRole('group', { name: '创作工具' });
  const button = (name: string) => dock.getByRole('button', { name, exact: true });
  await button('卡片').click();
  for (const [tool, first] of [['形状', '矩形'], ['画笔', '普通笔']]) {
    await button(tool).press('Enter');
    await page.keyboard.press('Tab');
    await expect(dock.getByRole('menuitem', { name: first, exact: true })).toBeFocused({ timeout: 2000 });
    await page.keyboard.press('Escape');
    await expect(button(tool)).toBeFocused();
    await expect(button('卡片')).toHaveAttribute('aria-pressed', 'true');
  }
});

for (const [width, height, motion, tool, preset] of [
  [390, 620, 'no-preference', '形状', '菱形'],
  [320, 320, 'reduce', '画笔', '普通笔'],
] as const) test(`${width}×${height} 建卡时可快速重开、切换菜单并直接点选${preset}`, async ({ page, workspace }) => {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: motion });
  const dock = page.getByRole('group', { name: '创作工具' });
  const button = (name: string) => dock.getByRole('button', { name, exact: true });
  const other = button(tool === '形状' ? '画笔' : '形状');
  const trigger = button(tool);
  await button('卡片').click();
  await other.press('Enter');
  await page.keyboard.press('Escape');
  await expect(other).toBeFocused();
  await page.keyboard.press('Enter');
  await trigger.click();
  await expect(other).toHaveAttribute('aria-expanded', 'false');
  await expect(button('卡片')).toHaveAttribute('aria-pressed', 'true');
  await expect(trigger).toHaveAttribute('aria-pressed', 'false');
  const menu = dock.getByRole('menu');
  await expect(menu).toBeInViewport({ ratio: 1 });
  const [popup, bar] = await Promise.all([menu.boundingBox(), dock.boundingBox()]);
  expect(popup!.y + popup!.height).toBeLessThanOrEqual(bar!.y);
  await menu.getByRole('menuitem', { name: preset, exact: true }).click({ timeout: 3000 });
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-pressed', 'true');
  await expect(button('卡片')).toHaveAttribute('aria-pressed', 'false');
  await expect(menu).toBeHidden();
  expect((await workspace.state()).cards).toHaveLength(0);
});

test('卡片操作栏与预设菜单相交时，仍可点击椭圆', async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 1360, height: 900 });
  await place(page, '靠近底部工具栏', 710, 660);
  await page.getByRole('button', { name: '靠近底部工具栏', exact: true }).click();
  await expect(page.getByRole('toolbar', { name: '卡片操作' })).toBeVisible();
  const shape = page.getByRole('button', { name: '形状', exact: true });
  await shape.click();
  await page.getByRole('menuitem', { name: '椭圆', exact: true }).click({ timeout: 3000 });
  await expect(shape).toBeFocused();
  await expect(page.getByText('点击画布放置椭圆', { exact: true })).toBeVisible();
});

test('切换分区到移动后，画布拖动只平移视口', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const before = await workspace.state();
  const transform = () => page.locator('.react-flow__viewport').evaluate(node => getComputedStyle(node).transform);
  const oldTransform = await transform();
  await button('分区').click();
  await button('移动').click();
  await page.mouse.move(510, 235);
  await page.mouse.down();
  await page.mouse.move(660, 375, { steps: 6 });
  await page.mouse.up();
  await expect.poll(transform, { timeout: 2000 }).not.toBe(oldTransform);
  await expect(button('分区')).toHaveAttribute('aria-pressed', 'false');
  expect(await workspace.state()).toEqual(before);
});

test('工具栏换行后，指针和键盘切换移动与选择可立即平移和框选', async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 520, height: 640 });
  await place(page, '立即框选', 80, 120);
  const card = page.getByRole('article').filter({ hasText: '立即框选' });
  const actions = page.getByRole('toolbar', { name: '卡片操作' });
  const move = page.getByRole('button', { name: '移动', exact: true });
  const select = page.getByRole('button', { name: '选择', exact: true });
  for (const keyboardMove of [true, false]) {
    await page.mouse.click(40, 165);
    await expect(actions).toBeHidden();
    const before = (await card.boundingBox())!;
    if (keyboardMove) await move.press('Enter');
    else await move.click();
    await page.mouse.move(40, 165);
    await page.mouse.down();
    await page.mouse.move(65, 180, { steps: 3 });
    await page.mouse.up();
    await expect(move).toHaveAttribute('aria-pressed', 'true');
    const after = (await card.boundingBox())!;
    expect(after.x).toBeGreaterThan(before.x);
    expect(after.y).toBeGreaterThan(before.y);

    if (keyboardMove) await select.click({ timeout: 3000 });
    else {
      for (let step = 0; step < 20 && !await select.evaluate(node => node === document.activeElement); step++) {
        await page.keyboard.press('Tab');
      }
      await expect(select).toBeFocused();
      await page.keyboard.press('Space');
    }
    await page.mouse.move(after.x - 20, after.y - 20);
    await page.mouse.down();
    await page.mouse.move(after.x + after.width + 20, after.y + after.height + 20, { steps: 5 });
    await page.mouse.up();
    await expect(select).toHaveAttribute('aria-pressed', 'true');
    await expect(actions).toBeVisible();
    expect(await card.boundingBox()).toEqual(after);
  }
});

async function closePhoneNavigation(page: Page) {
  const sheet = page.getByRole('dialog', { name: '项目导航', exact: true });
  await expect(sheet).toHaveAttribute('aria-modal', 'true');
  await sheet.getByRole('button', { name: '关闭项目导航' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: '项目导航', exact: true })).toBeFocused();
}

test('长项目导航或同步提示展开时，项目历史仍可点按和键盘操作', async ({ page, workspace }) => {
  await place(page, '历史操作目标');
  const project = (await workspace.state()).project;
  for (let index = 0; index < 30; ++index) {
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: crypto.randomUUID(),
      type: 'project.create', expected: null, payload: { workspaceDirectory: { mode: 'default' }, name: '查看研究列表和历史操作 ' + index } });
  }
  await page.setViewportSize({ width: 760, height: 900 });
  await page.goto(new URL('/?project=' + encodeURIComponent(project.id), workspace.origin).href);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const undo = button('撤销'), redo = button('重做');
  const navigation = page.getByRole('complementary', { name: '项目导航' });
  await button('项目导航').click();
  await expect(navigation.getByRole('button', { name: /查看研究列表和历史操作/ })).toHaveCount(30);
  await navigation.getByRole('button', { name: '保持展开' }).click();
  const undoTip = page.getByRole('tooltip', { name: /^撤销 · (⌘|Ctrl) \+ Z$/ });
  await undo.hover();
  await expect(undoTip).toBeInViewport({ ratio: 1 });
  await page.mouse.move(400, 160);
  await redo.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(undo).toBeFocused();
  await expect(undoTip).toBeInViewport({ ratio: 1 });
  for (const viewport of [{ width: 760, height: 900 }, { width: 900, height: 800 }, { width: 390, height: 500 }]) {
    await page.setViewportSize(viewport);
    const mobile = viewport.width <= 520;
    if (mobile) await closePhoneNavigation(page);
    await undo.hover({ timeout: 3000 });
    await expect(undoTip).toBeInViewport({ ratio: 1 });
    if (!mobile) {
      const [tipBounds, navBounds] = await Promise.all([undoTip.boundingBox(), navigation.boundingBox()]);
      expect(tipBounds!.y).toBeGreaterThanOrEqual(navBounds!.y + navBounds!.height);
    }
    const snap = button('对齐吸附');
    const wasEnabled = await snap.getAttribute('aria-pressed');
    await snap.click({ timeout: 3000 });
    await expect(snap).toHaveAttribute('aria-pressed', wasEnabled === 'true' ? 'false' : 'true');
    await expect.poll(async () => (await workspace.state()).cards.length).toBe(1);
    await expect(navigation).toBeVisible({ visible: !mobile });
    await undo.click({ timeout: 3000 });
    await expect.poll(async () => (await workspace.state()).cards.length).toBe(0);
    await expect(redo).toBeEnabled();
    await redo.focus();
    await expect(redo).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await workspace.state()).cards.length).toBe(1);
    await expect(navigation).toBeVisible({ visible: !mobile });
  }
  await expect(button('项目导航')).toHaveAttribute('aria-expanded', 'false');
  await expect(navigation).toBeHidden();
  await page.setViewportSize({ width: 1360, height: 900 });
  const changes = '**/api/mapping/projects/' + project.id + '/changes?**';
  await page.route(changes, route => route.abort('connectionreset'));
  try {
    await expect(page.getByText('地图同步暂时中断，正在重试；未确认草稿已保留')).toBeVisible();
    await undo.click({ timeout: 3000 });
    await expect.poll(async () => (await workspace.state()).cards.length).toBe(0);
  } finally {
    await page.unrouteAll({ behavior: 'wait' });
  }
});

for (const width of [480, 320]) test(`${width}×320 打开项目导航后，导航按钮完整可见且历史工具可点按`, async ({ page, workspace }) => {
  await place(page, '矮视口历史操作目标');
  await page.setViewportSize({ width, height: 320 });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const navigation = page.getByRole('dialog', { name: '项目导航' });
  const create = navigation.getByRole('button', { name: '新建研究', exact: true });
  const guide = navigation.getByRole('button', { name: '画布引导', exact: true });
  const currentProject = navigation.getByRole('button').and(page.locator('[aria-current="true"]'));
  await button('项目导航').click();

  for (const entry of [create, guide, currentProject]) {
    await entry.scrollIntoViewIfNeeded();
    await expect(entry).toBeInViewport({ ratio: 1, timeout: 3000 });
  }
  await closePhoneNavigation(page);
  await button('撤销').click({ timeout: 3000 });
  await expect.poll(async () => (await workspace.state()).cards.length).toBe(0);
  await button('重做').click({ timeout: 3000 });
  await expect.poll(async () => (await workspace.state()).cards.length).toBe(1);
  await button('放大').click({ timeout: 3000 });
  await button('移动').click({ timeout: 3000 });
  await expect(button('移动')).toHaveAttribute('aria-pressed', 'true');
  await button('项目导航').click();
  await expect(navigation).toBeVisible();

  await create.click({ timeout: 3000 });
  await expect(page.getByRole('dialog', { name: '创建项目', exact: true })).toBeVisible();
});

test('320×220 关闭导航后创作工具换行时，仍可点按卡片工具', async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 320, height: 220 });
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await closePhoneNavigation(page);
  const card = page.getByRole('button', { name: '卡片', exact: true });
  await card.click({ timeout: 3000 });
  await expect(card).toHaveAttribute('aria-pressed', 'true');
});

for (const exit of ['返回画布', '关闭正文']) test(`320×320 关闭全屏项目导航后，写字板可通过「${exit}」退出`, async ({ page, workspace: _workspace }) => {
  await place(page, '窄窗写字板');
  await page.getByRole('button', { name: '写字板', exact: true }).click();
  await page.setViewportSize({ width: 320, height: 320 });
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await closePhoneNavigation(page);

  const board = page.getByRole('complementary', { name: '写字板', exact: true });
  await board.getByRole('button', { name: exit, exact: true }).click({ timeout: 3000 });
  await expect(board).toBeHidden();
  await expect(page.getByRole('group', { name: '创作工具', exact: true })).toBeVisible();
});

for (const [size, tool, preset, hint] of [
  [320, '形状', '椭圆', '点击画布放置椭圆'],
  [320, '画笔', '普通笔', '拖动绘制普通笔迹'],
  [375, '形状', '圆角矩形', '点击画布放置圆角矩形'],
] as const) test(`${size}×${size} 关闭全屏导航后，可点击${tool}预设「${preset}」`, async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: size, height: size });
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await closePhoneNavigation(page);
  await page.getByRole('button', { name: tool, exact: true }).click();
  await page.getByRole('menuitem', { name: preset, exact: true }).click({ timeout: 3000 });
  await expect(page.getByText(hint, { exact: true })).toBeVisible();
});

test('320×320 关闭全屏导航后，键盘聚焦缩放按钮仍显示名称', async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 320, height: 320 });
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await closePhoneNavigation(page);
  await page.getByRole('button', { name: '缩小', exact: true }).focus();
  await page.keyboard.press('Shift+Tab');
  const hint = '.canvas-zoom-tools :focus-visible::after';
  for (const name of ['放大', '缩小', '适应画布']) {
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toBeFocused();
    // 收起导航后名称浮在按钮上方，截取名称所在区域，只切换文字颜色。
    const box = (await button.boundingBox())!;
    const clip = { x: box.x, y: box.y - 32, width: 72, height: 32 };
    expect(clip.x).toBeGreaterThanOrEqual(0);
    expect(clip.x + clip.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    const lightText = await page.screenshot({ clip, style: hint + ' { color: white !important; }' });
    const darkText = await page.screenshot({ clip, style: hint + ' { color: black !important; }' });
    expect(lightText.equals(darkText)).toBe(false);
    await page.keyboard.press('Tab');
  }
});

test('极矮分栏固定导航时空态建卡、保存和署名留在画布内，选卡后署名仍可命中', async ({ page, workspace: _workspace }) => {
  await page.route('**/api/agent-chat/status*', route => route.fulfill({ json: { loggedIn: false, modelAvailable: false } }));
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  await page.locator('.chat-divider').press('End');
  await page.locator('.canvas-tool-dock').getByRole('button', { name: '选择', exact: true }).press('q');
  await page.locator('.workspace-brand').click();
  const nav = page.locator('#project-navigation');
  await nav.getByRole('button', { name: '保持展开' }).click();
  await page.setViewportSize({ width: 800, height: 220 });
  const canvas = page.locator('.canvas');
  await expect(canvas).toHaveCSS('width', '400px');
  const link = page.getByRole('link', { name: 'React Flow attribution' });
  const create = page.locator('.workspace-empty button');
  const checkBottomRow = async (expectedCount: number) => {
    await expect.poll(() => canvas.evaluate((root, count) => {
      const bounds = root.getBoundingClientRect();
      const boxes = [...document.querySelectorAll(
        '.workspace-empty button, .save-state, .react-flow__attribution, .canvas-zoom-tools, .canvas-tool-dock, .canvas-quick-tools',
      )].map(element => element.getBoundingClientRect());
      return boxes.length === count && boxes.every((box, i) => box.width > 0 && box.height > 0 &&
        box.left >= bounds.left && box.right <= bounds.right && box.top >= bounds.top && box.bottom <= bounds.bottom &&
        boxes.slice(i + 1).every(other => box.right <= other.left || other.right <= box.left ||
          box.bottom <= other.top || other.bottom <= box.top));
    }, expectedCount)).toBe(true);
    await link.click({ trial: true, timeout: 2000 });
  };
  await checkBottomRow(6);
  await create.click({ timeout: 2000 });
  await expect(page.locator('.canvas-tool-dock').getByRole('button', { name: '卡片', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.locator('.react-flow__pane').click({ position: { x: 500, y: 360 } });
  const title = page.getByLabel('卡片标题', { exact: true });
  await title.fill('保留选卡');
  await title.press('Enter');
  await expect(page.locator('.save-state').getByRole('status')).toHaveText('已保存到本机');
  await page.setViewportSize({ width: 800, height: 220 });
  await expect(nav).toBeVisible();
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
  await checkBottomRow(5);
});

test('960×320 导航展开时，可点击项目历史右侧的 React Flow 署名链接', async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 960, height: 320 });
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  const link = page.getByRole('link', { name: 'React Flow attribution' });
  const history = page.getByRole('group', { name: '项目历史', exact: true });
  const linkBox = (await link.boundingBox())!;
  const historyBox = (await history.boundingBox())!;
  expect(linkBox.x).toBeGreaterThanOrEqual(historyBox.x + historyBox.width);
  await page.context().route('https://reactflow.dev/**', route => route.fulfill({ body: '' }));
  const [attributionPage] = await Promise.all([
    page.waitForEvent('popup'),
    link.click({ timeout: 3000 }),
  ]);
  await expect(attributionPage).toHaveURL(/^https:\/\/reactflow\.dev\//);
});

async function openNavigationAfterExportFailure(page: Page, message: string) {
  await page.route('**/api/mapping/projects/*/export.md?*', route => route.fulfill({ status: 503, json: { message } }));
  const menu = await openExportMenu(page);
  await menu.getByRole('menuitem', { name: '下载可读摘要（Markdown）', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  if (page.viewportSize()!.width <= 520) await closePhoneNavigation(page);
  await expect(page.getByRole('alert')).toHaveText(message);
}

test('320×320 关闭全屏导航后，导出失败提示不会挡住项目历史', async ({ page, workspace }) => {
  await place(page, '状态提示旁的历史操作目标');
  await page.setViewportSize({ width: 320, height: 320 });
  await openNavigationAfterExportFailure(page, '下载可读摘要失败，暂时无法读取项目数据，请稍后重试。');
  await page.getByRole('link', { name: 'React Flow attribution' }).click({ trial: true, timeout: 3000 });
  await page.getByRole('button', { name: '撤销', exact: true }).click({ timeout: 3000 });
  await expect.poll(async () => (await workspace.state()).cards.length).toBe(0);
});

test('320×320 空白项目导出失败并关闭全屏导航后，仍可使用卡片和分区', async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 320, height: 320 });
  await openNavigationAfterExportFailure(page, '下载可读摘要失败，无法读取当前项目的完整摘要，请确认项目数据可用后再重试。');
  const alert = page.getByRole('alert');
  await alert.scrollIntoViewIfNeeded();
  await expect(alert).toBeInViewport({ ratio: 1, timeout: 3000 });
  for (const name of ['卡片', '分区']) {
    const tool = page.getByRole('button', { name, exact: true });
    await tool.click({ timeout: 3000 });
    await expect(tool).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(page.getByRole('dialog', { name: '项目导航' })).toBeHidden();
});

for (const [width, height] of [[320, 320], [320, 360], [640, 240]]) test(`${width}×${height} 写字板中的长导出提示可滚动，撤销和退出仍可点按`, async ({ page, workspace }) => {
  await place(page, '写字板长导出提示');
  await page.getByRole('button', { name: '写字板', exact: true }).click();
  await page.setViewportSize({ width, height });
  await openNavigationAfterExportFailure(page, '下载可读摘要失败，请检查项目文件后再试。'.repeat(20));

  const board = page.getByRole('complementary', { name: '写字板', exact: true });
  await board.getByRole('button', { name: '返回画布', exact: true }).click({ trial: true, timeout: 3000 });
  const panel = page.locator('.save-state');
  await expect(panel.getByRole('status')).toBeInViewport({ ratio: 1, timeout: 3000 });
  await panel.focus();
  await expect(panel).toBeFocused({ timeout: 3000 });
  await page.keyboard.press('End');
  await expect.poll(() => panel.evaluate(node => node.scrollTop), { timeout: 3000 }).toBeGreaterThan(0);
  if (width > 520) {
    const navigation = page.getByRole('complementary', { name: '项目导航' });
    const [navBox, panelBox] = await Promise.all([navigation.boundingBox(), panel.boundingBox()]);
    expect(panelBox!.x).toBeGreaterThanOrEqual(navBox!.x + navBox!.width);
  }
  const close = board.getByRole('button', { name: '关闭正文', exact: true });
  await expect(panel.getByRole('alert')).toBeVisible();
  await close.click({ trial: true, timeout: 3000 });
  await page.getByRole('button', { name: '撤销', exact: true }).click({ timeout: 3000 });
  await expect.poll(async () => (await workspace.state()).cards.length).toBe(0);
  await close.click({ timeout: 3000 });
  await expect(board).toBeHidden();
});

for (const width of [550, 640]) test(`${width}×240 项目导航展开时，保存状态完整可读，长导出提示可滚动`, async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width, height: 240 });
  const navigation = page.getByRole('button', { name: '项目导航', exact: true });
  const panel = page.locator('.save-state');
  const saved = panel.getByRole('status');
  const dock = page.getByRole('group', { name: '创作工具', exact: true });
  await navigation.click();
  await expect(saved).toHaveText('已保存到本机');
  await expect(saved).toBeInViewport({ ratio: 1, timeout: 3000 });

  await navigation.click();
  await openNavigationAfterExportFailure(page, '下载可读摘要失败，请检查项目文件后再试。'.repeat(6));
  const panelBox = (await panel.boundingBox())!;
  const dockBox = (await dock.boundingBox())!;
  expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(dockBox.y);
  await panel.hover();
  await page.mouse.wheel(0, 160);
  await expect.poll(() => panel.evaluate(node => node.scrollTop)).toBeGreaterThan(0);

  const image = dock.getByRole('button', { name: '图片', exact: true });
  const hint = image.getByRole('tooltip', { name: '图片', exact: true });
  const expectImageHintReadable = async () => {
    await expect(hint).toBeInViewport({ ratio: 1 });
    // Tooltips ignore pointer events. Hit-test their painted area without moving the pointer.
    const unobscured = await hint.evaluate(node => {
      const { left, top, right, bottom } = node.getBoundingClientRect();
      const x = (left + right) / 2;
      node.style.pointerEvents = 'auto';
      try {
        return [top + 1, bottom - 1].every(y => document.elementFromPoint(x, y) === node);
      } finally {
        node.style.removeProperty('pointer-events');
      }
    });
    expect(unobscured).toBe(true);
  };
  await image.hover();
  await expectImageHintReadable();
  await panel.hover();
  await expect(hint).toBeHidden();
  await dock.getByRole('button', { name: '画笔', exact: true }).press('Tab');
  await expect(image).toBeFocused();
  await expectImageHintReadable();

  await dock.getByRole('button', { name: '移动', exact: true }).press('Tab');
  const snapHint = dock.getByRole('tooltip', { name: /对齐吸附/ });
  await expect(snapHint).toBeVisible();
  const snapBox = (await snapHint.boundingBox())!;
  const frameIcon = dock.getByRole('button', { name: '分区', exact: true }).locator('svg');
  expect(snapBox.y + snapBox.height).toBeLessThanOrEqual((await frameIcon.boundingBox())!.y);
});

test('窄窗打开长项目导航和聊天后，仍可搜索、选择导入文件和打开导出菜单', async ({ page, workspace }) => {
  // Keep interception active across successive keyboard file selections.
  page.on('filechooser', () => {});
  const { project } = await workspace.state();
  for (let index = 0; index < 30; index++) {
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: crypto.randomUUID(),
      type: 'project.create', expected: null,
      payload: { workspaceDirectory: { mode: 'default' }, name: '窄窗操作用长名称研究项目 ' + index } });
  }
  await page.goto(new URL('/?project=' + encodeURIComponent(project.id), workspace.origin).href);
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: false, modelAvailable: false } }));

  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.setViewportSize({ width: 760, height: 500 });
  await button('Codex 对话').click();
  await button('切换到主工作区').click();
  await button('项目导航').click();
  const navigation = page.getByRole('complementary', { name: '项目导航' });
  await expect(navigation.getByRole('button', { name: /窄窗操作用长名称研究项目/ })).toHaveCount(30);

  const search = button('搜索当前项目卡片');
  const searchDialog = page.getByRole('dialog', { name: '搜索当前项目卡片' });
  const importDialog = page.getByRole('dialog', { name: '导入项目包' });
  const exportMenu = page.getByRole('menu', { name: '导出当前项目' });
  const history = button('撤销');
  const historyTip = page.getByRole('tooltip', { name: /^撤销 · (⌘|Ctrl) \+ Z$/ });
  const topbar = page.getByRole('banner');
  const projectMenu = button('项目菜单');
  for (const viewport of [
    { width: 760, height: 500 }, { width: 700, height: 360 }, { width: 640, height: 500 },
    { width: 390, height: 500 }, { width: 320, height: 500 },
  ]) {
    await page.setViewportSize(viewport);
    if (viewport.width <= 520) await closePhoneNavigation(page);
    await expect(button('切换到聊天')).toBeInViewport({ ratio: 1 });
    await expect(button('Codex 对话')).toBeInViewport({ ratio: 1 });
    await search.click({ timeout: 4000 });
    await expect(searchDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(searchDialog).toBeHidden();

    await expect(search).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(button('打开卡片引用')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(projectMenu).toBeFocused();
    await expect(projectMenu).toBeInViewport({ ratio: 1 });
    const menu = await openProjectMenu(page);
    const importItem = menu.getByRole('menuitem', { name: '导入项目包', exact: true });
    await expect(menu.getByRole('menuitem', { name: '重命名当前项目', exact: true })).toBeFocused();
    for (const name of ['AI 整理记录', '公开查证记录']) {
      await page.keyboard.press('ArrowDown');
      await expect(menu.getByRole('menuitem', { name, exact: true })).toBeFocused();
    }
    await page.keyboard.press('ArrowDown');
    await expect(importItem).toBeFocused();
    await expect(importItem).toBeInViewport({ ratio: 1 });
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.keyboard.press('Enter'),
    ]);
    await chooser.setFiles([]);
    await expect(importDialog).toBeVisible();
    await importDialog.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(projectMenu).toBeFocused();

    const reopened = await openProjectMenu(page);
    const exportItem = reopened.getByRole('menuitem', { name: '导出…', exact: true });
    await expect(reopened.getByRole('menuitem', { name: '重命名当前项目', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(reopened.getByRole('menuitem', { name: '公开查证记录' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(exportItem).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(exportMenu).toBeVisible();
    const packageAction = exportMenu.getByRole('menuitem', { name: '下载完整项目包（ZIP）', exact: true });
    await packageAction.scrollIntoViewIfNeeded();
    await expect(packageAction).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(exportMenu).toBeHidden();
    await expect(exportItem).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(reopened).toBeHidden();
    await expect(projectMenu).toBeFocused();

    if (await projectMenu.getAttribute('aria-expanded') === 'true') await page.keyboard.press('Escape');
    if (await button('项目导航').getAttribute('aria-expanded') === 'true') await button('项目导航').click();
    await expect(navigation).toBeHidden();
    await history.hover({ timeout: 4000 });
    await expect(historyTip).toBeInViewport({ ratio: 1 });
    const [tipBox, topbarBox] = await Promise.all([historyTip.boundingBox(), topbar.boundingBox()]);
    expect(tipBox!.y).toBeGreaterThanOrEqual(topbarBox!.y + topbarBox!.height - 1);
    await button('项目导航').click();
    await expect(page.getByRole(viewport.width <= 520 ? 'dialog' : 'complementary', { name: '项目导航' })).toBeVisible();
  }
});

test('从宽窗并排缩到 900px 后项目入口可点，320px 可重做，返宽恢复并排', async ({ page, workspace }) => {
  const wide = { width: 1360, height: 700 };
  await page.setViewportSize(wide);
  await place(page, '并排时缩窄的研究卡片');
  const { project } = await workspace.state();
  for (let index = 0; index < 30; index++) {
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: crypto.randomUUID(),
      type: 'project.create', expected: null,
      payload: { workspaceDirectory: { mode: 'default' }, name: '并排缩窄检查用长名称研究 ' + index } });
  }
  await page.goto(new URL('/?project=' + encodeURIComponent(project.id), workspace.origin).href);
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: false, modelAvailable: false } }));

  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const board = page.getByRole('complementary', { name: '写字板', exact: true });
  const chat = page.getByRole('complementary', { name: 'Codex 对话', exact: true });
  const main = page.getByRole('main');
  await button('并排时缩窄的研究卡片').click();
  await button('编辑正文').click();
  await board.getByRole('button', { name: '与画布并排' }).click();
  await button('Codex 对话').click();
  await expect(chat).toBeVisible();
  await expect(main).toBeVisible();
  const chatPreference = async () => (await page.request.get(workspace.origin + '/api/workspace/chat-layout')).json();
  await expect.poll(chatPreference).toMatchObject({ visible: true, mode: 'sidebar' });
  const savedPreference = await chatPreference();

  await page.setViewportSize({ width: 900, height: 500 });
  await expect(chat).toBeVisible();
  await expect(board).toBeVisible();
  await page.setViewportSize({ width: 799, height: 500 });
  const showMain = button('切换到主工作区');
  const showChat = button('切换到聊天');
  await expect(showMain.or(showChat)).toBeVisible();
  if (await showChat.isVisible()) await showChat.click();
  await showMain.click();
  await expect(board).toBeVisible();
  await expect(chat).toBeHidden();
  await button('项目导航').click({ timeout: 4000 });
  const navigation = page.getByRole('complementary', { name: '项目导航', exact: true });
  await expect(navigation.getByRole('button', { name: /并排缩窄检查用长名称研究/ })).toHaveCount(30);
  await navigation.getByRole('button', { name: '新建研究', exact: true }).click({ timeout: 4000 });
  const create = page.getByRole('dialog', { name: '创建项目' });
  await expect(create).toBeVisible();
  await create.getByRole('button', { name: '取消', exact: true }).click();
  await button('项目导航').click();
  await expect(navigation).toBeHidden();

  const cardTitles = async () => {
    const state = await (await page.request.get(workspace.origin + '/api/mapping/projects/' + project.id)).json();
    return state.cards.map((card: { title: string }) => card.title);
  };
  await button('撤销').click({ timeout: 4000 });
  await expect.poll(cardTitles).toEqual([]);
  await page.setViewportSize({ width: 320, height: 500 });
  const redo = button('重做');
  await expect(redo).toBeInViewport({ ratio: 1 });
  await redo.click({ timeout: 4000 });
  await expect.poll(cardTitles).toEqual(['并排时缩窄的研究卡片']);

  await page.setViewportSize(wide);
  await expect(main).toBeVisible();
  await expect(board.getByRole('button', { name: '仅显示写字板', exact: true })).toBeVisible();
  await expect(chat).toBeVisible();
  expect(await chatPreference()).toEqual(savedPreference);
});

test('移动卡片的回执迟到时，切回选择后仍可框选，不被先前的画笔覆盖', async ({ page, workspace }) => {
  await place(page, '回执后仍可框选');
  const card = page.getByRole('article').filter({ hasText: '回执后仍可框选' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const status = page.getByRole('status');
  const gate = Promise.withResolvers<void>();
  let committed = false;
  await page.route('**/api/mapping/execute', async route => {
    if (route.request().postDataJSON()?.type !== 'pose.move') return route.continue();
    const response = await route.fetch();
    committed = response.ok();
    await gate.promise;
    await route.fulfill({ response });
  });
  try {
    const box = (await card.boundingBox())!;
    const x = box.x + 78, y = box.y + box.height - 12;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 75, y + 35, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => committed).toBe(true);
    await expect(status).toHaveText('布局等待保存…');
    await button('移动').click();
    await button('画笔').click();
    await page.getByRole('menuitem', { name: '普通笔', exact: true }).click();
    await expect(button('移动')).toHaveAttribute('aria-pressed', 'true');
    await button('选择').click();
    await expect(button('选择')).toHaveAttribute('aria-pressed', 'true');
    gate.resolve();
    await expect(status).toHaveText('已保存到本机');
    await expect(button('选择')).toHaveAttribute('aria-pressed', 'true', { timeout: 2000 });

    const moved = (await card.boundingBox())!;
    const actions = page.getByRole('toolbar', { name: '卡片操作' });
    await page.mouse.click(moved.x + moved.width + 20, moved.y + moved.height + 40);
    await expect(actions).toBeHidden();
    await page.mouse.move(moved.x - 20, moved.y - 20);
    await page.mouse.down();
    await page.mouse.move(moved.x + moved.width + 20, moved.y + moved.height + 20, { steps: 5 });
    await page.mouse.up();
    await expect(actions).toBeVisible();
    expect((await workspace.state()).strokes).toHaveLength(0);
  } finally {
    gate.resolve();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('画笔保存未确认时，选择和移动保持可聚焦并标明不可操作', async ({ page, workspace }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let committed = false;
  await page.route('**/api/mapping/execute', async route => {
    if (route.request().postDataJSON()?.type !== 'stroke.create') return route.continue();
    const response = await route.fetch();
    committed = response.ok();
    await gate;
    await route.fulfill({ response });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  try {
    await button('画笔').click();
    await page.getByRole('menuitem', { name: '普通笔', exact: true }).click();
    await page.mouse.move(420, 230);
    await page.mouse.down();
    await page.mouse.move(570, 340, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => committed).toBe(true);
    await expect(button('选择')).toBeDisabled({ timeout: 2000 });
    await expect(button('移动')).toBeDisabled({ timeout: 2000 });
    await button('选择').focus();
    await expect(button('选择')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(button('画笔')).toHaveAttribute('aria-pressed', 'true');
    release();
    await expect(button('选择')).toBeEnabled();
    await expect(button('移动')).toBeEnabled();
    await button('选择').click();
    await expect(button('选择')).toHaveAttribute('aria-pressed', 'true');
    expect((await workspace.state()).strokes).toHaveLength(1);
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('空闲创作模式按 Escape 返回选择，不新增对象或历史', async ({ page, workspace }) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const before = await workspace.state();
  for (const name of ['移动', '分区', '文字', '连线', '画笔', '形状']) {
    await button(name).click();
    if (name === '画笔') await page.getByRole('menuitem', { name: '普通笔', exact: true }).click();
    if (name === '形状') await page.getByRole('menuitem', { name: '矩形', exact: true }).click();
    await expect(button(name)).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(button('选择')).toHaveAttribute('aria-pressed', 'true', { timeout: 2000 });
    await expect(button(name)).toHaveAttribute('aria-pressed', 'false');
  }
  expect(await workspace.state()).toEqual(before);
});

test('Tab 从形状菜单进入画笔时关闭前一菜单，Escape 只关闭当前菜单', async ({ page, workspace: _workspace }) => {
  const shape = page.getByRole('button', { name: '形状', exact: true });
  const pen = page.getByRole('button', { name: '画笔', exact: true });
  const shapes = page.getByRole('menu', { name: '形状预设', exact: true });
  const pens = page.getByRole('menu', { name: '画笔类型', exact: true });
  await shape.press('Enter');
  await expect(shapes).toBeVisible();
  for (const item of await shapes.getByRole('menuitem').all()) {
    await page.keyboard.press('Tab');
    await expect(item).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(pen).toBeFocused();
  await expect(shapes).toBeHidden({ timeout: 2000 });
  await page.keyboard.press('Enter');
  await expect(pens).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(pens.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(pens).toBeHidden();
  await expect(pen).toBeFocused();
});

test('从画笔菜单离开后，Escape 由标题栏的原生改名对话框处理', async ({ page, workspace: _workspace }) => {
  const pen = page.getByRole('button', { name: '画笔', exact: true });
  const rename = page.getByRole('button', { name: '项目菜单', exact: true });
  await pen.press('Enter');
  await expect(page.getByRole('menu', { name: '画笔类型', exact: true })).toBeVisible();
  await rename.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: '重命名当前项目', exact: true }).press('Enter');
  const dialog = page.getByRole('dialog', { name: '重命名项目', exact: true });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden({ timeout: 2000 });
  await expect(rename).toBeFocused();
});

test('760px 重新打开有真实未确认草稿的研究，项目历史和草稿恢复都可操作', async ({ page, workspace }) => {
  await place(page, '保留草稿的卡片', 100, 160);
  await place(page, '可以撤销的卡片', 425, 160);
  await page.setViewportSize({ width: 760, height: 900 });
  await page.getByRole('button', { name: '保留草稿的卡片', exact: true }).click();
  await page.getByRole('button', { name: '写字板', exact: true }).click();
  const execute = '**/api/mapping/execute';
  await page.route(execute, route => route.request().postDataJSON()?.type === 'body.edit'
    ? route.abort('connectionreset') : route.continue());
  await page.getByRole('textbox', { name: '卡片正文', exact: true }).fill('这段真实输入尚待恢复');
  await expect(page.getByRole('alert').first()).toBeVisible();
  await page.reload();
  await page.unroute(execute);

  const recovery = page.getByRole('region', { name: '草稿恢复', exact: true });
  await expect(recovery).toContainText('这段真实输入尚待恢复');
  const undo = page.getByRole('button', { name: '撤销', exact: true });
  const redo = page.getByRole('button', { name: '重做', exact: true });
  const topbar = page.getByRole('banner');
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(undo).toBeInViewport({ ratio: 1 });
  await expect(redo).toBeInViewport({ ratio: 1 });
  const recoveryBox = (await recovery.boundingBox())!;
  const historyBox = (await redo.boundingBox())!;
  const overlaps = historyBox.x < recoveryBox.x + recoveryBox.width && recoveryBox.x < historyBox.x + historyBox.width &&
    historyBox.y < recoveryBox.y + recoveryBox.height && recoveryBox.y < historyBox.y + historyBox.height;
  expect(overlaps).toBe(false);
  expect(historyBox.y).toBeGreaterThan((await topbar.boundingBox())!.height);
  await undo.click({ timeout: 3000 });
  await expect.poll(async () => (await workspace.state()).cards.map(card => card.title)).toEqual(['保留草稿的卡片']);
  let releaseRedo!: () => void;
  const redoAck = new Promise<void>(resolve => { releaseRedo = resolve; });
  await page.route(execute, async route => {
    if (route.request().postDataJSON()?.type !== 'history.redo') return route.continue();
    const response = await route.fetch();
    await redoAck;
    await route.fulfill({ response });
  });
  const restore = recovery.getByRole('button', { name: '恢复草稿', exact: true });
  try {
    await redo.click({ timeout: 3000 });
    await expect.poll(async () => (await workspace.state()).cards.map(card => card.title)).toEqual(['保留草稿的卡片', '可以撤销的卡片']);
    await expect(recovery).toContainText('这段真实输入尚待恢复');
    await expect(restore).toBeVisible();
    await expect(restore).toBeDisabled({ timeout: 2500 });
    releaseRedo();
    await expect(restore).toBeEnabled();
    await restore.click();
    await expect.poll(async () => {
      const block = (await workspace.state()).cards[0]?.body.blocks[0];
      return block?.type === 'text' ? block.text : null;
    }).toBe('这段真实输入尚待恢复');
  } finally {
    releaseRedo();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('Q 锁定后标题首击空白只结束编辑，Enter 后可直接放置，点别卡仍可选中', async ({ page, workspace }) => {
  const card = page.getByRole('button', { name: '卡片', exact: true });
  const title = page.getByLabel('卡片标题', { exact: true });
  const pane = page.locator('.react-flow__pane');
  const selected = page.locator('.react-flow__node.selected');
  await expect(page.getByRole('button', { name: '形状', exact: true })).toBeEnabled();
  await card.hover();
  await expect(card.getByRole('tooltip')).toHaveText('新建卡片 · 工具锁定 关闭 · Q');
  await card.press('q');
  await expect(card.getByRole('tooltip')).toHaveText('新建卡片 · 工具锁定 开启 · Q');
  const lock = page.getByRole('img', { name: '工具锁定 开启 · Q' });
  await expect(lock).toBeInViewport({ ratio: 1 });
  expect(await lock.boundingBox()).toMatchObject({ width: 16, height: 16 });
  await card.press('Enter');
  const feedback = page.getByText('点击画布放置卡片', { exact: true });
  await expect(feedback).toBeVisible();
  const hint = card.getByRole('tooltip');
  await expect.poll(async () => {
    const tip = (await hint.boundingBox())!;
    return tip.y + tip.height <= (await feedback.boundingBox())!.y;
  }).toBe(true);
  await page.getByRole('button', { name: '选择', exact: true }).hover();
  await expect(page.getByRole('tooltip')).toHaveText('选择');
  await pane.click({ position: { x: 120, y: 170 } });
  await title.press('q');
  await expect(title).toHaveValue('q');
  await pane.click({ position: { x: 480, y: 180 } });
  await expect(title).toHaveCount(0);
  await expect(selected).toHaveCount(0);
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await pane.click({ position: { x: 480, y: 180 } });
  await title.press('Enter');
  await pane.click({ position: { x: 480, y: 390 } });
  await expect(title).toBeFocused();
  await page.getByRole('button', { name: 'q', exact: true }).click();
  await expect(title).toHaveCount(0);
  await expect(selected.locator('.title-button')).toHaveText('q');
  expect((await workspace.state()).cards).toHaveLength(3);
});

test('Q 锁定时键盘打开标题和正文只操作当前卡片', async ({ page, workspace }) => {
  await page.getByRole('button', { name: '卡片', exact: true }).press('q');
  await place(page, '当前卡片', 350, 300);
  const heading = page.locator('.title-button');
  await expect(heading).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('卡片标题', { exact: true })).toHaveValue('当前卡片');
  await page.keyboard.press('Escape');
  await expect(heading).toBeFocused();
  for (let i = 0; i < 8; i++) await page.keyboard.press('Tab');
  await expect(page.locator('.body-button')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.board-toolbar')).toBeVisible();
  expect((await workspace.state()).cards).toHaveLength(1);
});

for (const tool of ['形状', '文字']) {
  test(`锁定${tool}后从键盘激活已有标题不误放置，继续点击空白仍能创建`, async ({ page, workspace }) => {
    await place(page, '已有卡片', 30, 112);
    const button = page.locator('.canvas-tool-dock').getByRole('button', { name: tool, exact: true });
    await button.press('q');
    await button.click();
    if (tool === '形状') await page.getByRole('menuitem', { name: '矩形', exact: true }).click();
    const heading = page.locator('.title-button');
    for (let i = 0; i < 40 && !await heading.evaluate(el => el === document.activeElement); i++) {
      await page.keyboard.press('Tab');
    }
    await expect(heading).toBeFocused();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Enter');
    const editor = page.getByLabel('卡片标题', { exact: true });
    await expect(editor).toHaveValue('已有卡片');
    await editor.click({ position: { x: 10, y: 24 } });
    await expect(editor).toBeFocused();
    await page.keyboard.type('A');
    await expect(editor).toHaveValue('A已有卡片');
    const objects = tool === '形状' ? 'shapes' : 'texts';
    expect((await workspace.state())[objects]).toHaveLength(0);
    await page.keyboard.press('Enter');
    await expect(heading).toBeFocused();
    await page.mouse.click(700, 360);
    await expect.poll(async () => (await workspace.state())[objects]?.length).toBe(1);
  });
}

test('锁定矩形编辑标题时，先点空白只保存并清选，下一击才放置', async ({ page, workspace }) => {
  await place(page, '已有卡片', 30, 112);
  const shape = page.locator('.canvas-tool-dock').getByRole('button', { name: '形状', exact: true });
  await shape.press('q');
  await shape.click();
  await page.getByRole('menuitem', { name: '矩形', exact: true }).click();
  const heading = page.locator('.title-button');
  for (let i = 0; i < 40 && !await heading.evaluate(el => el === document.activeElement); i++) {
    await page.keyboard.press('Tab');
  }
  await expect(heading).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByLabel('卡片标题', { exact: true }).fill('保留修改');
  await page.mouse.click(700, 360);
  await expect(heading).toHaveText('保留修改');
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
  await expect.poll(async () => (await workspace.state()).cards[0]?.title).toBe('保留修改');
  expect((await workspace.state()).shapes).toHaveLength(0);
  await expect(shape).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.click(700, 360);
  await expect.poll(async () => (await workspace.state()).shapes?.length).toBe(1);
});

for (const tool of ['形状', '文字', '卡片']) {
  test(`矮窗锁定${tool}后直接点击移动和编辑正文，保留卡内操作`, async ({ page, workspace }) => {
    await place(page, '已有卡片', 30, 112);
    const button = page.locator('.canvas-tool-dock').getByRole('button', { name: tool, exact: true });
    await button.press('q');
    await button.click();
    if (tool === '形状') await page.getByRole('menuitem', { name: '矩形', exact: true }).click();
    await page.setViewportSize({ width: 480, height: 300 });
    const heading = page.locator('.title-button');
    for (let i = 0; i < 40 && !await heading.evaluate(el => el === document.activeElement); i++) {
      await page.keyboard.press('Tab');
    }
    await expect(heading).toBeFocused();
    await page.locator('.move-handle').click();
    await expect(page.locator('.move-handle')).toBeFocused();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await page.locator('.body-button').click();
    await expect(page.locator('.board-toolbar')).toBeVisible();
    const state = await workspace.state();
    expect(state.cards).toHaveLength(1);
    expect(state.shapes).toHaveLength(0);
    expect(state.texts).toHaveLength(0);
  });
}

test('矮窗连续放置矩形后，放置提示全文留在快捷栏右侧', async ({ page, workspace }) => {
  await place(page, '已有卡片', 30, 112);
  const shape = page.locator('.canvas-tool-dock').getByRole('button', { name: '形状', exact: true });
  await shape.press('q');
  await shape.click();
  await page.getByRole('menuitem', { name: '矩形', exact: true }).click();
  await page.setViewportSize({ width: 480, height: 300 });
  for (const [index, x] of [445, 315].entries()) {
    await expect(shape).toBeEnabled();
    await page.locator('.react-flow__pane').click({ position: { x, y: 145 } });
    await expect.poll(async () => (await workspace.state()).shapes?.length).toBe(index + 1);
  }
  const hint = page.getByText('点击画布放置矩形', { exact: true });
  await expect(hint).toBeVisible();
  for (const width of [480, 320, 380, 381, 500]) {
    await page.setViewportSize({ width, height: 300 });
    await expect.poll(() => hint.evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const quick = document.querySelector('.canvas-quick-tools')!.getBoundingClientRect();
      const dock = document.querySelector('.canvas-tool-dock')!.getBoundingClientRect();
      return Array.from(range.getClientRects()).every(line =>
        line.left >= quick.right && line.right <= innerWidth && line.top >= quick.top && line.bottom <= dock.top);
    })).toBe(true);
  }
});

test('工具锁定时，空文字结束后移除，再点空白才新建，Esc 后可连续输入', async ({ page, workspace }) => {
  const text = page.getByRole('button', { name: '文字', exact: true });
  const editor = page.getByRole('textbox', { name: '独立文字' });
  const pane = page.locator('.react-flow__pane');
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '偏好设置' }).click();
  const toggle = page.getByRole('switch', { name: '工具锁定' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await text.click();
  await pane.click({ position: { x: 180, y: 170 } });
  await expect(editor).toBeFocused();
  await pane.click({ position: { x: 490, y: 320 } });
  await expect(page.locator('.react-flow__node-canvasText')).toHaveCount(0);
  await expect(text).toHaveAttribute('aria-pressed', 'true');
  await pane.click({ position: { x: 490, y: 320 } });
  await editor.press('q');
  await editor.press('Enter');
  await expect(editor).toBeFocused();
  await editor.press('Escape');
  await expect(editor).toHaveCount(0);
  await pane.click({ position: { x: 180, y: 170 } });
  await expect(editor).toBeFocused();
  expect((await workspace.state()).texts).toHaveLength(2);
});

for (const [tool, command, retry] of [
  ['卡片', 'thought.create', '重试保存'],
  ['连线', 'connector.create', '重试保存连线'],
] as const) {
  test(`锁定${tool}提交后切移动，丢回执重试仍只保留一个工具`, async ({ page, workspace }) => {
    const move = page.getByRole('button', { name: '移动', exact: true });
    const create = page.getByRole('button', { name: tool, exact: true });
    await expect(page.getByRole('button', { name: '形状', exact: true })).toBeEnabled();
    await create.press('q');
    await create.click();
    await expect(create).toHaveAttribute('aria-pressed', 'true');
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const attempts: unknown[] = [];
    let committed = false;
    await page.route('**/api/mapping/execute', async route => {
      const body = route.request().postDataJSON();
      if (body.type !== command) return route.continue();
      attempts.push(body);
      const response = await route.fetch();
      if (attempts.length > 1) return route.fulfill({ response });
      committed = response.ok();
      await gate;
      return route.fulfill({ status: 503, json: { code: 'UNAVAILABLE', message: '未收到回执' } });
    });
    try {
      if (tool === '卡片') await page.locator('.react-flow__pane').click({ position: { x: 170, y: 170 } });
      else {
        await page.mouse.move(220, 180);
        await page.mouse.down();
        await page.mouse.move(625, 260, { steps: 9 });
        await page.mouse.up();
      }
      await expect.poll(() => committed).toBe(true);
      if (tool === '卡片') await move.click();
      else await expect(move).toBeDisabled();
    } finally { release(); }
    await page.getByRole('button', { name: retry, exact: true }).click();
    await expect.poll(() => attempts.length).toBe(2);
    expect(attempts[1]).toEqual(attempts[0]);
    if (tool === '卡片') {
      await expect(page.locator('.thought-card')).toHaveCount(1);
      await expect(page.getByLabel('卡片标题', { exact: true })).toHaveCount(0);
      expect((await workspace.state()).cards).toHaveLength(1);
    } else {
      await expect(move).toBeEnabled();
      await expect(create).toHaveAttribute('aria-pressed', 'true');
      expect((await workspace.state()).connectors).toHaveLength(1);
      await move.click();
    }
    await expect(move).toHaveAttribute('aria-pressed', 'true');
    await expect(create).toHaveAttribute('aria-pressed', 'false');
  });
}

test('边缘自动滚动在框选中持续平移，取消及关闭偏好后停止', async ({ page, workspace: _workspace }) => {
  const viewport = page.locator('.react-flow__viewport');
  const x = () => viewport.evaluate(node => new DOMMatrix(getComputedStyle(node).transform).e);
  const begin = async () => {
    const pane = (await page.locator('.react-flow__pane').boundingBox())!;
    await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 3);
    await page.mouse.down();
    await page.mouse.move(pane.x + pane.width - 2, pane.y + pane.height / 2);
    await expect(page.locator('.react-flow__selection')).toBeVisible();
  };
  const expectStopped = async () => {
    const before = await x();
    await page.evaluate(async () => {
      for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
    });
    expect(await x()).toBe(before);
  };
  const initial = await x();
  await begin();
  await expect.poll(x).toBeLessThan(initial - 50);
  await page.keyboard.press('Escape');
  await expect(page.locator('.react-flow__selection')).toBeHidden();
  await expectStopped();
  await page.mouse.up();
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '偏好设置' }).click();
  const toggle = page.getByRole('switch', { name: '边缘自动滚动' });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const before = await x();
  await begin();
  await expectStopped();
  await page.mouse.up();
  expect(await x()).toBe(before);
});

async function prepareLongProjectList(page: Page, workspace: Workspace) {
  for (let i = 0; i < 10; i++) {
    await workspace.execute(page, {
      commandId: crypto.randomUUID(), projectId: crypto.randomUUID(), type: 'project.create', expected: null,
      payload: { name: '研究 ' + i, workspaceDirectory: { mode: 'default' } },
    });
  }
  await page.reload();
}

test.describe('固定导航与触屏分栏', () => {
  test.use({ hasTouch: true });

  async function pinEnglishChatCanvas(page: Page) {
    await page.route('**/api/agent-chat/status*', route => route.fulfill({ json: { loggedIn: false, modelAvailable: false } }));
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).tap();
    const dock = page.locator('.canvas-tool-dock');
    await dock.getByRole('button', { name: '选择', exact: true }).press('q');
    await page.locator('.workspace-brand').tap();
    const nav = page.locator('#project-navigation');
    await nav.getByRole('button', { name: '语言', exact: true }).tap();
    await nav.getByRole('button', { name: 'English' }).tap();
    await nav.getByRole('button', { name: 'Keep open' }).tap();
    return { dock, nav };
  }

  test('英文建卡按钮保留完整加号，右缘点按不触发对话分隔条', async ({ page, workspace: _workspace }) => {
    const { dock } = await pinEnglishChatCanvas(page);
    await page.setViewportSize({ width: 920, height: 541 });
    const divider = page.locator('.chat-divider');
    await divider.press('End');
    await expect(page.locator('.canvas')).toHaveCSS('width', '400px');
    const create = page.locator('.workspace-empty button');
    const box = (await create.boundingBox())!;
    expect.soft(box.x + box.width).toBeLessThanOrEqual((await divider.boundingBox())!.x);
    expect.soft(await create.locator('svg').boundingBox()).toMatchObject({ width: 16, height: 16 });
    await page.touchscreen.tap(box.x + box.width - 1, box.y + box.height / 2);
    await expect(dock.getByRole('button', { name: 'Card', exact: true })).toHaveAttribute('aria-pressed', 'true');
  });

  test('选卡后横滚创作栏到底，视频按钮右侧不被对话分隔条截走', async ({ page, workspace: _workspace }) => {
    await place(page, '选中卡片', 30, 90);
    await page.route('**/api/agent-chat/status*', route => route.fulfill({ json: { loggedIn: false, modelAvailable: false } }));
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).tap();
    await page.locator('.chat-divider').press('End');
    const dock = page.locator('.canvas-tool-dock');
    await dock.getByRole('button', { name: '选择', exact: true }).press('q');
    await page.locator('.workspace-brand').tap();
    await page.locator('#project-navigation').getByRole('button', { name: '保持展开' }).tap();
    await page.setViewportSize({ width: 800, height: 220 });
    await expect(page.locator('.canvas')).toHaveCSS('width', '400px');
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
    await dock.hover();
    await page.mouse.wheel(1000, 0);
    await page.mouse.move(2, 2);
    await expect.poll(() => dock.evaluate(row => row.scrollLeft > 0 && row.scrollLeft + row.clientWidth === row.scrollWidth)).toBe(true);
    const video = dock.getByRole('button', { name: '添加视频链接', exact: true });
    expect(await video.evaluate(button => {
      const box = button.getBoundingClientRect();
      return [2, box.width / 2, box.width - 2].flatMap(x => [2, box.height / 2, box.height - 2].map(y =>
        button.contains(document.elementFromPoint(box.left + x, box.top + y))));
    })).toEqual(Array(9).fill(true));
  });

  async function pinSplitCanvas(page: Page, width: number, height: number) {
    await page.route('**/api/agent-chat/status*', route => route.fulfill({ json: { loggedIn: false, modelAvailable: false } }));
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).tap();
    await page.locator('.chat-divider').press('End');
    const dock = page.locator('.canvas-tool-dock');
    await dock.getByRole('button', { name: '选择', exact: true }).press('q');
    await page.locator('.workspace-brand').tap();
    const nav = page.locator('#project-navigation');
    await nav.getByRole('button', { name: '保持展开' }).tap();
    await page.setViewportSize({ width, height });
    await expect(page.locator('.canvas')).toHaveCSS('width', '400px');
    return { dock, nav };
  }

  async function chooseRectangle(page: Page) {
    const dock = page.locator('.canvas-tool-dock');
    await dock.getByRole('button', { name: '形状', exact: true }).tap();
    await page.getByRole('menuitem', { name: '矩形', exact: true }).tap();
  }

  test('固定分栏退出矩形放置并清除选卡后，快捷栏仍与创作栏左齐', async ({ page, workspace: _workspace }) => {
    await place(page, '选中卡片', 30, 90);
    const { dock, nav } = await pinSplitCanvas(page, 800, 220);
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
    await chooseRectangle(page);
    await page.keyboard.press('Escape');
    await expect(nav).toBeVisible();
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
    const quick = page.locator('.canvas-quick-tools');
    expect((await quick.boundingBox())!.x).toBe((await dock.boundingBox())!.x);
  });

  test('触屏单栏固定导航让出连线样式的左缘', async ({ page, workspace: _workspace }) => {
    await page.locator('.workspace-brand').tap();
    const nav = page.locator('#project-navigation');
    await nav.getByRole('button', { name: '保持展开' }).tap();
    await page.setViewportSize({ width: 521, height: 433 });
    const summary = page.locator('.connector-style-summary');
    await summary.tap({ position: { x: 8, y: 20 }, timeout: 2000 });
    await expect(summary).toHaveAttribute('aria-expanded', 'true');
    await expect(nav).toBeVisible();
  });

  test('单栏固定导航旁的建卡按钮中心能进入放置', async ({ page, workspace: _workspace }) => {
    await page.locator('.workspace-brand').tap();
    await page.locator('#project-navigation').getByRole('button', { name: '保持展开' }).tap();
    await page.setViewportSize({ width: 640, height: 560 });
    await page.locator('.workspace-empty button').tap({ timeout: 2000 });
    await expect(page.locator('.canvas-tool-dock').getByRole('button', { name: '卡片', exact: true }))
      .toHaveAttribute('aria-pressed', 'true');
  });

  test('选中连线后放置矩形，放置说明不挡选区对话', async ({ page, workspace }) => {
    await workspace.execute(page, {
      commandId: crypto.randomUUID(), projectId: (await workspace.state()).project.id, type: 'connector.create', expected: null,
      payload: { id: 'selected-line', start: { kind: 'free', point: { x: 430, y: 250 } }, end: { kind: 'free', point: { x: 600, y: 250 } } },
    });
    await page.reload();
    await page.getByRole('button', { name: '普通连线', exact: true }).tap();
    await pinSplitCanvas(page, 800, 220);
    await chooseRectangle(page);
    const feedback = page.locator('.canvas-tool-feedback');
    const chat = page.locator('.chat-context-tools');
    await expect(feedback).toBeVisible();
    await expect(chat).toBeVisible();
    const box = (await feedback.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await chat.boundingBox())!.y);
    await chat.getByRole('button').first().tap({ trial: true, timeout: 2000 });
  });

  test('分栏固定导航不拦截刷新后的图片恢复入口', async ({ page, workspace }) => {
    let saves = 0;
    await page.route('**/api/mapping/execute', route => {
      if (route.request().postDataJSON().type === 'asset.save' && ++saves === 1)
        return route.fulfill({ status: 503, json: { code: 'SAVE_FAILED', message: '原件暂时未保存' } });
      return route.continue();
    });
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.canvas-tool-dock').getByRole('button', { name: '图片', exact: true }).tap();
    await (await chooser).setFiles({ name: 'recover.svg', mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"></svg>') });
    await expect(page.getByRole('alert').filter({ hasText: 'recover.svg' })).toBeVisible();
    await page.reload();
    const recover = page.getByRole('button', { name: '恢复未确认图片', exact: true });
    await expect(recover).toBeVisible();
    const { nav } = await pinSplitCanvas(page, 920, 281);
    await expect(nav).toHaveRole('complementary');
    await recover.tap({ timeout: 2000 });
    await expect.poll(async () => (await workspace.state()).images).toHaveLength(1);
    expect(saves).toBe(2);
  });

  test('矮窗重开固定导航及键盘返回列表时，焦点行完整可见', async ({ page, workspace }) => {
    await prepareLongProjectList(page, workspace);
    const brand = page.locator('.workspace-brand');
    const nav = page.locator('#project-navigation');
    await brand.tap();
    await nav.getByRole('button', { name: '保持展开' }).tap();
    await page.setViewportSize({ width: 641, height: 375 });
    await page.keyboard.press('Escape');
    await expect(brand).toBeFocused();
    await page.keyboard.press('Enter');
    const rows = nav.locator('.project-nav-list button');
    await expect(rows.first()).toBeFocused();
    await expect(rows.first()).toBeInViewport({ ratio: 1, timeout: 2000 });
    await page.keyboard.press('End');
    await expect(rows.last()).toBeFocused();
    await expect(rows.last()).toBeInViewport({ ratio: 1, timeout: 2000 });
    await page.setViewportSize({ width: 641, height: 400 });
    await page.keyboard.press('Home');
    await page.keyboard.press('Tab');
    await expect(nav.locator('.project-nav-create')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(rows.first()).toBeFocused();
    await expect(rows.first()).toBeInViewport({ ratio: 1, timeout: 2000 });
  });

  for (const expanded of [false, true]) test(`聊天并排主区增至 700px 后，固定导航旁仍能点按英文建卡入口 · 样式${expanded ? '展开' : '收起'}`, async ({ page, workspace: _workspace }) => {
    const { dock, nav } = await pinEnglishChatCanvas(page);
    for (const width of [699, 700]) {
      await page.setViewportSize({ width: width + 320, height: 641 });
      await page.locator('.chat-divider').press('Home');
      await expect(page.locator('.canvas')).toHaveCSS('width', width + 'px');
      if (expanded && width === 699) await page.locator('.connector-style-summary').tap();
    }
    await expect(page.locator('.connector-style-summary')).toHaveAttribute('aria-expanded', String(expanded));
    const style = page.locator('.connector-style-panel');
    const panel = (await style.boundingBox())!;
    const navigation = (await nav.boundingBox())!;
    for (const selector of ['h2', 'p']) {
      const text = page.locator(`.workspace-empty ${selector}`);
      await expect(text).toBeInViewport({ ratio: 1 });
      await expect(text).toHaveCSS('clip-path', 'none');
      const box = (await text.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(navigation.x + navigation.width);
      expect(box.x + box.width <= panel.x || box.y >= panel.y + panel.height).toBe(true);
    }
    await page.locator('.workspace-empty button').tap({ timeout: 2000 });
    await expect(dock.getByRole('button', { name: 'Card', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(nav).toBeVisible();
  });

  test('并排聊天时，键盘吸附提示不遮挡固定导航旁的建卡按钮和说明', async ({ page, workspace: _workspace }) => {
    const { dock, nav } = await pinEnglishChatCanvas(page);
    for (const height of [541, 640]) {
      await page.setViewportSize({ width: 800, height });
      const divider = page.locator('.chat-divider');
      await expect(divider).toHaveAttribute('aria-valuemax', '400');
      await divider.press('End');
      await expect(page.locator('.canvas')).toHaveCSS('width', '400px');
      await dock.getByRole('button', { name: 'Pan', exact: true }).press('Tab');
      const hint = dock.getByRole('tooltip', { name: /Snap/ });
      await expect(hint).toBeVisible();
      const box = (await hint.boundingBox())!;
      const target = page.locator(height === 541 ? '.workspace-empty button' : '.workspace-empty p');
      await expect(target).toBeVisible();
      await expect(target).toHaveCSS('clip-path', 'none');
      expect.soft(box.x + box.width).toBeLessThanOrEqual((await target.boundingBox())!.x);
      expect.soft(box.y + box.height).toBeLessThan((await page.locator('.canvas-quick-tools').boundingBox())!.y);
      const panel = (await nav.boundingBox())!;
      expect.soft(panel.y + panel.height).toBeLessThan(box.y);
    }
  });
});

test('并排聊天主区增至 700px 后，固定导航长列表仍为吸附提示留出空间', async ({ page, workspace }) => {
  await prepareLongProjectList(page, workspace);
  await page.route('**/api/agent-chat/status*', route => route.fulfill({ json: { loggedIn: false, modelAvailable: false } }));
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  await page.locator('.workspace-brand').click();
  const nav = page.locator('#project-navigation');
  await nav.getByRole('button', { name: '保持展开', exact: true }).click();
  for (const height of [640, 641]) {
    await page.setViewportSize({ width: 1020, height });
    await page.locator('.chat-divider').press('Home');
    await expect(page.locator('.canvas')).toHaveCSS('width', '700px');
    await page.getByRole('button', { name: '对齐吸附', exact: true }).hover();
    const hint = page.getByRole('tooltip', { name: /对齐吸附/ });
    await expect(hint).toBeVisible();
    const panel = (await nav.boundingBox())!;
    expect.soft(panel.y + panel.height).toBeLessThan((await hint.boundingBox())!.y);
  }
});

function placementCommand(data: unknown) {
  if (!data || typeof data !== 'object' || !('type' in data) ||
      (data.type !== 'text.edit' && data.type !== 'text.delete' && data.type !== 'thought.create')) return null;
  if (!('commandId' in data) || typeof data.commandId !== 'string' || !data.commandId.trim()) {
    throw new Error(`${data.type} 缺少有效的命令 ID`);
  }
  return { type: data.type, commandId: data.commandId };
}

async function withPendingTextClose(page: Page, text: string, pause: 'beforeFailure' | 'afterSave',
  run: (context: { release: () => void; edits: string[]; creates: string[] }) => Promise<void>) {
  let release!: () => void, held = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const edits: string[] = [], creates: string[] = [];
  await page.route('**/api/mapping/execute', async route => {
    const command = placementCommand(route.request().postDataJSON());
    if (command?.type === 'thought.create') creates.push(command.commandId);
    if (command?.type !== (text ? 'text.edit' : 'text.delete')) return route.continue();
    edits.push(command.commandId);
    if (edits.length > 1) return route.continue();
    const response = pause === 'afterSave' ? await route.fetch() : null;
    held = true;
    await gate;
    if (response) return route.fulfill({ response });
    return route.fulfill({ status: 503, json: { code: 'SAVE_FAILED', message: '文字退出保存失败' } });
  });
  try {
    const pane = page.locator('.react-flow__pane');
    await page.getByRole('button', { name: '文字', exact: true }).click();
    await pane.click({ position: { x: 350, y: 350 } });
    const editor = page.getByRole('textbox', { name: '独立文字' });
    if (text) await editor.fill(text);
    await editor.press('Escape');
    await expect.poll(() => held).toBe(true);
    await page.getByRole('button', { name: '卡片', exact: true }).click();
    await run({ release, edits, creates });
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
}

test.describe('触控建卡', () => {
  test.use({ hasTouch: true });

  async function startCardTouch(page: Page) {
    await page.getByRole('button', { name: '卡片', exact: true }).tap();
    const remote = await page.context().newCDPSession(page);
    const view = page.locator('.react-flow__viewport');
    const before = await view.evaluate(el => getComputedStyle(el).transform);
    await remote.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 600, y: 540 }] });
    return { remote, view, before };
  }

  for (const drift of [4, 8]) test(`轻点偏移 ${drift}px 且画布未移动时，首个落点只建一张卡`, async ({ page, workspace }) => {
    const { remote, view, before } = await startCardTouch(page);
    await remote.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 600 + drift, y: 540 }] });
    await remote.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.getByLabel('卡片标题', { exact: true })).toBeFocused();
    await expect(view).toHaveCSS('transform', before);
    expect((await workspace.state()).cards.map(card => card.item.pose)).toMatchObject([{ x: 600 + drift, y: 540 }]);
  });

  test('触摸按下后视野变化取消落点，下一次轻点仍可建卡', async ({ page, workspace }) => {
    await page.mouse.move(600, 540);
    const { remote, view, before } = await startCardTouch(page);
    await page.mouse.wheel(0, -120);
    await expect(view).not.toHaveCSS('transform', before);
    await remote.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.touchscreen.tap(350, 240);
    await expect(page.getByLabel('卡片标题', { exact: true })).toBeFocused();
    expect((await workspace.state()).cards).toHaveLength(1);
    const box = await page.locator('.react-flow__node').boundingBox();
    expect(box!.x).toBeCloseTo(350, 0);
    expect(box!.y).toBeCloseTo(240, 0);
  });
});

test('卡片工具激活后撤销，提示仍可见时首次点击空白即可建卡', async ({ page, workspace }) => {
  await place(page, '撤销这张卡', 500, 240);
  const card = page.getByRole('button', { name: '卡片', exact: true });
  await card.click();
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(page.locator('.history-notice')).toBeVisible();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.react-flow__pane').click({ position: { x: 130, y: 240 } });
  await expect(page.getByLabel('卡片标题', { exact: true })).toBeFocused();
  expect((await workspace.state()).cards.map(card => card.item.pose)).toMatchObject([{ x: 130, y: 240 }]);
});

test('按住建卡落点期间文字退出保存失败，松开不重试也不重放旧落点', async ({ page, workspace }) => {
  await withPendingTextClose(page, '手动重试', 'beforeFailure', async ({ release, edits, creates }) => {
    const pane = page.locator('.react-flow__pane');
    const editor = page.getByRole('textbox', { name: '独立文字' });
    const card = page.getByRole('button', { name: '卡片', exact: true });
    await pane.hover({ position: { x: 80, y: 100 } });
    await page.mouse.down();
    release();
    const status = page.locator('.save-state');
    await expect(status).toContainText('文字退出保存失败');
    await page.mouse.up();
    await expect(editor).toHaveText('手动重试', { timeout: 1500 });
    expect((await workspace.state()).cards).toHaveLength(0);
    await expect(status).toContainText('文字退出保存失败', { timeout: 1500 });
    expect(edits).toHaveLength(1);
    expect(creates).toHaveLength(0);

    await editor.click();
    await editor.press('Escape');
    await expect(editor).toBeHidden();
    expect(edits).toEqual([edits[0], edits[0]]);
    if (await card.getAttribute('aria-pressed') !== 'true') await card.click();
    await pane.click({ position: { x: 700, y: 200 } });
    await expect(page.getByLabel('卡片标题', { exact: true })).toBeFocused();
    expect(creates).toHaveLength(1);
    expect((await workspace.state()).cards[0]!.item.pose).toMatchObject({ x: 700, y: 200 });
  });
});

test('文字退出保存期间选卡片，首次落点等待保存后只建一张并进入标题编辑', async ({ page, workspace }) => {
  await withPendingTextClose(page, '退出保存', 'afterSave', async ({ release, creates }) => {
    const pane = page.locator('.react-flow__pane');
    await pane.click({ position: { x: 80, y: 100 } });
    expect(creates).toHaveLength(0);
    release();
    const title = page.getByLabel('卡片标题', { exact: true });
    await expect(title).toBeFocused({ timeout: 3000 });
    await title.fill('首次落点');
    await title.press('Enter');
    await expect.poll(async () => (await workspace.state()).cards.map(card => card.title)).toEqual(['首次落点']);
    const state = await workspace.state();
    expect(state.cards[0]!.item.pose).toMatchObject({ x: 80, y: 100 });
    expect(state.texts?.[0]?.content.runs[0]?.text).toBe('退出保存');
    expect(creates).toHaveLength(1);
  });
});

test('退出保存期间在空白处拖动后松开不建卡，下一次单击仍可放置', async ({ page, workspace }) => {
  await withPendingTextClose(page, '拖动取消', 'afterSave', async ({ release, creates }) => {
    const pane = page.locator('.react-flow__pane');
    await pane.hover({ position: { x: 80, y: 100 } });
    await page.mouse.down();
    await pane.hover({ position: { x: 240, y: 180 } });
    await page.mouse.up();
    release();
    await expect(page.getByRole('textbox', { name: '独立文字' })).toHaveCount(0);
    await pane.click({ position: { x: 130, y: 240 } });
    await expect(page.getByLabel('卡片标题', { exact: true })).toBeFocused();
    expect(creates).toHaveLength(1);
    expect((await workspace.state()).cards[0]!.item.pose).toMatchObject({ x: 130, y: 240 });
  });
});

test('非空文字保存回执到达前分区移入建卡落点，保留点击时版本并拒绝冲突', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  await workspace.execute(page, { projectId, type: 'frame.create', commandId: crypto.randomUUID(),
    expected: { frame: null, groups: {}, containment: {}, poses: {} },
    payload: { id: 'frame', itemIds: [], parentId: null, pose: { x: 700, y: 90, width: 340, height: 240 } } });
  await page.reload();
  const frame = (await workspace.state()).frames![0]!;
  await withPendingTextClose(page, '保留落点版本', 'afterSave', async ({ release, creates }) => {
    await page.locator('.react-flow__pane').click({ position: { x: 80, y: 100 } });
    await workspace.execute(page, { projectId, commandId: crypto.randomUUID(), type: 'frame.move',
      expected: { frame: frame.versionId, groups: {}, containment: {}, poses: {} },
      payload: { id: frame.id, dx: -640, dy: 0 } });
    const result = page.waitForResponse(response => response.url().endsWith('/api/mapping/execute') &&
      placementCommand(response.request().postDataJSON())?.type === 'thought.create');
    release();
    expect((await result).status()).toBe(409);
    expect(creates).toHaveLength(1);
    expect((await workspace.state()).cards).toHaveLength(0);
  });
});

test('空文字删除回执到达后建卡，首个请求使用已移除文字的空间版本', async ({ page, workspace }) => {
  await withPendingTextClose(page, '', 'afterSave', async ({ release, creates }) => {
    await page.locator('.react-flow__pane').click({ position: { x: 80, y: 100 } });
    const request = page.waitForRequest(r => r.url().endsWith('/api/mapping/execute') &&
      placementCommand(r.postDataJSON())?.type === 'thought.create');
    release();
    expect((await request).postDataJSON().placement.expected.poses).toEqual({});
    await expect(page.getByLabel('卡片标题', { exact: true })).toBeFocused();
    expect(creates).toHaveLength(1);
    expect((await workspace.state()).texts).toHaveLength(0);
  });
});

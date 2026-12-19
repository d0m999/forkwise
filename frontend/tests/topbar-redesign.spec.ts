import type { Locator, Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { expect, place, test } from './writing-board-fixture';
import { canvasFailures, topbar } from './visual-baseline-checks';
import { expectFloatingTopbar, openExportMenu, openExternalAccess, openImport, openProjectMenu } from './topbar-fixture';

async function recordLayout(page: Page, name: string, data: object) {
  const info = test.info();
  writeFileSync(info.outputPath(name + '.json'), JSON.stringify(data));
  await page.screenshot({ path: info.outputPath(name + '.png') });
}

async function geometry(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string) => {
      const rect = document.querySelector(selector)!.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right };
    };
    const visible = (element: Element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
    const leftRight = [...document.querySelectorAll('.workspace-projects > :is(button, .project-tabs)')]
      .filter(visible).reduce((right, element) => Math.max(right, element.getBoundingClientRect().right), 0);
    const rightLeft = [...document.querySelectorAll('.workspace-controls button')]
      .filter(visible).reduce((left, element) => Math.min(left, element.getBoundingClientRect().left), window.innerWidth);
    return {
      brand: box('.workspace-brand'), canvas: box('#project-canvas'), tabs: box('.project-tabs'),
      topbar: box('.topbar'), search: box('.project-search-trigger'), codex: box('.chat-entry'),
      body: [document.body.scrollWidth, document.body.clientWidth], viewport: innerWidth, leftRight, rightLeft,
    };
  });
}

test('1280/1440/1920 顶栏单行、搜索居中，聊天开关不改变搜索与 Codex 坐标', async ({ page, workspace: _workspace }) => {
  const brand = page.getByRole('button', { name: '项目导航', exact: true });
  await page.locator('.project-search-trigger').waitFor();
  await page.locator('.chat-entry').waitFor();
  for (const [width, searchWidth, gutter] of [[1280, 248, 16], [1440, 248, 24], [1920, 248, 32]] as const) {
    await page.setViewportSize({ width, height: 900 });
    const before = await geometry(page);
    await recordLayout(page, `desktop-${width}`, before);
    await expect(brand.getByText('见岔', { exact: true })).toBeVisible({ timeout: 3000 });
    await expectFloatingTopbar(page, width);
    expect(before.search.height).toBe(42);
    expect(before.search.y).toBe(14);
    expect(before.canvas.width).toBe(width);
    expect(before.search.width).toBe(searchWidth);
    expect(Math.abs(before.search.x + before.search.width / 2 - width / 2)).toBeLessThanOrEqual(1);
    expect(before.leftRight).toBeLessThanOrEqual(before.search.x + 1);
    expect(before.rightLeft).toBeGreaterThanOrEqual(before.search.x + before.search.width - 1);
    expect(before.body).toEqual([width, width]);
    expect(Math.abs(width - before.codex.right - gutter)).toBeLessThanOrEqual(1);
    await page.locator('.project-search-trigger').click({ trial: true });
    await brand.click();
    await expect(page.locator('#project-navigation')).toBeVisible();
    expect(await geometry(page)).toEqual(before);
    await page.keyboard.press('Escape');
    await expect(brand).toBeFocused();
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const opened = await geometry(page);
    expect(opened.search).toEqual(before.search);
    expect(opened.codex).toEqual(before.codex);
    expect(opened.body).toEqual([width, width]);
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator('.project-search-short-label')).toBeVisible();
  await expect(page.locator('.project-search-short-label')).toHaveText('搜索卡片');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('.project-search-full-label')).toBeVisible();
});

test('画布到顶，左右空隙可平移，浮岛与控件不穿透，点阵可关闭再开启', async ({ page, workspace: _workspace }) => {
  await page.locator('.project-search-trigger').waitFor();
  for (const [width, height] of [[1440, 900], [850, 400], [320, 568]] as const) {
    await page.setViewportSize({ width, height });
    await expectFloatingTopbar(page, width);
    const layout = await topbar(page);
    await recordLayout(page, 'islands-' + width, layout);
    expect(canvasFailures(layout)).toEqual([]);
    expect(layout.pane).toEqual(layout.canvas);
    expect(layout.canvas).toMatchObject({ x: 0, y: 0, width, height });
    // 岛内按在按钮之间也不应把指针交给画布。
    const end = (await page.locator(width <= 480 ? '.project-tabs' : width <= 850 ? '.chat-entry' : '.main-views').boundingBox())!;
    const start = width <= 480 || width > 850 ? layout.brand : (await page.locator('.project-menu-trigger').boundingBox())!;
    const x = (start.x + start.width + end.x) / 2;
    const y = start.y + start.height / 2;
    expect(end.x).toBeGreaterThan(start.x + start.width);
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.matches('.workspace-projects, .project-menu'), { x, y })).toBe(true);
    const viewport = page.locator('.react-flow__viewport');
    const before = await viewport.getAttribute('style');
    await page.mouse.move(x, y);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(x + 24, y + 12, { steps: 4 });
    await page.mouse.up({ button: 'middle' });
    expect(await viewport.getAttribute('style')).toBe(before);
    if (width === 850) {
      const row = (await page.locator('.workspace-actions').boundingBox())!;
      const point = { x: width / 2, y: row.y + row.height / 2 };
      expect(row.x + row.width).toBeLessThan(point.x);
      expect(await page.evaluate(p => document.elementFromPoint(p.x, p.y)?.matches('.react-flow__pane'), point)).toBe(true);
      const startY = await viewport.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).f);
      await page.mouse.move(point.x, point.y);
      await page.mouse.down({ button: 'middle' });
      await page.mouse.move(point.x, point.y + 12, { steps: 4 });
      await page.mouse.up({ button: 'middle' });
      await expect.poll(() => viewport.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).f)).toBe(startY + 12);
    }
  }
  for (const enabled of [false, true]) {
    await page.locator('.workspace-brand').click();
    await page.getByRole('button', { name: '偏好设置', exact: true }).press('Enter');
    await page.locator('dialog.workspace-settings [data-setting=canvasDots]').click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('.react-flow__background pattern circle')).toHaveCount(enabled ? 1 : 0);
    await expectFloatingTopbar(page, 320);
  }
});

test('矮窗打开高卡时标题避开悬浮导航，保留缩放和原始坐标', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: project.id, type: 'thought.create',
    payload: { id: 'far', title: '卡片测试', text: '库存需求'.repeat(200), x: 4200, y: 1000 }, expected: null });
  await page.reload();
  const before = (await workspace.state()).cards[0]!.item.pose;
  await page.locator('.project-search-trigger').click();
  await page.getByRole('searchbox', { name: '关键词', exact: true }).fill('卡片测试');
  await expect(page.getByRole('heading', { name: '卡片测试', level: 2 })).toBeVisible();
  await page.setViewportSize({ width: 850, height: 300 });
  await page.getByRole('button', { name: '在画布中打开', exact: true }).click();
  const title = page.locator('.react-flow__node.selected .title-button');
  await expect(title).toBeInViewport({ ratio: 1 });
  await title.click({ trial: true });
  const actions = (await page.locator('.workspace-actions').boundingBox())!;
  expect((await title.boundingBox())!.y).toBeGreaterThanOrEqual(actions.y + actions.height);
  expect(await page.locator('.react-flow__viewport').evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBe(1);
  expect((await workspace.state()).cards[0]!.item.pose).toEqual(before);
});

test('项目菜单 roving tabindex、导出两级 Escape 与 Tab 相邻焦点', async ({ page, workspace: _workspace }) => {
  const trigger = page.getByRole('button', { name: '项目菜单', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: '项目菜单', exact: true });
  const rename = menu.getByRole('menuitem', { name: '重命名当前项目', exact: true });
  const importItem = menu.getByRole('menuitem', { name: '导入项目包', exact: true });
  const exportItem = menu.getByRole('menuitem', { name: '导出…', exact: true });
  await expect(menu.getByRole('heading')).toHaveText(['当前项目', '研究记录', '数据', '工作目录', '外部访问']);
  await expect(rename).toBeFocused();
  await expect(rename).toHaveAttribute('tabindex', '0');
  await expect(importItem).toHaveAttribute('tabindex', '-1');
  for (const name of ['AI 整理记录', '公开查证记录']) {
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('ArrowDown');
  await expect(importItem).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(exportItem).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: '更换工作文件夹' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: '外部 Agent 授权' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(rename).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(exportItem).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: '下载可读摘要（Markdown）', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(exportItem).toBeFocused();
  await expect(page.getByRole('menu', { name: '导出当前项目', exact: true })).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(menu).toBeHidden();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(menu).toBeHidden();
  await expect(page.getByRole('button', { name: 'Codex 对话', exact: true })).toBeFocused();
  await trigger.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await expect(menu).toBeHidden();
  await expect(page.getByRole('button', { name: '打开卡片引用', exact: true })).toBeFocused();
});

test.describe('项目菜单触控', () => {
  test.use({ hasTouch: true });

  for (const [width, height] of [[1360, 800], [320, 360]] as const) {
    test(`${width}×${height} 主菜单和导出目标至少 44px，点按命令后逐层还焦`, async ({ page, workspace: _workspace }) => {
      await page.setViewportSize({ width, height });
      await expectFloatingTopbar(page, width);
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
      const trigger = page.getByRole('button', { name: '项目菜单', exact: true });
      const menu = page.getByRole('menu', { name: '项目菜单', exact: true });
      const checkTarget = async (target: Locator) => {
        await target.scrollIntoViewIfNeeded();
        await expect(target).toBeInViewport({ ratio: 1 });
        const box = await target.evaluate(el => {
          const rect = el.getBoundingClientRect();
          const center = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          return { name: el.getAttribute('aria-label') || el.textContent, hit: el.contains(center),
            size: Math.min(rect.width, rect.height), overflow: document.body.scrollWidth - innerWidth };
        });
        expect.soft(box.size, box.name ?? '').toBeGreaterThanOrEqual(44);
        expect(box.hit).toBe(true);
        expect(box.overflow).toBeLessThanOrEqual(0);
      };

      await checkTarget(trigger);
      await trigger.tap();
      const items = menu.getByRole('menuitem');
      await expect(items).toHaveCount(7);
      if (height === 360) await expect(items.last()).not.toBeInViewport();
      for (const item of await items.all()) await checkTarget(item);
      const exportItem = menu.getByRole('menuitem', { name: '导出…', exact: true });
      await exportItem.tap();
      const exports = page.getByRole('menu', { name: '导出当前项目' }).getByRole('menuitem');
      await expect(exports).toHaveCount(4);
      for (const item of await exports.all()) await checkTarget(item);
      await page.keyboard.press('Escape');
      await expect(exportItem).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();

      for (const name of ['AI 整理记录', '公开查证记录', '外部 Agent 授权']) {
        await trigger.tap();
        const entry = menu.getByRole('menuitem', { name, exact: true });
        await entry.tap();
        const dialog = page.getByRole('dialog', { name, exact: true });
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(entry).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await expect(trigger).toBeFocused();
      }
    });
  }
});

test('760px 退出导出页后立即移焦 Logo，下一帧的 Enter 仍打开项目导航', async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 760, height: 900 });
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const menu = await openProjectMenu(page);
  const entry = menu.getByRole('menuitem', { name: '导出…', exact: true });
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 200);
  try {
    await entry.click();
    await expect(page.getByRole('menu', { name: '导出当前项目' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(entry).toBeFocused();
    await logo.focus();
    await page.clock.runFor(16);
    await expect(logo).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(logo).toHaveAttribute('aria-expanded', 'true');
    await expect(menu).toBeHidden();
  } finally { await page.clock.resume(); }
});

test('项目菜单的记录和授权对话框内点击、Esc 与关闭按钮逐层还焦', async ({ page, workspace }) => {
  const trigger = page.getByRole('button', { name: '项目菜单', exact: true });
  const before = await workspace.state();
  for (const name of ['AI 整理记录', '公开查证记录', '外部 Agent 授权']) {
    const menu = await openProjectMenu(page);
    const entry = menu.getByRole('menuitem', { name, exact: true });
    const dialog = page.getByRole('dialog', { name, exact: true });
    await expect(entry).toHaveAttribute('aria-haspopup', 'dialog');
    if (name === '外部 Agent 授权') {
      await openExternalAccess(page);
      const input = dialog.getByRole('textbox', { name: 'Agent 名称' });
      await input.fill('只编辑，不提交');
      await page.keyboard.press('Home');
      await expect(input).toBeFocused();
    } else {
      await entry.click();
      await dialog.getByRole('heading', { name, exact: true }).click();
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(entry).toBeFocused({ timeout: 3000 });
    await expect(entry).toHaveAttribute('tabindex', '0');
    await page.keyboard.press('Enter');
    await dialog.getByRole('button', { name: /^关闭/ }).first().click();
    await expect(entry).toBeFocused({ timeout: 3000 });
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  expect(await workspace.state()).toEqual(before);
});

test('批注等待附着时从顶栏打开项目菜单，保留附着选择并单独禁用外部授权', async ({ page, workspace }) => {
  await place(page, '批注目标', 310, 200);
  await page.getByRole('button', { name: '文字', exact: true }).click();
  await page.locator('.react-flow__pane').click({ position: { x: 650, y: 220 } });
  const text = page.getByRole('textbox', { name: '独立文字', exact: true });
  await text.pressSequentially('独立批注');
  // 退出编辑后才保存批注的实测尺寸，先等这次布局写入再比较开关菜单前后的完整状态。
  const { project, texts } = await workspace.state();
  const textId = texts![0]!.id;
  const layoutSaved = page.waitForResponse(response => {
    const request = response.request();
    if (request.method() !== 'POST' || !request.url().endsWith('/api/mapping/execute')) return false;
    const command = request.postDataJSON();
    return command.type === 'text.layout' && command.projectId === project.id && command.payload.id === textId;
  });
  await text.press('Escape');
  expect((await layoutSaved).status()).toBe(200);
  await expect(page.locator('.canvas-text-content')).toHaveAttribute('aria-disabled', 'false');
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  await page.getByRole('button', { name: '附着到卡片', exact: true }).click();
  const prompt = page.getByText('点击要附着的卡片', { exact: true });
  await expect(prompt).toBeVisible();
  const before = await workspace.state();
  const menu = await openProjectMenu(page);
  await expect(menu.getByRole('menuitem', { name: '外部 Agent 授权' })).toBeDisabled({ timeout: 2000 });
  await expect(menu.getByRole('menuitem', { name: 'AI 整理记录' })).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: '公开查证记录' })).toBeEnabled();
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitem', { name: '更换工作文件夹' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(prompt).toBeVisible();
  expect(await workspace.state()).toEqual(before);
  await page.getByRole('button', { name: '批注目标', exact: true }).click();
  await expect.poll(async () => (await workspace.state()).attachments?.[0]?.target?.itemId).toBe(before.cards[0]!.item.id);
});

test('撤销等待回执时两类记录不可用，外部授权仍按自身条件开放', async ({ page, workspace }) => {
  await place(page, '等待撤销的卡片');
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/mapping/execute', async route => {
    if (route.request().postDataJSON().type === 'history.undo') await held;
    await route.continue();
  });
  try {
    const undo = page.waitForRequest(request => request.url().endsWith('/api/mapping/execute') &&
      request.postDataJSON().type === 'history.undo');
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await undo;
    const menu = await openProjectMenu(page);
    for (const name of ['AI 整理记录', '公开查证记录']) {
      await expect(menu.getByRole('menuitem', { name })).toBeDisabled();
    }
    await expect(menu.getByRole('menuitem', { name: '外部 Agent 授权' })).toBeEnabled();
    await page.keyboard.press('Escape');
  } finally { release(); }
  await expect.poll(async () => (await workspace.state()).cards.length).toBe(0);
});

test('标题输入期间打开项目菜单不提前提交标题，外部授权保持禁用', async ({ page, workspace }) => {
  await page.getByRole('button', { name: '卡片', exact: true }).click();
  await page.locator('.react-flow__pane').click({ position: { x: 440, y: 180 } });
  const title = page.getByRole('textbox', { name: '卡片标题', exact: true });
  await expect(title).toBeFocused();
  const before = await workspace.state();
  await title.fill('尚未完成的输入');
  const menu = await openProjectMenu(page);
  await expect(menu.getByRole('menuitem', { name: '外部 Agent 授权' })).toBeDisabled({ timeout: 2000 });
  await expect(title).toBeFocused({ timeout: 2000 });
  await expect(title).toHaveValue('尚未完成的输入');
  expect(await workspace.state()).toEqual(before);
  await title.press('Enter');
  await expect.poll(async () => (await workspace.state()).cards[0]?.title).toBe('尚未完成的输入');
});

test('查看授权入口时不提前提交清空的独立文字', async ({ page, workspace }) => {
  await page.getByRole('button', { name: '文字', exact: true }).click();
  await page.locator('.react-flow__pane').click({ position: { x: 580, y: 250 } });
  const editor = page.getByRole('textbox', { name: '独立文字', exact: true });
  await editor.fill('留下这条批注');
  await editor.press('Escape');
  await expect.poll(async () => (await workspace.state()).texts?.[0]?.content.runs[0]?.text).toBe('留下这条批注');
  await page.locator('.canvas-text-content').dblclick();
  await editor.fill(' ');
  const menu = await openProjectMenu(page);
  await expect(menu.getByRole('menuitem', { name: '外部 Agent 授权', exact: true })).toBeDisabled({ timeout: 2000 });
  await expect(editor).toBeFocused({ timeout: 2000 });
  expect((await workspace.state()).texts).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(editor).toBeFocused();
  await editor.press('Escape');
  await expect.poll(async () => (await workspace.state()).texts).toEqual([]);
});

test('单卡片、单非卡片和多选的分享/复制禁用矩阵保持稳定', async ({ page, workspace }) => {
  const share = page.getByRole('button', { name: '分享选区给外部 Agent', exact: true });
  const copy = page.getByRole('button', { name: '复制对象引用', exact: true });
  await expect(share).toBeDisabled();
  await expect(copy).toBeDisabled();
  await place(page, '单卡片选区', 250, 200);
  await page.getByRole('button', { name: '单卡片选区', exact: true }).click();
  await expect(share).toBeEnabled();
  await expect(copy).toBeDisabled();
  await expect(copy).toHaveAttribute('title', '卡片引用请从卡片菜单复制');
  const projectId = (await workspace.state()).project.id;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'shape.create', expected: null,
    payload: { id: 'single-shape', content: { shapeType: 'rectangle', shortText: '单非卡片对象' },
      pose: { x: 570, y: 210, width: 150, height: 75 } } });
  await page.reload();
  await page.getByRole('img', { name: '单非卡片对象', exact: true }).click();
  await expect(share).toBeEnabled();
  await expect(copy).toBeEnabled();
  await page.getByRole('button', { name: '单卡片选区', exact: true }).click({ modifiers: ['Shift'] });
  await expect(share).toBeEnabled();
  await expect(copy).toBeDisabled();
  await expect(copy).toHaveAttribute('title', '复制对象引用仅用于单个非卡片对象');
});

for (const focus of ['选区分享', '选区分享对话框', '复制对象引用', '打开卡片引用', 'Codex 对话']) {
  test(`项目菜单移至相邻控件后真实撤权，原控件移除或禁用时回到项目按钮 · ${focus}`, async ({ page, workspace }) => {
    const sharing = focus.startsWith('选区分享');
    if (sharing) {
      await place(page, '待分享的卡片');
      await page.getByRole('button', { name: '待分享的卡片', exact: true }).click();
    } else if (focus === '复制对象引用') {
      await page.getByRole('button', { name: '形状', exact: true }).click();
      await page.getByRole('menuitem', { name: '矩形', exact: true }).click();
      await page.locator('.react-flow__pane').click({ position: { x: 375, y: 235 } });
      await page.getByRole('img', { name: '矩形', exact: true }).click();
    }
    const neighbor = page.getByRole('button', { name: sharing ? '分享选区给外部 Agent' : focus, exact: true });
    await expect(neighbor).toBeEnabled();
    const menu = await openProjectMenu(page);
    await page.keyboard.press(focus === 'Codex 对话' ? 'Tab' : 'Shift+Tab');
    await expect(menu).toBeHidden();
    await expect(neighbor).toBeFocused();
    const dialog = page.getByRole('dialog', { name: '分享选区给外部 Agent', exact: true });
    if (focus === '选区分享对话框') {
      await page.keyboard.press('Enter');
      const close = dialog.getByRole('button', { name: '关闭', exact: true });
      await expect(close).toBeEnabled();
      await close.focus();
      await expect(close).toBeFocused();
    }
    const refusal = page.waitForResponse(response => response.url().includes('/changes?') && response.status() === 401);
    workspace.revoke();
    expect(await (await refusal).json()).toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(page.getByText(/授权已失效，请从本机启动入口重新打开/)).toBeVisible();
    await expect(dialog).toHaveCount(0);
    if (sharing || focus === '复制对象引用') await expect(neighbor).toHaveCount(0);
    else await expect(neighbor).toHaveJSProperty('disabled', true);
    await expect(page.getByRole('button', { name: '项目菜单', exact: true })).toBeFocused({ timeout: 2000 });
  });
}

test('其他项目溢出保持原顺序与手动激活，当前项目缩窄后始终保留', async ({ page, workspace }) => {
  for (let index = 0; index < 6; index++) {
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: crypto.randomUUID(), type: 'project.create', expected: null,
      payload: { name: `顶部栏检验项目名称过长时的收纳效果-${index}`, workspaceDirectory: { mode: 'default' } } });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  const tabs = page.getByRole('tablist', { name: '研究项目' });
  const selected = tabs.getByRole('tab', { selected: true });
  const selectedId = await selected.getAttribute('data-project-id');
  const overflow = page.getByRole('button', { name: /^更多项目 \d+$/ });
  const brand = page.getByRole('button', { name: '项目导航', exact: true });
  // 1120 和 1280 均为桌面布局，仅页签可用宽度变化，不能依赖 compact 切换触发重算。
  await expect(overflow).toBeVisible();
  await expect(tabs.getByRole('tab')).toHaveCount(2);
  const cold = await geometry(page);
  await recordLayout(page, 'tabs-cold', cold);
  for (const [width, count] of [[1120, 1], [851, 1], [850, 1], [1280, 2]] as const) {
    await page.setViewportSize({ width, height: 900 });
    await expect(brand.getByText('见岔', { exact: true })).toBeVisible({ visible: width > 850, timeout: 3000 });
    await expect(tabs.getByRole('tab')).toHaveCount(count, { timeout: 3000 });
    await expect(overflow).toHaveAccessibleName(`更多项目 ${7 - count}`);
    await expect(selected).toHaveAttribute('data-project-id', selectedId!);
    const layout = await geometry(page);
    expect(layout.body).toEqual([width, width]);
    expect(layout.tabs.x).toBeGreaterThanOrEqual(layout.brand.right);
    expect(layout.leftRight).toBeLessThanOrEqual(layout.search.x);
    if (width === 850) expect(layout.brand.width).toBeLessThan(cold.brand.width);
    if (width === 1280) expect(layout.tabs).toEqual(cold.tabs);
    await selected.click({ trial: true });
    await overflow.click({ trial: true });
    await recordLayout(page, `tabs-${width}`, { layout, count });
  }
  await selected.focus();
  await page.keyboard.press('ArrowRight');
  const focused = tabs.getByRole('tab').nth(1);
  await expect(focused).toBeFocused();
  await expect(selected).toHaveAttribute('aria-selected', 'true');
  const focusedId = await focused.getAttribute('data-project-id');
  await page.keyboard.press('Enter');
  await expect(tabs.locator(`[data-project-id="${focusedId}"]`)).toHaveAttribute('aria-selected', 'true');
  for (const width of [900, 850, 481, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => {
      const activeBox = await selected.boundingBox();
      const overflowBox = await overflow.boundingBox();
      return !!activeBox && !!overflowBox && activeBox.x + activeBox.width <= overflowBox.x;
    }).toBe(true);
  }
  await expect(tabs.getByRole('tab')).toHaveCount(1);
  await expect(tabs.locator(`[data-project-id="${focusedId}"]`)).toBeVisible();
  expect(await selected.locator('.project-name').evaluate(name => name.getBoundingClientRect().width)).toBeGreaterThanOrEqual(42);
  await selected.click({ timeout: 3000 });
  const device = await page.context().newCDPSession(page);
  await device.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
  const [touchBrand, touchTab, touchOverflow] = await Promise.all([brand.boundingBox(), selected.boundingBox(), overflow.boundingBox()]);
  for (const target of [touchBrand, touchTab, touchOverflow]) expect(Math.min(target!.width, target!.height)).toBeGreaterThanOrEqual(44);
  expect(touchBrand!.x + touchBrand!.width).toBeLessThanOrEqual(touchTab!.x);
  expect(touchTab!.x + touchTab!.width).toBeLessThanOrEqual(touchOverflow!.x);
  expect(await selected.locator('.project-name').evaluate(name => name.getBoundingClientRect().width)).toBeGreaterThanOrEqual(42);
  await recordLayout(page, 'tabs-touch-320', { touchBrand, touchTab, touchOverflow,
    name: await selected.locator('.project-name').boundingBox() });
  await device.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: touchOverflow!.x + touchOverflow!.width / 2, y: touchOverflow!.y + touchOverflow!.height / 2 }],
  });
  await device.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByRole('dialog', { name: '项目导航' })).toBeVisible();
  expect(selectedId).toBeTruthy();
});

test.describe('同名项目的触屏页签', () => {
  test.use({ hasTouch: true });

  test('窄窗同时显示当前名称和完整短编号，品牌、页签和更多均可点按', async ({ page, workspace }) => {
    const id = '888888aa-4129-4d38-8000-123456781234';
    const name = '新能源设备行业的长期需求';
    // 先分别创建工作目录，再改成同名项目。
    for (const [index, projectId] of [id, 'a7777777-4129-4d38-8000-123456781234'].entries()) {
      await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'project.create', expected: null,
        payload: { name: '研究目录 ' + index, workspaceDirectory: { mode: 'default' } } });
      const { project } = await (await page.request.get(workspace.origin + '/api/mapping/projects/' + projectId)).json();
      await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'project.rename',
        expected: project.versionId, payload: { name } });
    }
    await page.reload();
    const brand = page.getByRole('button', { name: '项目导航', exact: true });
    await brand.tap();
    await page.locator(`#project-navigation [data-project-id="${id}"]`).tap();
    const tab = page.getByRole('tab', { selected: true });
    const more = page.getByRole('button', { name: /^更多项目 / });
    await expect(tab).toHaveAttribute('data-project-id', id);
    await expect(tab).toHaveAttribute('title', name + ' · ' + id);
    await expect(tab.locator('small')).toHaveText('888888');
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);

    for (const width of [851, 541, 540, 521, 520, 481, 390, 340, 320]) {
      await page.setViewportSize({ width, height: 600 });
      await expectFloatingTopbar(page, width);
      for (const control of [brand, tab, more]) await control.tap({ trial: true });
      const layout = await geometry(page);
      const active = (await tab.boundingBox())!;
      const overflow = (await more.boundingBox())!;
      const label = (await tab.locator('.project-name').boundingBox())!;
      const number = (await tab.locator('small').boundingBox())!;
      await recordLayout(page, `duplicate-${width}`, { layout, active, label, number, overflow });
      expect(layout.body).toEqual([width, width]);
      for (const target of [layout.brand, active, overflow]) expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
      expect(layout.brand.right).toBeLessThanOrEqual(active.x);
      expect(active.x + active.width).toBeLessThanOrEqual(overflow.x);
      expect(layout.leftRight).toBeLessThanOrEqual(layout.search.x);
      expect.soft(label.width, `${width}px 项目名称宽度`).toBeGreaterThanOrEqual(42);
      for (const part of [label, number]) {
        expect(part.x).toBeGreaterThanOrEqual(active.x);
        expect(part.x + part.width).toBeLessThanOrEqual(active.x + active.width);
        expect(part.y).toBeGreaterThanOrEqual(active.y);
        expect(part.y + part.height).toBeLessThanOrEqual(active.y + active.height);
      }
      expect(label.x + label.width <= number.x || label.y + label.height <= number.y).toBe(true);
      expect(await tab.locator('small').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }

    // 英文品牌和视图按钮更宽，单行顶栏刚展开时，页签右侧曾被 More 遮住。
    await page.setViewportSize({ width: 851, height: 768 });
    await brand.tap();
    const nav = page.locator('#project-navigation');
    await nav.getByRole('button', { name: '语言', exact: true }).tap();
    await nav.getByRole('button', { name: 'English' }).tap();
    await page.keyboard.press('Escape');
    if (await nav.isVisible()) await page.keyboard.press('Escape');
    const overflow = page.getByRole('button', { name: /^More projects / });
    await tab.focus();
    for (const width of [851, 852, 880, 900, 959, 960, 850, 851]) {
      await page.setViewportSize({ width, height: 768 });
      await expectFloatingTopbar(page, width);
      await expect(tab).toBeFocused();
      const active = (await tab.boundingBox())!;
      const next = (await overflow.boundingBox())!;
      expect(active.x + active.width, String(width)).toBeLessThanOrEqual(next.x);
      expect((await tab.locator('.project-name').boundingBox())!.width).toBeGreaterThanOrEqual(42);
      for (const control of [tab, overflow]) {
        const box = (await control.boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        for (const x of [3, box.width - 3]) await control.tap({ trial: true, position: { x, y: 22 } });
      }
    }
    await page.keyboard.press('Tab');
    await expect(overflow).toBeFocused();
    await overflow.tap({ position: { x: 3, y: 22 } });
    await expect(nav).toBeVisible();
  });
});

test('缩窄窗口时保留项目导航中的焦点，Enter 仍切换到原项目', async ({ page, workspace }) => {
  const current = (await workspace.state()).project.id;
  const projectId = crypto.randomUUID();
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'project.create', expected: null,
    payload: { name: '导航内聚焦的研究', workspaceDirectory: { mode: 'default' } } });
  await page.setViewportSize({ width: 760, height: 800 });
  await page.reload();
  await page.getByRole('button', { name: '项目导航', exact: true }).press('Enter');
  const row = page.getByRole('group', { name: '项目列表' }).getByRole('button', { name: /导航内聚焦的研究/ });
  // 重新加载时项目列表先出现，首个画布仍在打开期间不能切换。
  await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('data-project-id', current);
  await expect(row).toBeEnabled();
  await row.focus();
  await expect(page.getByRole('tab', { name: '导航内聚焦的研究' })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.locator('.workspace')).toHaveAttribute('data-compact-topbar', 'true');
  // Wait for the resize observer and any focus restoration it scheduled.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(row).toBeFocused({ timeout: 3000 });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('data-project-id', projectId);
});

test('320×360 项目和导出菜单随 Home、End 和方向键滚动', async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 320, height: 360 });
  const trigger = page.getByRole('button', { name: '项目菜单', exact: true });
  await trigger.press('Enter');
  const main = page.getByRole('menu', { name: '项目菜单', exact: true });
  const rename = main.getByRole('menuitem', { name: '重命名当前项目' });
  const directory = main.getByRole('menuitem', { name: '更换工作文件夹' });
  const external = main.getByRole('menuitem', { name: '外部 Agent 授权' });
  await expect(directory).toBeVisible();
  await expect(rename).toBeFocused();
  await page.keyboard.press('End');
  await expect(external).toBeFocused();
  await expect(external).toBeInViewport({ ratio: 1, timeout: 3000 });
  await page.keyboard.press('Home');
  await expect(rename).toBeFocused();
  await expect(rename).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowUp');
  await expect(external).toBeFocused();
  await expect(external).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowUp');
  await expect(directory).toBeFocused();
  await expect(directory).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowUp');
  await expect(main.getByRole('menuitem', { name: '导出…' })).toBeFocused();
  await page.keyboard.press('Enter');
  const exportMenu = page.getByRole('menu', { name: '导出当前项目' });
  await expect(exportMenu.getByRole('menuitem', { name: /下载可读摘要/ })).toBeFocused();
  await page.keyboard.press('End');
  const back = exportMenu.getByRole('menuitem', { name: '返回项目菜单' });
  await expect(back).toBeFocused();
  await expect(back).toBeInViewport({ ratio: 1, timeout: 3000 });
  await page.keyboard.press('Enter');
  await expect(main.getByRole('menuitem', { name: '导出…' })).toBeFocused();
});

test('目录读取异常 chip、独立 alert 与恢复共用同一请求状态', async ({ page, workspace }) => {
  const id = (await workspace.state()).project.id;
  let fail = true;
  await page.route(`**/api/mapping/projects/${id}/directory`, route => fail
    ? route.fulfill({ status: 503, json: { message: '顶栏目录合成读取失败' } }) : route.continue());
  await page.reload();
  const chip = page.getByRole('button', { name: '工作目录状态读取失败，查看详情', exact: true });
  await expect(chip).toBeVisible();
  const alert = page.locator('.project-directory-alert');
  await expect(alert).toHaveText('顶栏目录合成读取失败');
  expect((await alert.boundingBox())!.y).toBeGreaterThanOrEqual(64);
  await openProjectMenu(page);
  fail = false;
  await page.getByRole('menuitem', { name: '重新读取工作目录', exact: true }).click();
  await expect(chip).toHaveCount(0);
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: '更换工作文件夹', exact: true })).toBeVisible();
});

test('导出失败不覆盖保存状态，失败提示可重试', async ({ page, workspace: _workspace }) => {
  let fail = true;
  await page.route('**/api/mapping/projects/*/export.md?*', route => fail
    ? route.fulfill({ status: 503, json: { message: '导出与保存并存合成失败' } }) : route.continue());
  await openExportMenu(page);
  const action = page.getByRole('menuitem', { name: '下载可读摘要（Markdown）', exact: true });
  await action.click();
  await expect(page.locator('.export-operation-status')).toHaveText('导出与保存并存合成失败');
  await expect(page.locator('.save-state').getByRole('status').first()).toHaveText('已保存到本机');
  fail = false;
  const download = page.waitForEvent('download');
  await action.click();
  expect((await download).suggestedFilename()).toMatch(/\.md$/);
  await expect(page.locator('.export-operation-status')).toHaveText('可读摘要下载已开始');
});

test('compact 两行最低可用，480px 新建移入项目导航且 body 不横滚', async ({ page, workspace: _workspace }) => {
  for (const width of [850, 480]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.locator('.workspace')).toHaveAttribute('data-compact-topbar', 'true');
    const current = await geometry(page);
    await recordLayout(page, `compact-${width}`, current);
    const brand = page.getByRole('button', { name: '项目导航', exact: true });
    await expect(brand.getByText('见岔', { exact: true })).toBeHidden();
    await expect(brand.locator('svg')).toBeVisible({ timeout: 3000 });
    await brand.click({ trial: true });
    await page.locator('.project-search-trigger').click({ trial: true });
    await page.locator('.chat-entry').click({ trial: true });
    await expectFloatingTopbar(page, width);
    expect(current.search.width).toBe(width === 850 ? 212 : 38);
    expect(current.search.height).toBe(width === 850 ? 42 : 38);
    expect(current.search.x + current.search.width / 2).toBe(width / 2);
    expect(current.body).toEqual([width, width]);
    await expect(page.getByRole('button', { name: '项目菜单', exact: true })).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Codex 对话', exact: true })).toBeInViewport();
    await expect(page.getByRole('button', { name: '打开卡片引用', exact: true })).toBeInViewport();
    const create = page.getByRole('banner').getByRole('button', { name: '新建研究', exact: true });
    if (width === 480) {
      await expect(create).toBeHidden();
      await page.getByRole('button', { name: '项目导航', exact: true }).click();
      const sheet = page.getByRole('dialog', { name: '项目导航' });
      await expect(sheet.getByRole('button', { name: '新建研究' })).toBeVisible();
      await sheet.getByRole('button', { name: '关闭项目导航' }).click();
    } else await expect(create).toBeVisible();
  }
});

test('导入对话框关闭后焦点回项目菜单触发器', async ({ page, workspace: _workspace }) => {
  const chooser = page.waitForEvent('filechooser');
  await openImport(page);
  await (await chooser).setFiles({ name: 'bad.zip', mimeType: 'application/zip', buffer: Buffer.from('bad') });
  const dialog = page.getByRole('dialog', { name: '导入项目包', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByRole('button', { name: '项目菜单', exact: true })).toBeFocused();
});

for (const focus of ['切换到主工作区', '更多情境操作子项']) {
  test(`760px 从项目菜单 Tab 到情境操作后真实撤权，焦点回到项目按钮 · ${focus}`, async ({ page, workspace }) => {
    if (focus === '更多情境操作子项') {
      await place(page, '返回写字板的卡片');
      await page.getByRole('button', { name: '编辑正文', exact: true }).click();
      await page.getByRole('complementary', { name: '写字板', exact: true })
        .getByRole('button', { name: '返回画布', exact: true }).click();
    }
    await page.route(url => url.pathname === '/api/agent-chat/status', route =>
      route.fulfill({ json: { loggedIn: false, modelAvailable: false } }));
    await page.setViewportSize({ width: 760, height: 800 });
    const chat = page.getByRole('button', { name: 'Codex 对话', exact: true });
    await chat.click();
    const main = page.getByRole('button', { name: '切换到主工作区', exact: true });
    await expect(main).toBeVisible();
    const menu = await openProjectMenu(page);
    await page.keyboard.press('Tab');
    await expect(menu).toBeHidden();
    await expect(main).toBeFocused();
    const more = page.getByRole('button', { name: '更多情境操作', exact: true });
    const item = page.getByRole('menuitem', { name: '切换到聊天', exact: true });
    if (focus === '更多情境操作子项') {
      await page.keyboard.press('Enter');
      await expect(more).toBeVisible();
      await openProjectMenu(page);
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: '返回写字板', exact: true })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(more).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(item).toBeFocused();
    }
    const refusal = page.waitForResponse(response => response.url().includes('/changes?') && response.status() === 401);
    workspace.revoke();
    expect(await (await refusal).json()).toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(page.getByText(/授权已失效，请从本机启动入口重新打开/)).toBeVisible();
    await expect(main).toHaveCount(0);
    await expect(more).toHaveCount(0);
    await expect(item).toHaveCount(0);
    await expect(chat).toHaveJSProperty('disabled', true);
    const trigger = page.getByRole('button', { name: '项目菜单', exact: true });
    await expect(trigger).toBeEnabled();
    await expect(trigger).toBeFocused({ timeout: 2000 });
  });
}

test('900px 分屏保持单行，目录异常与情境操作可读且保留全名', async ({ page, workspace }) => {
  const id = (await workspace.state()).project.id;
  await page.route(`**/api/mapping/projects/${id}/directory`, route =>
    route.fulfill({ status: 503, json: { message: '无法读取测试项目的工作目录' } }));
  await page.reload();
  await place(page, '900px 分屏卡片');
  await page.getByRole('button', { name: '900px 分屏卡片', exact: true }).click();
  await page.getByRole('button', { name: '编辑正文', exact: true }).click();
  await page.getByRole('complementary', { name: '写字板', exact: true }).getByRole('button', { name: '与画布并排', exact: true }).click();
  await page.route(url => url.pathname === '/api/agent-chat/status', route =>
    route.fulfill({ json: { loggedIn: false, modelAvailable: false } }));
  await page.setViewportSize({ width: 900, height: 800 });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const shell = page.locator('.workspace');
  await expect(shell).not.toHaveAttribute('data-narrow-layout', 'true');
  await expect(shell).not.toHaveAttribute('data-compact-topbar', 'true');
  const measured = await page.evaluate(() => {
    const visible = (element: Element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
    const rect = (element: Element) => element.getBoundingClientRect();
    const left = [...document.querySelectorAll('.workspace-projects > :is(button, .project-tabs)')]
      .filter(visible).map(rect).reduce((right, box) => Math.max(right, box.right), 0);
    const right = [...document.querySelectorAll('.workspace-controls button')]
      .filter(visible).map(rect).reduce((leftEdge, box) => Math.min(leftEdge, box.left), innerWidth);
    const search = rect(document.querySelector('.project-search-trigger')!);
    const topbar = rect(document.querySelector('.topbar')!);
    return { left, right, searchLeft: search.left, searchRight: search.right, height: topbar.height,
      body: [document.body.scrollWidth, document.body.clientWidth] };
  });
  expect(measured.height).toBe(64);
  expect(measured.body).toEqual([900, 900]);
  expect(measured.left).toBeLessThanOrEqual(measured.searchLeft + 1);
  expect(measured.right).toBeGreaterThanOrEqual(measured.searchRight - 1);
  const directory = page.getByRole('button', { name: '工作目录状态读取失败，查看详情', exact: true });
  const switchPane = page.getByRole('button', { name: '切换到主工作区', exact: true });
  await expect(directory).toHaveAttribute('title', '工作目录状态读取失败，查看详情');
  await expect(page.getByRole('complementary', { name: '写字板' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Codex 对话' })).toBeVisible();
  await expect(directory).toHaveText('目录读取失败');

  expect(await directory.locator('span:visible').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(
    await directory.locator('span:visible').evaluate(element => element.clientWidth));
  await directory.click();
  await expect(page.getByRole('menu', { name: '项目菜单', exact: true })).toContainText('无法读取测试项目的工作目录');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 799, height: 800 });
  await page.getByRole('button', { name: '切换到聊天', exact: true }).click();
  await expect(switchPane).toHaveAttribute('title', '切换到主工作区');
  await switchPane.click();
  await expect(page.getByRole('button', { name: '切换到聊天', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 850, height: 800 });
  await expect(shell).toHaveAttribute('data-compact-topbar', 'true');
  expect((await geometry(page)).topbar.height).toBe(104);
});

test('搜索记录错误在桌面和 compact 都是顶栏下方独立可重试 overlay', async ({ page, workspace: _workspace }) => {
  await place(page, '搜索记录 overlay');
  for (const [width, height, topbarHeight] of [[1440, 900, 64], [850, 800, 104]] as const) {
    await page.setViewportSize({ width, height });
    let fails = true;
    await page.route('**/api/mapping/execute', route => route.request().postDataJSON().type === 'search.record'
      ? (fails ? route.abort('failed') : route.continue()) : route.continue());
    await page.getByRole('button', { name: '搜索当前项目卡片', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '搜索当前项目卡片', exact: true });
    await dialog.getByRole('searchbox', { name: '关键词', exact: true }).fill('overlay');
    await dialog.getByRole('button', { name: '关闭搜索', exact: true }).click();
    const retry = page.getByRole('button', { name: '重试保存搜索记录', exact: true });
    await expect(retry).toBeVisible();
    const boxes = await page.evaluate(() => {
      const box = (selector: string) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, height: rect.height };
      };
      return { topbar: box('.topbar'), search: box('.project-search-trigger'), error: box('.search-record-error') };
    });
    expect(boxes.topbar.height).toBe(topbarHeight);
    expect(boxes.error.top).toBeGreaterThanOrEqual(boxes.topbar.bottom);
    expect(boxes.error.top).toBeGreaterThan(boxes.search.bottom);
    fails = false;
    await retry.click();
    await expect(retry).toBeHidden();
    await page.unroute('**/api/mapping/execute');
  }
});

test('情境槽位按优先级显示，更多菜单动作不把焦点留在隐藏项', async ({ page, workspace }) => {
  await place(page, '情境来源', 80, 100);
  await place(page, '情境目标', 450, 110);
  const { project: { id: projectId }, cards } = await workspace.state();
  await page.route(`**/api/mapping/projects/${projectId}/directory`, route =>
    route.fulfill({ status: 503, json: { message: '情境测试目录暂不可读' } }));
  const source = cards.find(card => card.title === '情境来源')!;
  const row = { id: 'context-focus', projectId, threadId: null, model: null };
  await page.route('**/api/agent-chat/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: { loggedIn: true, modelAvailable: true } });
    if (path.endsWith('/conversations')) return route.fulfill({ json: { workspaceDirectory: '/synthetic', conversations: [row] } });
    if (path.endsWith('/' + row.id)) return route.fulfill({ json: { ...row, busy: false, messages: [
      { id: 'reply', role: 'assistant', text: '情境回答', sources: [{
        cardId: source.id, title: source.title, reference: `forkwise:card/${projectId}/${source.id}`, version: source.versionId, part: 'title',
      }] },
    ] } });
    return route.continue();
  });
  await page.getByRole('button', { name: '情境目标', exact: true }).click();
  await page.locator('.react-flow__node.selected').getByRole('button', { name: '编辑正文', exact: true }).click();
  const board = page.getByRole('complementary', { name: '写字板', exact: true });
  await board.getByRole('button', { name: '与画布并排', exact: true }).click();
  await page.setViewportSize({ width: 799, height: 800 });
  const chat = page.getByRole('complementary', { name: 'Codex 对话', exact: true });
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
  const locate = chat.getByRole('button', { name: '定位情境来源', exact: true });
  await locate.click();
  await expect(chat).toBeHidden();
  await page.getByRole('button', { name: '情境目标', exact: true }).click();
  await page.locator('.react-flow__node.selected').getByRole('button', { name: '编辑正文', exact: true }).click();
  await expect(board).toBeVisible();
  await board.getByRole('button', { name: '返回画布', exact: true }).click();
  await expect(board).toBeHidden();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('button', { name: '工作目录状态读取失败，查看详情', exact: true })).toBeVisible();
  for (const width of [851, 960, 1280, 1366, 1600, 1680, 1919, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.getByRole('button', { name: '更多情境操作', exact: true })).toBeVisible();
    await expect.poll(async () => {
      const boxes = await geometry(page);
      return boxes.rightLeft - boxes.search.right;
    }, { message: `${width}px 下搜索与动作按钮应保持间隔`, timeout: 5000 }).toBeGreaterThanOrEqual(0);
  }
  await page.setViewportSize({ width: 760, height: 800 });
  await expect(page.locator('.workspace')).toHaveAttribute('data-narrow-layout', 'true');

  const primary = page.locator('.topbar-context-primary');
  const more = page.getByRole('button', { name: '更多情境操作', exact: true });
  await expect(primary).toHaveText('返回回答');
  await more.click();
  const menu = page.getByRole('menu', { name: '更多情境操作', exact: true });
  const boardAction = menu.getByRole('menuitem', { name: '返回写字板', exact: true });
  const chatAction = menu.getByRole('menuitem', { name: '切换到聊天', exact: true });
  await expect(boardAction).toBeFocused();
  await expect(chatAction).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await expect(menu).toBeHidden();
  await expect(primary).toBeFocused({ timeout: 3000 });
  await more.click();
  await boardAction.click();
  await expect(menu).toBeHidden();
  await expect(board).toBeVisible();
  await expect(more).toBeFocused();

  await board.getByRole('button', { name: '返回画布', exact: true }).click();
  await more.click();
  await page.getByRole('menuitem', { name: '切换到聊天', exact: true }).click();
  await expect(chat).toBeVisible();
  await expect(page.getByRole('menu', { name: '更多情境操作', exact: true })).toBeHidden();
  await expect(more).toHaveCount(0);
  await expect(page.getByRole('button', { name: '切换到主工作区', exact: true })).toBeFocused();

  await page.getByRole('button', { name: '切换到主工作区', exact: true }).click();
  await expect(chat).toBeHidden();
  await expect(primary).toHaveText('返回回答');
  await more.click();
  await expect(menu).toBeVisible();
  await primary.click();
  await expect(chat).toBeVisible();
  await expect(locate).toBeFocused();
  await expect(more).toHaveCount(0);
  await page.getByRole('button', { name: '切换到主工作区', exact: true }).click();
  await expect(chat).toBeHidden();
  await expect(more).toHaveAttribute('aria-expanded', 'false', { timeout: 3000 });
  await expect(menu).toBeHidden();
});

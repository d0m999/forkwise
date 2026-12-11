import { expect, place, test } from './writing-board-fixture';
import { openExportMenu, openImport, openProjectMenu } from './topbar-fixture';

async function geometry(page: import('@playwright/test').Page) {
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
      topbar: box('.topbar'), search: box('.project-search-trigger'), codex: box('.chat-entry'),
      body: [document.body.scrollWidth, document.body.clientWidth], viewport: innerWidth, leftRight, rightLeft,
    };
  });
}

test('1280/1440/1920 顶栏单行、搜索居中，聊天开关不改变搜索与 Codex 坐标', async ({ page, workspace: _workspace }) => {
  await page.locator('.project-search-trigger').waitFor();
  await page.locator('.chat-entry').waitFor();
  for (const [width, searchWidth, gutter] of [[1280, 280, 16], [1440, 360, 24], [1920, 400, 32]] as const) {
    await page.setViewportSize({ width, height: 900 });
    const before = await geometry(page);
    expect(before.topbar.height).toBe(64);
    expect(before.search.width).toBe(searchWidth);
    expect(Math.abs(before.search.x + before.search.width / 2 - width / 2)).toBeLessThanOrEqual(1);
    expect(before.leftRight).toBeLessThanOrEqual(before.search.x + 1);
    expect(before.rightLeft).toBeGreaterThanOrEqual(before.search.x + before.search.width - 1);
    expect(before.body).toEqual([width, width]);
    expect(Math.abs(width - before.codex.right - gutter)).toBeLessThanOrEqual(1);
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

test('项目菜单 roving tabindex、导出两级 Escape 与 Tab 相邻焦点', async ({ page, workspace: _workspace }) => {
  const trigger = page.getByRole('button', { name: '项目菜单', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: '项目菜单', exact: true });
  const rename = menu.getByRole('menuitem', { name: '重命名当前项目', exact: true });
  const importItem = menu.getByRole('menuitem', { name: '导入项目包', exact: true });
  const exportItem = menu.getByRole('menuitem', { name: '导出…', exact: true });
  await expect(rename).toBeFocused();
  await expect(rename).toHaveAttribute('tabindex', '0');
  await expect(importItem).toHaveAttribute('tabindex', '-1');
  await page.keyboard.press('ArrowDown');
  await expect(importItem).toBeFocused();
  await page.keyboard.press('ArrowDown');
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
  await expect(page.getByRole('button', { name: /^更多项目 \d+$/ })).toBeVisible();
  await selected.focus();
  await page.keyboard.press('ArrowRight');
  const focused = tabs.getByRole('tab').nth(1);
  await expect(focused).toBeFocused();
  await expect(selected).toHaveAttribute('aria-selected', 'true');
  const focusedId = await focused.getAttribute('data-project-id');
  await page.keyboard.press('Enter');
  await expect(tabs.locator(`[data-project-id="${focusedId}"]`)).toHaveAttribute('aria-selected', 'true');
  const overflow = page.getByRole('button', { name: /^更多项目 \d+$/ });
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
  const [touchTab, touchOverflow] = await Promise.all([selected.boundingBox(), overflow.boundingBox()]);
  expect(touchTab!.width).toBeGreaterThanOrEqual(44);
  expect(touchTab!.x + touchTab!.width).toBeLessThanOrEqual(touchOverflow!.x);
  expect(await selected.locator('.project-name').evaluate(name => name.getBoundingClientRect().width)).toBeGreaterThanOrEqual(42);
  await device.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: touchOverflow!.x + touchOverflow!.width / 2, y: touchOverflow!.y + touchOverflow!.height / 2 }],
  });
  await device.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByRole('complementary', { name: '项目导航' })).toBeVisible();
  expect(selectedId).toBeTruthy();
});

test('缩窄窗口时保留项目导航中的焦点，Enter 仍切换到原项目', async ({ page, workspace }) => {
  const projectId = crypto.randomUUID();
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'project.create', expected: null,
    payload: { name: '导航内聚焦的研究', workspaceDirectory: { mode: 'default' } } });
  await page.setViewportSize({ width: 760, height: 800 });
  await page.reload();
  await page.getByRole('button', { name: '项目导航', exact: true }).press('Enter');
  const row = page.getByRole('complementary', { name: '项目导航' }).getByRole('button', { name: /导航内聚焦的研究/ });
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
  await expect(directory).toBeVisible();
  await expect(rename).toBeFocused();
  await page.keyboard.press('End');
  await expect(directory).toBeFocused();
  await expect(directory).toBeInViewport({ ratio: 1, timeout: 3000 });
  await page.keyboard.press('Home');
  await expect(rename).toBeFocused();
  await expect(rename).toBeInViewport({ ratio: 1 });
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
    expect(current.topbar.height).toBe(104);
    expect(current.body).toEqual([width, width]);
    await expect(page.getByRole('button', { name: '项目菜单', exact: true })).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Codex 对话', exact: true })).toBeInViewport();
    await expect(page.getByRole('button', { name: '打开卡片引用', exact: true })).toBeInViewport();
    const create = page.getByRole('button', { name: '新建研究', exact: true }).first();
    if (width === 480) {
      await expect(create).toBeHidden();
      await page.getByRole('button', { name: '项目导航', exact: true }).click();
      await expect(page.locator('.project-nav-create')).toBeVisible();
      await page.getByRole('button', { name: '项目导航', exact: true }).click();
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
  await expect(shell).toHaveAttribute('data-narrow-layout', 'true');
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
  await expect(switchPane).toHaveAttribute('title', '切换到主工作区');
  await expect(directory).toHaveText('目录读取失败');
  await expect(switchPane.locator('span:visible')).toHaveText('主工作区');
  expect(await directory.locator('span:visible').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(
    await directory.locator('span:visible').evaluate(element => element.clientWidth));
  await directory.click();
  await expect(page.getByRole('menu', { name: '项目菜单', exact: true })).toContainText('无法读取测试项目的工作目录');
  await page.keyboard.press('Escape');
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
  await page.setViewportSize({ width: 900, height: 800 });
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

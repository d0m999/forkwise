import type { Locator, Page, Request } from '@playwright/test';
import { EXPORT_CLAIM_PATH, EXPORT_RENDERER_PATH } from '../../backend/src/mapping/external-export-contracts';
import { createTestProject } from "./project-fixture";
import { test, expect, place } from './writing-board-fixture';
import { croppedCanvasImage } from './canvas-image-reading-fixture';
import { expectFloatingTopbar, openExportMenu, openExternalAccess, openImport, openProjectMenu, openRename } from './topbar-fixture';

test('从顶栏创建、改名和切换研究，项目导航和搜索跟随活动项目', async ({ page, workspace }) => {
  const selected = page.getByRole('tab', { selected: true });
  const firstId = (await selected.getAttribute('data-project-id'))!;
  const rename = page.getByRole('button', { name: '项目菜单', exact: true });
  const name = page.getByRole('textbox', { name: '项目名称', exact: true });
  const saveName = page.getByRole('button', { name: '保存名称', exact: true });

  await openRename(page);
  await name.fill('芯片供给研究');
  await saveName.click();
  await expect(selected).toHaveText(/芯片供给研究/);
  await place(page, '设备产能与资本开支', 400, 245);
  await createTestProject(page, '未命名研究-新项目');
  await expect(selected).toHaveText(/未命名研究/);
  await openRename(page);
  await name.fill('消费需求研究');
  await saveName.click();
  await expect(selected).toHaveText(/消费需求研究/);
  await place(page, '细分市场跟踪', 400, 245);
  const secondId = (await selected.getAttribute('data-project-id'))!;
  expect(secondId).not.toBe(firstId);
  for (const [id, title] of [[firstId, '设备产能与资本开支'], [secondId, '细分市场跟踪']]) {
    const response = await page.request.get(workspace.origin + '/api/mapping/projects/' + id);
    expect(response.ok()).toBe(true);
    expect((await response.json()).cards.map((card: { title: string }) => card.title)).toEqual([title]);
  }

  const toggle = page.getByRole('button', { name: '项目导航', exact: true });
  const navigation = page.locator('.project-nav');
  const firstCard = page.getByRole('button', { name: '设备产能与资本开支', exact: true });
  const secondCard = page.getByRole('button', { name: '细分市场跟踪', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await navigation.getByRole('button', { name: /芯片供给研究/ }).click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`project=${firstId}`));
  await expect(selected).toHaveAttribute('data-project-id', firstId);
  await expect(firstCard).toBeVisible();
  await expect(secondCard).toHaveCount(0);

  await toggle.click();
  const pin = navigation.getByRole('button', { name: '保持展开', exact: true });
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: /消费需求研究/ }).click();
  await expect(selected).toHaveAttribute('data-project-id', secondId);
  await expect(page.getByRole('main')).toHaveAccessibleName('消费需求研究画布');
  await expect(navigation.getByRole('button', { name: /消费需求研究/ })).toHaveAttribute('aria-current', 'true');
  await expect(navigation.getByText(/AI 整理记录|公开查证记录|外部 Agent 授权/)).toHaveCount(0);
  const menu = await openProjectMenu(page);
  await expect(menu.getByRole('menuitem', { name: 'AI 整理记录', exact: true })).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(secondCard).toBeVisible();
  await expect(firstCard).toHaveCount(0);

  await page.getByRole('button', { name: '搜索当前项目卡片', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '搜索当前项目卡片' })).toBeVisible();
  await page.keyboard.press('Escape');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(navigation).toHaveCount(0);
});

test('项目导航键盘在项目间循环，Tab 离开尊重保持展开且不抢回焦点', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  await createTestProject(page, '键盘浏览的第二项');
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const nav = page.getByRole('complementary', { name: '项目导航' });
  const list = nav.getByRole('group', { name: '项目列表' });
  const rows = list.getByRole('button');
  const current = list.getByRole('button', { name: /键盘浏览的第二项/ });
  const pin = nav.getByRole('button', { name: '保持展开' });
  const create = nav.getByRole('button', { name: '新建研究' });
  const backup = nav.getByRole('button', { name: '备份与恢复' });
  await logo.press('Enter');
  await expect(current).toBeFocused();
  for (const [key, row] of [['End', rows.last()], ['ArrowDown', rows.first()],
    ['ArrowUp', rows.last()], ['Home', rows.first()]] as const) {
    await page.keyboard.press(key);
    await expect(row).toBeFocused();
    await expect(row).toHaveAttribute('tabindex', '0');
    await expect(list.locator('button[tabindex="-1"]')).toHaveCount(1);
    await expect(current).toHaveAttribute('aria-current', 'true');
  }
  await page.keyboard.press('Shift+Tab');
  await expect(pin).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(rows.first()).toBeFocused();
  for (const item of [create, nav.getByRole('button', { name: '设置', exact: true }), nav.getByRole('button', { name: '偏好设置' }), nav.getByRole('button', { name: '语言' }), nav.getByRole('button', { name: '专注模式' }), nav.getByRole('button', { name: '画布引导' }), backup]) {
    await page.keyboard.press('Tab');
    await expect(item).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(nav).toBeHidden();
  await expect(logo).not.toBeFocused();
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);

  await logo.press('Space');
  await expect(current).toBeFocused();
  await pin.click();
  await page.keyboard.press('Shift+Tab');
  await expect(nav).toBeVisible();
  await expect(nav.locator(':focus')).toHaveCount(0);
  await pin.press('Tab');
  await expect(current).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await expect(page).toHaveURL(new RegExp('project=' + project.id));
  await expect(list.getByRole('button', { name: /未命名研究/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(nav).toBeHidden();
  await expect(logo).toBeFocused();
});

test('保持展开时常用样式仍能点击和键盘收起，关闭导航恢复布局', async ({ page, workspace: _workspace }) => {
  const nav = page.locator('#project-navigation');
  const logo = page.locator('.workspace-brand');
  const summary = page.locator('.connector-style-summary');
  const quick = page.locator('.canvas-quick-tools');
  await page.setViewportSize({ width: 521, height: 768 });
  await expect(summary).toBeVisible();
  const initial = await summary.boundingBox();
  await logo.click();
  const pin = nav.getByRole('button', { name: '保持展开' });
  await pin.click();
  for (const [width, height] of [[521, 768], [522, 361], [521, 360], [521, 220]] as const) {
    await page.setViewportSize({ width, height });
    await expect(pin).toHaveAttribute('aria-pressed', 'true');
    await summary.click();
    await expect(summary).toHaveAttribute('aria-expanded', 'true');
    await expect(summary).toBeFocused();
    await page.keyboard.press('Space');
    await expect(summary).toHaveAttribute('aria-expanded', 'false');
    await expect(summary).toBeFocused();
    await quick.getByRole('button').last().click({ trial: true });
    await pin.click({ trial: true });
  }
  await page.setViewportSize({ width: 521, height: 768 });
  await pin.press('Escape');
  await expect(logo).toBeFocused();
  await expect(nav).toBeHidden();
  expect(await summary.boundingBox()).toEqual(initial);
});

test('项目导航跨断点保留非当前行，手机隔离画布和焦点，选完关闭并保留桌面偏好', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  await createTestProject(page, '原研究');
  await place(page, '手机导航下的原卡片');
  const original = await workspace.state();
  const writes: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/mapping/execute')) writes.push(request.postDataJSON().type);
  });
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const pin = page.getByRole('button', { name: '保持展开' });
  const sheet = page.getByRole('dialog', { name: '项目导航', exact: true });
  const close = sheet.getByRole('button', { name: '关闭项目导航' });
  const list = page.getByRole('group', { name: '项目列表' });
  const target = list.getByRole('button', { name: /未命名研究/ });
  await page.setViewportSize({ width: 760, height: 700 });
  await logo.click();
  await pin.click();
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowDown');
  await expect(target).toBeFocused();
  const handle = await target.elementHandle();
  for (const width of [390, 760]) {
    await page.setViewportSize({ width, height: 700 });
    if (width === 390) {
      await expect(sheet).toHaveAttribute('aria-modal', 'true', { timeout: 3000 });
      await expect(pin).toHaveCount(0);
      expect(await sheet.boundingBox()).toEqual({ x: 0, y: 0, width, height: 700 });
      await page.locator('#project-canvas').evaluate(canvas => canvas.focus());
      await expect(target).toBeFocused();
      for (const key of ['Meta+z', 'Control+z', 'Control+y']) await page.keyboard.press(key);
      await expect(target).toBeFocused();
      expect((await workspace.state()).cards).toEqual(original.cards);
      expect(writes).toEqual([]);
      await page.keyboard.press('Shift+Tab');
      await expect(close).toBeFocused();
      await page.keyboard.press('Shift+Tab');
      await expect(sheet.getByRole('button', { name: '备份与恢复' })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(close).toBeFocused();
      await page.keyboard.press('Tab');
    } else await expect(pin).toHaveAttribute('aria-pressed', 'true');
    await expect(target).toBeFocused();
    expect(await handle!.evaluate(row => row.isConnected && row === document.activeElement)).toBe(true);
  }
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp('project=' + project.id));
  await expect(target).toHaveAttribute('aria-current', 'true');
  await page.setViewportSize({ width: 390, height: 700 });
  await expect(close).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp('project=' + original.project.id));
  await expect(sheet).toBeHidden();
  await expect(logo).toBeFocused();
  await logo.click();
  await sheet.getByRole('button', { name: /原研究/ }).click();
  await expect(logo).toBeFocused();
  await page.setViewportSize({ width: 760, height: 700 });
  await logo.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
});

for (const layer of ['项目菜单', '导出当前项目', 'AI 整理记录', '公开查证记录', '外部 Agent 授权', '搜索当前项目卡片']) {
  test(`保持展开时缩到手机，${layer}不抢导航的 Esc 和焦点`, async ({ page, workspace: _workspace }) => {
    await page.setViewportSize({ width: 760, height: 700 });
    const logo = page.getByRole('button', { name: '项目导航', exact: true });
    const pin = page.getByRole('button', { name: '保持展开' });
    const nav = page.locator('#project-navigation');
    await logo.click();
    await pin.click();
    const menu = layer === '搜索当前项目卡片' ? undefined
      : layer === '导出当前项目' ? await openExportMenu(page) : await openProjectMenu(page);
    const dialog = page.getByRole('dialog', { name: layer, exact: true });
    const hasDialog = layer !== '项目菜单' && layer !== '导出当前项目';
    if (hasDialog) {
      if (menu) await menu.getByRole('menuitem', { name: layer, exact: true }).click();
      else await page.getByRole('button', { name: layer, exact: true }).click();
      await expect(dialog).toBeVisible();
    }
    await page.setViewportSize({ width: 390, height: 700 });
    await expect(nav).toHaveAttribute('aria-modal', 'true');
    if (hasDialog) {
      expect(await dialog.evaluate(node => node.matches(':modal') && node.contains(document.activeElement))).toBe(true);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    }
    await expect(nav.getByRole('button', { name: /未命名研究/ })).toBeFocused({ timeout: 2000 });
    await page.keyboard.press('Escape');
    await expect(nav).toBeHidden({ timeout: 2000 });
    await expect(logo).toBeFocused();
    if (menu) await expect(menu).toBeHidden();
    await page.setViewportSize({ width: 760, height: 700 });
    await logo.click();
    await expect(pin).toHaveAttribute('aria-pressed', 'true');
  });
}

test('保持展开时缩到手机再返宽，原生整理记录全程保留并还焦原菜单项', async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 760, height: 700 });
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  const pin = page.getByRole('button', { name: '保持展开' });
  await pin.click();
  const menu = await openProjectMenu(page);
  const entry = menu.getByRole('menuitem', { name: 'AI 整理记录', exact: true });
  await entry.click();
  const dialog = page.getByRole('dialog', { name: 'AI 整理记录', exact: true });
  await expect(dialog).toBeVisible();
  const original = await dialog.elementHandle();
  for (const width of [390, 760]) {
    await page.setViewportSize({ width, height: 700 });
    await expect(page.locator('#project-navigation')).toHaveAttribute('role', width === 390 ? 'dialog' : 'complementary');
    expect(await original!.evaluate(node => node.matches(':modal') && node.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(entry).toBeFocused({ timeout: 2000 });
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
});

test('手机导航隔离画布外的删除笔迹工具，关闭后恢复原选区', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: project.id, type: 'stroke.create', expected: null,
    payload: { id: 'stroke', content: { penKind: 'pen', color: '#403b36', width: 1, opacity: 1,
      path: [{ x: 1, y: 1 }, { x: 181, y: 1 }] }, pose: { x: 90, y: 210, width: 182, height: 2 } } });
  await page.setViewportSize({ width: 390, height: 700 });
  await page.reload();
  const select = page.getByRole('button', { name: '选择普通笔笔迹' });
  await select.press('Space');
  const remove = page.getByRole('button', { name: '删除笔迹' });
  await expect(remove).toBeVisible();
  const button = await remove.elementHandle();
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: '项目导航' });
  await expect(sheet).toBeVisible();
  await button!.focus();
  await expect(sheet.getByRole('button', { name: /未命名研究/ })).toBeFocused({ timeout: 1500 });
  await page.keyboard.press('Escape');
  await expect(select).toHaveAttribute('aria-pressed', 'true');
  await remove.focus();
  await expect(remove).toBeFocused();
});

test.describe('项目导航触屏', () => {
  test.use({ hasTouch: true });
  for (const english of [false, true]) test('各断点按钮至少 44px，覆盖浮层点背景关闭，手机全屏有明确出口' + (english ? ' · English' : ''), async ({ page, workspace: _workspace }, info) => {
    if (english) {
      await page.getByRole('button', { name: '项目导航', exact: true }).tap();
      await page.getByRole('button', { name: '语言', exact: true }).tap();
      await page.getByRole('button', { name: 'English', exact: true }).tap();
      await page.getByRole('button', { name: 'Project navigation', exact: true }).tap();
    }
    const navigation = english ? 'Project navigation' : '项目导航';
    const logo = page.getByRole('button', { name: navigation, exact: true });
    const topCreate = page.getByRole('banner').getByRole('button', { name: english ? 'New project' : '新建研究' });
    const canvas = page.locator('#project-canvas');
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    for (const [width, height] of [[851, 700], [850, 700], [521, 700], [520, 700], [481, 700], [480, 700],
      [320, 360], [850, 320], [521, 240]] as const) {
      await page.setViewportSize({ width, height });
      const nav = page.getByRole(width > 520 ? 'complementary' : 'dialog', { name: navigation });
      await expectFloatingTopbar(page, width);
      await expect(topCreate).toBeVisible({ visible: width > 480 });
      if (width === 320) {
        const actions = page.locator('.workspace-actions');
        const codex = page.locator('.chat-entry');
        const box = (await actions.boundingBox())!;
        expect(box.x + box.width).toBeLessThanOrEqual((await codex.boundingBox())!.x);
        await actions.locator('.topbar-copy-reference').scrollIntoViewIfNeeded();
        await codex.tap({ position: { x: 3, y: 22 }, trial: true });
      }
      const before = await canvas.boundingBox();
      const button = (await logo.boundingBox())!;
      expect(Math.min(button.height, button.width)).toBeGreaterThanOrEqual(44);
      await logo.tap();
      await expect(nav).toBeVisible({ timeout: 3000 });
      await expect(nav.getByRole('button', { name: english ? 'Canvas guide' : '画布引导' })).toBeVisible();
      expect(await canvas.boundingBox()).toEqual(before);
      const controls = nav.getByRole('button');
      await expect(controls).toHaveCount(9);
      expect(await nav.evaluate(node => node.scrollHeight <= node.clientHeight)).toBe(true);
      for (const control of await controls.all()) {
        const box = (await control.boundingBox())!;
        expect(Math.min(box.height, box.width)).toBeGreaterThanOrEqual(44);
        await expect(control).toBeInViewport({ ratio: 1, timeout: 3000 });
        await control.tap({ trial: true, timeout: 3000 });
      }
      await page.screenshot({ path: info.outputPath(`touch-${width}x${height}.png`) });
      if (width <= 520) {
        expect(await nav.boundingBox()).toEqual({ x: 0, y: 0, width, height });
        await nav.getByRole('button', { name: english ? 'Close project navigation' : '关闭项目导航' }).tap();
      } else if (width <= 850) {
        await page.touchscreen.tap(width - 10, Math.min(320, height / 2));
      } else await logo.tap();
      await expect(nav).toBeHidden({ timeout: 3000 });
      expect(await canvas.boundingBox()).toEqual(before);
    }
  });
});

async function checkComposition(page: Page, target: Locator) {
  await target.focus();
  await target.dispatchEvent('compositionstart', { data: '中' });
  for (const key of ['Enter', 'Escape']) {
    await page.keyboard.press(key);
    await expect(target).toBeFocused({ timeout: 2000 });
  }
  await target.dispatchEvent('compositionend', { data: '中文' });
  for (const key of ['Enter', 'Escape']) {
    // 合成按键没有原生默认动作，显式核对它不会触发按钮或表单。
    expect(await target.evaluate((element, key) => {
      const event = new KeyboardEvent('keydown', { key, keyCode: 229, bubbles: true, cancelable: true });
      return !element.dispatchEvent(event);
    }, key)).toBe(true);
  }
}

test('项目导航与子对话框在中文组词和 229 期间不误切换、提交或退出', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  await createTestProject(page, '组词阶段');
  const url = page.url();
  const commands: string[] = [];
  await page.route('**/api/mapping/execute', async route => {
    commands.push(route.request().postDataJSON().type);
    await route.abort();
  });
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  await logo.click();
  const row = page.getByRole('group', { name: '项目列表' }).getByRole('button', { name: /未命名研究/ });
  await checkComposition(page, row);
  expect(page.url()).toBe(url);
  await page.setViewportSize({ width: 390, height: 700 });
  const sheet = page.getByRole('dialog', { name: '项目导航', exact: true });
  for (const [action, name] of [['新建研究', '创建项目'], ['设置', '设置'], ['偏好设置', '偏好设置'], ['画布引导', '画布引导'], ['备份与恢复', '设置']] as const) {
    const trigger = sheet.getByRole('button', { name: action, exact: true });
    await trigger.press('Enter');
    const dialog = page.getByRole('dialog', { name, exact: true });
    const control = name === '创建项目' ? dialog.getByRole('textbox', { name: '项目名称' }) : dialog.getByRole('button', { name: /^关闭/ });
    await expect(control).toBeFocused();
    expect(await dialog.evaluate(node => node.matches(':modal'))).toBe(true);
    await checkComposition(page, control);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(sheet).toHaveAttribute('aria-modal', 'true');
  }
  expect(commands).toEqual([]);
  await row.press('Enter');
  await expect(logo).toBeFocused();
  await expect(page).toHaveURL(new RegExp('project=' + project.id));
});

for (const [width, action] of [[390, '画布引导'], [760, '备份与恢复']] as const) {
  test(`${width}px 新建还焦后立即转到${action}，延迟的 close 不抢走下一次 Enter`, async ({ page, workspace: _workspace }) => {
    await page.setViewportSize({ width, height: 740 });
    await page.getByRole('button', { name: '项目导航', exact: true }).click();
    const nav = page.locator('#project-navigation');
    const create = nav.getByRole('button', { name: '新建研究', exact: true });
    const next = nav.getByRole('button', { name: action, exact: true });
    const buttons = { create: await create.elementHandle(), next: await next.elementHandle() };
    await create.press('Enter');
    const dialog = page.getByRole('dialog', { name: '创建项目' });
    await expect(dialog.getByRole('textbox', { name: '项目名称' })).toBeFocused();
    // 在浏览器原生还焦与稍迟派发的 close 之间移焦，避免依赖两次键盘操作的间隔。
    const pending = await dialog.evaluateHandle((node, buttons) => {
      buttons.create!.addEventListener('focus', () => queueMicrotask(() => buttons.next!.focus()), { once: true });
      return { closed: new Promise<void>(resolve => node.addEventListener('close', () => resolve(), { once: true })) };
    }, buttons);
    await page.keyboard.press('Escape');
    await pending.evaluate(({ closed }) => closed);
    await expect(next).toBeFocused({ timeout: 2000 });
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: action === '备份与恢复' ? '设置' : action, exact: true })).toBeVisible();
    await expect(dialog).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(next).toBeFocused();
  });
}

test('项目菜单、整理、查证与外部授权的中文组词和 229 不穿透父菜单', async ({ page, workspace }) => {
  const before = await workspace.state();
  const writes: string[] = [];
  await page.route('**/external-access', async route => {
    if (route.request().method() === 'GET') return route.continue();
    writes.push(route.request().method());
    await route.abort();
  });
  const menu = await openProjectMenu(page);
  for (const name of ['AI 整理记录', '公开查证记录', '外部 Agent 授权']) {
    const entry = menu.getByRole('menuitem', { name, exact: true });
    await checkComposition(page, entry);
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name, exact: true });
    const control = name === '外部 Agent 授权' ? dialog.getByRole('textbox', { name: 'Agent 名称' })
      : dialog.getByRole('button', { name: /^关闭/ });
    if (name === '外部 Agent 授权') await control.fill('只供输入法验证');
    await checkComposition(page, control);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(entry).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '项目菜单', exact: true })).toBeFocused();
  expect(writes).toEqual([]);
  expect(await workspace.state()).toEqual(before);
});

for (const source of ['Logo', '页签']) test(`${source} 选择当前研究等候标题保存，仅回读一次，干净时不加载项目`, async ({ page, workspace }) => {
  await place(page, '确认前', 500, 240);
  await expect.poll(async () => (await workspace.state()).cards[0]?.item.heightPolicy?.necessaryHeight ?? 0).toBeGreaterThan(0);
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const row = page.getByRole('group', { name: '项目列表' }).getByRole('button');
  const tab = page.getByRole('tab', { selected: true });
  const target = source === '页签' ? tab : row;
  const afterClose = source === '页签' ? tab : logo;
  const url = page.url();
  const release = Promise.withResolvers<void>();
  const requests: string[] = [];
  page.on('request', request => {
    const { pathname, searchParams } = new URL(request.url());
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) requests.push('页面加载');
    if (pathname.endsWith('/map') && searchParams.get('view') === 'index') requests.push('地图');
    if (pathname === '/api/mapping/projects') requests.push('列表');
  });
  await page.route('**/api/mapping/execute', async route => {
    if (route.request().postDataJSON().type === 'thought.title') {
      requests.push('保存标题');
      await release.promise;
    }
    await route.continue();
  });
  try {
    await page.getByRole('button', { name: '确认前', exact: true }).dblclick();
    await page.getByLabel('卡片标题', { exact: true }).fill('确认后');
    if (source === '页签') await tab.click();
    await logo.click();
    if (source === 'Logo') await row.click();
    await expect.poll(() => requests).toEqual(['保存标题']);
    await expect(target).toBeFocused();
    await expect(row).toBeDisabled();
    await expect(page.getByRole('button', { name: '打开卡片引用' })).toBeDisabled();
  } finally { release.resolve(); }
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  await expect(logo).toHaveAttribute('aria-expanded', 'false', { timeout: 3000 });
  await expect(afterClose).toBeFocused();
  expect((await workspace.state()).cards[0]!.title).toBe('确认后');
  expect(requests).toEqual(['保存标题', '地图', '列表']);
  await logo.click();
  await target.click();
  await expect(logo).toHaveAttribute('aria-expanded', 'false');
  await expect(afterClose).toBeFocused();
  expect(requests).toEqual(['保存标题', '地图', '列表']);
  expect(page.url()).toBe(url);
});

test('Logo 切换前真实标题保存冲突保留双方内容，不读取目标', async ({ page, workspace }) => {
  await place(page, '同一版本', 540, 240);
  const { project, cards: [card] } = await workspace.state();
  const target = crypto.randomUUID();
  await workspace.execute(page, {
    commandId: crypto.randomUUID(), projectId: target, type: 'project.create', expected: null,
    payload: { name: '等待切换', workspaceDirectory: { mode: 'default' } },
  });
  await workspace.execute(page, {
    commandId: crypto.randomUUID(), projectId: crypto.randomUUID(), type: 'project.create', expected: null,
    payload: { name: '另一个研究', workspaceDirectory: { mode: 'default' } },
  });
  await page.reload();
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const list = page.getByRole('group', { name: '项目列表' });
  const row = list.getByRole('button', { name: /等待切换/ });
  const release = Promise.withResolvers<void>();
  const url = page.url();
  let reads = 0;
  page.on('request', request => { if (new URL(request.url()).pathname === `/api/mapping/projects/${target}/map`) reads++; });
  await page.route('**/api/mapping/execute', async route => {
    if (route.request().postDataJSON().type === 'thought.title') await release.promise;
    await route.continue();
  });
  const refused = page.waitForResponse(response => response.url().endsWith('/api/mapping/execute') &&
    response.request().postDataJSON().type === 'thought.title');
  try {
    await page.getByRole('button', { name: '同一版本', exact: true }).dblclick();
    await page.getByLabel('卡片标题', { exact: true }).fill('本地输入');
    await logo.click();
    await row.click();
    await expect(list.getByRole('button', { name: /另一个研究/ })).toBeDisabled();
    await expect(list.getByRole('button', { name: /未命名研究/ })).toBeDisabled();
    await expect(page.getByRole('tab', { name: '另一个研究' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '打开卡片引用' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '保持展开' })).toBeEnabled();
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: project.id,
      type: 'thought.title', expected: card!.versionId, payload: { id: card!.id, title: '另一份标题' } });
  } finally { release.resolve(); }
  expect((await refused).status()).toBe(409);
  const conflict = page.getByRole('region', { name: '保存冲突' });
  await expect(conflict.getByLabel('我的标题')).toHaveValue('本地输入');
  await expect(conflict.getByLabel('已保存的标题')).toHaveValue('另一份标题');
  await expect(page.getByRole('status')).toHaveText('保存未完成');
  await expect(page.getByText(/项目切换失败/)).toHaveCount(0);
  await expect(row).toBeFocused();
  await expect(row).toBeEnabled();
  await expect(list.getByRole('button', { name: /未命名研究/ })).toHaveAttribute('aria-current', 'true');
  expect(page.url()).toBe(url);
  expect(reads).toBe(0);
});

for (const action of ['等待', 'Esc', '保持展开', '取消保持展开', '缩到手机'] as const) test(action === '等待'
  ? '页签切换等待标题保存时，Logo 不能选择当前或第三个项目，交接后入口恢复'
  : `页签切换等待标题保存时，鼠标打开导航后${action}`, async ({ page, workspace }) => {
  await place(page, '原项目卡片', 540, 240);
  for (const name of ['切换目标', '第三个项目']) {
    await workspace.execute(page, {
      commandId: crypto.randomUUID(), projectId: crypto.randomUUID(), type: 'project.create', expected: null,
      payload: { name, workspaceDirectory: { mode: 'default' } },
    });
  }
  await page.reload();
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const list = page.getByRole('group', { name: '项目列表' });
  const tab = page.getByRole('tab', { name: '切换目标' });
  const reference = page.getByRole('button', { name: '打开卡片引用' });
  const pin = page.getByRole('button', { name: '保持展开' });
  if (action === '取消保持展开' || action === '缩到手机') {
    await logo.click();
    await pin.click();
    await expect(pin).toHaveAttribute('aria-pressed', 'true');
    await logo.click();
  }
  const release = Promise.withResolvers<void>();
  await page.route('**/api/mapping/execute', async route => {
    if (route.request().postDataJSON().type === 'thought.title') await release.promise;
    await route.continue();
  });
  try {
    await page.getByRole('button', { name: '原项目卡片', exact: true }).dblclick();
    await page.getByLabel('卡片标题', { exact: true }).fill('切换前保存');
    await tab.click();
    await logo.click();
    await expect(list.getByRole('button', { name: /未命名研究/ })).toBeDisabled();
    await expect(list.getByRole('button', { name: /第三个项目/ })).toBeDisabled();
    await expect(reference).toBeDisabled();
    await expect(pin).toBeEnabled();
    await expect(tab).toBeFocused({ timeout: 2000 });
    if (action === 'Esc') {
      await checkComposition(page, tab);
      await tab.evaluate(element => element.addEventListener('keydown', event => event.preventDefault(), { once: true }));
      await page.keyboard.press('Escape');
      await expect(list).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(list).toBeHidden({ timeout: 2000 });
      await expect(logo).toHaveAttribute('aria-expanded', 'false');
      await expect(tab).toBeFocused();
    } else if (action === '保持展开' || action === '取消保持展开') {
      await pin.click();
      await expect(pin).toHaveAttribute('aria-pressed', String(action === '保持展开'));
      await expect(pin).toBeFocused();
    } else if (action === '缩到手机') {
      await page.setViewportSize({ width: 390, height: 740 });
      await expect(list.getByRole('button', { name: /未命名研究/ })).toBeFocused();
    }
  } finally { release.resolve(); }
  if (action === '缩到手机' || action === '取消保持展开') {
    await expect(list).toBeHidden({ timeout: 3000 });
    await expect(logo).toBeFocused();
  }
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  if (action === '保持展开') {
    await expect(logo).toHaveAttribute('aria-expanded', 'true', { timeout: 2000 });
    await expect(pin).toBeFocused();
    await expect(list.getByRole('button', { name: /切换目标/ })).toHaveAttribute('aria-current', 'true');
    return;
  }
  if (action === '缩到手机' || action === '取消保持展开') return;
  await expect(tab).toBeFocused();
  await expect(reference).toBeEnabled();
  await logo.click();
  await expect(list.getByRole('button', { name: /第三个项目/ })).toBeEnabled();
});

test('保持展开时在页签按 Esc 只收起导航，下一次 Esc 才清画布选区', async ({ page, workspace: _workspace }) => {
  await place(page, '保留选区', 540, 240);
  await page.getByRole('button', { name: '保留选区', exact: true }).click();
  const selected = page.locator('.react-flow__node.selected');
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const tab = page.getByRole('tab', { selected: true });
  const pin = page.getByRole('button', { name: '保持展开' });
  await logo.click();
  await pin.click();
  await tab.focus();
  await expect(selected).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(logo).toHaveAttribute('aria-expanded', 'false', { timeout: 2000 });
  await expect(tab).toBeFocused();
  await expect(selected).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(selected).toHaveCount(0);
  await logo.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
});

for (const failure of ['目标项目', '项目列表']) {
  test(`Logo 读取${failure}失败时保留原项目和目标焦点，原地重试切换`, async ({ page, workspace }) => {
    const { project: target } = await workspace.state();
    await place(page, '目标卡片', 500, 245);
    await createTestProject(page, '现有研究');
    await place(page, '原有卡片', 500, 245);
    const selected = page.getByRole('tab', { selected: true });
    const source = (await selected.getAttribute('data-project-id'))!;
    const url = page.url();
    const logo = page.getByRole('button', { name: '项目导航', exact: true });
    const list = page.getByRole('group', { name: '项目列表' });
    const row = list.getByRole('button', { name: /未命名研究/ });
    const message = `${failure}暂时无法读取`;
    const reads: string[] = [];
    await logo.click();
    await page.route(url => url.pathname === '/api/mapping/projects' ||
      (url.pathname === `/api/mapping/projects/${target.id}/map` && url.searchParams.get('view') === 'index'), async route => {
      const kind = route.request().url().includes('/map?') ? '目标项目' : '项目列表';
      reads.push(kind);
      if (kind === failure && reads.filter(entry => entry === kind).length === 1) {
        await route.fulfill({ status: 503, json: { message } });
      } else await route.continue();
    });
    await row.click();
    const alert = page.getByRole('alert').filter({ hasText: message });
    await expect(alert).toBeInViewport();
    await expect(row).toBeFocused();
    await expect(row).toBeEnabled();
    await expect(list.getByRole('button', { name: /现有研究/ })).toHaveAttribute('aria-current', 'true');
    await expect(row).toHaveAttribute('aria-current', 'false');
    await expect(selected).toHaveAttribute('data-project-id', source);
    await expect(page.getByRole('button', { name: '原有卡片', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '目标卡片', exact: true })).toHaveCount(0);
    expect(page.url()).toBe(url);
    await expect(alert).toContainText(/切换失败|未能切换/);
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    await expect(page.getByRole('button', { name: '重试保存' })).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(logo).toBeFocused();
    await expect(logo).toHaveAttribute('aria-expanded', 'false');
    await expect(alert).toHaveCount(0);
    await expect(selected).toHaveAttribute('data-project-id', target.id);
    await expect(page).toHaveURL(new RegExp(`project=${target.id}`));
    await expect(page.getByRole('button', { name: '目标卡片', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '原有卡片', exact: true })).toHaveCount(0);
    expect(reads).toEqual(failure === '目标项目' ? ['目标项目', '目标项目', '项目列表'] : ['目标项目', '项目列表', '目标项目', '项目列表']);
  });
}

test('矮窗选卡切换失败，Esc 关闭导航后提示与选区操作各自可达', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  await createTestProject(page, '原项目');
  await place(page, '保留选中', 210, 120);
  await page.setViewportSize({ width: 521, height: 240 });
  await page.route(`**/projects/${project.id}/map?view=index*`, route =>
    route.fulfill({ status: 503, json: { message: '目标暂不可读' } }), { times: 1 });
  const logo = page.locator('.workspace-brand');
  await logo.click();
  await page.locator('#project-navigation').getByRole('button', { name: /未命名研究/ }).press('Enter');
  await expect(page.locator('#project-navigation .project-switch-error')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(logo).toBeFocused();
  const alert = page.locator('.workspace > .project-switch-error');
  for (const [width, height] of [[521, 240], [521, 220], [640, 240]] as const) {
    await page.setViewportSize({ width, height });
    await expect(alert).toBeInViewport({ ratio: 1 });
    const header = (await page.locator('.topbar').boundingBox())!;
    const error = (await alert.boundingBox())!;
    expect(error.y).toBeGreaterThanOrEqual(header.y + header.height);
    for (const selector of ['.canvas-quick-tools', '.card-actions', '.chat-context-tools']) {
      const tools = page.locator(selector);
      await expect(tools).toBeVisible();
      expect((await tools.boundingBox())!.y).toBeGreaterThanOrEqual(error.y + error.height);
      await tools.getByRole('button').last().click({ trial: true });
    }
  }
  const context = page.locator('.chat-context-tools');
  const add = context.getByRole('button', { name: '加入本次提问' });
  const pin = context.getByRole('button', { name: '固定到本对话' });
  // 前面的 trial 会将末项滚入，先还原初始位置，后续只通过键盘移动焦点。
  await context.evaluate(element => { element.scrollLeft = 0; });
  await add.focus();
  await expect(add).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Tab');
  await expect(pin).toBeFocused();
  await expect(pin).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Shift+Tab');
  await expect(add).toBeFocused();
  await expect(add).toBeInViewport({ ratio: 1 });
});

for (const mode of ['首屏项目不可读', 'Codex 占满内容区', '矮窗口长名提示']) {
  test(`Logo 切换错误在${mode}时可见，仍可原地重试`, async ({ page, workspace }) => {
    const { project: target } = await workspace.state();
    if (mode === '矮窗口长名提示') {
      const rename = await openRename(page);
      await rename.getByLabel('项目名称').fill('年报观点证据'.repeat(40));
      await rename.getByRole('button', { name: '保存名称' }).click();
      await expect(rename).toBeHidden();
    }
    await createTestProject(page, '原项目');
    if (mode === '首屏项目不可读') {
      const source = await page.getByRole('tab', { selected: true }).getAttribute('data-project-id');
      await page.route(`**/projects/${source}/map?view=index*`, route =>
        route.fulfill({ status: 503, json: { message: '原项目不可读' } }), { times: 1 });
      await page.reload();
      await expect(page.getByRole('alert')).toContainText('原项目不可读');
    } else if (mode === 'Codex 占满内容区') {
      await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
      await page.getByRole('button', { name: '占满内容区', exact: true }).click();
      await expect(page.getByRole('main')).toHaveCount(0);
      await page.setViewportSize({ width: 320, height: 220 });
    } else await page.setViewportSize({ width: 320, height: 360 });
    await page.route(`**/projects/${target.id}/map?view=index*`, route =>
      route.fulfill({ status: 503, json: { message: '目标暂不可读' } }), { times: 1 });
    const logo = page.getByRole('button', { name: '项目导航', exact: true });
    await logo.click();
    if (mode === '首屏项目不可读') await expect(page.getByRole('group', { name: '项目列表' }).getByRole('button').first()).toBeFocused();
    const row = page.getByRole('group', { name: '项目列表' }).getByRole('button', { name: /年报观点|未命名研究/ });
    if (mode === '矮窗口长名提示') {
      await row.hover();
      await expect(page.getByRole('tooltip')).toBeInViewport({ ratio: 1 });
    }
    await row.click();
    const alert = page.getByRole('alert').filter({ hasText: '目标暂不可读' });
    await expect(alert).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('tooltip')).toBeHidden();
    await expect(row).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(logo).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`project=${target.id}`));
    await expect(alert).toHaveCount(0);
  });
}

for (const change of ['开启保持展开', '关闭保持展开', '重开导航', '移焦页签', '继续输入正文', '保持展开并继续输入正文']) {
  test(`Logo 切换在途时${change}，成功后沿用最新选择`, async ({ page, workspace }) => {
    const { project: target } = await workspace.state();
    await place(page, '切换后的卡片', 540, 240);
    await createTestProject(page, '切换前的研究');
    const source = await page.getByRole('tab', { selected: true }).getAttribute('data-project-id');
    const editing = change.endsWith('继续输入正文');
    if (editing) {
      await place(page, '交接前的卡片', 540, 240);
      await page.getByRole('button', { name: '编辑正文', exact: true }).click();
    }
    const logo = page.getByRole('button', { name: '项目导航', exact: true });
    const pin = page.getByRole('button', { name: '保持展开', exact: true });
    const row = page.getByRole('group', { name: '项目列表' }).getByRole('button', { name: /未命名研究/ });
    const targetTab = page.getByRole('tab', { name: target.name });
    await logo.click();
    if (change === '关闭保持展开' || change === '保持展开并继续输入正文') await pin.click();
    const read = Promise.withResolvers<void>();
    await page.route(`**/api/mapping/projects/${target.id}/map?view=index*`, async route => {
      await read.promise;
      await route.continue();
    });
    try {
      await row.click();
      await expect(row).toBeDisabled();
      await expect(row).toBeFocused();
      await expect(page.getByRole('tab', { selected: true })).toHaveAccessibleName('切换前的研究');
      if (editing) await page.getByLabel('卡片正文', { exact: true }).fill('交接前的最后输入');
      else if (change === '移焦页签') await targetTab.focus();
      else if (change === '重开导航') {
        await logo.click();
        await logo.click();
        await row.focus();
      } else await pin.click();
    } finally { read.resolve(); }
    await expect(targetTab).toHaveAttribute('aria-selected', 'true');
    await expect(targetTab).toBeEnabled();
    await expect(page).toHaveURL(new RegExp(`project=${target.id}`));
    await expect(page.getByRole('button', { name: '切换后的卡片', exact: true })).toBeVisible();
    if (change === '重开导航' || change === '开启保持展开' || change === '保持展开并继续输入正文') {
      await expect(logo).toHaveAttribute('aria-expanded', 'true');
      await expect(pin).toHaveAttribute('aria-pressed', String(change !== '重开导航'));
      await expect(row).toHaveAttribute('aria-current', 'true');
      await expect(change === '开启保持展开' ? pin : row).toBeFocused();
    } else {
      await expect(logo).toHaveAttribute('aria-expanded', 'false');
      await expect(change === '移焦页签' ? targetTab : logo).toBeFocused();
    }
    if (editing) {
      const saved = await page.request.get(`${workspace.origin}/api/mapping/projects/${source}`);
      expect((await saved.json()).cards[0].body.blocks[0].text).toBe('交接前的最后输入');
    }
  });
}

for (const name of ['备份与恢复', '画布引导']) for (const action of ['取消保持', '手机', '保持展开', '列表切换']) {
  test(`交接期间打开${name}，${action}后保留原对话框并逐层还焦`, async ({ page, workspace }) => {
    const { project: target } = await workspace.state();
    await createTestProject(page, '切换前的研究');
    const logo = page.getByRole('button', { name: '项目导航', exact: true });
    const nav = page.locator('#project-navigation');
    const pin = nav.getByRole('button', { name: '保持展开' });
    const tab = page.getByRole('tab', { name: target.name });
    const trigger = nav.getByRole('button', { name, exact: true });
    const dialog = page.getByRole('dialog', { name: name === '备份与恢复' ? '设置' : name, exact: true });
    const close = dialog.getByRole('button', { name: /^关闭/ });
    const read = Promise.withResolvers<void>();
    const map = `**/api/mapping/projects/${target.id}/map?view=index*`;
    const started = page.waitForRequest(map);
    await page.route(map, async route => { await read.promise; await route.continue(); });
    const writes: string[] = [];
    const exportPolls: Request[] = [];
    let backupReads = 0;
    page.on('request', request => {
      if (request.method() === 'GET') {
        if (request.url() === workspace.origin + '/api/workspace/backup') backupReads++;
      } else if (request.method() === 'POST' && request.url() === workspace.origin + EXPORT_CLAIM_PATH &&
        request.frame().url() === workspace.origin + EXPORT_RENDERER_PATH && !request.postData()) {
        exportPolls.push(request);
      } else writes.push(request.method() + ' ' + new URL(request.url()).pathname);
    });
    await logo.click();
    try {
      if (action === '列表切换') await nav.getByRole('button', { name: /未命名研究/ }).click();
      else {
        await pin.click();
        await tab.click();
      }
      await started;
      if (action === '取消保持') await pin.click();
      if (action === '手机') {
        await page.setViewportSize({ width: 390, height: 740 });
        await expect(nav).toHaveAttribute('aria-modal', 'true');
      }
      await trigger.click();
      await expect(close).toBeFocused();
      const original = (await dialog.elementHandle())!;
      read.resolve();
      await expect(page).toHaveURL(new RegExp(`project=${target.id}`));
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(nav).toBeVisible({ visible: action === '保持展开' });
      expect(await original.evaluate(node => node.isConnected && node.matches(':modal'))).toBe(true);
      await expect(close).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(action === '保持展开' ? trigger : logo).toBeFocused({ timeout: 2000 });
      expect(backupReads).toBe(name === '备份与恢复' ? 1 : 0);
      // 等待交接期间，选区渲染器可能轮询任务。只允许它收到空结果。
      for (const poll of exportPolls) {
        const response = await poll.response();
        expect(response?.status()).toBe(200);
        expect(await response?.json()).toBeNull();
      }
      expect(writes).toEqual([]);
    } finally { read.resolve(); }
  });
}

test('顶栏新建入口消失后还焦 Logo，窄屏导航新建与 Esc 逐层返回', async ({ page, workspace: _workspace }) => {
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const top = page.getByRole('banner').getByRole('button', { name: '新建研究', exact: true });
  const navigation = page.getByRole('dialog', { name: '项目导航' });
  const create = navigation.getByRole('button', { name: '新建研究', exact: true });
  const dialog = page.getByRole('dialog', { name: '创建项目' });
  await top.click();
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(top).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(logo).toBeFocused({ timeout: 3000 });
  await logo.click();
  await create.click();
  await dialog.getByRole('textbox', { name: '项目名称' }).click();
  await page.keyboard.press('Escape');
  await expect(create).toBeFocused();
  await expect(navigation).toHaveAttribute('aria-modal', 'true');
  await page.keyboard.press('Escape');
  await expect(navigation).toBeHidden();
  await expect(logo).toBeFocused();
});

test('顶栏新建打开时切入全屏导航，还焦可见关闭入口，顶栏可点时还焦原入口', async ({ page, workspace: _workspace }) => {
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const top = page.getByRole('banner').getByRole('button', { name: '新建研究', exact: true });
  const dialog = page.getByRole('dialog', { name: '创建项目' });
  await logo.click();
  for (const width of [481, 521]) {
    await page.setViewportSize({ width: 1360, height: 900 });
    await top.click();
    await expect(dialog).toBeVisible();
    await page.setViewportSize({ width, height: 240 });
    await expect(page.getByRole('banner', { includeHidden: true })
      .filter({ has: page.locator('[aria-controls="project-navigation"]') })).toHaveCount(1);
    await expectFloatingTopbar(page, width);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator('[aria-controls="project-navigation"]')).toHaveAttribute('aria-expanded', 'true');
    const target = width === 481 ? page.getByRole('button', { name: '关闭项目导航' }) : top;
    await expect(target).toBeFocused({ timeout: 3000 });
    await target.click({ trial: true, timeout: 3000 });
  }
});

for (const fromLogo of [false, true]) {
  test(`双入口重试创建 · ${fromLogo ? '导航转顶栏' : '顶栏转导航'}沿用同一命令，按当前保持展开状态收尾`, async ({ page, workspace }) => {
    const logo = page.getByRole('button', { name: '项目导航', exact: true });
    const top = page.getByRole('banner').getByRole('button', { name: '新建研究', exact: true });
    const navigation = page.getByRole('complementary', { name: '项目导航' });
    const create = navigation.getByRole('button', { name: '新建研究', exact: true });
    const pin = navigation.getByRole('button', { name: '保持展开', exact: true });
    const dialog = page.getByRole('dialog', { name: '创建项目' });
    const name = dialog.getByRole('textbox', { name: '项目名称' });
    const first = fromLogo ? create : top;
    const retry = fromLogo ? top : create;
    const original = (await workspace.state()).project.id;
    const attempts: { projectId: string; commandId: string }[] = [];
    await page.route('**/api/mapping/execute', async route => {
      const command = route.request().postDataJSON();
      if (command.type !== 'project.create') return route.continue();
      attempts.push(command);
      if (attempts.length !== 1) return route.continue();
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.fulfill({ status: 503, json: { message: '创建回执未送达' } });
    });
    await logo.click();
    await expect(create).toBeVisible({ timeout: 3000 });
    if (fromLogo) await pin.click();
    await first.click();
    await name.fill('重试后仅一份');
    const opened = await dialog.elementHandle();
    await dialog.getByRole('button', { name: '创建', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText('创建回执未送达');
    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(first).toBeFocused();
    await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('data-project-id', original);
    await pin.click();
    await expect(pin).toHaveAttribute('aria-pressed', String(!fromLogo));
    await retry.click();
    await expect(dialog).toHaveCount(1);
    expect(await dialog.evaluate((current, previous) => current === previous, opened)).toBe(true);
    await expect(name).toHaveValue('重试后仅一份');
    await expect(name).not.toBeEditable();
    await expect(dialog.getByRole('alert')).toHaveText('创建回执未送达');
    await dialog.getByRole('button', { name: '重试创建' }).click();
    await expect(dialog).toBeHidden();
    await expect(logo).toHaveAttribute('aria-expanded', String(!fromLogo));
    await expect(retry).toBeFocused();
    expect(attempts).toEqual([attempts[0], attempts[0]]);
    await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('data-project-id', attempts[0]!.projectId);
    const projects = await page.request.get(workspace.origin + '/api/mapping/projects');
    expect((await projects.json()).map((project: { id: string }) => project.id).sort()).toEqual([original, attempts[0]!.projectId].sort());
  });
}

test('导航创建遇到已绑定目录可改名，结果未知时用重试保存沿用原命令', async ({ page, workspace }) => {
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const navigation = page.getByRole('complementary', { name: '项目导航' });
  const create = navigation.getByRole('button', { name: '新建研究' });
  const dialog = page.getByRole('dialog', { name: '创建项目' });
  const name = dialog.getByRole('textbox', { name: '项目名称' });
  const submit = dialog.getByRole('button', { name: '创建', exact: true });
  const attempts: { commandId: string; projectId: string }[] = [];
  await page.route('**/api/mapping/execute', async route => {
    const command = route.request().postDataJSON();
    if (command.type !== 'project.create') return route.continue();
    attempts.push(command);
    if (attempts.length === 2) return route.fulfill({ status: 503, json: { message: '暂时无法创建' } });
    await route.continue();
  });
  await logo.click();
  await create.click();
  await name.fill((await workspace.state()).project.name);
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('该工作目录已绑定其他项目');
  await expect(name).toBeEditable();
  await name.fill('可改用其他目录');
  await submit.click();
  await expect(dialog.getByRole('alert')).toHaveText('暂时无法创建');
  await page.keyboard.press('Escape');
  await expect(create).toBeFocused();
  await navigation.getByRole('button', { name: '保持展开' }).click();
  await page.getByRole('button', { name: '重试保存', exact: true }).click();
  await expect(page.getByRole('tab', { selected: true })).toHaveText('可改用其他目录');
  await expect(navigation).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  expect(attempts).toHaveLength(3);
  expect(attempts[0]!.commandId).not.toBe(attempts[1]!.commandId);
  expect(attempts[2]).toEqual(attempts[1]);
});

for (const outcome of ['成功', '失败']) {
  test(`切换期间打开原项目授权，切换${outcome}后菜单与记录跟随活动项目`, async ({ page, workspace }) => {
    const target = (await workspace.state()).project;
    await createTestProject(page, '正在授权的研究');
    const activeTab = page.locator('.project-tabs [aria-selected="true"]');
    const sourceId = (await activeTab.getAttribute('data-project-id'))!;
    const previousUrl = page.url();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(url => url.pathname === `/api/mapping/projects/${target.id}/map`, async route => {
      await held;
      if (outcome === '失败') await route.abort('failed');
      else await route.continue();
    }, { times: 1 });
    const dialog = page.getByRole('dialog', { name: '外部 Agent 授权', exact: true });
    const input = dialog.getByLabel('Agent 名称');
    try {
      await page.getByRole('tab', { name: target.name, exact: true }).click();
      await expect(activeTab).toHaveAttribute('aria-disabled', 'true');
      const menu = await openProjectMenu(page);
      for (const name of ['AI 整理记录', '公开查证记录']) {
        await expect(menu.getByRole('menuitem', { name })).toBeDisabled();
      }
      await openExternalAccess(page);
      await expect(dialog).toContainText('当前项目 · 正在授权的研究');
      await input.fill('保留到切换完成');
    } finally { release(); }
    const activeId = outcome === '成功' ? target.id : sourceId;
    await expect(activeTab).not.toHaveAttribute('aria-disabled', 'true');
    await expect(activeTab).toHaveAttribute('data-project-id', activeId);
    if (outcome === '失败') {
      expect(page.url()).toBe(previousUrl);
      await expect(input).toBeFocused();
      await expect(input).toHaveValue('保留到切换完成');
      await page.keyboard.press('Escape');
    }
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('menuitem', { name: '外部 Agent 授权' })).toBeFocused();
    for (const name of ['AI 整理记录', '公开查证记录']) {
      const entry = page.getByRole('menuitem', { name, exact: true });
      const history = page.waitForResponse(response => response.url().endsWith(
        `/projects/${activeId}/organize/tasks${name === '公开查证记录' ? '?kind=verification' : ''}`));
      await entry.click();
      expect((await history).ok()).toBe(true);
      await page.keyboard.press('Escape');
      await expect(entry).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '项目菜单', exact: true })).toBeFocused();
    if (outcome === '成功') {
      await page.getByRole('tab', { name: '正在授权的研究' }).click();
      await expect(activeTab).toHaveAttribute('data-project-id', sourceId);
      await expect(dialog).toHaveCount(0);
    }
  });
}

test('320×568 同名研究的全名提示避开其他行，键盘和鼠标按编号切换', async ({ page, workspace }) => {
  const name = '产业周期和供应链跟踪'.repeat(12);
  const ids = ['a94b7c1-2025', 'a94b7c2-2025'] as const;
  for (const projectId of ids) {
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'project.create', expected: null,
      payload: { name: projectId, workspaceDirectory: { mode: 'default' } } });
    const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json();
    const saved = projects.find((item: { id: string }) => item.id === projectId);
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'project.rename',
      expected: saved.versionId, payload: { name } });
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await page.reload();
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const rows = page.getByRole('group', { name: '项目列表' }).getByRole('button');
  const selected = page.getByRole('tab', { selected: true });
  const tip = page.locator('#project-navigation').getByRole('tooltip');
  await logo.press('Enter');
  await expect(rows).toHaveCount(3);
  const first = rows.filter({ hasText: name }).first();
  await expect(first).toBeEnabled();
  await first.focus();
  await expect(tip).toHaveText(name);
  const last = (await rows.last().boundingBox())!;
  expect((await tip.boundingBox())!.y).toBeGreaterThanOrEqual(last.y + last.height);
  const id = (await first.getAttribute('data-project-id'))!;
  await page.keyboard.press('Enter');
  await expect(selected).toHaveAttribute('data-project-id', id);
  await expect(selected.locator('small')).toHaveText(id.slice(0, 7));
  await page.getByRole('button', { name: /^更多项目 / }).click();
  const other = ids.find(value => value !== id)!;
  const target = rows.filter({ hasText: other.slice(0, 7) });
  await target.hover();
  await expect(tip).toHaveText(name);
  await target.click();
  await expect(selected).toHaveAttribute('data-project-id', other);
  await expect(selected.locator('small')).toHaveText(other.slice(0, 7));
  await page.setViewportSize({ width: 1920, height: 900 });
  for (const projectId of ids) {
    const number = `[data-project-id="${projectId}"] small`;
    await expect(page.locator('.project-tabs ' + number)).toHaveText(projectId.slice(0, 7));
    await expect(page.locator('.project-tab-measure ' + number)).toHaveText(projectId.slice(0, 7));
  }
});

test('Logo 的 8 个研究中同名和同前缀可辨认，鼠标和键盘可读完 240 字全名', async ({ page, workspace, browserName }, info) => {
  const { project } = await workspace.state();
  const prefix = '产业周期'.repeat(59) + '跟踪第';
  const names = [prefix + '一', prefix + '二', prefix + '二'];
  const ids = [project.id, 'a94b7c1-2025', 'a94b7c2-2025'];
  for (let i = 1; i < 8; i++) {
    await workspace.execute(page, {
      commandId: crypto.randomUUID(), projectId: i === 1 ? ids[1] : i === 7 ? ids[2] : crypto.randomUUID(),
      type: 'project.create', expected: null,
      payload: { name: '研究目录 ' + i, workspaceDirectory: { mode: 'default' } },
    });
  }
  // 分别建立工作目录后再改名，同名项目仍保留各自的身份。
  const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json();
  for (const [index, id] of ids.entries()) {
    const saved = projects.find((item: { id: string }) => item.id === id);
    await workspace.execute(page, {
      commandId: crypto.randomUUID(), projectId: id, type: 'project.rename', expected: saved.versionId, payload: { name: names[index] },
    });
  }
  await page.setViewportSize({ width: 320, height: 360 });
  await page.reload();
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const list = page.getByRole('group', { name: '项目列表' });
  const rows = list.getByRole('button');
  const current = rows.filter({ hasText: '当前' });
  const tip = page.locator('#project-navigation').getByRole('tooltip');
  const captureHover = async (target: Locator, id: string, file: string) => {
    const checkHover = async () => {
      expect(await target.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const center = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return { id: el.getAttribute('data-project-id'), hover: el.matches(':hover'), hit: el.contains(center) };
      })).toEqual({ id, hover: true, hit: true });
    };
    await checkHover();
    const path = info.outputPath(file);
    if (browserName === 'chromium') {
      // 有窗口的 Chrome 在裁剪截图时会重置指针位置，直接读取当前视口以保留悬停提示。
      const { writeFileSync, appendFileSync } = await import('node:fs');
      const log = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
      const sessionId = crypto.randomUUID();
      const record = (event: string) => {
        if (log) appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), fixturePID: process.pid, event, sessionId }) + '\n');
      };
      const session = await page.context().newCDPSession(page);
      try {
        record('cdp-session-open');
        const { data } = await session.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
        writeFileSync(path, Buffer.from(data, 'base64'));
      } finally {
        await session.detach();
        record('cdp-session-detached');
      }
    } else await page.screenshot({ path });
    await checkHover();
    await expect(tip).toBeVisible();
  };
  await logo.click();
  await expect(rows).toHaveCount(8);
  await expect(current).toHaveCount(1);
  await expect(current).toHaveAttribute('aria-current', 'true');
  await expect(current).toHaveAccessibleName(new RegExp(names[0]!));
  const longRows = list.getByRole('button', { name: new RegExp(prefix) });
  await expect(longRows).toHaveCount(3);
  const identifiers = longRows.getByText(/^[a-f0-9]{6,}$/);
  const numbers = await identifiers.allTextContents();
  expect(new Set(numbers).size).toBe(3);
  const first = longRows.first();
  const box = await first.boundingBox();
  await page.screenshot({ path: info.outputPath('current-320x360.png') });
  await first.hover();
  await expect(tip).toHaveText(names[0]!);
  await expect(tip).toBeInViewport({ ratio: 1 });
  expect(await first.boundingBox()).toEqual(box);
  await captureHover(first, ids[0]!, 'hover-320x360.png');
  expect(await first.getByText(names[0]!, { exact: true }).evaluate(name =>
    name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === 'ellipsis' && getComputedStyle(name).whiteSpace === 'nowrap')).toBe(true);
  await page.mouse.move(0, 0);
  await first.focus();
  await page.keyboard.press('ArrowDown');
  await expect(longRows.nth(1)).toBeFocused();
  await expect(tip).toHaveText(names[1]!);
  await expect(tip).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('focus-320x360.png') });
  const create = page.locator('#project-navigation').getByRole('button', { name: '新建研究' });
  await create.hover();
  await expect(tip).toBeHidden();
  await expect(longRows.nth(1)).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  for (const [width, height] of [[320, 360], [320, 220], [1360, 900]] as const) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('#project-navigation')).toHaveRole(width <= 520 ? 'dialog' : 'complementary');
    await longRows.last().hover();
    await expect(tip).toHaveText(names[2]!);
    await expect(tip).toBeInViewport({ ratio: 1 });
    const row = (await longRows.last().boundingBox())!;
    const hint = (await tip.boundingBox())!;
    expect(hint.x >= row.x + row.width || hint.y >= row.y + row.height || hint.y + hint.height <= row.y).toBe(true);
    await captureHover(longRows.last(), ids[2]!, `last-${width}x${height}.png`);
  }
  await page.getByRole('button', { name: '保持展开', exact: true }).click();
  await longRows.last().click();
  await expect(longRows.last()).toHaveAttribute('aria-current', 'true');
  await expect(current).toHaveCount(1);
  await expect(current).toBeFocused();
  await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('data-project-id', ids[2]!);
  await expect(page).toHaveURL(new RegExp(`project=${ids[2]}`));
  await expect(identifiers).toHaveText(numbers);
  await page.reload();
  await logo.click();
  await expect(identifiers).toHaveText(numbers);
  await expect(longRows.last()).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('button', { name: '保持展开', exact: true })).toHaveAttribute('aria-pressed', 'false');
});

test('30 个研究只滚动项目列表，桌面与矮窗固定头底可用且不改变画布', async ({ page, workspace }, info) => {
  for (let index = 1; index < 30; index++) {
    await workspace.execute(page, {
      commandId: crypto.randomUUID(), projectId: crypto.randomUUID(), type: 'project.create', expected: null,
      payload: { name: '长列表研究 ' + index, workspaceDirectory: { mode: 'default' } },
    });
  }
  await page.reload();
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const navigation = page.locator('#project-navigation');
  const list = navigation.getByRole('group', { name: '项目列表' });
  const rows = list.getByRole('button');
  const heading = navigation.getByRole('heading', { name: '研究项目' });
  const pin = navigation.getByRole('button', { name: '保持展开' });
  const create = navigation.getByRole('button', { name: '新建研究' });
  const area = navigation.getByRole('region', { name: '工作台' });
  const settings = area.getByRole('button', { name: '设置', exact: true });
  const guide = area.getByRole('button', { name: '画布引导' });
  const backup = area.getByRole('button', { name: '备份与恢复' });
  const canvas = page.locator('#project-canvas');
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  for (const [width, height] of [[1360, 900], [760, 600], [480, 320], [320, 360], [320, 220], [640, 240]] as const) {
    await page.setViewportSize({ width, height });
    await expect(logo).toBeVisible();
    await expectFloatingTopbar(page, width);
    const before = await canvas.boundingBox();
    await logo.click();
    await expect(rows).toHaveCount(30);
    await expect(guide).toBeVisible();
    await expect(area.getByRole('button')).toHaveText(['设置', '偏好设置', '语言', '专注模式', '画布引导', '备份与恢复']);
    expect(await canvas.boundingBox()).toEqual(before);
    expect(await navigation.evaluate(panel => panel.matches(':modal') || panel.scrollHeight > panel.clientHeight)).toBe(false);
    const box = (await navigation.boundingBox())!;
    if (width === 1360) {
      expect(box.width).toBeCloseTo(420, -1);
      expect(box.height).toBeCloseTo(height * .7, -1);
    }
    const header = (await heading.boundingBox())!;
    const footer = (await create.boundingBox())!;
    const body = (await list.boundingBox())!;
    expect(header.y + header.height).toBeLessThanOrEqual(body.y);
    expect(body.y + body.height).toBeLessThanOrEqual(footer.y);
    expect(footer.y + footer.height).toBeLessThanOrEqual((await area.boundingBox())!.y);
    await expect(rows.first()).toBeFocused();
    for (const [key, target] of [['End', rows.last()], ['Home', rows.first()],
      ['ArrowUp', rows.last()], ['ArrowDown', rows.first()]] as const) {
      await page.keyboard.press(key);
      await expect(target).toBeFocused();
      await expect(target).toBeInViewport({ ratio: 1, timeout: 3000 });
    }
    await list.hover();
    await page.mouse.wheel(0, 2000);
    await expect(rows.last()).toBeInViewport({ ratio: 1, timeout: 3000 });
    await expect(rows.first()).not.toBeInViewport();
    if (width === 1360) {
      // 滚轮只移动列表，重复的首尾键仍须找回焦点所在行。
      await expect(rows.first()).toBeFocused();
      await page.keyboard.press('Home');
      await expect.soft(rows.first()).toBeInViewport({ ratio: 1, timeout: 1500 });
      await page.keyboard.press('End');
      await expect(rows.last()).toBeFocused();
      await page.mouse.wheel(0, -2000);
      await expect(rows.first()).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('End');
      await expect.soft(rows.last()).toBeInViewport({ ratio: 1, timeout: 1500 });
      await page.mouse.wheel(0, 2000);
      await expect(rows.last()).toBeInViewport({ ratio: 1 });
      await page.setViewportSize({ width, height: 420 });
      await expect.soft(rows.last()).toBeInViewport({ ratio: 1, timeout: 1500 });
      await expect(rows.last()).toBeFocused();
      await page.setViewportSize({ width, height });
    }
    const number = (await rows.last().getByText(/^[a-f0-9]{6,}$/).boundingBox())!;
    expect(body.x + body.width - number.x - number.width).toBeGreaterThanOrEqual(10);
    expect(await heading.boundingBox()).toEqual(header);
    expect(await create.boundingBox()).toEqual(footer);
    const close = navigation.getByRole('button', { name: '关闭项目导航' });
    for (const button of [width <= 520 ? close : pin, create, settings, guide, backup, rows.last()]) {
      await expect(button).toBeInViewport({ ratio: 1 });
      await button.click({ trial: true, timeout: 3000 });
    }
    await settings.click();
    await expect(page.getByRole('dialog', { name: '设置', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(settings).toBeFocused();
    await expect(rows.last()).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath(`project-navigation-${width}x${height}.png`) });
    await create.click();
    const dialog = page.getByRole('dialog', { name: '创建项目' });
    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(create).toBeFocused();
    await expect(rows.last()).toBeInViewport({ ratio: 1 });
    await (width <= 520 ? close : logo).click();
    await expect(navigation).toBeHidden();
    expect(await canvas.boundingBox()).toEqual(before);
  }
});

test('760px 下长名称保持完整可访问文本，溢出页签和项目操作可达', async ({ page, workspace }) => {
  const longNames = Array.from({ length: 30 }, (_, index) =>
    '数据中心服务器投资周期与算力需求研究观察记录第' + String(index + 1).padStart(2, '0') + '期');
  for (const name of longNames) {
    await workspace.execute(page, {
      commandId: crypto.randomUUID(), projectId: crypto.randomUUID(),
      type: 'project.create', expected: null, payload: { workspaceDirectory: { mode: 'default' }, name },
    });
  }
  await page.setViewportSize({ width: 760, height: 900 });
  await page.reload();
  const tabs = page.getByRole('tablist', { name: '研究项目' });
  await expect(tabs.getByRole('tab')).toHaveCount(1);
  const fullName = longNames.at(-1)!;
  await page.getByRole('button', { name: `更多项目 ${longNames.length}`, exact: true }).click();
  const navigation = page.getByRole('complementary', { name: '项目导航' });
  const lastRow = navigation.getByRole('button', { name: new RegExp(fullName) });
  await lastRow.click();
  const selected = tabs.getByRole('tab', { selected: true });
  await expect(selected).toHaveAccessibleName(fullName);
  await expect(selected).toBeInViewport({ ratio: 1 });
  await selected.focus();
  await page.keyboard.press('ArrowRight');
  expect(await selected.evaluate(tab => getComputedStyle(tab).outlineStyle)).toBe('solid');
  expect(await selected.evaluate(tab => {
    const name = tab.querySelector<HTMLElement>('.project-name')!;
    return name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === 'ellipsis';
  })).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect(selected).toBeFocused();
  await expect(selected).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: `更多项目 ${longNames.length}`, exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: '新建研究', exact: true })).toBeFocused();

  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await lastRow.focus();
  await expect(lastRow).toBeInViewport({ ratio: 1 });
  await expect(navigation.getByRole('button', { name: '保持展开', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(lastRow).toHaveAttribute('aria-current', 'true');
  const menu = await openProjectMenu(page);
  await expect(menu.getByRole('menuitem', { name: 'AI 整理记录', exact: true })).toBeInViewport({ ratio: 1 });

  await openRename(page);
  const name = page.getByRole('textbox', { name: '项目名称', exact: true });
  await expect(name).toHaveValue(fullName);
  await expect(name).toBeFocused();
  await page.keyboard.press('Escape');
  await openExportMenu(page);
  await expect(page.getByRole('menuitem', { name: '下载可读摘要（Markdown）' })).toBeInViewport();
  await page.keyboard.press('Escape');
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    openImport(page),
  ]);
  expect(picker.isMultiple()).toBe(false);
  await page.getByRole('dialog', { name: '导入项目包' }).getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '搜索当前项目卡片', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '搜索当前项目卡片' })).toBeVisible();
});

test('导航保持展开时导入遮罩覆盖背景项目行', async ({ page, workspace }) => {
  await place(page, '有悬浮工具条的单选卡片', 380, 300);
  const floating = page.locator('.card-floating.card-actions button').first();
  await expect(floating).toBeVisible();
  const tool = (await floating.boundingBox())!;
  const toggle = page.getByRole('button', { name: '项目导航', exact: true });
  await toggle.click();
  const navigation = page.getByRole('complementary', { name: '项目导航' });
  await navigation.getByRole('button', { name: '保持展开', exact: true }).click();
  const row = navigation.getByRole('button', { name: /未命名研究/ });
  const bounds = (await row.boundingBox())!;
  await Promise.all([
    page.waitForEvent('filechooser'),
    openImport(page),
  ]);
  const dialog = page.getByRole('dialog', { name: '导入项目包' });
  await expect(dialog).toBeVisible();
  for (const target of [bounds, tool]) {
    const point = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.matches('dialog:modal'), point)).toBe(true);
    await page.mouse.click(point.x, point.y);
  }
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(row).toHaveAttribute('aria-current', 'true');
  expect((await workspace.state()).project.name).toBe('未命名研究');
});

for (const label of ['导入项目包', '重命名项目']) {
  test(`${label}打开期间挡住单选形状的真实悬浮工具`, async ({ page, workspace }) => {
    await page.getByRole('button', { name: '形状', exact: true }).click();
    await page.getByRole('menuitem', { name: '矩形', exact: true }).click();
    await page.locator('.react-flow__pane').click({ position: { x: 375, y: 235 } });
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    await page.getByRole('img', { name: '矩形', exact: true }).click();
    const tool = page.getByRole('button', { name: '编辑形状文字', exact: true });
    await expect(tool).toBeVisible();
    const bounds = (await tool.boundingBox())!;
    const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const before = await workspace.state();
    if (label === '导入项目包') {
      await Promise.all([page.waitForEvent('filechooser'), openImport(page)]);
    } else {
      await openRename(page);
    }
    const dialog = page.getByRole('dialog', { name: label, exact: true });
    await expect(dialog).toBeVisible();
    const hit = await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.shape-text-actions--floating')), point);
    await page.mouse.click(point.x, point.y);
    expect(hit).toBe(false);
    await expect(page.locator('.shape-text-input')).toHaveCount(0);
    await expect(dialog).toBeVisible();
    expect(await workspace.state()).toEqual(before);
  });
}

test('先打开图片大图时，真实指针无法命中顶栏项目菜单', async ({ page, workspace }) => {
  await croppedCanvasImage(page, workspace);
  const bounds = await page.getByRole('button', { name: '项目菜单', exact: true }).boundingBox();
  await page.getByRole('img', { name: '已裁剪拉伸.svg', exact: true }).dblclick();
  const viewer = page.getByRole('dialog', { name: '图片大图', exact: true });
  await expect(viewer).toBeVisible();
  const point = { x: bounds!.x + bounds!.width / 2, y: bounds!.y + bounds!.height / 2 };
  expect(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.body-image-viewer')), point)).toBe(true);
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('dialog.workspace-project-dialog[open]')).toHaveCount(0);
  await expect(page.getByRole('menu', { name: '项目菜单', exact: true })).toBeHidden();
  await viewer.getByRole('button', { name: '关闭大图', exact: true }).click();
});

test('1360px 缩至 760px 后活动页签保留，隐藏焦点返回活动页签', async ({ page, workspace }) => {
  for (let i = 0; i < 9; i++) {
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: crypto.randomUUID(),
      type: 'project.create', expected: null, payload: { workspaceDirectory: { mode: 'default' }, name: '溢出时检查可见的长项目名称' + i } });
  }
  await page.reload();
  const workbench = page.locator('.workspace');
  const tabs = page.getByRole('tablist', { name: '研究项目' });
  const selected = tabs.getByRole('tab', { selected: true });
  const selectedId = (await selected.getAttribute('data-project-id'))!;
  await expect(tabs.getByRole('tab')).not.toHaveCount(0);
  await selected.focus();
  await page.keyboard.press('End');
  await expect(tabs.getByRole('tab').last()).toBeFocused();
  await expect(selected).toHaveAttribute('aria-selected', 'true');
  await page.setViewportSize({ width: 760, height: 900 });
  await expect(workbench).toHaveAttribute('data-compact-topbar', 'true');
  await expect(tabs.getByRole('tab')).toHaveCount(1);
  await expect(selected).toHaveAttribute('data-project-id', selectedId);
  await expect(selected).toBeInViewport({ ratio: 1, timeout: 2000 });
  await expect(selected).toBeFocused();
});

test('写字板打开时顶栏导出菜单可真实命中和下载', async ({ page, workspace }) => {
  await place(page, '写字板打开时导出的卡片');
  await page.getByRole('button', { name: '编辑正文', exact: true }).click();
  await expect(page.getByRole('complementary', { name: '写字板' })).toBeVisible();
  await openExportMenu(page);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 5000 }),
    page.getByRole('menuitem', { name: '下载可读摘要（Markdown）', exact: true }).click({ timeout: 2000 }),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.md$/);
  expect((await workspace.state()).cards.map(card => card.title)).toEqual(['写字板打开时导出的卡片']);
});

test('写字板打开时关闭搜索，顶栏的搜索记录失败入口可点击重试', async ({ page, workspace }) => {
  await place(page, '搜索记录与写字板');
  expect((await workspace.state()).cards).toHaveLength(1);
  await page.getByRole('button', { name: '编辑正文', exact: true }).click();
  await expect(page.getByRole('complementary', { name: '写字板' })).toBeVisible();
  let fails = true;
  const recordIds: string[] = [];
  await page.route('**/api/mapping/execute', route => {
    const command = route.request().postDataJSON();
    if (command.type !== 'search.record') return route.continue();
    recordIds.push(command.commandId);
    return fails ? route.abort('failed') : route.continue();
  });
  await page.getByRole('button', { name: '搜索当前项目卡片', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '搜索当前项目卡片' });
  await dialog.getByRole('searchbox', { name: '关键词' }).fill('搜索记录');
  await dialog.getByRole('button', { name: '关闭搜索', exact: true }).click();
  const retry = page.getByRole('button', { name: '重试保存搜索记录', exact: true });
  await expect(dialog).toBeHidden();
  await expect(retry).toBeVisible();
  fails = false;
  await retry.click({ timeout: 2000 });
  await expect(retry).toBeHidden();
  expect(recordIds).toHaveLength(2);
  expect(recordIds[1]).toBe(recordIds[0]);
});

test('1360px 和 760px 的撤销和重做提示均处于工作台顶栏下方', async ({ page, workspace }) => {
  await place(page, '需要撤销并恢复的研究卡片');
  const topbar = page.locator('.topbar');
  const notice = page.locator('.history-notice');
  for (const width of [1360, 760]) {
    await page.setViewportSize({ width, height: 900 });
    for (const action of ['撤销', '重做']) {
      await page.locator('.canvas-history-tools').getByRole('button', { name: action, exact: true }).click();
      await expect(notice).toContainText(action);
      const bar = (await topbar.boundingBox())!;
      const tip = (await notice.boundingBox())!;
      expect(tip.y).toBeGreaterThan(bar.y + bar.height);
    }
  }
  expect((await workspace.state()).cards).toHaveLength(1);
});

test('手机导航打开后同步发现撤权，解除背景隔离再还焦 Logo', async ({ page, workspace }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  await logo.click();
  const sheet = page.getByRole('dialog', { name: '项目导航' });
  await expect(sheet.getByRole('button', { name: /未命名研究/ })).toBeFocused();
  const denial = page.waitForResponse(response => response.url().includes('/changes?') && response.status() === 401);
  workspace.revoke();
  expect(await (await denial).json()).toMatchObject({ code: 'UNAUTHORIZED' });
  await expect(sheet).toBeHidden({ timeout: 3000 });
  await expect(logo).toBeFocused();
  await expect(page.getByText(/授权已失效，请从本机启动入口重新打开/)).toBeVisible();
});

for (const focus of ['页签', '项目行', '其它仍存活的控件']) {
  test(`真实撤权撤下项目；焦点原在${focus}`, async ({ page, workspace }) => {
    const toggle = page.getByRole('button', { name: '项目导航', exact: true });
    const create = page.getByRole('banner').getByRole('button', { name: '新建研究', exact: true });
    const tab = page.getByRole('tab', { selected: true });
    await toggle.click();
    const row = page.getByRole('complementary', { name: '项目导航' }).getByRole('button', { name: /未命名研究/ });
    const previouslyFocused = focus === '页签' ? tab : row;
    await previouslyFocused.focus();
    await expect(previouslyFocused).toBeFocused();
    if (focus === '其它仍存活的控件') await create.focus();
    workspace.revoke();
    await expect(page.getByText('授权已失效，请从本机启动入口重新打开；未确认草稿已保留', { exact: true })).toBeVisible();
    await expect(tab).toHaveCount(0);
    await expect(row).toHaveCount(0);
    await expect(focus === '其它仍存活的控件' ? create : toggle).toBeFocused({ timeout: 2000 });
  });
}

for (const focus of ['新建研究', '设置', '备份与恢复', '备份入口']) {
  test(`导航撤权时安全关闭并还焦 Logo · ${focus}`, async ({ page, workspace }) => {
    const logo = page.getByRole('button', { name: '项目导航', exact: true });
    const navigation = page.getByRole('complementary', { name: '项目导航' });
    const create = navigation.getByRole('button', { name: '新建研究' });
    const backup = navigation.getByRole('button', { name: '备份与恢复' });
    await logo.click();
    const writes: unknown[] = [];
    if (focus === '备份入口') await backup.focus();
    else if (focus === '备份与恢复' || focus === '设置') {
      await navigation.getByRole('button', { name: focus, exact: true }).click();
      await expect(page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '关闭', exact: true })).toBeFocused();
    } else {
      await page.route('**/api/mapping/execute', async route => {
        writes.push(route.request().postDataJSON());
        await route.fulfill({ status: 503, json: { message: '创建结果待确认' } });
      });
      await create.click();
      const dialog = page.getByRole('dialog', { name: '创建项目' });
      await dialog.getByRole('button', { name: '创建', exact: true }).click();
      await expect(dialog.getByRole('alert')).toHaveText('创建结果待确认');
      await dialog.getByRole('button', { name: '重试创建' }).focus();
    }
    const refusal = page.waitForResponse(response => response.url().includes('/changes?') && response.status() === 401);
    workspace.revoke();
    expect(await (await refusal).json()).toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(logo).toBeFocused();
    await expect(backup).toHaveCount(0);
    await expect(navigation.getByRole('region', { name: '工作台' })).toHaveCount(0);
    await expect(navigation.getByText('还没有研究项目')).toHaveCount(0);
    await expect(create).toBeDisabled();
    if (focus === '新建研究') {
      await expect(page.getByRole('button', { name: '重试保存', exact: true })).toBeDisabled();
      await create.press('Enter');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(writes).toHaveLength(1);
    }
  });
}

for (const focus of ['AI 整理记录', '公开查证记录', '外部 Agent 授权', '记录菜单项', '授权菜单项', '导出二级页', '导入项目包', '顶栏新建']) {
  test(`项目菜单真实撤权后撤下项目专属入口并保留安全焦点 · ${focus}`, async ({ page, workspace }) => {
    const menu = await openProjectMenu(page);
    const trigger = page.getByRole('button', { name: '项目菜单', exact: true });
    const create = page.getByRole('banner').getByRole('button', { name: '新建研究', exact: true });
    const importItem = menu.getByRole('menuitem', { name: '导入项目包', exact: true });
    if (focus === '导出二级页') {
      const exports = await openExportMenu(page);
      await expect(exports.getByRole('menuitem', { name: /下载可读摘要/ })).toBeFocused();
    } else if (focus === '顶栏新建') {
      await create.focus();
      await expect(create).toBeFocused();
    } else if (focus === '记录菜单项' || focus === '授权菜单项' || focus === '导入项目包') {
      const name = focus === '记录菜单项' ? '公开查证记录' : focus === '授权菜单项' ? '外部 Agent 授权' : focus;
      const entry = menu.getByRole('menuitem', { name });
      await entry.focus();
      await expect(entry).toBeFocused();
    } else {
      if (focus === '外部 Agent 授权') await openExternalAccess(page);
      else await menu.getByRole('menuitem', { name: focus }).click();
      await expect(page.getByRole('dialog', { name: focus }).getByRole('button', { name: /^关闭/ }).first()).toBeFocused();
    }
    const refusal = page.waitForResponse(response => response.url().includes('/changes?') && response.status() === 401);
    workspace.revoke();
    expect(await (await refusal).json()).toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(page.getByText(/授权已失效，请从本机启动入口重新打开/)).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('menu', { name: '导出当前项目' })).toBeHidden();
    await expect(focus === '导入项目包' ? importItem : focus === '顶栏新建' ? create : trigger).toBeFocused({ timeout: 2000 });
    if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
    await expect(menu.getByRole('menuitem')).toHaveText(['导入项目包']);
    await expect(menu.getByRole('heading')).toHaveText(['数据']);
  });
}

test('真实撤权同时撤下改名对话框和原项目名称，焦点返回项目导航', async ({ page, workspace }) => {
  const rename = page.getByRole('button', { name: '项目菜单', exact: true });
  await openRename(page);
  const dialog = page.getByRole('dialog', { name: '重命名项目', exact: true });
  const name = dialog.getByRole('textbox', { name: '项目名称', exact: true });
  await expect(name).toHaveValue('未命名研究');
  await expect(name).toBeFocused();
  const refusal = page.waitForResponse(response => response.url().includes('/api/mapping/') && response.status() === 401);
  workspace.revoke();
  expect(await (await refusal).json()).toMatchObject({ code: 'UNAUTHORIZED' });
  await expect(dialog).toHaveCount(0, { timeout: 2000 });
  await expect(rename).toBeVisible();
  await expect(page.getByRole('tab')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '项目导航', exact: true })).toBeFocused();
  await expect(page.getByText('授权已失效，请从本机启动入口重新打开；未确认草稿已保留', { exact: true })).toBeVisible();
});

test('改名对话框的 Tab 与 Shift+Tab 留在对话框，Esc 和保存恢复触发器焦点', async ({ page, workspace }) => {
  const rename = page.getByRole('button', { name: '项目菜单', exact: true });
  const dialog = page.getByRole('dialog', { name: '重命名项目' });
  const name = dialog.getByRole('textbox', { name: '项目名称', exact: true });
  const save = dialog.getByRole('button', { name: '保存名称', exact: true });
  const cancel = dialog.getByRole('button', { name: '取消', exact: true });
  await rename.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: '重命名当前项目', exact: true }).press('Enter');
  await expect(name).toBeFocused();
  for (const language of ['English', '简体中文']) {
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('button', { name: language })).toBeFocused();
  }
  await page.keyboard.press('Shift+Tab');
  await expect(save).toBeFocused({ timeout: 2000 });
  for (const language of ['简体中文', 'English']) {
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: language })).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(name).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(rename).toBeFocused();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: '重命名当前项目', exact: true }).press('Enter');
  await name.fill('焦点恢复后的项目名称');
  await page.keyboard.press('Tab');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(save).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(rename).toBeFocused();
  expect((await workspace.state()).project.name).toBe('焦点恢复后的项目名称');
});

test('改名对话框内非文本按钮的快捷键不会撤销画布，名称仍可原生撤销', async ({ page, workspace }) => {
  await place(page, '改名对话框后仍存在的卡片');
  const before = await workspace.state();
  const historyCommands: string[] = [];
  page.on('request', request => {
    if (!request.url().endsWith('/api/mapping/execute')) return;
    const type = request.postDataJSON().type;
    if (type === 'history.undo' || type === 'history.redo') historyCommands.push(type);
  });
  await openRename(page);
  const dialog = page.getByRole('dialog', { name: '重命名项目' });
  const name = dialog.getByRole('textbox', { name: '项目名称', exact: true });
  await name.press('Meta+a');
  await name.pressSequentially('新名称');
  await name.press('Meta+z');
  await expect(name).toHaveValue('新名');
  const historyRequest = page.waitForRequest(request => request.url().endsWith('/api/mapping/execute') &&
    ['history.undo', 'history.redo'].includes(request.postDataJSON().type), { timeout: 1000 }).catch(() => null);
  for (const label of ['取消', '保存名称']) {
    await dialog.getByRole('button', { name: label, exact: true }).press('Meta+z');
  }
  expect(await historyRequest).toBeNull();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await workspace.state()).toEqual(before);
  expect(historyCommands).toEqual([]);
});

test('聚焦保存按钮提交后等待改名回执，Tab 与 Esc 保持在活跃模态直到完成', async ({ page, workspace }) => {
  const rename = page.getByRole('button', { name: '项目菜单', exact: true });
  await openRename(page);
  const dialog = page.getByRole('dialog', { name: '重命名项目', exact: true });
  const name = dialog.getByRole('textbox', { name: '项目名称', exact: true });
  const save = dialog.getByRole('button', { name: '保存名称', exact: true });
  await name.fill('等待确认后命名');
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let acknowledged!: (status: number) => void;
  const acknowledgment = new Promise<number>(resolve => { acknowledged = resolve; });
  await page.route('**/api/mapping/execute', async route => {
    if (route.request().postDataJSON().type !== 'project.rename') return route.continue();
    const response = await route.fetch();
    acknowledged(response.status());
    await held;
    await route.fulfill({ response });
  });
  try {
    await save.focus();
    await page.keyboard.press('Enter');
    expect(await acknowledgment).toBe(200);
    await expect(save).toBeDisabled();
    await page.keyboard.press('Tab');
    await expect(dialog.locator(':focus')).toHaveCount(1, { timeout: 2000 });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(':focus')).toHaveCount(1);
  } finally { release(); }
  await expect(dialog).toHaveCount(0);
  await expect(rename).toBeFocused();
  expect((await workspace.state()).project.name).toBe('等待确认后命名');
});

for (const outcome of ['延迟', '失败']) {
  test(`改名已保存但项目列表${outcome}时，活动页签、导航与画布立即同步`, async ({ page, workspace }) => {
    const title = '完成改名后的长名称用于核对活动研究仍完整可见';
    for (let i = 0; i < 5; i++) {
      await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: crypto.randomUUID(),
        type: 'project.create', expected: null, payload: { workspaceDirectory: { mode: 'default' }, name: '用于形成横向溢出的独立研究名称' + i } });
    }
    await page.setViewportSize({ width: 760, height: 900 });
    await page.reload();
    const tabs = page.getByRole('tablist', { name: '研究项目' });
    const selected = page.locator('.project-tabs [aria-selected="true"]');
    await expect(tabs.getByRole('tab')).toHaveCount(1);
    const selectedId = (await selected.getAttribute('data-project-id'))!;
    await page.getByRole('button', { name: '项目导航', exact: true }).click();
    const navigation = page.locator('#project-navigation');
    const rename = page.getByRole('button', { name: '项目菜单', exact: true });
    await openRename(page);
    const name = page.getByRole('textbox', { name: '项目名称', exact: true });
    await name.fill(title);

    let release!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    let listRequests = 0;
    await page.route('**/api/mapping/projects', async route => {
      listRequests++;
      if (outcome === '失败') return route.abort('failed');
      await delayed;
      await route.continue();
    });
    try {
      const ack = page.waitForResponse(response => response.url().endsWith('/api/mapping/execute') &&
        response.request().postDataJSON().type === 'project.rename');
      await page.getByRole('button', { name: '保存名称', exact: true }).click();
      expect((await ack).status()).toBe(200);
      await expect.poll(() => listRequests).toBeGreaterThan(0);
      await expect(page.locator('#project-canvas')).toHaveAttribute('aria-label', title + '画布');
      await expect(selected.locator('.project-name')).toHaveText(title, { timeout: 2000 });
      await expect(selected).toHaveAttribute('data-project-id', selectedId);
      await expect(selected).toBeInViewport({ ratio: 1 });
    } finally { release(); }
    const dialog = page.getByRole('dialog', { name: '重命名项目', exact: true });
    if (outcome === '失败') {
      await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeEnabled();
      await page.keyboard.press('Escape');
    }
    await expect(dialog).toHaveCount(0);
    await page.getByRole('button', { name: '项目导航', exact: true }).click();
    await expect(navigation.locator('[aria-current="true"] .project-name')).toHaveText(title);
    await expect(tabs.getByRole('tab', { selected: true })).toHaveAccessibleName(title);
    await expect(page.getByRole('main')).toHaveAccessibleName(title + '画布');
  });
}

test("首屏读取研究失败后可通过重试重新加载原项目", async ({ page, workspace }) => {
  const { project } = await workspace.state();
  let reads = 0;
  await page.route(url => url.pathname === "/api/mapping/projects", async route => {
    if (route.request().method() === "GET" && ++reads === 1)
      await route.fulfill({ status: 503, json: { message: "首次读取项目列表暂不可用" } });
    else await route.continue();
  });
  await page.reload();
  await expect(page.getByRole("alert")).toHaveText("首次读取项目列表暂不可用");
  expect(reads).toBe(1);
  await page.getByRole("button", { name: "重试保存", exact: true }).click();
  await expect(page.getByRole("tab", { selected: true })).toHaveAttribute("data-project-id", project.id, { timeout: 3500 });
  await expect(page.getByRole("status")).toHaveText("已保存到本机");
  expect(reads).toBeGreaterThan(1);
});

test('设置跨宽窄窗口保留分类焦点，逐层退出保留原研究、画布和选区', async ({ page, workspace }) => {
  await place(page, '原研究选区', 540, 240);
  await page.getByRole('button', { name: '原研究选区', exact: true }).click();
  const viewport = page.locator('.react-flow__viewport');
  await page.getByRole('button', { name: '放大', exact: true }).click();
  await expect.poll(() => viewport.evaluate(node => new DOMMatrix(getComputedStyle(node).transform).a)).toBeGreaterThan(1);
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  await logo.click();
  const nav = page.locator('#project-navigation');
  const settings = nav.getByRole('button', { name: '设置', exact: true });
  const pin = nav.getByRole('button', { name: '保持展开' });
  await pin.click();
  const before = await workspace.state();
  const transform = await viewport.evaluate(node => getComputedStyle(node).transform);
  await settings.press('Enter');
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const close = dialog.getByRole('button', { name: '关闭' });
  const category = dialog.getByRole('button', { name: 'AI 与隐私说明' });
  const article = dialog.getByRole('article', { name: 'AI 与隐私说明' });
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(article.getByRole('link', { name: 'OpenAI API 数据控制' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('searchbox', { name: '搜索设置' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(category).toBeFocused();
  await expect(category).toHaveAttribute('aria-current', 'page');
  for (const text of ['OpenAI Responses API', '勾选的标题和正文文字', '每次任务单独授权', '不训练承诺',
    '零数据留存（ZDR）可选', '通常最多 30 天', 'store: false', '对应任务记录']) {
    await expect(article).toContainText(text);
  }
  await expect(dialog.getByRole('switch')).toHaveCount(0);
  await expect(dialog.getByText(/费用概览|费用汇总|恢复本页默认值/)).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 700 });
  const select = dialog.getByRole('combobox', { name: '设置分类' });
  await expect(select).toBeFocused();
  await expect(select.locator('option:checked')).toHaveText('AI 与隐私说明');
  expect(await article.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1360, height: 900 });
  await expect(category).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(settings).toBeFocused();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(logo).toBeFocused();
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
  expect(await viewport.evaluate(node => getComputedStyle(node).transform)).toBe(transform);
  expect(await workspace.state()).toEqual(before);
});

test('两处外观即时同步，工具提示关闭后保留名称与焦点，重开和新研究继承偏好', async ({ page, workspace }) => {
  await place(page, '保留卡片', 570, 275);
  const before = await workspace.state();
  const card = page.locator('.thought-card');
  const dock = page.locator('.canvas-tool-dock');
  const geometry = async () => [await card.boundingBox(), await dock.boundingBox(),
    await page.locator('.react-flow__viewport').evaluate(node => getComputedStyle(node).transform)];
  const original = await geometry();
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  const navigation = page.locator('#project-navigation');
  const quick = navigation.getByRole('button', { name: '偏好设置' });
  const settings = navigation.getByRole('button', { name: '设置', exact: true });
  const panel = page.locator('.workspace-settings');
  const tips = panel.getByRole('switch', { name: '工具提示' });
  const select = dock.getByRole('button', { name: '选择', exact: true });
  await select.hover();
  await expect(select.getByRole('tooltip')).toBeVisible();
  await logo.click();
  await quick.press('Enter');
  await expect(panel.getByRole('button', { name: '杏橙暖白', pressed: true })).toBeVisible();
  await expect(tips).toBeChecked();
  await panel.getByRole('button', { name: '雾蓝灰' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'mist');
  await tips.press('Space');
  await page.keyboard.press('Escape');
  await expect(quick).toBeFocused();
  await settings.click();
  const appearance = panel.getByRole('button', { name: '外观' });
  await appearance.click();
  await expect(appearance.locator('svg')).toBeVisible();
  await expect(panel.getByRole('button', { name: '雾蓝灰', pressed: true })).toBeVisible();
  await expect(tips).not.toBeChecked();
  await panel.getByRole('button', { name: '松绿深墨' }).click();
  await page.keyboard.press('Escape');
  await quick.click();
  await expect(panel.getByRole('button', { name: '松绿深墨', pressed: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(dock).toHaveCSS('background-color', 'rgb(30, 60, 53)');
  expect(await geometry()).toEqual(original);
  expect(await workspace.state()).toEqual(before);
  await select.press('Space');
  await expect(select).toBeFocused();
  await expect(select).toHaveAttribute('aria-pressed', 'true');
  await expect(select.getByRole('tooltip')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '放大', exact: true })).not.toHaveAttribute('title');
  await expect(logo).not.toHaveAttribute('title');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(card).toHaveCount(0);
  await createTestProject(page, '继承外观');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'pine');
  await workspace.restart();
  await workspace.open(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'pine');
  await page.setViewportSize({ width: 390, height: 700 });
  await logo.click();
  await settings.click();
  await panel.getByRole('combobox', { name: '设置分类' }).selectOption('appearance');
  await expect(tips).not.toBeChecked();
  await tips.click();
  await page.keyboard.press('Escape');
  await quick.click();
  await expect(tips).toBeChecked();
});

test('明暗跟随系统只影响显示，固定模式与主题独立记忆', async ({ page, workspace }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const root = page.locator('html');
  const panel = page.locator('.workspace-settings');
  const logo = page.getByRole('button', { name: '项目导航', exact: true });
  await logo.click();
  await page.getByRole('button', { name: '偏好设置', exact: true }).click();
  await expect(panel.getByRole('button', { name: '浅色', pressed: true })).toBeVisible();
  await panel.getByRole('button', { name: '跟随系统' }).click();
  await expect(root).toHaveAttribute('data-color-scheme', 'dark');
  await panel.getByRole('button', { name: '雾蓝灰' }).click();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveAttribute('data-color-scheme', 'light');
  await expect(root).toHaveAttribute('data-theme', 'mist');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await panel.getByRole('button', { name: '外观' }).click();
  await expect(panel.getByRole('button', { name: '跟随系统', pressed: true })).toBeVisible();
  const saved = page.waitForResponse(response => response.url().endsWith('/workspace/appearance')
    && response.request().postDataJSON()?.mode === 'dark');
  await panel.getByRole('button', { name: '深色' }).click();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect(root).toHaveAttribute('data-color-scheme', 'dark');
  await expect(root).toHaveAttribute('data-theme', 'mist');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.emulateMedia({ colorScheme: 'light' });
  await logo.click();
  await page.getByRole('button', { name: '偏好设置', exact: true }).click();
  await expect(panel.getByRole('button', { name: '深色', pressed: true })).toBeVisible();
  await expect(root).toHaveAttribute('data-color-scheme', 'dark');
});

test('先恢复关闭工具提示的偏好再加载项目，缩放按钮只保留辅助名称', async ({ page, workspace }) => {
  const response = await page.request.put(workspace.origin + '/api/workspace/appearance', {
    headers: { Origin: workspace.origin }, data: { tooltips: false },
  });
  expect(response.ok()).toBe(true);
  const gate = Promise.withResolvers<void>();
  await page.route('**/api/mapping/projects', async route => { await gate.promise; await route.continue(); }, { times: 1 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-hide-tooltips');
  gate.resolve();
  for (const name of ['放大', '缩小', '适应画布', '分享选区给外部 Agent', '复制对象引用']) {
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible();
    await expect(button).not.toHaveAttribute('title', { timeout: 2000 });
    if (await button.isDisabled()) await expect(button).toHaveAccessibleDescription(/.+/);
  }
});

for (const [width, exit] of [[760, '关闭偏好设置'], [390, '关闭偏好设置'], [1360, '切到隐私页']] as const)
  test(`${width}px 外观保存延迟失败仍可重试 · ${exit}`, async ({ page, workspace }) => {
    await page.setViewportSize({ width, height: 700 });
    const gate = Promise.withResolvers<void>();
    await page.route('**/api/workspace/appearance', async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      await gate.promise;
      await route.fulfill({ status: 500 });
    });
    const logo = page.getByRole('button', { name: '项目导航', exact: true });
    await logo.click();
    const nav = page.locator('#project-navigation');
    const settings = page.locator('.workspace-settings');
    const quick = exit === '关闭偏好设置';
    await nav.getByRole('button', { name: quick ? '偏好设置' : '设置', exact: true }).click();
    if (!quick) await settings.getByRole('button', { name: '外观' }).click();
    const sent = page.waitForRequest(request => request.url().endsWith('/workspace/appearance') && request.method() === 'PUT');
    await settings.getByRole('button', { name: '雾蓝灰' }).click();
    await sent;
    if (quick) await page.keyboard.press('Escape');
    else await settings.getByRole('button', { name: 'AI 与隐私说明' }).click();
    gate.resolve();
    const alert = page.getByRole('alert').filter({ hasText: '外观更改尚未保存' });
    await expect(alert).toBeInViewport({ timeout: 3000 });
    await page.unroute('**/api/workspace/appearance');
    if (quick && width > 520) {
      const pin = nav.getByRole('button', { name: '保持展开' });
      await pin.click();
      await expect(pin).toHaveAttribute('aria-pressed', 'true');
    }
    await alert.getByRole('button', { name: /重试/ }).press('Enter');
    await expect(alert).toBeHidden();
    if (quick) await expect(nav.getByRole('button', { name: '偏好设置' })).toBeFocused();
    else {
      await expect(settings.getByRole('button', { name: '关闭', exact: true })).toBeFocused();
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('Escape');
    await expect(logo).toBeFocused();
    const saved = await page.request.get(workspace.origin + '/api/workspace/appearance');
    expect(await saved.json()).toEqual({ theme: 'mist', mode: 'light', tooltips: true });
  });

for (const stage of ['提交', '读回']) {
  test(`工作台操作双语：改名${stage}首先报告 401，关闭对话框且禁止重发命令`, async ({ page, workspace }) => {
    const id = (await workspace.state()).project.id;
    const dialog = await openRename(page);
    await dialog.getByRole('textbox').fill('授权到期前的改名');
    await dialog.getByRole('button', { name: 'English' }).click();
    const denied = { status: 401, json: { code: 'UNAUTHORIZED', message: '授权失效' } };
    let writes = 0;
    await page.route('**/api/mapping/execute', route => {
      expect(route.request().postDataJSON().type).toBe('project.rename');
      writes++;
      return stage === '提交' ? route.fulfill(denied) : route.continue();
    });
    if (stage === '读回') await page.route('**/api/mapping/projects/' + id + '/map**', route => route.fulfill(denied));
    await page.getByRole('button', { name: 'Save name' }).click();
    await expect(page.getByText(/Access expired. Reopen the workspace from the local launch link/)).toBeVisible();
    await expect(page.locator('dialog.workspace-project-dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Project navigation', exact: true })).toBeFocused();
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeDisabled();
    expect(writes).toBe(1);
  });
}

for (const stage of ['目标画布', '项目列表']) {
  test(`工作台操作双语：切换时项目 403 保留当前项目，${stage}首先报告 401 才撤下`, async ({ page, workspace }) => {
    const id = (await workspace.state()).project.id;
    await createTestProject(page, '切换前的项目');
    const target = page.locator(`.project-tabs [data-project-id="${id}"]`);
    const map = '**/api/mapping/projects/' + id + '/map**';
    await page.route(map, route => route.fulfill({ status: 403, json: { code: 'PROJECT_FORBIDDEN', message: '没有此项目的访问授权' } }), { times: 1 });
    await target.click();
    await expect(page.getByText(/项目切换失败，请重新选择项目重试/)).toBeVisible();
    await expect(page.getByRole('tab', { selected: true })).toContainText('切换前的项目');
    await page.route(stage === '目标画布' ? map : '**/api/mapping/projects', route =>
      route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED', message: '授权失效' } }));
    await target.click();
    await expect(page.getByText(/授权已失效，请从本机启动入口重新打开/)).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '项目导航', exact: true })).toBeFocused();
  });
}

test('固定导航切换失败时错误留在导航内，英文入口完整且可原地重试', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  await createTestProject(page, '原研究');
  const nav = page.locator('#project-navigation');
  const logo = page.locator('.workspace-brand');
  await logo.click();
  await nav.getByRole('button', { name: '语言', exact: true }).click();
  await nav.getByRole('button', { name: 'English', exact: true }).click();
  await nav.getByRole('button', { name: 'Keep open' }).click();
  const target = nav.locator(`[data-project-id="${project.id}"]`);
  await page.setViewportSize({ width: 521, height: 220 });
  await page.route(`**/projects/${project.id}/map?view=index*`, route =>
    route.fulfill({ status: 503, json: { message: '目标项目暂时无法读取' } }), { times: 1 });
  await target.press('Enter');
  const alert = nav.getByRole('alert');
  await expect(alert).toContainText('目标项目暂时无法读取');
  for (const height of [220, 240, 360, 361]) {
    await page.setViewportSize({ width: 521, height });
    await expect(target).toBeFocused();
    await expect(alert).toBeInViewport({ ratio: 1 });
    const panel = (await nav.boundingBox())!;
    const error = (await alert.boundingBox())!;
    expect(error.y + error.height).toBeLessThanOrEqual(panel.y + panel.height);
    expect(await nav.locator('.project-nav-workspace > button').evaluateAll(buttons => buttons.every(button => {
      const range = document.createRange();
      range.selectNodeContents(Array.from(button.children).find(child => child.getClientRects().length > 0) ?? button);
      return range.getClientRects().length === 1;
    }))).toBe(true);
  }
  await page.keyboard.press('Enter');
  await expect(target).toHaveAttribute('aria-current', 'true');
  await expect(alert).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(logo).toBeFocused();
});

test.describe('固定导航与 Codex 侧栏并排', () => {
  test.use({ hasTouch: true });
  test('极矮触屏快捷栏和样式保留独立命中区，放宽后导航也避开摘要', async ({ page, workspace: _workspace }) => {
    await page.route('**/api/agent-chat/status*', route => route.fulfill({ json: { loggedIn: false, modelAvailable: false } }));
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).tap();
    await page.locator('.chat-divider').press('End');
    await page.locator('.workspace-brand').tap();
    const nav = page.locator('#project-navigation');
    await nav.getByRole('button', { name: '语言', exact: true }).tap();
    await nav.getByRole('button', { name: 'English', exact: true }).tap();
    await nav.getByRole('button', { name: 'Keep open' }).tap();
    for (const [width, height, chatWidth] of [[800, 220, 400], [1220, 375, 520]] as const) {
      await page.setViewportSize({ width, height });
      await expect(page.locator('.chat-divider')).toHaveAttribute('aria-valuenow', String(chatWidth));
      const quick = page.locator('.canvas-quick-tools');
      const left = (await (width === 800 ? quick : nav).boundingBox())!;
      const styles = (await page.locator('.connector-style-panel').boundingBox())!;
      expect(left.x + left.width).toBeLessThanOrEqual(styles.x);
      const more = quick.getByRole('button').last();
      expect((await more.boundingBox())!.width).toBeGreaterThanOrEqual(44);
      expect(await more.evaluate(button => {
        const box = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(box.right - 0.5, box.top + box.height / 2));
      })).toBe(true);
      // tap 相对内边距定位，扣除左侧 1px 边框后落在按钮最右像素。
      await more.tap({ position: { x: 42, y: 21 }, trial: true });
    }
  });
});

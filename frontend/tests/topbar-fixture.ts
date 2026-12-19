import { expect, type Page } from '@playwright/test';

// 64/104px 仍是菜单和侧栏的避让高度，不能再从画布高度中扣除。
export async function expectFloatingTopbar(page: Page, width: number) {
  const banner = page.locator('.topbar');
  await expect(banner).toHaveCSS('height', width > 850 ? '64px' : '104px');
  await expect(banner).toHaveCSS('pointer-events', 'none');
  await expect(banner).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect((await page.locator('#project-canvas').boundingBox())!.y).toBe(0);
}

export async function openProjectMenu(page: Page) {
  const trigger = page.getByRole('button', { name: '项目菜单', exact: true });
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  const menu = page.getByRole('menu', { name: '项目菜单', exact: true });
  const back = page.getByRole('menuitem', { name: '返回项目菜单', exact: true });
  if (await back.isVisible()) await back.click();
  await expect(menu).toBeVisible();
  return menu;
}

export async function openExportMenu(page: Page) {
  const menu = await openProjectMenu(page);
  await menu.getByRole('menuitem', { name: '导出…', exact: true }).click();
  const exportMenu = page.getByRole('menu', { name: '导出当前项目', exact: true });
  await expect(exportMenu).toBeVisible();
  return exportMenu;
}

export async function openExternalAccess(page: Page) {
  const menu = await openProjectMenu(page);
  await menu.getByRole('menuitem', { name: '外部 Agent 授权', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '外部 Agent 授权', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

export async function openRename(page: Page) {
  const menu = await openProjectMenu(page);
  await menu.getByRole('menuitem', { name: '重命名当前项目', exact: true }).click();
  return page.getByRole('dialog', { name: '重命名项目', exact: true });
}

export async function openImport(page: Page) {
  const menu = await openProjectMenu(page);
  await menu.getByRole('menuitem', { name: '导入项目包', exact: true }).click();
}

export async function selectProject(page: Page, projectId: string) {
  const tab = page.locator(`.project-tabs [data-project-id="${projectId}"]`);
  if (await tab.isVisible()) await tab.click();
  else {
    const navigation = page.getByRole('button', { name: '项目导航', exact: true });
    if (await navigation.getAttribute('aria-expanded') !== 'true') await navigation.click();
    await page.locator(`.project-nav-list [data-project-id="${projectId}"]`).click();
  }
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

import { test, expect } from './writing-board-fixture';

test('工具锁定开关和 Q 说明分列，查阅不会切换工具', async ({ page, workspace }) => {
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const search = dialog.getByRole('searchbox', { name: '搜索设置' });
  await search.fill('工具锁定');
  const results = dialog.getByRole('navigation').getByRole('button');
  await expect(results).toHaveCount(2, { timeout: 3000 });
  await results.filter({ hasText: '画布与操作' }).click();
  const lock = dialog.getByRole('switch', { name: '工具锁定' });
  await expect(lock).not.toBeChecked();
  await search.fill('工具锁定');
  await results.filter({ hasText: '快捷键' }).click();
  const row = dialog.getByRole('row', { name: /工具锁定.*Q/ });
  await expect(row).toBeFocused();
  await search.pressSequentially('q');
  await search.press('Enter');
  await expect(row).toBeFocused();
  await expect(row).not.toHaveCSS('box-shadow', 'none');
  await expect(dialog.getByRole('article').getByRole('button')).toHaveCount(0);
  await dialog.getByRole('button', { name: '画布与操作' }).click();
  await expect(lock).not.toBeChecked();
});

test('快捷键页和设置搜索共用组合键匹配，定位时清除页内筛选', async ({ page, workspace }) => {
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const dialog = page.locator('.workspace-settings');
  await dialog.getByRole('button', { name: '快捷键' }).click();
  const filter = dialog.getByRole('searchbox', { name: '搜索快捷键' });
  await expect(filter).toBeVisible({ timeout: 3000 });
  for (const query of ['Cmd + Shift + G', 'Ctrl Shift G', '⌘⇧G', '取消组合']) {
    await filter.fill(query);
    await expect(dialog.getByRole('row')).toHaveCount(1);
    await expect(dialog.getByRole('row')).toContainText('取消组合');
  }
  await page.setViewportSize({ width: 345, height: 570 });
  const global = dialog.getByRole('searchbox', { name: '搜索设置' });
  for (const [query, name] of [['Command + F', '正文内查找'], ['Ctrl G', '组合'], ['Space', '临时平移'], ['q', '工具锁定']] as const) {
    await global.fill(query);
    await global.press('Enter');
    await expect(filter).toHaveValue('');
    const row = dialog.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport({ ratio: 1 });
  }
  await filter.fill('q');
  await global.fill('无此项');
  await global.clear();
  await expect(filter).toHaveValue('q', { timeout: 1500 });
  await filter.focus();
  await filter.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(filter).toBeFocused();
  await dialog.getByRole('combobox').selectOption('appearance');
  await dialog.getByRole('button', { name: 'English' }).click();
  await dialog.getByRole('combobox', { name: 'Settings categories' }).selectOption('shortcuts');
  const en = dialog.getByRole('searchbox', { name: 'Search shortcuts' });
  const englishSearch = dialog.getByRole('searchbox', { name: 'Search settings' });
  await englishSearch.fill('Q');
  await englishSearch.press('Enter');
  await expect(dialog.getByRole('row', { name: /Tool lock.*Q/ })).toBeFocused();
  await en.fill('ungroup');
  await expect(dialog.getByRole('row')).toContainText('Shift');
  expect(await dialog.getByRole('article').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await en.fill('unknown shortcut');
  await expect(dialog.getByRole('status')).toBeVisible();
});

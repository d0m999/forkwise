import { expect, test } from './writing-board-fixture';

test('首次匹配按浏览器顺序，手动选择当前语言后重开优先使用该语言', async ({ page, workspace }) => {
  for (const [languages, expected] of [
    [['fr-FR', 'ja'], 'zh-CN'],
    [['fr', 'zh-Hant', 'en'], 'zh-CN'],
    [['fr', 'en-GB', 'zh'], 'en'],
  ] as const) {
    const tab = await page.context().newPage();
    await tab.addInitScript(tags => Object.defineProperty(navigator, 'languages', { value: tags }), languages);
    await workspace.open(tab, expected === 'en' ? 'Saved locally' : '已保存到本机');
    await expect(tab.locator('html')).toHaveAttribute('lang', expected);
    if (expected === 'en') {
      const logo = tab.getByRole('button', { name: 'Project navigation', exact: true });
      await expect(logo).toHaveAttribute('title', 'Project navigation');
      await logo.click();
      await tab.getByRole('button', { name: 'Language', exact: true }).press('Enter');
      const options = tab.getByRole('group', { name: 'Interface language' });
      await expect(options.getByRole('button')).toHaveText(['简体中文', 'English']);
      const saved = tab.waitForResponse(response => response.url().endsWith('/api/workspace/appearance') &&
        response.request().method() === 'PUT' && response.status() === 204);
      await options.getByRole('button', { name: 'English', pressed: true }).click();
      await saved;
    }
    await tab.close();
  }
  await workspace.restart();
  await workspace.open(page, 'Saved locally');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('导航与设置同一选择，原地切换、失败重试和项目内容保留', async ({ page, workspace }) => {
  const before = await workspace.state();
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  const nav = page.locator('#project-navigation');
  await nav.getByRole('button', { name: '语言' }).press('Enter');
  await page.keyboard.press('Tab');
  await expect(nav.getByRole('button', { name: '简体中文', pressed: true })).toBeFocused();
  await page.route('**/api/workspace/appearance', route => route.fulfill({ status: 503 }), { times: 1 });
  await nav.getByRole('button', { name: 'English' }).click();
  await expect(nav.getByRole('alert')).toContainText('Appearance changes haven’t been saved');
  await expect(nav.getByRole('button', { name: 'English', pressed: true }).locator('svg')).toBeVisible();
  await nav.getByRole('button', { name: 'Retry saving appearance' }).click();
  await expect(nav.getByRole('alert')).toHaveCount(0);
  await nav.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.locator('.workspace-settings');
  await expect(dialog).toHaveAccessibleName('Settings');
  await expect(dialog.getByRole('heading', { name: 'How OpenAI retains data' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Appearance' }).click();
  await expect(dialog.getByRole('button', { name: 'English', pressed: true })).toBeVisible();
  await dialog.getByRole('button', { name: '简体中文' }).press('Space');
  await expect(dialog).toHaveAccessibleName('设置');
  await expect(dialog.getByRole('button', { name: '简体中文', pressed: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await nav.getByRole('button', { name: '语言' }).click();
  await expect(nav.getByRole('button', { name: '简体中文', pressed: true })).toBeVisible();
  expect(await workspace.state()).toEqual(before);
});

test('键盘选中语言后点击入口收起，焦点回到入口并可继续退出导航', async ({ page, workspace: _workspace }) => {
  const nav = page.locator('#project-navigation');
  const toggle = nav.getByRole('button', { name: '语言', exact: true });
  await page.getByRole('button', { name: '项目导航', exact: true }).press('Enter');
  await toggle.press('Enter');
  await page.keyboard.press('Tab');
  await expect(nav.getByRole('button', { name: '简体中文' })).toBeFocused();
  await toggle.click();
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Escape');
  await expect(nav).toBeHidden();
});

test('语言保存被拒时说明权限与未保存状态，收起选项并停用入口', async ({ page, workspace: _workspace }) => {
  const nav = page.locator('#project-navigation');
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await nav.getByRole('button', { name: '语言', exact: true }).click();
  let writes = 0;
  await page.route('**/api/workspace/appearance', route => {
    writes++;
    return route.fulfill({ status: 403 });
  });
  await nav.getByRole('button', { name: 'English' }).press('Space');
  await expect(nav.getByRole('alert')).toContainText(/无权.*未保存/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await expect(nav.getByRole('button', { name: 'English' })).toHaveCount(0);
  const toggle = nav.getByRole('button', { name: '语言', exact: true });
  await expect(toggle).toBeDisabled();
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(writes).toBe(1);
});

for (const retry of [false, true]) {
  test(`设置中${retry ? '重试' : '保存'}被拒后恢复已确认的英文并还焦关闭按钮`, async ({ page, workspace }) => {
    await page.getByRole('button', { name: '项目导航', exact: true }).click();
    await page.getByRole('button', { name: '设置', exact: true }).click();
    const dialog = page.locator('.workspace-settings');
    await dialog.getByRole('button', { name: '外观', exact: true }).click();
    const endpoint = workspace.origin + '/api/workspace/appearance';
    const saved = page.waitForResponse(response => response.url() === endpoint && response.status() === 204);
    await dialog.getByRole('button', { name: 'English' }).press('Space');
    await saved;
    let writes = 0;
    await page.route(endpoint, route => {
      writes++;
      return route.fulfill({ status: retry && writes === 1 ? 503 : 403 });
    });
    await dialog.getByRole('button', { name: '简体中文' }).press('Space');
    if (retry) await dialog.getByRole('button', { name: '重试保存外观' }).press('Enter');
    await expect(dialog.getByRole('alert')).toContainText(/permission.*weren’t saved/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
    expect(writes).toBe(retry ? 2 : 1);
    expect(await (await page.request.get(endpoint)).json()).toMatchObject({ language: 'en' });
  });
}

import { createTestProject } from './project-fixture';
import { test, expect, place } from './writing-board-fixture';

test('搜索设置从隐私说明定位外观，保留原值', async ({ page, workspace }) => {
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const search = dialog.getByRole('searchbox', { name: '搜索设置' });
  await expect(search).toBeVisible({ timeout: 3000 });
  await search.fill('工具提');
  await dialog.getByRole('button', { name: /工具提示.*工作台.*外观/ }).click();
  await expect(search).toHaveValue('');
  await expect(dialog.getByRole('button', { name: '外观' })).toHaveAttribute('aria-current', 'page');
  const toggle = dialog.getByRole('switch', { name: '工具提示' });
  await expect(toggle).toBeFocused();
  await expect(toggle).toBeInViewport({ ratio: 1 });
  await expect(toggle).toBeChecked();
});

test('同名设置按工具区分，窄窗键盘定位不改样式或研究搜索历史', async ({ page, workspace }) => {
  const project = await page.getByRole('tab', { selected: true }).getAttribute('data-project-id');
  const history = async () => (await page.request.get(workspace.origin + '/api/mapping/projects/' + project + '/search-state')).json();
  const before = await history();
  const writes: string[] = [];
  page.on('request', request => {
    if (request.method() !== 'GET' && /appearance|backup|search-state/.test(request.url())) writes.push(request.method());
  });
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const search = dialog.getByRole('searchbox');
  await search.fill('不透明度');
  const results = dialog.getByRole('navigation').getByRole('button');
  await expect(results).toHaveCount(4, { timeout: 3000 });
  await results.filter({ hasText: '普通笔' }).click();
  await expect(dialog.getByRole('button', { name: '普通笔', pressed: true })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 560 });
  await search.fill('不透明度');
  await search.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: '荧光笔', pressed: true })).toBeVisible();
  const opacity = dialog.getByRole('combobox', { name: '不透明度' });
  await expect(opacity).toBeFocused();
  await expect(opacity).toBeInViewport({ ratio: 1 });
  await opacity.click({ trial: true });
  for (const term of ['费用概览', project!]) {
    await search.fill(term);
    await expect(dialog.getByRole('status')).toHaveText('没有匹配的设置');
  }
  await search.clear();
  await expect(dialog.getByRole('button', { name: '荧光笔', pressed: true })).toBeVisible();
  await search.fill('工具锁定');
  await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(search).toHaveValue('工具锁定');
  await search.press('Enter');
  await expect(dialog.getByRole('switch', { name: '工具锁定' })).not.toBeChecked();
  await expect(dialog.getByRole('switch', { name: '工具锁定' })).toBeFocused();
  await search.fill('单独授权');
  await search.press('Enter');
  await expect(dialog.getByRole('heading', { name: '每次任务单独授权' })).toBeInViewport();
  expect(await history()).toEqual(before);
  expect(writes).toEqual([]);
});

test('窄窗英文长名称可读，重复查找可重新定位，拒绝访问时只查隐私标题', async ({ page, workspace }) => {
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const dialog = page.locator('.workspace-settings');
  await dialog.getByRole('button', { name: '外观' }).click();
  const saved = page.waitForResponse(response => response.url().endsWith('/workspace/appearance') && response.status() === 204);
  await dialog.getByRole('button', { name: 'English' }).click();
  await saved;
  await page.setViewportSize({ width: 340, height: 520 });
  const search = dialog.getByRole('searchbox', { name: 'Search settings' });
  for (let i = 0; i < 2; i++) {
    await search.fill('FULL CARD');
    const result = dialog.getByRole('button', { name: /Require full card selection.*Editor/ });
    expect(await result.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await result.click();
    const toggle = dialog.getByRole('switch', { name: 'Require full card selection' });
    await expect(toggle).toBeFocused();
    await expect(toggle).toBeInViewport({ ratio: 1 });
    await expect(toggle).not.toHaveCSS('box-shadow', 'none');
    await toggle.click({ trial: true });
    await dialog.getByRole('article').evaluate(node => { node.scrollTop = node.scrollHeight; });
  }
  await page.route('**/api/workspace/appearance', route => route.fulfill({ status: 403 }));
  await page.setViewportSize({ width: 1200, height: 760 });
  await page.reload();
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await dialog.getByRole('searchbox').fill('工具提示');
  await expect(dialog.getByRole('status')).toHaveText('没有匹配的设置');
  await dialog.getByRole('searchbox').fill('单次任务记录');
  await expect(dialog.getByRole('button', { name: /单次任务记录.*隐私/ })).toBeVisible();
});

test('工作台备份分类和搜索只定位同一页，范围说明可查，缺少依赖时不能创建或恢复', async ({ page, workspace }) => {
  const endpoint = workspace.origin + '/api/workspace/backup';
  let reads = 0;
  await page.route(endpoint, route => {
    if (++reads === 1) return route.fulfill({ status: 503, json: { message: '无法读取备份设置。' } });
    return route.fulfill({ json: {
      version: 'test', records: [], backupBlockedReason: '找不到 age。', restoreBlockedReason: '找不到 age。',
    } });
  });
  const writes: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/api/workspace/backup') && request.method() !== 'GET') writes.push(request.url());
  });
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const category = dialog.getByRole('button', { name: '备份与恢复', exact: true });
  await category.click({ timeout: 3000 });
  const backup = dialog.getByRole('article', { name: '备份与恢复' });
  await expect(backup.getByRole('alert')).toContainText('无法读取备份设置。');
  await expect(backup).not.toContainText('暂无成功备份记录', { timeout: 1000 });
  await backup.getByRole('button', { name: '重试' }).click();
  await expect(backup).toContainText('1 项研究');
  await expect(backup).toContainText('暂无成功备份记录');
  await expect(backup).toContainText('找不到 age');
  await expect(backup.getByRole('button', { name: '立即备份' })).toBeDisabled();
  await backup.getByRole('button', { name: '备份范围' }).click();
  for (const text of ['所有已保存的研究', '版本', '历史', '可备份原件', '受限材料', '索引', '缺口',
    'research.sqlite', '外部工作目录', '外部对话', '未保存草稿', '访问凭据', '任务凭据', '恢复密钥',
    '自动备份', '本机备份']) await expect(backup).toContainText(text);
  await backup.getByRole('button', { name: '从文件恢复' }).click();
  await expect(backup.getByLabel('加密备份文件')).toBeDisabled();
  for (const term of ['备份', '恢复']) {
    await dialog.getByRole('button', { name: '外观', exact: true }).click();
    await dialog.getByRole('searchbox').fill(term);
    await dialog.getByRole('button', { name: /备份与恢复.*工作台/ }).click();
    await expect(category).toHaveAttribute('aria-current', 'page');
    await expect(backup.locator('.setting-match')).toBeFocused();
    await expect(page.locator('dialog[open]')).toHaveCount(1);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(writes).toEqual([]);
});

test.describe('备份页面返回研究', () => {
  test.use({ codexStreamingFixture: true });

  test('Logo 直达备份页并关闭后保留研究、视口、缩放和对话草稿', async ({ page, workspace }) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await place(page, '原研究', 400, 240);
    await button('Codex 对话').click();
    await button('新建对话').click();
    const draft = page.getByRole('textbox', { name: '消息' });
    await draft.fill('尚未发送的草稿');
    const viewport = page.locator('.react-flow__viewport');
    await button('放大').click();
    await expect.poll(() => viewport.evaluate(node => new DOMMatrix(getComputedStyle(node).transform).a)).toBeGreaterThan(1);
    const transform = await viewport.evaluate(node => getComputedStyle(node).transform);
    const before = await workspace.state();
    const url = page.url();
    const requests: string[] = [];
    await page.route(workspace.origin + '/api/workspace/backup**', route => {
      requests.push(route.request().method() + ' ' + new URL(route.request().url()).pathname);
      return route.fulfill({ json: { version: 'test', backupBlockedReason: null, restoreBlockedReason: null } });
    });
    await button('项目导航').click();
    const trigger = page.locator('#project-navigation').getByRole('button', { name: '备份与恢复' });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: '设置', exact: true });
    await expect(dialog.getByRole('article', { name: '备份与恢复' })).toContainText('1 项研究');
    await expect(dialog.getByRole('button', { name: '立即备份' })).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(draft).toHaveText('尚未发送的草稿');
    expect(page.url()).toBe(url);
    expect(await viewport.evaluate(node => getComputedStyle(node).transform)).toBe(transform);
    expect(await workspace.state()).toEqual(before);
    expect(requests).toEqual(['GET /api/workspace/backup']);
  });
});

test('工作台备份在另一研究重开时仍提示独立文字草稿', async ({ page, workspace }) => {
  const destination = page.url();
  await createTestProject(page, '草稿所在研究');
  await page.getByRole('button', { name: '文字', exact: true }).click();
  await page.locator('.react-flow__pane').click({ position: { x: 300, y: 300 } });
  const editor = page.getByRole('textbox', { name: '独立文字' });
  await editor.fill('原文字');
  await editor.press('Escape');
  await expect(editor).toHaveCount(0);
  await page.route('**/api/mapping/execute', route =>
    route.request().postDataJSON().type === 'text.edit' ? route.abort() : route.continue());
  await page.locator('.canvas-text-content').dblclick();
  await editor.fill('断网后的文字');
  await editor.press('Escape');
  await expect(page.getByRole('status')).toHaveText('文字保存未完成');
  await page.reload();
  const recover = page.getByRole('button', { name: '恢复独立文字草稿', exact: true });
  await expect(recover).toBeVisible();
  await page.goto(destination);
  await page.reload();
  await expect(page.getByRole('tab', { selected: true })).not.toContainText('草稿所在研究');
  await expect(recover).toHaveCount(0);
  const endpoint = workspace.origin + '/api/workspace/backup';
  await page.route(endpoint, route => route.fulfill({ json: {
    version: 'test', needsKey: false, records: [], backupBlockedReason: null, restoreBlockedReason: null,
  } }));
  let creates = 0;
  await page.route(endpoint + '/create', route => { creates++; return route.abort(); });
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '备份与恢复', exact: true }).click();
  const backup = page.locator('.workspace-backup');
  await backup.getByRole('button', { name: '立即备份' }).click();
  await expect(backup).toContainText('画布编辑或尚未确认的操作', { timeout: 3000 });
  expect(creates).toBe(0);
});

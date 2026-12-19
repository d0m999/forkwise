import { expect, test } from './writing-board-fixture';
import { seedConnectorCard } from './connector-ui-fixture';

test('手机导航切换语言后，退出导航即恢复卡片间的连线', async ({ page, workspace }) => {
  const a = await seedConnectorCard(page, workspace, 'first', 30, 150);
  const b = await seedConnectorCard(page, workspace, 'second', 30, 480);
  const projectId = (await workspace.state()).project.id;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.create', expected: null,
    payload: { id: 'pair', start: { kind: 'bound', itemId: a.item.id, side: 'bottom' },
      end: { kind: 'bound', itemId: b.item.id, side: 'top' } } });
  await page.setViewportSize({ width: 390, height: 810 });
  await page.reload();
  const line = page.locator('svg[data-connector-id="pair"]');
  await expect(line).toBeInViewport();
  const nav = page.getByRole('dialog', { name: /项目导航|Project navigation/ });
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await nav.getByRole('button', { name: '语言', exact: true }).click();
  await nav.getByRole('button', { name: 'English', exact: true }).click();
  await expect(nav).toHaveAccessibleName('Project navigation');
  await expect(page.locator('.workspace-main')).toHaveJSProperty('inert', true);
  await expect(line).toBeInViewport();
  await line.focus();
  await expect(line).not.toBeFocused();
  await page.keyboard.press('Escape');
  if (await nav.isVisible()) await page.keyboard.press('Escape');
  await expect(nav).toBeHidden();
  await expect(line).toBeInViewport();
  await line.focus();
  await expect(line).toBeFocused();
});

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

test.describe('工作台操作双语', () => {
  test.use({ hasTouch: true });

  test('窄窗新建与改名保留输入、同名项目按目录区分，切换不重复操作', async ({ page, workspace }) => {
    const original = (await workspace.state()).project;
    const writes: string[] = [];
    let downloads = 0;
    page.on('download', () => downloads++);
    page.on('request', request => {
      const path = new URL(request.url()).pathname;
      // 外部导出渲染器会独立轮询待办，即使本次没有任何导出。
      if (request.method() !== 'GET' && path !== '/api/workspace/appearance' && path !== '/api/workspace/external-exports/claim')
        writes.push(request.postDataJSON()?.type ?? request.url());
    });
    await page.setViewportSize({ width: 360, height: 610 });
    await page.getByRole('button', { name: '项目导航', exact: true }).tap();
    await page.locator('#project-navigation').getByRole('button', { name: '新建研究' }).tap();
    const dialog = page.locator('dialog.new-project-dialog[open]');
    const draft = 'Long project name 研究 '.repeat(8).trim();
    const input = dialog.getByRole('textbox');
    await input.fill(draft);
    await dialog.getByRole('button', { name: 'English' }).tap();
    await expect(dialog).toHaveAccessibleName('Create project');
    await expect(input).toHaveValue(draft);
    await expect(dialog.locator('output')).toHaveText('~/Documents/见岔/' + draft);
    expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await dialog.getByRole('button', { name: 'Cancel' }).tap();
    expect(writes).toEqual([]);
    const logo = page.getByRole('button', { name: 'Project navigation', exact: true });
    const nav = page.locator('#project-navigation');
    if (!await nav.isVisible()) await logo.tap();
    await nav.getByRole('button', { name: 'New project' }).tap();
    await input.fill(original.name);
    await dialog.getByRole('button', { name: 'Create', exact: true }).tap();
    await expect(dialog.getByRole('alert')).toContainText('PROJECT_DIRECTORY_CONFLICT');
    await dialog.getByRole('button', { name: '简体中文' }).press('Space');
    await expect(dialog.getByRole('alert')).toContainText('已绑定其他项目');
    await expect(input).toHaveValue(original.name);
    expect(writes).toEqual(['project.create']);
    await input.fill('另一个文件夹 Another');
    await dialog.getByRole('button', { name: '创建', exact: true }).tap();
    await expect(dialog).toHaveCount(0);
    const selected = page.getByRole('tab', { selected: true });
    await expect(selected).toContainText('另一个文件夹 Another');
    const secondId = await selected.getAttribute('data-project-id');
    await page.getByRole('button', { name: '项目菜单', exact: true }).tap();
    await page.getByRole('menuitem', { name: '重命名当前项目' }).tap();
    const rename = page.locator('dialog.workspace-project-dialog[open]');
    await rename.getByRole('textbox').fill(original.name);
    await rename.getByRole('button', { name: 'English' }).click();
    await expect(rename.getByRole('textbox')).toBeFocused();
    await expect(rename.getByRole('textbox')).toHaveValue(original.name);
    expect(writes).toEqual(['project.create', 'project.create']);
    await rename.getByRole('button', { name: 'Save name' }).press('Enter');
    await expect(rename).toHaveCount(0);
    await logo.tap();
    const rows = nav.locator('.project-nav-list > button');
    await expect(rows.locator('.project-name')).toHaveText([original.name, original.name]);
    await expect(nav.locator('[aria-current="true"]')).toHaveAttribute('data-project-id', secondId!);
    await nav.getByRole('button', { name: 'Language', exact: true }).tap();
    await nav.getByRole('button', { name: '简体中文' }).tap();
    await expect(nav.locator('[aria-current="true"]')).toHaveAttribute('data-project-id', secondId!);
    await nav.locator(`[data-project-id="${original.id}"]`).tap();
    await expect(selected).toHaveAttribute('data-project-id', original.id);
    expect(writes).toEqual(['project.create', 'project.create', 'project.rename']);
    expect(downloads).toBe(0);
  });
});

test('工作台操作双语：引导步骤、语言保存重试和表单拒绝不触发提交', async ({ page, workspace }) => {
  const before = await workspace.state();
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  const nav = page.locator('#project-navigation');
  await nav.getByRole('button', { name: '画布引导' }).click();
  const guide = page.locator('.workspace-guide-dialog');
  await guide.getByRole('button', { name: '下一步' }).click();
  const requests: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/guide') || request.url().endsWith('/execute')) requests.push(request.url());
  });
  const endpoint = workspace.origin + '/api/workspace/appearance';
  await page.route(endpoint, route => route.fulfill({ status: 503 }), { times: 1 });
  await guide.getByRole('button', { name: 'English' }).press('Space');
  await expect(guide).toContainText('Step 2 of 3');
  await expect(guide.getByRole('heading', { name: 'Organize content with frames' })).toBeVisible();
  await guide.getByRole('button', { name: 'Retry saving appearance' }).press('Enter');
  await expect(guide.getByRole('alert')).toHaveCount(0);
  await expect(guide.getByRole('button', { name: 'Close guide' })).toBeFocused();
  await page.keyboard.press('Escape');
  if (await nav.isVisible()) await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  const dialog = page.locator('.new-project-dialog');
  await dialog.getByRole('textbox').fill('未提交 Name');
  await page.route(endpoint, route => route.fulfill({ status: 403 }), { times: 1 });
  await dialog.getByRole('button', { name: '简体中文' }).press('Enter');
  await expect(dialog.getByRole('alert')).toContainText('weren’t saved');
  await expect(dialog.getByRole('textbox')).toBeFocused();
  await expect(dialog.getByRole('textbox')).toHaveValue('未提交 Name');
  expect(requests).toEqual([]);
  expect(await workspace.state()).toEqual(before);
});

test('工作台操作双语：备份空间不足、资料原件缺失、校验与恢复只由明确操作触发', async ({ page, workspace }) => {
  const endpoint = workspace.origin + '/api/workspace/backup';
  const requests: string[] = [];
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.route(endpoint + '**', route => {
    const suffix = route.request().url().slice(endpoint.length);
    requests.push(suffix);
    if (!suffix) return route.fulfill({ json: { version: '1.0', backupBlockedReason: null, restoreBlockedReason: null } });
    if (suffix === '/create') return route.fulfill({ status: 503,
      json: { code: 'BACKUP_SNAPSHOT', message: '无法生成工作台快照，请检查数据库和可用磁盘空间。' } });
    if (suffix === '/validate' && requests.length === 3) return route.fulfill({ status: 400,
      json: { code: 'BACKUP_ASSET_MISSING', message: '备份数据库缺少当前内容引用的原件' } });
    if (suffix === '/validate' && requests.length === 7) return route.fulfill({ json: { sourceVersion: '1.0' } });
    return route.fulfill({ json: { sourceVersion: '1.0', directory: '/tmp/原件 Copy', proof: 'verified', review: 'copy' } });
  });
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '备份与恢复' }).click();
  const dialog = page.locator('.workspace-backup');
  await page.setViewportSize({ width: 360, height: 580 });
  await dialog.getByRole('button', { name: '立即备份' }).click();
  await expect(dialog.getByRole('alert')).toContainText('磁盘空间');
  await dialog.getByRole('button', { name: 'English' }).press('Enter');
  await expect(dialog.getByRole('alert')).toContainText(/disk space.*BACKUP_SNAPSHOT/);
  await dialog.getByRole('button', { name: 'Backup scope' }).click();
  await expect(dialog).toContainText('all saved projects, versions, history and eligible original files');
  await dialog.getByRole('button', { name: 'Restore from file' }).click();
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  const filename = '我的原件 Original.tar.age';
  await dialog.getByLabel('Encrypted backup file').setInputFiles({ name: filename, mimeType: 'application/octet-stream', buffer: Buffer.from('fixture') });
  await dialog.getByRole('button', { name: 'Verify backup' }).click();
  await expect(dialog.getByRole('alert')).toContainText(/original file.*BACKUP_ASSET_MISSING/);
  await expect(dialog.getByRole('button', { name: 'Create isolated copy' })).toBeDisabled();
  await dialog.getByRole('button', { name: '简体中文' }).click();
  await expect(dialog.getByRole('alert')).toContainText('缺少当前内容引用的原件');
  await dialog.getByRole('button', { name: '校验备份' }).click();
  await expect(dialog.getByRole('button', { name: '建立恢复副本' })).toBeFocused();
  await dialog.getByRole('button', { name: 'English' }).click();
  await expect(dialog.getByRole('status')).toContainText('Backup verified');
  expect(await dialog.getByLabel('Encrypted backup file').evaluate(input => (input as HTMLInputElement).files?.[0]?.name)).toBe(filename);
  expect(requests).toEqual(['', '/create', '/validate', '/validate']);
  await dialog.getByRole('button', { name: 'Create isolated copy' }).press('Enter');
  await expect(dialog.getByRole('button', { name: 'Open copy for review' })).toBeVisible();
  await expect(dialog.locator('code')).toContainText('/tmp/原件 Copy');
  await dialog.getByRole('button', { name: '简体中文' }).click();
  await expect(dialog.getByRole('button', { name: '打开副本核对' })).toBeVisible();
  await expect(page.getByText('恢复副本 · 只读')).toHaveCount(0);
  expect(requests).toEqual(['', '/create', '/validate', '/validate', '/restore']);
  await dialog.getByRole('button', { name: '结束校验' }).click();
  await expect.poll(() => requests.at(-1)).toBe('/review/close');
  await dialog.getByLabel('加密备份文件').setInputFiles({ name: filename, mimeType: 'application/octet-stream', buffer: Buffer.from('fixture') });
  await dialog.getByRole('button', { name: '校验备份' }).click();
  await expect(dialog.getByRole('alert')).toContainText('重新校验');
  await expect(dialog.getByRole('button', { name: '建立恢复副本' })).toBeDisabled();
  expect(downloads).toBe(0);
});

test('工作台操作双语：真实授权失效后保留英文恢复提示', async ({ page, workspace }) => {
  await page.getByRole('button', { name: '新建研究', exact: true }).click();
  const dialog = page.locator('.new-project-dialog');
  const saved = page.waitForResponse(response => response.url().endsWith('/api/workspace/appearance') && response.status() === 204);
  await dialog.getByRole('button', { name: 'English' }).press('Space');
  await saved;
  workspace.revoke();
  await expect(page.getByText(/Access expired. Reopen the workspace from the local launch link/)).toBeVisible();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'New project', exact: true })).toBeDisabled();
});

test('工作台操作双语：同码备份错误区分视频封面、数据库记录、查证原文并保留未知诊断', async ({ page, workspace }) => {
  const endpoint = workspace.origin + '/api/workspace/backup';
  const errors = [
    ['BACKUP_ASSET_MISSING', '视频封面须引用本项目图片', 'Video covers must reference images in this project.'],
    ['BACKUP_DATABASE_INTEGRITY', '备份数据库含不可读取的项目记录（mapping.cards[0].title）。', 'Unreadable project record at mapping.cards[0].title'],
    ['BACKUP_VERIFICATION_EVIDENCE', '查证原文缺失或 SHA-256 与回执不一致', 'SHA-256 does not match the receipt'],
    ['BACKUP_DATABASE_INTEGRITY', '诊断 X-123 /tmp/材料原件', '诊断 X-123 /tmp/材料原件'],
  ];
  await page.route(endpoint, route => route.fulfill({ json: { version: '1.0', backupBlockedReason: null, restoreBlockedReason: null } }));
  let count = 0;
  await page.route(endpoint + '/validate', route => {
    const [code, message] = errors[count++]!;
    return route.fulfill({ status: 400, json: { code, message } });
  });
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '备份与恢复' }).click();
  const dialog = page.locator('.workspace-backup');
  await dialog.getByRole('button', { name: '从文件恢复' }).click();
  await dialog.getByLabel('加密备份文件').setInputFiles({ name: '测试.tar.age', mimeType: 'application/octet-stream', buffer: Buffer.from('fixture') });
  for (const [code, message, english] of errors) {
    await dialog.getByRole('button', { name: '校验备份' }).click();
    await expect(dialog.getByRole('alert')).toHaveText(message!);
    await dialog.getByRole('button', { name: 'English' }).click();
    await expect(dialog.getByRole('alert')).toContainText(english!);
    await expect(dialog.getByRole('alert')).toContainText(code!);
    await dialog.getByRole('button', { name: '简体中文' }).click();
  }
  expect(count).toBe(errors.length);
});

test('工作台操作双语：新建弹窗重试读取偏好时还焦，迟到的结果不抢回焦点', async ({ page, workspace }) => {
  let release!: () => void;
  const response = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  await page.route('**/api/workspace/appearance', async route => {
    if (++reads === 1) return route.fulfill({ status: 503 });
    await response;
    return route.continue();
  });
  const before = await workspace.state();
  await page.reload();
  await page.getByRole('button', { name: '新建研究', exact: true }).click();
  const dialog = page.locator('dialog.new-project-dialog[open]');
  const input = dialog.getByRole('textbox');
  const cancel = dialog.getByRole('button', { name: '取消' });
  try {
    await input.fill('未提交草稿 Draft');
    await dialog.getByRole('button', { name: '重试', exact: true }).press('Enter');
    await expect(input).toBeFocused();
    await cancel.focus();
  } finally {
    release();
  }
  await expect(dialog.getByRole('button', { name: 'English' })).toBeVisible();
  await expect(cancel).toBeFocused();
  await expect(input).toHaveValue('未提交草稿 Draft');
  expect(await workspace.state()).toEqual(before);
});

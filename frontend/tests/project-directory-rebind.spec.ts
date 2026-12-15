import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTestProject, projectFixtureHome } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';
import { openProjectMenu } from './topbar-fixture';

test('原工作目录消失时仍可看原画布，取消重选保留绑定，主动换绑后文件留在原处', async ({ page, workspace }) => {
  const project = (await workspace.state()).project;
  const home = realpathSync(projectFixtureHome(workspace.directory));
  const original = join(home, 'Documents', '见岔', project.name);
  const moved = join(home, '搬后的目录');
  const replacement = join(home, '新工作文件夹');
  mkdirSync(replacement);
  writeFileSync(join(original, '合成标记'), '原目录的文件');
  await place(page, '搬走前的原卡', 220, 210);
  const originalCard = (await workspace.state()).cards[0]!;
  let choice: string | null = null;
  await page.route('**/api/mapping/project-directory/choose', route => {
    expect(route.request().postDataJSON()).toEqual({ projectId: project.id });
    return route.fulfill({ json: { path: choice } });
  });

  renameSync(original, moved);
  await page.reload();
  await expect(page.getByRole('button', { name: '工作目录缺失，重新选择文件夹', exact: true })).toBeVisible();
  await openProjectMenu(page);
  await expect(page.getByRole('button', { name: '搬走前的原卡', exact: true })).toBeVisible();
  const reselect = page.getByRole('menuitem', { name: '重新选择文件夹', exact: true });
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem', { name: '外部 Agent 授权' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(reselect).toBeFocused();
  const cancelled = page.waitForResponse('**/api/mapping/project-directory/choose');
  await page.keyboard.press('Enter');
  await cancelled;
  await expect(reselect).toBeEnabled();
  await expect(reselect).toBeFocused({ timeout: 3000 });
  await page.keyboard.press('Home');
  await expect(page.getByRole('menuitem', { name: '重命名当前项目' })).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowUp');
  await expect(reselect).toBeFocused();
  choice = moved;
  await reselect.click();
  const change = page.getByRole('menuitem', { name: '更换工作文件夹', exact: true });
  await expect(change).toBeVisible();
  choice = replacement;
  await change.click();
  const stateUrl = workspace.origin + '/api/mapping/projects/' + project.id + '/directory';
  await expect.poll(async () => (await (await page.request.get(stateUrl)).json()).binding.path).toBe(replacement);

  await workspace.restart();
  await page.reload();
  await openProjectMenu(page);
  await expect(change).toBeVisible();
  expect((await (await page.request.get(stateUrl)).json()).binding.path).toBe(replacement);
  expect((await workspace.state()).cards.map(card => card.id)).toContain(originalCard.id);
  expect(readFileSync(join(moved, '合成标记'), 'utf8')).toBe('原目录的文件');
  expect(existsSync(join(replacement, '合成标记'))).toBe(false);
});

test('项目菜单 Shift+Tab 到工作目录缺失提示后真实撤权，焦点回到项目按钮', async ({ page, workspace }) => {
  const project = (await workspace.state()).project;
  const home = realpathSync(projectFixtureHome(workspace.directory));
  renameSync(join(home, 'Documents', '见岔', project.name), join(home, '搬后的目录'));
  await page.reload();
  const issue = page.getByRole('button', { name: '工作目录缺失，重新选择文件夹', exact: true });
  await expect(issue).toBeVisible();
  const menu = await openProjectMenu(page);
  await page.keyboard.press('Shift+Tab');
  await expect(menu).toBeHidden();
  await expect(issue).toBeFocused();
  const refusal = page.waitForResponse(response => response.url().includes('/changes?') && response.status() === 401);
  workspace.revoke();
  expect(await (await refusal).json()).toMatchObject({ code: 'UNAUTHORIZED' });
  await expect(issue).toHaveCount(0);
  await expect(page.getByRole('button', { name: '项目菜单', exact: true })).toBeFocused({ timeout: 2000 });
});

test('目录状态读取恢复后撤回旧的错误提示', async ({ page, workspace }) => {
  const id = (await workspace.state()).project.id;
  let failRead = true;
  await page.route('**/api/mapping/projects/' + id + '/directory', route => failRead
    ? route.fulfill({ status: 503, json: { message: '合成目录读取失败' } })
    : route.continue());
  await page.reload();
  await openProjectMenu(page);
  const retry = page.getByRole('menuitem', { name: '重新读取工作目录' });
  await expect(retry).toBeVisible();
  await expect(page.locator('.project-directory-alert')).toHaveText('合成目录读取失败');
  failRead = false;
  await retry.click();
  await expect(page.getByRole('menuitem', { name: '更换工作文件夹' })).toBeVisible();
  await expect(page.locator('.project-directory-alert')).toHaveCount(0);
});

for (const pendingPhase of ['目录选择', '目录绑定'] as const) {
  test(`A 的${pendingPhase}迟到时切到 B，不污染 B 的目录状态和后续请求`, async ({ page, workspace }) => {
    const projectA = (await workspace.state()).project.id;
    const home = realpathSync(projectFixtureHome(workspace.directory));
    const stalePath = join(home, 'A 迟到目录');
    const nextPath = join(home, 'B 后续目录');
    mkdirSync(stalePath);
    mkdirSync(nextPath);
    const reads: string[] = [];
    const binds: string[] = [];
    const pending = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    page.on('request', request => {
      const match = new URL(request.url()).pathname.match(/^\/api\/mapping\/projects\/([^/]+)\/directory$/);
      if (match) reads.push(decodeURIComponent(match[1]!));
    });
    await page.route('**/api/mapping/project-directory/choose', async route => {
      const { projectId } = route.request().postDataJSON();
      if (projectId !== projectA) return route.fulfill({ json: { path: nextPath } });
      if (pendingPhase === '目录选择') {
        started.resolve();
        await pending.promise;
        return route.fulfill({ json: { path: stalePath } });
      }
      return route.fulfill({ json: { path: stalePath } });
    });
    await page.route('**/api/mapping/execute', async route => {
      const command = route.request().postDataJSON();
      if (command.type !== 'project.directory.bind') return route.continue();
      binds.push(command.projectId);
      if (command.projectId !== projectA || pendingPhase === '目录选择') return route.continue();
      started.resolve();
      const response = await route.fetch();
      await pending.promise;
      return route.fulfill({ response });
    });

    let menu = await openProjectMenu(page);
    const actionA = menu.getByRole('menuitem', { name: '更换工作文件夹', exact: true });
    await expect(actionA).toBeVisible();
    await actionA.click();
    await started.promise;

    await createTestProject(page, '目录隔离项目 B');
    const projectB = (await page.getByRole('tab', { selected: true }).getAttribute('data-project-id'))!;
    expect(projectB).not.toBe(projectA);
    menu = await openProjectMenu(page);
    const actionB = menu.getByRole('menuitem', { name: '更换工作文件夹', exact: true });
    await expect(actionB).toBeVisible();
    await expect(menu.locator('.project-directory-path')).toContainText('目录隔离项目 B');
    const pathB = await menu.locator('.project-directory-path').textContent();
    const readsAAtSwitch = reads.filter(id => id === projectA).length;
    await expect(page.locator('.project-directory-chip')).toHaveCount(0);
    await expect(page.locator('.project-directory-alert')).toHaveCount(0);

    pending.resolve();
    await page.waitForTimeout(100);
    expect(reads.filter(id => id === projectA)).toHaveLength(readsAAtSwitch);
    if (pendingPhase === '目录选择') expect(binds).not.toContain(projectA);
    await expect(menu.locator('.project-directory-path')).toHaveText(pathB!);
    await expect(actionB).toHaveText('更换工作文件夹');
    await expect(page.locator('.project-directory-chip')).toHaveCount(0);
    await expect(page.locator('.project-directory-alert')).toHaveCount(0);

    await actionB.click();
    await expect.poll(() => binds.filter(id => id === projectB).length).toBe(1);
    await expect.poll(async () => (await (await page.request.get(
      workspace.origin + '/api/mapping/projects/' + projectB + '/directory')).json()).binding.path).toBe(nextPath);
    await expect(menu.locator('.project-directory-path')).toHaveText(nextPath);
    expect(reads.filter(id => id === projectA)).toHaveLength(readsAAtSwitch);
  });
}

test('工作台操作双语：切换不打开目录选择器，英文新建与改绑请求分别保留作用域', async ({ page, workspace }) => {
  const { project } = await workspace.state();
  const requests: unknown[] = [];
  await page.route('**/api/mapping/project-directory/choose', route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { path: null } });
  });
  await page.getByRole('button', { name: '新建研究', exact: true }).click();
  const dialog = page.locator('.new-project-dialog');
  await dialog.getByRole('button', { name: 'English' }).press('Enter');
  const pick = dialog.getByRole('button', { name: 'Choose or create a folder' });
  await expect(pick).toBeEnabled();
  expect(requests).toEqual([]);
  await pick.click();
  await expect(pick).toBeEnabled();
  expect(requests).toEqual([{ language: 'en' }]);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Project menu' }).click();
  const change = page.getByRole('menuitem', { name: 'Change working folder' });
  await change.click();
  await expect(change).toBeEnabled();
  expect(requests).toEqual([{ language: 'en' }, { language: 'en', projectId: project.id }]);
  await expect(page.locator('.project-directory-path')).toContainText(project.name);
  expect((await workspace.state()).project).toEqual(project);
});

for (const stage of ['读取', '选择', '改绑']) {
  test(`工作台操作双语：目录${stage}首先报告 401 时撤下项目，不继续改绑或刷新`, async ({ page, workspace }) => {
    const id = (await workspace.state()).project.id;
    const menu = await openProjectMenu(page);
    const choose = menu.getByRole('menuitem', { name: '更换工作文件夹' });
    await expect(choose).toBeVisible();
    const denied = { status: 401, json: { code: 'UNAUTHORIZED', message: '授权失效' } };
    const requests: string[] = [];
    await page.route('**/api/mapping/projects/' + id + '/directory', route => {
      requests.push('读取');
      return route.fulfill(denied);
    });
    await page.route('**/api/mapping/project-directory/choose', route => {
      requests.push('选择');
      return route.fulfill(stage === '选择' ? denied : { json: { path: workspace.directory } });
    });
    await page.route('**/api/mapping/execute', route => {
      requests.push(route.request().postDataJSON().type);
      return route.fulfill(denied);
    });
    if (stage === '读取') await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    else await choose.click();
    await expect(page.getByText(/授权已失效，请从本机启动入口重新打开/)).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '项目菜单', exact: true })).toBeFocused();
    expect(requests).toEqual(stage === '改绑' ? ['选择', 'project.directory.bind'] : [stage]);
  });
}

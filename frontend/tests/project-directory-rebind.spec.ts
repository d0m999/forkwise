import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectFixtureHome } from './project-fixture';
import { expect, place, test } from './writing-board-fixture';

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
  await expect(page.getByText('找不到工作目录', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: '搬走前的原卡', exact: true })).toBeVisible();
  const reselect = page.getByRole('button', { name: '重新选择文件夹', exact: true });
  await reselect.click();
  await expect(reselect).toBeEnabled();
  choice = moved;
  await reselect.click();
  const change = page.getByRole('button', { name: '更换工作文件夹', exact: true });
  await expect(change).toBeVisible();
  choice = replacement;
  await change.click();
  const stateUrl = workspace.origin + '/api/mapping/projects/' + project.id + '/directory';
  await expect.poll(async () => (await (await page.request.get(stateUrl)).json()).binding.path).toBe(replacement);

  await workspace.restart();
  await page.reload();
  await expect(change).toBeVisible();
  expect((await (await page.request.get(stateUrl)).json()).binding.path).toBe(replacement);
  expect((await workspace.state()).cards.map(card => card.id)).toContain(originalCard.id);
  expect(readFileSync(join(moved, '合成标记'), 'utf8')).toBe('原目录的文件');
  expect(existsSync(join(replacement, '合成标记'))).toBe(false);
});

test('目录状态读取恢复后撤回旧的错误提示', async ({ page, workspace }) => {
  const id = (await workspace.state()).project.id;
  let failRead = true;
  await page.route('**/api/mapping/projects/' + id + '/directory', route => failRead
    ? route.fulfill({ status: 503, json: { message: '合成目录读取失败' } })
    : route.continue());
  await page.reload();
  const retry = page.getByRole('button', { name: '重新读取工作目录' });
  await expect(retry).toBeVisible();
  await expect(page.getByText('合成目录读取失败')).toBeVisible();
  failRead = false;
  await retry.click();
  await expect(page.getByRole('button', { name: '更换工作文件夹' })).toBeVisible();
  await expect(page.getByText('合成目录读取失败')).toBeHidden();
});

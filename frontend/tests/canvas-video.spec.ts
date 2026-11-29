import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import type { ProjectState } from '../src/api';
import { readZip } from '../../backend/src/mapping/zip-store';
import { createTestProject } from './project-fixture';
import { test, expect } from './writing-board-fixture';

const url = "https://www.bilibili.com/video/BV1xx411c7mD/?p=2&start_progress=75000&share_source=copy_web&q=O'Reilly(tag)&filter[]=unpaired)&label=%3C预告👩‍💻%3E#sources/https://example.com/feed%23clip!";
const videoNode = '.react-flow__node-canvasVideo';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function addVideo(page: Page, input: string) {
  await page.getByRole('group', { name: '创作工具' }).getByRole('button', { name: '添加视频链接', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  await dialog.getByLabel('视频链接').fill(input);
  await dialog.getByRole('button', { name: '添加', exact: true }).click();
  await expect(dialog).toBeHidden();
}

async function importPackage(page: Page, path: string, name: string, videoCount: number) {
  const chooser = page.waitForEvent('filechooser');
  await button(page, '导入项目包').click();
  await (await chooser).setFiles(path);
  const dialog = page.getByRole('dialog', { name: '导入项目包' });
  await expect(dialog.locator('.import-scope > div').filter({ has: page.getByText('视频', { exact: true }) }).locator('dd'))
    .toHaveText(String(videoCount));
  await dialog.getByLabel('新研究名称').fill(name);
  await dialog.getByRole('button', { name: '导入为新研究', exact: true }).click();
  await expect(page.getByRole('tab', { selected: true })).toContainText(name);
}

function verifyDownload(path: string) {
  execFileSync(resolve('../backend/node_modules/.bin/tsx'), [resolve('../scripts/verify-package.ts'), path], { encoding: 'utf8' });
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

test('显式添加的视频独立于卡片，刷新、重启和完整项目包往返后保持位置', async ({ page, workspace, browser }) => {
  const sourceId = (await workspace.state()).project.id;
  const stateOf = async (id: string): Promise<ProjectState> =>
    (await page.request.get(workspace.origin + '/api/mapping/projects/' + id)).json();
  const build = await (await page.request.get(workspace.origin + '/api/workspace/backup')).json();
  const before = await stateOf(sourceId);
  await page.getByRole('group', { name: '创作工具' }).getByRole('button', { name: '添加视频链接', exact: true }).click();
  const videoDialog = page.getByRole('dialog', { name: '添加视频链接' });
  const input = videoDialog.getByLabel('视频链接');
  const submit = videoDialog.getByRole('button', { name: '添加', exact: true });
  const nodes = page.locator(videoNode);
  const second = 'https://youtu.be/dQw4w9WgXcQ';
  const firstUrl = 'https://youtu.be/M7lc1UVf-VE?t=75';
  for (const invalidInput of [
    `打开分享 ${url} 查看`,
    `${url}\n${second}`,
    `${firstUrl}<${second}>`,
    `${firstUrl}备用<${second}>`,
    firstUrl + '|' + second,
    firstUrl + '{' + second + '}',
    firstUrl + '\\' + second,
    firstUrl + '&q=%GG',
    firstUrl + '\u0085' + second,
    firstUrl.replace('?t=', '#t=') + '#' + second,
    'https:///youtu.be/M7lc1UVf-VE',
  ]) {
    await input.fill(invalidInput);
    await submit.click();
    await expect(videoDialog.getByText('请输入一个有效的 HTTP(S) 视频链接。')).toBeVisible();
    await expect(nodes).toHaveCount(0);
    expect(await stateOf(sourceId)).toEqual(before);
  }

  await input.fill(`  ${url}\n`);
  await submit.click();
  await expect(videoDialog).toBeHidden();
  await expect(nodes).toHaveCount(1);
  await expect(page.getByRole('heading', { name: '从一个想法开始' })).toHaveCount(0);
  await expect(nodes.getByText('标题和封面暂未获取')).toBeVisible();
  await expect(nodes.getByText(url)).toBeVisible();
  await expect(nodes.getByRole('button', { name: '哔哩哔哩视频链接' })).toBeVisible();
  await addVideo(page, url);
  await expect(nodes).toHaveCount(2);
  const saved = await stateOf(sourceId);
  const videos = saved.videos!;
  expect(videos).toHaveLength(2);
  expect(videos[0]!.id).not.toBe(videos[1]!.id);
  expect(videos[0]!.item.id).not.toBe(videos[1]!.item.id);
  expect(videos[0]!.item.pose).not.toEqual(videos[1]!.item.pose);
  for (const video of videos) {
    expect(video.content).toEqual({
      originalUrl: url, site: '哔哩哔哩', contentId: 'BV1xx411c7mD', part: 2, startSeconds: 75, title: null, coverAssetId: null,
    });
  }
  const first = page.locator(`[data-id="${videos[0]!.item.id}"]`).getByRole('button');
  await first.focus();
  await first.press('Enter');
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '写字板', exact: true })).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: '写字板' })).toHaveCount(0);
  expect((await stateOf(sourceId)).project.revision).toBe(saved.project.revision);
  expect(saved.cards).toEqual([]);
  expect(saved.tags).toEqual([]);
  const identity = await (await page.request.get(`${workspace.origin}/api/mapping/projects/${sourceId}/cards/${videos[0]!.id}/identity`)).json();
  expect(identity.availability).toBe('not_found');
  await button(page, '搜索当前项目卡片').click();
  const search = page.getByRole('dialog', { name: '搜索当前项目卡片' });
  await search.getByRole('searchbox', { name: '关键词', exact: true }).fill('BV1xx411c7mD');
  await expect(search.getByText('没有符合全部条件的卡片')).toBeVisible();
  await search.getByRole('button', { name: '关闭搜索', exact: true }).click();

  await page.reload();
  await expect(nodes).toHaveCount(2);
  expect((await stateOf(sourceId)).videos).toEqual(videos);
  await workspace.restart();
  await workspace.open(page);
  await expect(nodes).toHaveCount(2);
  await expect(nodes.getByText(url, { exact: true })).toHaveCount(2);
  expect((await stateOf(sourceId)).videos).toEqual(videos);

  await createTestProject(page, '视频隔离空项目');
  await expect(nodes).toHaveCount(0);
  const projects: { id: string; name: string }[] = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json();
  const emptyId = projects.find(project => project.name === '视频隔离空项目')!.id;
  expect((await stateOf(emptyId)).videos).toEqual([]);
  const version = await page.request.get(`${workspace.origin}/api/mapping/projects/${emptyId}/versions/video/${videos[0]!.id}/${videos[0]!.versionId}`);
  expect(version.status()).toBe(404);
  await page.getByRole('tab', { name: '未命名研究', exact: true }).click();
  await expect(nodes).toHaveCount(2);

  const download = page.waitForEvent('download');
  await button(page, '导出').click();
  await page.getByRole('menuitem', { name: '下载完整项目包（ZIP）', exact: true }).click();
  const path = (await (await download).path())!;
  const sha256 = verifyDownload(path);
  await importPackage(page, path, '视频项目隔离副本', 2);
  await expect(nodes).toHaveCount(2);
  const importedProjects: { id: string; name: string }[] = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json();
  const importedId = importedProjects.find(project => project.name === '视频项目隔离副本')!.id;
  const imported = await stateOf(importedId);
  expect(imported.videos).toHaveLength(2);
  for (const [index, importedVideo] of imported.videos!.entries()) {
    const original = videos[index]!;
    expect(importedVideo.id).not.toBe(original.id);
    expect(importedVideo).toEqual({ ...original, id: importedVideo.id });
    const path = `/api/mapping/projects/${importedId}/versions/video/${importedVideo.id}/${original.versionId}`;
    expect(await (await page.request.get(workspace.origin + path)).json())
      .toEqual({ id: importedVideo.id, versionId: original.versionId, content: original.content });
  }
  const history = await (await page.request.get(workspace.origin + '/api/mapping/projects/' + importedId + '/history')).json();
  expect(history).toMatchObject({ undo: [], redo: [] });
  expect(await stateOf(sourceId)).toEqual(saved);
  console.log(JSON.stringify({ chrome: browser.version(), build: build.version,
    sourceId, emptyId, importedId, verifiedPackageSha256: sha256, itemIds: videos.map(video => video.item.id) }));
});

test('保留原视频链接，丢回执及重试被拒后原命令只保存一个视频', async ({ page, workspace }) => {
  const originalUrl = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&t=75&share_source=sample!';
  const denials = [
    { status: 401, code: 'UNAUTHORIZED', message: '测试会话暂未授权' },
    { status: 403, code: 'PROJECT_FORBIDDEN', message: '测试项目暂不允许保存' },
  ];
  const attempts: string[] = [];
  await page.route('**/api/mapping/execute', async route => {
    const command = route.request().postDataJSON();
    if (command.type !== 'video.create') return route.continue();
    attempts.push(command.commandId);
    if (attempts.length === 1) {
      expect((await route.fetch()).ok()).toBe(true);
      return route.abort();
    }
    const denial = denials[attempts.length - 2];
    if (denial) return route.fulfill({ status: denial.status, json: { code: denial.code, message: denial.message } });
    return route.continue();
  });

  await addVideo(page, originalUrl);
  const retry = button(page, '重试保存');
  await expect(retry).toBeVisible();
  for (const denial of denials) {
    await retry.click();
    await expect(page.getByText(denial.message, { exact: true })).toBeVisible();
    await expect(button(page, '放弃本次创建')).toHaveCount(0);
  }
  await retry.click();
  await expect(page.locator(videoNode)).toHaveCount(1);
  await expect(page.locator(videoNode).getByText(originalUrl)).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(attempts).toHaveLength(4);
  expect(new Set(attempts).size).toBe(1);
  const saved = (await workspace.state()).videos!;
  expect(saved).toHaveLength(1);
  expect(saved[0]!.content).toMatchObject({ originalUrl: originalUrl, part: 2, startSeconds: 75 });
});

for (const { width, height, count } of [{ width: 1360, height: 800, count: 14 }, { width: 960, height: 550, count: 11 }]) {
  test(`${width}×${height} 视口连续显式添加后仍能在画布内看到最新视频`, async ({ page, workspace }) => {
    await page.setViewportSize({ width, height });
    for (let index = 0; index < count; index++) await addVideo(page, url);
    const saved = (await workspace.state()).videos!;
    expect(saved).toHaveLength(count);
    expect(new Set(saved.map(video => video.item.id)).size).toBe(count);
    const newest = page.locator(`[data-id="${saved.at(-1)!.item.id}"]`);
    const placeholder = newest.getByRole('button', { name: '哔哩哔哩视频链接' });
    await expect(placeholder).toBeInViewport({ ratio: 1 });
    await expect(newest.getByText('哔哩哔哩', { exact: true })).toBeVisible();
    await expect(newest.getByText(url, { exact: true })).toBeVisible();
    await expect.poll(() => placeholder.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    })).toBe(true);
  });
}

test('画布比视频占位还小时仍把站点和链接放在可见区域', async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 500, height: 360 });
  const zoom = button(page, '放大');
  for (let index = 0; index < 6 && await zoom.isEnabled(); index++) await zoom.click();
  await addVideo(page, url);
  const node = page.locator(videoNode);
  const placeholder = node.getByRole('button', { name: '哔哩哔哩视频链接' });
  const canvas = await page.locator('main .react-flow').boundingBox();
  expect((await placeholder.boundingBox())!.height).toBeGreaterThan(canvas!.height);
  await expect(node.getByText('哔哩哔哩', { exact: true })).toBeInViewport();
  await expect(node.getByText(url, { exact: true })).toBeInViewport();
});

test('从旧版本实际导出的无视频项目包仍可校验并隔离导入', async ({ page, workspace: _workspace }) => {
  const path = process.env.FORKWISE_LEGACY_VIDEO_PACKAGE;
  test.skip(!path, '设置 FORKWISE_LEGACY_VIDEO_PACKAGE 可运行基线实际导出的项目包回归');
  const bytes = readFileSync(path!);
  const { mapping } = JSON.parse(readZip(bytes).get('forkwise-project.json')!.toString('utf8'));
  expect(mapping).not.toHaveProperty('videos');
  expect(mapping.stored).not.toHaveProperty('videos');
  const sha256 = verifyDownload(path!);
  await importPackage(page, path!, '旧项目包隔离副本', 0);
  await expect(page.locator(videoNode)).toHaveCount(0);
  await expect(page.locator('.react-flow__node').getByText('旧版兼容测试卡', { exact: true })).toBeVisible();
  console.log(JSON.stringify({ verifiedLegacyPackageSha256: sha256, videoCount: 0 }));
});

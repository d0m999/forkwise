import { createCanvas, loadImage } from '../../backend/node_modules/@napi-rs/canvas/index.js';
import type { Download, Page } from '@playwright/test';
import { twoFrameGif } from './image-reading-fixtures';
import { createTestProject } from './project-fixture';
import { openExportMenu, selectProject } from './topbar-fixture';
import { test, expect, type Workspace } from './writing-board-fixture';

const assetId = 'offscreen-image';
const exportName = '下载画布图像（PNG）';
async function seed(page: Page, workspace: Workspace, gif = false) {
  const projectId = (await workspace.state()).project.id;
  const source = createCanvas(32, 24);
  const brush = source.getContext('2d');
  brush.fillStyle = '#08d3a5';
  brush.fillRect(0, 0, 32, 24);
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'asset.save', expected: null,
    payload: { id: assetId, name: gif ? '屏外原件.gif' : '屏外原件.png', mime: gif ? 'image/gif' : 'image/png', base64: (gif ? twoFrameGif() : source.toBuffer('image/png')).toString('base64') } });
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'image.create', expected: null,
    payload: { id: 'far-image', content: { assetId, crop: { x: 0, y: 0, width: 1, height: 1 } },
      pose: { x: 4000, y: 3000, width: 96, height: 72, rotation: 0 } } });
  return projectId;
}

async function checkPixels(download: Download, gif = false) {
  const png = await loadImage((await download.path())!);
  const out = createCanvas(png.width, png.height);
  const ctx = out.getContext('2d');
  ctx.drawImage(png, 0, 0);
  const { data } = ctx.getImageData(0, 0, png.width, png.height);
  const expected = gif ? [255, 0, 0] : [8, 211, 165];
  let pixels = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] === expected[0] && data[i + 1] === expected[1] && data[i + 2] === expected[2]) pixels++;
  }
  expect(pixels).toBeGreaterThan(5000);
}

test('屏外图片首屏只保留摆放，直接导出等原件就绪后在 PNG 中显示其像素', async ({ page, workspace }) => {
  await seed(page, workspace);
  const requests: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/assets/' + assetId + '**', async route => {
    requests.push(new URL(route.request().url()).pathname);
    await gate;
    await route.continue();
  });
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    const shell = page.locator('.react-flow__node-canvasImage .canvas-image-object');
    await expect(shell).toHaveCount(1);
    await expect(shell).not.toBeInViewport();
    await openExportMenu(page);
    expect(requests).toEqual([]);
    let downloaded = false;
    const download = page.waitForEvent('download').then(value => { downloaded = true; return value; });
    await page.getByRole('menuitem', { name: exportName, exact: true }).click();
    await expect.poll(() => requests.length).toBeGreaterThan(0);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(downloaded).toBe(false);
    release();
    await checkPixels(await download);
    expect(requests.some(url => url.endsWith('/content'))).toBe(true);
  } finally {
    release();
  }
});

test('深色画布单次下载浅色版保留屏外 GIF 首帧', async ({ page, workspace }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seed(page, workspace, true);
  const response = await page.request.put(workspace.origin + '/api/workspace/appearance', {
    headers: { Origin: workspace.origin }, data: { mode: 'dark' },
  });
  expect(response.ok()).toBe(true);
  await page.reload();
  await openExportMenu(page);
  const pending = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: '仅本次下载浅色版（PNG）' }).click();
  await checkPixels(await pending, true);
});

for (const failure of ['元数据503', '静图损坏', '动图503', '动图401未返回授权失效码'] as const) {
  test(`屏外图片${failure} 时不下载，恢复后从同一菜单重试得到完整 PNG`, async ({ page, workspace }) => {
    const gif = failure.startsWith('动图');
    if (gif) await page.emulateMedia({ reducedMotion: 'reduce' });
    await seed(page, workspace, gif);
    let failing = true, requests = 0;
    const routePath = '**/assets/' + assetId + (failure === '元数据503' ? '' : '/content*');
    await page.route(routePath, async route => {
      requests++;
      if (!failing) return route.continue();
      if (failure === '静图损坏') return route.fulfill({ contentType: 'image/png', body: 'broken image' });
      if (failure === '动图401未返回授权失效码') return route.fulfill({ status: 401, json: { message: '无法读取原件' } });
      await route.fulfill({ status: 503, contentType: 'application/json', body: '{"code":"TEMPORARILY_UNAVAILABLE","message":"图片暂不可用"}' });
    });
    await page.reload();
    await openExportMenu(page);
    const action = page.getByRole('menuitem', { name: exportName });
    const downloads: Download[] = [];
    page.on('download', download => downloads.push(download));
    await action.click();
    await expect(page.locator('.export-operation-status')).toHaveText(/画布图像生成失败/);
    expect(downloads).toHaveLength(0);
    const beforeRetry = requests;
    failing = false;
    const download = page.waitForEvent('download');
    await action.click();
    await checkPixels(await download, gif);
    expect(requests).toBeGreaterThan(beforeRetry);
    expect(downloads).toHaveLength(1);
  });
}

test('屏外图片的原件请求挂起时切换项目，新项目可以直接导出', async ({ page, workspace }) => {
  const first = await seed(page, workspace);
  await createTestProject(page, '新画布');
  const second = new URL(page.url()).searchParams.get('project')!;
  await selectProject(page, first);
  let release!: () => void, started = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/assets/' + assetId + '/content', async route => {
    started = true;
    await gate;
    await route.continue().catch(() => {});
  });
  const filenames: string[] = [];
  page.on('download', download => filenames.push(download.suggestedFilename()));
  try {
    await openExportMenu(page);
    await page.getByRole('menuitem', { name: exportName }).click();
    await expect.poll(() => started).toBe(true);
    await selectProject(page, second);
    await expect(page.locator('.canvas[data-exporting]')).toHaveCount(0);
    await openExportMenu(page);
    const download = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: exportName }).click();
    await download;
    expect(filenames).toHaveLength(1);
    expect(filenames[0]).toContain('新画布');
  } finally {
    release();
  }
});

for (const stage of ['元数据', '原件'] as const) {
  test(`屏外图片${stage}挂起，整图导出退出等待后可以原地重试`, async ({ page, workspace }) => {
    await seed(page, workspace);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let requests = 0;
    const routePath = '**/assets/' + assetId + (stage === '原件' ? '/content*' : '');
    await page.route(routePath, async route => {
      requests++;
      if (requests > 1) return route.continue();
      await gate;
      await route.abort('timedout').catch(() => {});
    });
    try {
      await page.reload();
      await page.clock.install();
      await openExportMenu(page);
      const action = page.getByRole('menuitem', { name: exportName });
      const downloads: string[] = [];
      page.on('download', download => downloads.push(download.suggestedFilename()));
      await action.click();
      await expect.poll(() => requests).toBe(1);
      await page.clock.runFor(100);
      await page.clock.fastForward(60_000);
      await expect(page.locator('.export-operation-status')).toHaveText(/等待图片原件超时/, { timeout: 3000 });
      expect(downloads).toEqual([]);
      await expect(action).toBeEnabled();
      const pending = page.waitForEvent('download');
      await action.click();
      await checkPixels(await pending);
      expect(requests).toBeGreaterThan(1);
      expect(downloads).toHaveLength(1);
    } finally { release(); }
  });
}

test('屏外图片获得焦点时立即读取，保留原视口并可打开大图', async ({ page, workspace }) => {
  await seed(page, workspace);
  await page.reload();
  const node = page.locator('.canvas-image-object');
  await expect(node).not.toBeInViewport();
  await expect(node).toHaveAccessibleName('独立图片');
  await node.evaluate((element: HTMLElement) => element.focus({ preventScroll: true }));
  await expect(node).toBeFocused();
  await expect(node).toHaveAccessibleName('屏外原件.png');
  await expect(node).not.toBeInViewport();
  await node.press('Enter');
  await expect(page.locator('.react-flow__node-canvasImage')).toHaveClass(/selected/);
  await node.dispatchEvent('dblclick');
  await expect(page.getByRole('dialog', { name: '图片大图' })).toBeVisible();
});

for (const stage of ['原件元数据', 'GIF 原件']) {
  test(`工作台操作双语：PNG 导出时屏外${stage}首先报告 401，撤下项目且不下载`, async ({ page, workspace }) => {
    const gif = stage === 'GIF 原件';
    await seed(page, workspace, gif);
    await page.reload();
    const menu = await openExportMenu(page);
    await page.route('**/assets/' + assetId + (gif ? '/content*' : ''), route =>
      route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED', message: '授权失效' } }));
    const downloads: Download[] = [];
    page.on('download', download => downloads.push(download));
    await menu.getByRole('menuitem', { name: exportName }).click();
    await expect(page.getByText(/授权已失效，请从本机启动入口重新打开/)).toBeVisible();
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '项目菜单', exact: true })).toBeFocused();
    expect(downloads).toHaveLength(0);
  });
}

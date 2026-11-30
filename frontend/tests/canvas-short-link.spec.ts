import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { connectorGesture, connectorSurfaceBox, seedConnectorCard } from './connector-ui-fixture';
import { createTestProject, projectFixtureHome } from './project-fixture';
import { makeTextPaste } from './video-paste-fixture';
import { test, expect } from './writing-board-fixture';

const short = 'https://b23.tv/';
async function paste(page: Page, input: string) {
  const textPaste = await makeTextPaste(page, test.info().project.use.headless === false);
  await textPaste(input);
}
async function add(page: Page, input: string) {
  await page.getByRole('button', { name: '添加视频链接', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  await dialog.getByLabel('视频链接').fill(input);
  await dialog.getByRole('button', { name: '添加', exact: true }).click();
  await expect(dialog).toBeHidden();
}

test.describe('可控 B 站逐跳响应', () => {
  test.use({ bilibiliTransport: true });
  for (const [sample, intent, outcome] of [
    ['Gate', 'paste', 'confirmed'], ['GateProfile', 'paste', 'link'], ['GateUnknown', 'explicit', 'original-page'],
  ] as const) test(`待识别时移动连线，${outcome} 保留原摆放和线端，重启后可读回`, async ({ page, workspace }) => {
    const neighbor = await seedConnectorCard(page, workspace, 'short-neighbor', 650, 330);
    const originalUrl = short + sample;
    const input = outcome === 'confirmed' ? '【公开分享-哔哩哔哩】【视频标记点 00:15】 ' + originalUrl : originalUrl;
    await (intent === 'paste' ? paste : add)(page, input);
    const video = page.locator('.react-flow__node-canvasVideo');
    await expect(video.getByText('正在识别链接', { exact: true })).toBeVisible();
    const created = (await workspace.state()).videos![0]!;
    let popups = 0;
    page.on('popup', () => { popups++; });
    await video.locator('.canvas-video-picture').dblclick();
    await expect(video.getByText('正在识别链接，确认后请再次双击观看')).toBeVisible();
    const title = (await video.locator('.canvas-video-title').boundingBox())!;
    const x = title.x + 40, y = title.y + title.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x - 120, y - 62, { steps: 6 }); await page.mouse.up();
    await expect.poll(async () => (await workspace.state()).videos![0]!.item.pose.x).toBe(created.item.pose.x - 120);
    const moved = (await workspace.state()).videos![0]!;
    const vBox = await connectorSurfaceBox(page, moved.item.id, '.canvas-video-placeholder');
    const cBox = await connectorSurfaceBox(page, neighbor.item.id);
    const start = { x: vBox.x, y: vBox.y + vBox.height / 2 };
    const end = { x: cBox.x + cBox.width, y: cBox.y + cBox.height / 2 };
    const line = await connectorGesture(page, workspace, start, end, {
      start: { kind: 'bound', itemId: moved.item.id, side: 'left' }, end: { kind: 'bound', itemId: neighbor.item.id, side: 'right' },
      screenStart: start, screenEnd: end,
    });
    await page.getByRole('button', { name: '选择', exact: true }).click();
    writeFileSync(join(projectFixtureHome(workspace.directory), 'site-release-1'), '');
    const finalNode = page.locator(outcome === 'link' ? '.react-flow__node-canvasLink' : '.react-flow__node-canvasVideo');
    const finalText = outcome === 'confirmed' ? '已确认视频，双击打开观看'
      : outcome === 'link' ? '此链接指向非视频页面' : '短链跳转到不支持的地址';
    await expect(finalNode.getByText(finalText)).toBeVisible();
    const settled = (await workspace.state()).videos![0]!;
    expect(settled).toMatchObject({ id: moved.id, item: moved.item, content: { originalUrl,
      contentId: outcome === 'confirmed' ? 'BV1WYJ46PE4S' : null, shortLink: { state: outcome, intent } } });
    if (outcome === 'confirmed') expect(settled.content).toMatchObject({ part: 2, startSeconds: 15 });
    else await expect(finalNode.getByRole('link', { name: outcome === 'link' ? '打开链接' : '打开原页' })).toHaveAttribute('href', originalUrl);
    expect(settled.versionId).not.toBe(moved.versionId);
    expect(popups).toBe(0);
    await expect(page.locator('iframe, video')).toHaveCount(0);
    const state = await workspace.state();
    expect(state.connectors).toEqual([line]);
    await workspace.restart();
    await workspace.open(page);
    await expect(finalNode.getByText(finalText)).toBeVisible();
    const reopened = await workspace.state();
    expect(reopened.videos).toEqual(state.videos);
    expect(reopened.connectors).toEqual([line]);
    await page.context().route(originalUrl, route => route.fulfill({ status: 200, contentType: 'text/plain', body: '公开链接样本' }));
    const opened = page.waitForEvent('popup');
    if (outcome === 'confirmed') await finalNode.locator('.canvas-video-picture').dblclick();
    else await finalNode.getByRole('link').click();
    const tab = await opened;
    await expect(tab).toHaveURL(originalUrl);
    await tab.close();
    console.log('短链重开', JSON.stringify({ objects: reopened.videos?.map(v => ({ id: v.id, item: v.item.id,
      pose: v.item.pose, content: v.content })), line: { id: line.id, start: line.start, end: line.end }, popups }));
  });

  for (const scenario of ['撤销创建', '删除再撤销', '重新识别'] as const) test(`${scenario} 后旧请求失效，新请求保持原对象`, async ({ page, workspace }) => {
    const home = projectFixtureHome(workspace.directory);
    await add(page, short + 'Gate');
    const node = page.locator('.react-flow__node-canvasVideo');
    await expect(node.getByText('正在识别链接', { exact: true })).toBeVisible();
    await expect.poll(() => existsSync(join(home, 'site-started-1'))).toBe(true);
    const first = (await workspace.state()).videos![0]!;
    if (scenario === '撤销创建') await page.getByRole('button', { name: '撤销', exact: true }).click();
    else {
      await node.getByRole('button', { name: '哔哩哔哩视频链接' }).click();
      await page.getByRole('toolbar', { name: '视频操作' }).getByRole('button', { name: scenario === '重新识别' ? scenario : '删除视频' }).click();
    }
    await expect.poll(() => existsSync(join(home, 'site-ended-1')) ? readFileSync(join(home, 'site-ended-1'), 'utf8') : '').toBe('aborted');
    writeFileSync(join(home, 'site-release-1'), '');
    if (scenario !== '重新识别') {
      await expect(node).toHaveCount(0);
      expect((await workspace.state()).videos).toEqual([]);
      await page.getByRole('button', { name: scenario === '撤销创建' ? '重做' : '撤销', exact: true }).click();
    }
    await expect.poll(() => existsSync(join(home, 'site-started-2'))).toBe(true);
    const second = (await workspace.state()).videos![0]!;
    expect(second).toMatchObject({ id: first.id, item: { id: first.item.id, pose: first.item.pose }, content: first.content });
    expect(second.versionId).not.toBe(first.versionId);
    writeFileSync(join(home, 'site-release-2'), '');
    await expect(node.getByText('已确认视频，双击打开观看')).toBeVisible();
    expect((await workspace.state()).videos).toMatchObject([{ id: first.id, content: { contentId: 'BV1WYJ46PE4S' } }]);
  });

  test('切项目退休进行中的请求，返回原项目可重新识别', async ({ page, workspace }) => {
    await createTestProject(page, '短链测试 B');
    await page.getByRole('tab', { name: '未命名研究', exact: true }).click();
    await expect(page.getByRole('main', { name: '未命名研究画布' })).toBeVisible();
    await page.getByRole('button', { name: '选择', exact: true }).click();
    await paste(page, short + 'Gate');
    await expect(page.getByText('正在识别链接', { exact: true })).toBeVisible();
    await expect.poll(() => existsSync(join(projectFixtureHome(workspace.directory), 'site-started-1'))).toBe(true);
    await page.getByRole('tab', { name: '短链测试 B', exact: true }).click();
    await expect(page.locator('.react-flow__node-canvasVideo')).toHaveCount(0);
    const ended = join(projectFixtureHome(workspace.directory), 'site-ended-1');
    await expect.poll(() => existsSync(ended) ? readFileSync(ended, 'utf8') : '').toBe('aborted');
    await page.getByRole('tab', { name: '未命名研究', exact: true }).click();
    await expect(page.getByText('正在识别链接', { exact: true })).toBeVisible();
    await expect.poll(() => existsSync(join(projectFixtureHome(workspace.directory), 'site-started-2'))).toBe(true);
    writeFileSync(join(projectFixtureHome(workspace.directory), 'site-release-2'), '');
    await expect(page.getByText('已确认视频，双击打开观看')).toBeVisible();
    await expect(page.locator('.react-flow__node-canvasVideo')).toHaveCount(1);
  });
});

test('公开 B 站 App 分享、直播间和失效短链从正式画布读回', async ({ page, workspace }) => {
  test.skip(process.env.FORKWISE_LIVE_BILIBILI !== '1', '显式运行公开站点样本');
  await paste(page, '【【下】世界冠军之争 ｜2026公路车世锦赛-哔哩哔哩】 ' + short + 'mE1QfjS');
  await expect(page.getByText('已确认视频，双击打开观看')).toBeVisible();
  await paste(page, short + 'LkfEGVl');
  await expect(page.getByRole('link', { name: '打开链接', exact: true })).toHaveAttribute('href', short + 'LkfEGVl');
  await add(page, short + '5x4wy5f');
  await expect(page.getByRole('link', { name: '打开原页', exact: true })).toHaveAttribute('href', short + '5x4wy5f');
  const state = await workspace.state();
  expect(state.videos?.map(v => v.content.shortLink)).toEqual([{ state: 'confirmed', intent: 'paste' },
    { state: 'link', intent: 'paste', reason: 'non-video' }, { state: 'original-page', intent: 'explicit', reason: 'unavailable' }]);
  console.log('公开短链确认', JSON.stringify(state.videos?.map(v => v.content)));
});

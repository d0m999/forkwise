import { writeFileSync } from 'node:fs';
import { setTimeout as sampleDelay } from 'node:timers/promises';
import type { Page } from '@playwright/test';
import { createTestProject } from './project-fixture';
import { openOriginalPage } from './video-player-fixture';
import { add, button, controlledPlayer, mediaState, clickSampleButton, viewer, watch, yt } from './video-playback-fixture';
import { expect, test, type Workspace } from './writing-board-fixture';

test.use({ metadataTransport: true });
const bili = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&t=8';

async function history(page: Page, workspace: Workspace) {
  const { project } = await workspace.state();
  return (await page.request.get(workspace.origin + '/api/mapping/projects/' + project.id + '/history')).json();
}

test('带音轨样本切换时拆除旧声源，新视频自然结束后保留画面并可重播', async ({ page, workspace }, info) => {
  const frame = await controlledPlayer(page);
  await add(page, yt);
  await add(page, bili);
  await expect.poll(async () => (await workspace.state()).videos?.every(v => v.content.metadataAttempted)).toBe(true);
  const before = await history(page, workspace);
  const diagnostics = await page.context().newPage();
  try {
    await diagnostics.goto('chrome://media-internals');
    await diagnostics.locator('#audio-tab-button').click();
    const controllers = diagnostics.locator('#audio-output-controller-list .tree-item');
    await page.bringToFront();
    await watch(page, 'YouTube');
    await clickSampleButton(frame('YouTube'), '播放样本');
    await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(1.5);
    await expect(controllers).toHaveCount(1);
    const firstController = await controllers.getAttribute('data-id');
    const first = await mediaState(page);
    expect(first).toMatchObject({ muted: false, paused: false, volume: 1 });
    expect(first.audioBytes).toBeGreaterThan(0);
    await expect.poll(async () => (await mediaState(page)).audioBytes).toBeGreaterThan(first.audioBytes);
    const firstLater = await mediaState(page);
    expect(firstLater.t).toBeGreaterThan(first.t);
    const detached = page.waitForEvent('framedetached', frame => frame.url().startsWith('https://www.youtube-nocookie.com/embed/'));
    await watch(page, '哔哩哔哩');
    await detached;
    await diagnostics.bringToFront();
    // Chrome may allocate a new output controller while the incoming media
    // is paused at its share time. Track the old controller's identity.
    await expect(diagnostics.locator('#audio-output-controller-list [data-id="' + firstController + '"]')).toHaveCount(0);
    const afterSwitch = await controllers.evaluateAll(items => items.map(item => item.getAttribute('data-id')));
    expect(afterSwitch.length).toBeLessThanOrEqual(1);
    await page.bringToFront();
    await expect(page.locator(viewer + ' iframe')).toHaveCount(1);
    await expect.poll(async () => (await mediaState(page)).t).toBe(8);
    const nextPaused = await mediaState(page);
    expect(nextPaused.paused).toBe(true);
    await sampleDelay(500);
    const stillPaused = await mediaState(page);
    expect(stillPaused).toMatchObject({ t: nextPaused.t, paused: true });
    await clickSampleButton(frame('哔哩哔哩'), '播放样本');
    await expect(controllers).toHaveCount(1);
    const secondController = await controllers.getAttribute('data-id');
    expect(secondController).not.toBe(firstController);
    await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(8.5);
    const second = await mediaState(page);
    expect(second.audioBytes).toBeGreaterThan(0);
    expect(second).toMatchObject({ muted: false, paused: false, volume: 1 });
    await expect.poll(async () => (await mediaState(page)).audioBytes).toBeGreaterThan(second.audioBytes);
    const secondLater = await mediaState(page);
    expect(secondLater.t).toBeGreaterThan(second.t);
    await expect(frame('哔哩哔哩').getByRole('button', { name: '重播' })).toBeVisible();
    const end = await mediaState(page);
    expect(end.ended).toBe(true);
    expect(end.t).toBeCloseTo(end.duration);
    expect(end.frames).toBeGreaterThan(second.frames);
    await clickSampleButton(frame('哔哩哔哩'), '重播');
    await expect.poll(async () => (await mediaState(page)).t).toBeLessThan(2);
    await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(.4);
    await button(page, '关闭观看').press('Enter');
    await diagnostics.bringToFront();
    await expect(controllers).toHaveCount(0);
    expect(await history(page, workspace)).toEqual(before);
    writeFileSync(info.outputPath('sound-and-end.json'), JSON.stringify({ first, firstLater, second, secondLater, end, firstController, secondController, controllersAfterSwitch: afterSwitch, nextPaused, stillPaused, controllersAfterClose: 0 }));
  } finally { await diagnostics.close(); }
});

test('临时失败按观测位置重试，禁嵌和无事件播放器提供键盘出口', async ({ page, workspace }, info) => {
  const frame = await controlledPlayer(page);
  await page.context().route(bili, route => route.fulfill({ body: '原页面', contentType: 'text/plain' }));
  await add(page, yt);
  await add(page, bili);
  await expect.poll(async () => (await workspace.state()).videos?.every(v => v.content.metadataAttempted)).toBe(true);
  const before = await history(page, workspace);
  await watch(page, 'YouTube');
  await clickSampleButton(frame('YouTube'), '播放样本');
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(2.5);
  await clickSampleButton(frame('YouTube'), '临时失败');
  const panel = page.locator('.canvas-video-recovery');
  await expect(panel).toContainText(/中断位置 [2-9] 秒继续/);
  const seconds = Number((await panel.innerText()).match(/中断位置 (\d+)/)![1]);
  await expect(button(page, '重试播放')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await mediaState(page)).t).toBe(seconds);
  await clickSampleButton(frame('YouTube'), '缓冲后失败');
  await expect(panel).toContainText('中断位置 ' + seconds + ' 秒继续');
  await button(page, '重试播放').press('Enter');
  await expect.poll(async () => (await mediaState(page)).t).toBe(seconds);
  await clickSampleButton(frame('YouTube'), '禁止嵌入');
  await expect(panel).toContainText('站点禁止在工作台嵌入');
  await expect(panel).not.toContainText('重试');
  await expect(button(page, '重试播放')).toHaveCount(0);
  await expect(button(page, '打开原页')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button(page, '关闭观看')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button(page, 'YouTube视频链接')).toBeFocused();
  await watch(page, '哔哩哔哩');
  await clickSampleButton(frame('哔哩哔哩'), '播放样本');
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(8.5);
  await button(page, '播放遇到问题？').press('Enter');
  await expect(panel).toContainText('重试将从分享起点 8 秒开始');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await mediaState(page)).t).toBe(8);
  await button(page, '播放遇到问题？').press('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(button(page, '打开原页')).toBeFocused();
  await openOriginalPage(page, button(page, '打开原页'), bili, info, { trigger: 'pressAtCurrentFocus' });
  expect(await history(page, workspace)).toEqual(before);
});

for (const [code, providerMessage, explanation] of [
  [100, '视频不可用', 'YouTube 提示此视频不可用'],
  [150, '禁止嵌入', '站点禁止在工作台嵌入'],
] as const) test(`YouTube 报告 ${code}，保留正确的原页和关闭出口`, async ({ page, workspace }, info) => {
  const frame = (await controlledPlayer(page, code))('YouTube');
  await page.context().route(yt, route => route.fulfill({ contentType: 'text/plain', body: providerMessage }));
  await add(page, yt);
  await watch(page, 'YouTube');
  await clickSampleButton(frame, providerMessage);
  await expect(page.locator('.canvas-video-recovery').getByRole('status')).toContainText(explanation);
  await expect(button(page, '重试播放')).toHaveCount(0);
  await expect(page.locator(viewer + ' iframe')).toHaveCount(0);
  const original = button(page, '打开原页');
  await expect(original).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(button(page, '关闭观看')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(original).toBeFocused();
  await openOriginalPage(page, original, yt, info, { trigger: 'pressAtCurrentFocus' });
  await expect(button(page, 'YouTube视频链接')).toBeFocused();
  expect((await workspace.state()).videos).toHaveLength(1);
});

test('无分享起点且无进度报告时，重试前说明从开头开始', async ({ page, workspace }) => {
  await controlledPlayer(page);
  await add(page, 'https://www.bilibili.com/video/BV1xx411c7mD/');
  await watch(page, '哔哩哔哩');
  await button(page, '播放遇到问题？').press('Enter');
  await expect(page.locator('.canvas-video-recovery')).toContainText('重试将从开头开始');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await mediaState(page)).t).toBe(0);
  expect((await workspace.state()).videos).toHaveLength(1);
});

test('播放中删除、撤销、切项目和重启，封面与连线恢复后从分享起点观看', async ({ page, workspace }) => {
  const frame = await controlledPlayer(page);
  await createTestProject(page, '其他研究');
  const source = page.getByRole('tab', { name: '未命名研究', exact: true });
  await source.click();
  await add(page, bili);
  const cover = button(page, '哔哩哔哩视频链接');
  await expect(cover).toContainText('竖屏分 P');
  await cover.locator('.canvas-video-title').click();
  await button(page, '重试封面').click();
  await expect(cover.locator('img')).toBeVisible();
  const state = await workspace.state(), video = state.videos![0]!;
  await workspace.execute(page, { type: 'connector.create', projectId: state.project.id, commandId: crypto.randomUUID(), expected: null,
    payload: { id: 'video-line', path: 'straight', start: { kind: 'bound', itemId: video.item.id, side: 'right' }, end: { kind: 'free', point: { x: 650, y: 240 } } } });
  await page.reload();
  const line = page.locator('.canvas-connector[data-connector-id="video-line"]');
  await expect(line).toBeVisible();
  const before = await workspace.state();
  async function start() {
    await watch(page, '哔哩哔哩');
    await expect.poll(async () => (await mediaState(page)).t).toBe(8);
    await clickSampleButton(frame('哔哩哔哩'), '播放样本');
    await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(9);
  }
  await start();
  await button(page, '关闭观看').press('Delete');
  await expect(cover).toHaveCount(0);
  await expect(page.locator(viewer)).toHaveCount(0);
  await expect(line).toHaveCount(0);
  await button(page, '撤销').click();
  await expect(cover.locator('img')).toBeVisible();
  await expect(line).toBeVisible();
  await expect(page.locator(viewer)).toHaveCount(0);
  const restored = await workspace.state();
  const { id, start: from, end, style, path } = before.connectors![0]!;
  expect(restored.connectors).toMatchObject([{ id, start: from, end, style, path }]);
  expect(restored.videos).toMatchObject([{ id: video.id, content: video.content, item: {
    id: video.item.id, pose: video.item.pose, createdOrder: video.item.createdOrder,
  } }]);
  await start();
  await page.getByRole('tab', { name: '其他研究', exact: true }).click();
  await expect(page.locator(viewer)).toHaveCount(0);
  await source.click();
  await expect(cover).toBeVisible();
  await expect(page.locator(viewer)).toHaveCount(0);
  await start();
  await workspace.restart();
  await workspace.open(page);
  await expect(cover.locator('img')).toBeVisible();
  await expect(line).toBeVisible();
  await expect(page.locator(viewer)).toHaveCount(0);
  await start();
});

test('首次缓冲暂报零时从分享起点重试，播过后明确回零则保留实际开头', async ({ page, workspace }) => {
  const frame = await controlledPlayer(page);
  await add(page, yt);
  await watch(page, 'YouTube');
  const external = frame('YouTube');
  await clickSampleButton(external, '缓冲后失败');
  const panel = page.locator('.canvas-video-recovery');
  await expect(panel).toContainText('重试将从分享起点 1 秒开始');
  await button(page, '重试播放').press('Enter');
  await expect.poll(async () => (await mediaState(page)).t).toBe(1);
  await external.getByRole('button', { name: '播放样本' }).press('Enter');
  await expect(external.getByRole('button', { name: '正在播放' })).toBeVisible();
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(2);
  await clickSampleButton(external, '暂停在开头');
  await expect.poll(async () => (await mediaState(page)).t).toBe(0);
  await clickSampleButton(external, '临时失败');
  await expect(panel).toContainText('中断位置 0 秒继续');
  expect((await workspace.state()).videos).toHaveLength(1);
});

test('210px 画布右缘的帮助、原页和关闭完整可操作，播放器保留最小画面', async ({ page, workspace }, info) => {
  await controlledPlayer(page);
  await page.setViewportSize({ width: 210, height: 740 });
  await button(page, '添加视频链接').press('Enter');
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  await dialog.getByLabel('视频链接').fill(yt);
  await dialog.getByRole('button', { name: '添加', exact: true }).press('Enter');
  await expect(dialog).toBeHidden();
  await watch(page, 'YouTube');
  const pane = (await page.locator('.react-flow').boundingBox())!;
  const shell = (await page.locator(viewer).boundingBox())!;
  expect(pane.width).toBe(210);
  expect(shell.x + shell.width).toBeCloseTo(pane.x + pane.width, 0);
  const screen = (await page.locator(viewer + ' iframe').boundingBox())!;
  expect(Math.min(screen.width, screen.height)).toBeGreaterThanOrEqual(200);
  const controls = [];
  for (const name of ['播放遇到问题？', '打开原页', '关闭观看']) {
    const control = button(page, name);
    const box = (await control.boundingBox())!;
    controls.push({ name, box });
  }
  writeFileSync(info.outputPath('narrow-header.json'), JSON.stringify({ pane, shell, screen, controls }));
  for (const { name, box } of controls) {
    expect(box.x).toBeGreaterThanOrEqual(pane.x);
    expect(box.x + box.width, name).toBeLessThanOrEqual(pane.x + pane.width);
    expect(box.y + box.height).toBeLessThanOrEqual(screen.y);
    await button(page, name).click({ trial: true });
  }
  await button(page, '播放遇到问题？').click();
  await expect(button(page, '重试播放')).toBeFocused();
  await button(page, '关闭观看').click();
  await expect(page.locator(viewer)).toHaveCount(0);
  expect((await workspace.state()).videos).toHaveLength(1);
});

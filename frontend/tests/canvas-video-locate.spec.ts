import { writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { connectorGesture, connectorSurfaceBox } from './connector-ui-fixture';
import { add, button, clickSampleButton, controlledPlayer, mediaState, viewer, watch, yt } from './video-playback-fixture';
import { expect, place, test } from './writing-board-fixture';

test.use({ metadataTransport: true, viewport: null });

async function resizeWindow(page: Page, width: number) {
  const session = await page.context().newCDPSession(page);
  try {
    const { windowId } = await session.send('Browser.getWindowForTarget');
    await session.send('Browser.setWindowBounds', { windowId, bounds: { width, height: 830 } });
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
    return (await session.send('Browser.getWindowBounds', { windowId })).bounds;
  } finally { await session.detach(); }
}

async function geometry(page: Page) {
  return page.locator('.react-flow').evaluate(pane => {
    const view = new DOMMatrix(getComputedStyle(pane.querySelector('.react-flow__viewport')!).transform);
    const outer = pane.getBoundingClientRect(), source = pane.querySelector('.canvas-video-placeholder')!.getBoundingClientRect();
    return { zoom: view.a, dx: view.e, dy: view.f, width: outer.width, height: outer.height,
      centerX: source.x + source.width / 2 - outer.x, centerY: source.y + source.height / 2 - outer.y };
  });
}

async function centered(page: Page, zoom: number) {
  await expect.poll(async () => {
    const view = await geometry(page);
    return view.zoom === zoom && Math.abs(view.centerX - view.width / 2) < 1 && Math.abs(view.centerY - view.height / 2) < 1;
  }).toBe(true);
}

async function pan(page: Page, dx: number) {
  const box = (await page.locator('.react-flow').boundingBox())!;
  const x = dx >= 0 ? 20 : box.width - 20, y = box.y + 65;
  await page.mouse.move(x, y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(x + dx, y, { steps: 8 });
  await page.mouse.up({ button: 'middle' });
}

test('原对象部分可见、完全移出与接回分别保持原会话、缩放、对象和线端', async ({ page, workspace }, info) => {
  const windowBounds = await resizeWindow(page, 1250);
  await place(page, '连线笔记', 80, 140);
  const frames = await controlledPlayer(page);
  await add(page, yt);
  const state = await workspace.state(), video = state.videos![0]!, card = state.cards[0]!;
  const cover = button(page, 'YouTube视频链接');
  const v = await connectorSurfaceBox(page, video.item.id, '.canvas-video-placeholder');
  const c = await connectorSurfaceBox(page, card.item.id);
  const start = { x: v.x, y: v.y + v.height / 2 }, end = { x: c.x + c.width, y: c.y + c.height / 2 };
  const line = await connectorGesture(page, workspace, start, end, {
    start: { kind: 'bound', itemId: video.item.id, side: 'left' }, end: { kind: 'bound', itemId: card.item.id, side: 'right' },
    screenStart: start, screenEnd: end,
  });
  await button(page, '选择').click();
  await button(page, '放大').click();
  await expect.poll(async () => (await geometry(page)).zoom).toBeGreaterThan(1);
  await watch(page, 'YouTube');
  const frame = frames('YouTube'), media = frame.locator('video'), first = await media.elementHandle();
  await clickSampleButton(frame, '播放样本');
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(1.3);
  const before = await mediaState(page), view = await geometry(page);
  const dock = page.getByRole('navigation', { name: '视野外视频控制' });
  await pan(page, view.width - (await cover.boundingBox())!.x - 8);
  const partial = await cover.boundingBox();
  expect(partial!.x).toBeCloseTo(view.width - 8, 0);
  await expect(dock).toHaveCount(0);
  await pan(page, 16);
  await expect(dock).toBeVisible();
  await expect(page.locator(viewer)).toBeHidden();
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(before.t + .4);
  const outside = await mediaState(page);
  expect(outside.audioBytes).toBeGreaterThan(before.audioBytes);
  await page.screenshot({ path: info.outputPath('offscreen.png') });
  await button(page, '定位视频').press('Enter');
  await centered(page, view.zoom);
  await button(page, '小窗观看').press('Enter');
  await pan(page, -100);
  const offset = await geometry(page);
  await cover.locator('.canvas-video-picture').dblclick();
  await expect(page.locator(viewer)).toHaveAttribute('data-mode', 'inline');
  expect(await geometry(page)).toEqual(offset);
  await button(page, '小窗观看').press('Enter');
  await button(page, '回到画布').press('Enter');
  await centered(page, view.zoom);
  expect(await media.evaluate((el, old) => el === old, first)).toBe(true);
  const after = await mediaState(page);
  expect(after.t).toBeGreaterThan(outside.t);
  expect(after).toMatchObject({ paused: false, muted: false, volume: 1 });
  await pan(page, view.width - 50);
  await expect(dock).toBeVisible();
  const offscreenView = await geometry(page);
  await button(page, '小窗观看').press('Enter');
  await expect(page.locator(viewer)).toHaveAttribute('data-mode', 'mini');
  expect(await geometry(page)).toEqual(offscreenView);
  await button(page, '回到画布').press('Enter');
  await centered(page, view.zoom);
  await pan(page, view.width - 50);
  await button(page, '关闭观看').press('Enter');
  await expect(page.locator('main.canvas')).toBeFocused();
  expect(await geometry(page)).toEqual(offscreenView);
  await expect(page.locator(viewer + ', iframe')).toHaveCount(0);
  const final = await workspace.state();
  expect(final.connectors).toEqual([line]);
  expect(final.videos![0]!.item).toEqual(video.item);
  writeFileSync(info.outputPath('locate.json'), JSON.stringify({ windowBounds, view, partial, offset, before, outside, after }));
});

for (const width of [1250, 850]) test(width + 'px 真实窗口在写字板占满后定位或从小窗返回，保留正文和播放', async ({ page, workspace }, info) => {
  const wide = width >= 960;
  const windowBounds = await resizeWindow(page, width);
  await place(page, '观看笔记', 80, 130);
  const frame = (await controlledPlayer(page))('YouTube');
  await add(page, yt);
  await watch(page, 'YouTube');
  const media = frame.locator('video'), first = await media.elementHandle();
  await clickSampleButton(frame, '播放样本');
  const zoom = (await geometry(page)).zoom;
  const board = page.getByRole('complementary', { name: '写字板' });
  const body = page.getByRole('textbox', { name: '卡片正文', exact: true });
  await button(page, '观看笔记').click();
  await button(page, '编辑正文').press('Enter');
  if (wide) {
    await button(page, '与画布并排').click();
    await page.getByRole('separator', { name: '调整写字板宽度' }).press('ArrowLeft');
    await expect.poll(async () => (await board.boundingBox())!.width).toBe(460);
    await button(page, '仅显示写字板').click();
  }
  await expect(button(page, '定位视频')).toBeVisible();
  await body.fill('边看边记');
  const before = await mediaState(page);
  await page.screenshot({ path: info.outputPath('board-dock.png') });
  await button(page, '定位视频').press('Enter');
  await centered(page, zoom);
  if (wide) expect((await board.boundingBox())!.width).toBe(460);
  else await expect(board).toBeHidden();
  await button(page, '小窗观看').press('Enter');
  if (wide) await button(page, '仅显示写字板').click();
  else await button(page, '返回写字板').click();
  await expect(board).toBeVisible();
  const back = button(page, '回到画布');
  await expect(back).toBeInViewport();
  expect(await back.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })).toBe(true);
  await body.press('End');
  await page.keyboard.insertText('，保持输入');
  await body.press('Escape');
  await expect(body).not.toBeFocused();
  await expect(body).toHaveText('边看边记，保持输入');
  await expect(page.locator(viewer)).toHaveAttribute('data-mode', 'mini');
  await page.screenshot({ path: info.outputPath('board-mini.png') });
  await back.press('Enter');
  await centered(page, zoom);
  if (wide) expect((await board.boundingBox())!.width).toBe(460);
  else await expect(board).toBeHidden();
  expect(await media.evaluate((el, old) => el === old, first)).toBe(true);
  const after = await mediaState(page);
  expect(after.t).toBeGreaterThan(before.t);
  expect(after.audioBytes).toBeGreaterThan(before.audioBytes);
  expect(after).toMatchObject({ paused: false, muted: false, volume: 1 });
  await button(page, '关闭观看').press('Enter');
  await expect(page.locator(viewer + ', iframe')).toHaveCount(0);
  await expect.poll(async () => (await workspace.state()).cards[0]!.body.blocks[0]!.text).toBe('边看边记，保持输入');
  writeFileSync(info.outputPath('board-return.json'), JSON.stringify({ windowBounds, zoom, before, after, final: await geometry(page) }));
});

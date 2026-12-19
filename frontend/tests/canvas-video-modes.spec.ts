import { writeFileSync } from 'node:fs';
import type { Locator } from '@playwright/test';
import { add, button, controlledPlayer, mediaState, clickSampleButton, viewer, watch, yt } from './video-playback-fixture';
import { openOriginalPage } from './video-player-fixture';
import { expect, test } from './writing-board-fixture';
import { openExportMenu } from './topbar-fixture';

test.use({ metadataTransport: true });
const portrait = 'https://www.bilibili.com/video/BV1xx411c7mD/?p=2&t=2';
const miniTitle = '小窗标题，拖动或使用方向键移动';
const box = async (loc: Locator) => {
  await expect(loc).toBeVisible();
  return (await loc.boundingBox())!;
};

test('播放和暂停在原地、小窗、全屏之间连续，编辑与菜单各自处理 Esc', async ({ page, workspace }, info) => {
  const frame = await controlledPlayer(page);
  await add(page, yt);
  const cover = button(page, 'YouTube视频链接');
  await cover.press('Enter');
  await expect(button(page, '放大观看')).toBeFocused();
  await expect(page.locator(viewer + ' iframe')).toHaveCount(0);
  await button(page, '全屏观看').press('Enter');
  const full = page.getByRole('dialog', { name: '全屏观看 YouTube' });
  await expect(full).toBeVisible();
  const viewport = page.viewportSize()!;
  expect(await box(full)).toEqual({ x: 0, y: 0, ...viewport });
  for (const width of [319, 320]) {
    await page.setViewportSize({ ...viewport, width });
    const header = full.locator('header');
    await expect(header).toHaveCSS('flex-direction', width < 320 ? 'column' : 'row');
    expect((await box(header)).height).toBe(width < 320 ? 62 : 34);
  }
  await page.setViewportSize(viewport);
  const media = frame('YouTube').locator('video');
  const handle = await media.elementHandle();
  await expect.poll(async () => (await mediaState(page)).t).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.locator(viewer)).toHaveAttribute('data-mode', 'inline');
  await button(page, '放大观看').press('Enter');
  await clickSampleButton(frame('YouTube'), '播放样本', { restoreHeadlessSurface: info.project.use.headless === true });
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(1.3);
  const samples = [await mediaState(page)];
  for (const name of ['小窗观看', '全屏观看', '返回小窗', '回到画布', '全屏观看', '返回画布']) {
    await button(page, name).press('Enter');
    if (name === '返回小窗' || name === '返回画布') {
      const screen = await box(page.locator(viewer + ' .canvas-video-screen'));
      expect(screen.width).toBeGreaterThanOrEqual(200);
      expect(screen.height).toBeGreaterThanOrEqual(200);
      expect(await box(page.locator(viewer + ' iframe'))).toEqual(screen);
    }
    const next = await mediaState(page);
    const before = samples.at(-1)!;
    expect(next).toMatchObject({ paused: false, ended: false });
    expect(next.t).toBeGreaterThanOrEqual(before.t);
    samples.push(next);
  }
  await expect.poll(async () => (await mediaState(page)).audioBytes).toBeGreaterThan(samples[0]!.audioBytes);
  await clickSampleButton(frame('YouTube'), '暂停样本');
  const paused = await mediaState(page);
  expect(paused.paused).toBe(true);
  for (const name of ['小窗观看', '全屏观看', '返回小窗', '回到画布', '全屏观看', '返回画布', '小窗观看']) {
    await button(page, name).press('Enter');
    expect(await mediaState(page)).toMatchObject({ t: paused.t, paused: true });
  }
  expect(await media.evaluate((el, first) => el === first, handle)).toBe(true);
  await expect(cover.getByText('小窗观看中')).toBeVisible();
  await openExportMenu(page);
  const exportMenu = page.getByRole('menu', { name: '导出当前项目', exact: true });
  await expect(exportMenu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(exportMenu).toBeHidden();
  await expect(page.getByRole('menuitem', { name: '导出…', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: '项目菜单', exact: true })).toBeHidden();
  await expect(button(page, '项目菜单')).toBeFocused();
  await button(page, '添加视频链接').click();
  const edit = page.getByRole('dialog', { name: '添加视频链接' });
  await edit.getByLabel('视频链接').fill('尚未提交的输入');
  await page.keyboard.press('Escape');
  await expect(edit).toBeHidden();
  await expect(page.locator(viewer)).toHaveAttribute('data-mode', 'mini');
  await cover.locator('.canvas-video-picture').dblclick();
  await expect(page.locator(viewer)).toHaveAttribute('data-mode', 'inline');
  expect(await mediaState(page)).toMatchObject({ t: paused.t, paused: true });
  await button(page, '关闭观看').press('Escape');
  await expect(cover).toBeFocused();
  await expect(page.locator(viewer)).toHaveCount(0);
  expect((await workspace.state()).videos).toHaveLength(1);
  writeFileSync(info.outputPath('mode-continuity.json'), JSON.stringify({ samples, paused, sameMediaElement: true }));
});

test('横竖小窗按画幅避开工具，拖动和键盘位置在重开后重置', async ({ page, workspace }, info) => {
  const frames = await controlledPlayer(page);
  await add(page, yt);
  await add(page, portrait);
  const portraitCover = button(page, '哔哩哔哩视频链接');
  await expect(portraitCover).toContainText('竖屏分 P');
  expect((await workspace.state()).videos?.[1]?.content.aspect).toEqual({ width: 360, height: 640 });
  await portraitCover.locator('.canvas-video-title').click();
  await button(page, '重试 封面').click();
  await expect(portraitCover.locator('img')).toBeVisible();
  await watch(page, 'YouTube');
  await button(page, '小窗观看').click();
  const shell = page.locator(viewer);
  const pane = await box(page.locator('.react-flow'));
  const toolbar = await box(page.locator('.canvas-tool-dock'));
  const quick = await box(page.locator('.canvas-quick-tools'));
  const zoom = await box(page.locator('.canvas-zoom-tools'));
  const initial = await box(shell);
  const landscape = await box(shell.locator('iframe'));
  expect(landscape.width).toBeCloseTo(356, 0);
  expect(landscape.height).toBeCloseTo(200, 0);
  expect(initial.x + initial.width).toBeCloseTo(pane.x + pane.width - 18, 0);
  expect(initial.y + initial.height).toBeCloseTo(Math.min(quick.y, toolbar.y, zoom.y) - 18, 0);
  const title = button(page, miniTitle);
  const grip = await box(title);
  await page.mouse.move(grip.x + 40, grip.y + 10);
  await page.mouse.down();
  await page.mouse.move(grip.x - 60, grip.y - 50, { steps: 5 });
  await page.mouse.up();
  const dragged = await box(shell);
  expect(dragged.x).toBeCloseTo(initial.x - 100, 0);
  expect(dragged.y).toBeCloseTo(initial.y - 60, 0);
  await expect(title).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+ArrowUp');
  const adjusted = await box(shell);
  expect(adjusted.x).toBeCloseTo(dragged.x - 16, 0);
  expect(adjusted.y).toBeCloseTo(dragged.y - 2, 0);
  await clickSampleButton(frames('YouTube'), '播放样本');
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(1.3);
  const movedGrip = await box(title);
  await page.mouse.move(movedGrip.x + 15, movedGrip.y + 10);
  await page.mouse.down();
  await button(page, '全屏观看').press('Enter');
  await page.mouse.up();
  await expect(shell).toHaveAttribute('data-mode', 'full');
  await clickSampleButton(frames('YouTube'), '暂停样本');
  expect((await mediaState(page)).paused).toBe(true);
  await button(page, '返回小窗').click();
  await button(page, '关闭观看').click();
  await watch(page, 'YouTube');
  await button(page, '小窗观看').click();
  expect(await box(shell)).toEqual(adjusted);
  await watch(page, '哔哩哔哩');
  await button(page, '小窗观看').click();
  await expect(portraitCover.getByText('小窗观看中')).toBeVisible();
  await expect(portraitCover.getByRole('img', { name: '竖屏分 P的封面' })).toBeVisible();
  const portraitBox = await box(shell.locator('iframe'));
  expect(portraitBox.width / portraitBox.height).toBeCloseTo(360 / 640, 2);
  expect((await box(shell)).x).toBeCloseTo(adjusted.x, 0);
  await page.setViewportSize({ width: 490, height: 530 });
  await expect.poll(async () => { const b = await box(shell); return b.x + b.width; }).toBeLessThanOrEqual(490);
  for (const name of [miniTitle, '全屏观看', '关闭观看', '回到画布']) await button(page, name).click({ trial: true });
  const smallWindow = await box(shell);
  await page.setViewportSize({ width: 1360, height: 900 });
  await workspace.restart();
  await workspace.open(page);
  await expect(shell).toHaveCount(0);
  await watch(page, 'YouTube');
  await button(page, '小窗观看').click();
  expect(await box(shell)).toEqual(initial);
  writeFileSync(info.outputPath('mini-layout.json'), JSON.stringify({ initial, quick, toolbar, zoom, landscape, dragged, adjusted, portraitBox, smallWindow }));
});

test('原地画面缩过小仍保留媒体，重叠时画面和外侧出口可命中', async ({ page, workspace }, info) => {
  const frames = await controlledPlayer(page);
  await add(page, yt);
  await add(page, 'https://www.bilibili.com/video/av1234');
  await watch(page, 'YouTube');
  const media = frames('YouTube').locator('video');
  const handle = await media.elementHandle();
  const frame = page.locator(viewer + ' iframe');
  const foreground = await box(button(page, '哔哩哔哩视频链接'));
  const screen = await box(frame);
  const point = { x: Math.max(foreground.x, screen.x) + 8, y: Math.max(foreground.y, screen.y) + 8 };
  expect(point.x).toBeLessThan(Math.min(foreground.x + foreground.width, screen.x + screen.width));
  expect(point.y).toBeLessThan(Math.min(foreground.y + foreground.height, screen.y + screen.height));
  expect(await frame.evaluate((el, point) => document.elementFromPoint(point.x, point.y) === el, point)).toBe(true);
  await clickSampleButton(frames('YouTube'), '播放样本');
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(1.4);
  const before = await mediaState(page);
  await button(page, '缩小').click();
  await expect(page.locator('.canvas-video-enlarge')).toBeVisible();
  await expect(frame).toBeHidden();
  await expect(frame).toHaveAttribute('inert', '');
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(before.t + .5);
  const during = await mediaState(page);
  await button(page, '放大').click();
  await expect(frame).toBeVisible();
  expect(await media.evaluate((el, first) => el === first, handle)).toBe(true);
  await expect.poll(async () => (await mediaState(page)).frames).toBeGreaterThan(before.frames);
  const after = await mediaState(page);
  await clickSampleButton(frames('YouTube'), '暂停样本');
  await button(page, '关闭观看').click();
  expect(await page.evaluate(p => !!document.elementFromPoint(p.x, p.y)?.closest('.react-flow__node-canvasVideo'), point)).toBe(true);
  expect((await workspace.state()).videos).toHaveLength(2);
  writeFileSync(info.outputPath('small-and-overlap.json'), JSON.stringify({ foreground, screen, point, before, during, after }));
});

for (const site of ['YouTube', '哔哩哔哩']) test(site + '中断重试留在当前模式，打开原页后释放小窗与音源', async ({ page, workspace }, info) => {
  const frame = await controlledPlayer(page);
  const url = site === 'YouTube' ? yt : portrait;
  await page.context().route(url, route => route.fulfill({ contentType: 'text/plain', body: '原页' }));
  await add(page, url);
  await watch(page, site);
  await button(page, '小窗观看').click();
  if (site === 'YouTube') await button(page, '全屏观看').click();
  const mode = site === 'YouTube' ? 'full' : 'mini';
  const external = frame(site);
  await clickSampleButton(external, '播放样本');
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(3.2);
  if (site === 'YouTube') await clickSampleButton(external, '临时失败');
  else await button(page, '播放遇到问题？').click();
  const status = page.locator('.canvas-video-recovery');
  await expect(status).toContainText(site === 'YouTube' ? '中断位置' : '分享起点2秒');
  const seconds = Number((await status.innerText()).match(/(\d+)秒/)![1]);
  await button(page, '重试播放').press('Enter');
  await expect(page.locator(viewer)).toHaveAttribute('data-mode', mode);
  await expect.poll(async () => (await mediaState(page)).t).toBe(seconds);
  if (site === 'YouTube') await button(page, '返回小窗').click();
  const diag = await page.context().newPage();
  try {
    await diag.goto('chrome://media-internals');
    await diag.locator('#audio-tab-button').click();
    const controllers = diag.locator('#audio-output-controller-list .tree-item');
    await page.bringToFront();
    await clickSampleButton(external, '播放样本');
    await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(seconds + .3);
    await expect(controllers).toHaveCount(1);
    const before = await mediaState(page);
    const popup = page.waitForEvent('popup');
    await button(page, '打开原页').press('Enter');
    const tab = await popup;
    await expect(tab).toHaveURL(url);
    await expect(page.locator(`${viewer}, iframe[title$=" 视频播放器"]`)).toHaveCount(0);
    await expect(page.getByText('小窗观看中')).toHaveCount(0);
    await diag.bringToFront();
    await expect(controllers).toHaveCount(0);
    await tab.close();
    writeFileSync(info.outputPath('mode-retry-release.json'), JSON.stringify({ site, mode, seconds, before, controllersAfterOpen: 0 }));
  } finally { await diag.close(); }
  expect((await workspace.state()).videos).toHaveLength(1);
});

test('在小窗播放时显式打开只能原页观看的站点地址，原工作台回到封面', async ({ page, workspace }, info) => {
  const frames = await controlledPlayer(page);
  const original = 'https://player.bilibili.com/player.html?bvid=BV1qW4y1a7fU&episodeId=232465';
  await page.context().route(original, route => route.fulfill({ contentType: 'text/plain', body: '系列节目原页' }));
  await add(page, yt);
  await watch(page, 'YouTube');
  await button(page, '小窗观看').click();
  await clickSampleButton(frames('YouTube'), '播放样本');
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(1.3);
  await button(page, '添加视频链接').click();
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  await dialog.getByLabel('视频链接').fill(original);
  await dialog.getByRole('button', { name: '添加', exact: true }).click();
  await expect(dialog.getByLabel('视频链接')).toHaveValue(original);
  await openOriginalPage(page, dialog.getByRole('button', { name: '打开原页' }), original, info);
  await expect(page.getByText('小窗观看中')).toHaveCount(0);
  expect((await workspace.state()).videos).toHaveLength(1);
});

test('从原地或小窗进入全屏时项目撤销和重做停止，退出后恢复', async ({ page, workspace }) => {
  const frames = await controlledPlayer(page);
  await add(page, yt);
  await add(page, 'https://www.bilibili.com/video/av1234');
  const bili = button(page, '哔哩哔哩视频链接');
  await expect.poll(async () => (await workspace.state()).videos?.every(v => v.content.metadataAttempted)).toBe(true);
  await button(page, '撤销').click();
  await expect(bili).toHaveCount(0);
  await page.reload();
  await expect(button(page, 'YouTube视频链接')).toBeEnabled();
  const state = await workspace.state();
  const history = async () => (await page.request.get(workspace.origin + '/api/mapping/projects/' + state.project.id + '/history')).json();
  const before = await history();
  await watch(page, 'YouTube');
  const provider = frames('YouTube');
  const play = provider.getByRole('button', { name: '播放样本' });
  await expect(play).toBeVisible();
  const { x, y, width, height } = await box(button(page, '小窗观看'));
  // Compare the rendered label, excluding the neighboring button's focus ring.
  const clip = { x: x + 2, y: y + 2, width: width - 4, height: height - 4 };
  const captureControl = () => page.screenshot({ clip });
  const inlineControl = await captureControl();
  for (const base of ['inline', 'mini']) {
    if (base === 'mini') {
      // Chrome may still display the full-screen provider after the DOM moves.
      // Compare before moving the pointer, which changes the button's hover background.
      await expect.poll(async () => (await captureControl()).equals(inlineControl)).toBe(true);
      await page.mouse.move(x + width / 2, y + height / 2);
      await page.mouse.down();
      await page.mouse.up();
      await expect(page.locator(viewer)).toHaveAttribute('data-mode', 'mini');
    }
    await button(page, '全屏观看').click();
    const back = button(page, base === 'mini' ? '返回小窗' : '返回画布');
    await expect(back).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    const close = button(page, '关闭观看');
    await expect(close).toBeFocused();
    await page.keyboard.press('Delete');
    expect((await workspace.state()).videos).toHaveLength(1);
    await page.keyboard.press('Tab');
    await expect(play).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(close).toBeFocused();
    for (const name of ['播放样本', '暂停样本', '临时失败', '禁止嵌入', '缓冲后失败', '暂停在开头']) {
      await page.keyboard.press('Tab');
      await expect(provider.getByRole('button', { name })).toBeFocused();
    }
    await page.keyboard.press('Tab');
    await expect(back).toBeFocused();
    for (const key of ['Meta+z', 'Control+y', 'Control+z', 'Meta+Shift+z']) {
      await back.press(key);
      await expect(back).toBeFocused();
      expect(await history()).toEqual(before);
    }
    await back.click();
  }
  await button(page, '关闭观看').click();
  const cover = button(page, 'YouTube视频链接');
  await cover.press('Control+y');
  await expect(bili).toBeVisible();
  await cover.press('Meta+z');
  await expect(bili).toHaveCount(0);
  await cover.click();
  await cover.press('Delete');
  await expect(cover).toHaveCount(0);
  expect((await workspace.state()).videos).toHaveLength(0);
});

test('点击全屏画面外的空白后 Esc 返回进入前模式', async ({ page, workspace }) => {
  await controlledPlayer(page);
  await add(page, yt);
  await watch(page, 'YouTube');
  for (const base of ['inline', 'mini']) {
    if (base === 'mini') await button(page, '小窗观看').click();
    await button(page, '全屏观看').click();
    const shell = page.locator(viewer);
    await shell.locator('header').click({ position: { x: 450, y: 5 } });
    await expect(shell).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(shell).toHaveAttribute('data-mode', base);
    await expect(button(page, '全屏观看')).toBeFocused();
  }
  expect((await workspace.state()).videos).toHaveLength(1);
});

test('B 站默认 272×172 外框可直接播放，缩到站点下限后保留会话并恢复', async ({ page, workspace }) => {
  const frames = await controlledPlayer(page);
  await add(page, 'https://www.bilibili.com/video/av1234?t=2');
  const cover = button(page, '哔哩哔哩视频链接');
  await cover.press('Enter');
  const shell = page.locator(viewer), frame = shell.locator('iframe');
  const initial = await box(frame);
  expect(initial.width).toBe(272);
  expect(initial.height).toBe(110);
  await expect(button(page, '放大观看')).toHaveCount(0);
  await clickSampleButton(frames('哔哩哔哩'), '播放样本');
  const media = frames('哔哩哔哩').locator('video'), handle = await media.elementHandle();
  await button(page, '缩小').click();
  await expect(frame).toBeHidden();
  await expect.poll(async () => (await mediaState(page)).t).toBeGreaterThan(2.5);
  await button(page, '放大').click();
  await expect(frame).toBeVisible();
  expect(await media.evaluate((el, old) => el === old, handle)).toBe(true);
  expect((await mediaState(page)).paused).toBe(false);
  expect((await workspace.state()).videos).toHaveLength(1);
});

import { writeFileSync } from 'node:fs';
import { makeTextPaste } from './video-paste-fixture';
import type { Page } from '@playwright/test';
import { test, expect } from './writing-board-fixture';
import { openOriginalPage, recordPublicCover, playerHost, providerFrame, youtubeWidgetUrl } from './video-player-fixture';

async function addVideo(page: Page, url: string) {
  await page.getByRole('button', { name: '添加视频链接', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  await dialog.getByLabel('视频链接').fill(url);
  await dialog.getByRole('button', { name: '添加', exact: true }).click();
  await expect(dialog).toBeHidden();
  return page.getByRole('button', { name: 'YouTube视频链接' });
}

test.describe('YouTube 官方站点实测', () => {
  test.skip(!process.env.FORKWISE_LIVE_YOUTUBE, '需使用真实公开样本及 Mac 正式 Chrome');
  test('从分享起点观察正确视频的解码画面、连续播放及暂停', async ({ page, workspace }, info) => {
    const id = process.env.FORKWISE_LIVE_YOUTUBE!;
    const media: unknown[] = [];
    const requests: { endpoint: string; originOnly: boolean; authorization: boolean; cookie: boolean }[] = [];
    const audit = { id, start: 37, requests, media, reopenedAtPlayButton: false, sameHistory: false, screenText: '' };
    page.on('request', async request => {
      const url = new URL(request.url());
      if (!request.isNavigationRequest() || url.hostname !== 'www.youtube-nocookie.com') return;
      const headers = await request.allHeaders();
      requests.push({ endpoint: url.pathname + url.search, originOnly: headers.referer === playerHost(workspace.origin) + '/',
        authorization: !!headers.authorization, cookie: !!headers.cookie });
    });
    const originalUrl = 'https://youtu.be/' + id + '?t=37s&feature=shared';
    const paste = await makeTextPaste(page, info.project.use.headless === false);
    await paste(originalUrl);
    const cover = page.getByRole('button', { name: 'YouTube视频链接' });
    await expect.poll(async () => (await workspace.state()).videos?.[0]?.content)
      .toMatchObject({ site: 'YouTube', originalUrl, contentId: id, startSeconds: 37, metadataAttempted: true });
    await recordPublicCover(cover, originalUrl, (await workspace.state()).videos![0]!.content.title, info);
    const project = (await workspace.state()).project;
    const history = async () => (await page.request.get(workspace.origin + '/api/mapping/projects/' + project.id + '/history')).json();
    const beforeHistory = await history();
    await cover.locator('.canvas-video-picture').dblclick();
    await page.getByRole('button', { name: '放大观看' }).click();
    const frame = providerFrame(page, 'YouTube');
    const root = frame.locator('#movie_player');
    const video = frame.locator('video').first();
    async function sample() {
      const state = await root.evaluate(element => {
        const player = element as HTMLElement & { getVideoData(): { video_id: string; title: string }; getPlayerState(): number };
        const v = player.querySelector('video')!;
        const identity = player.getVideoData();
        return { id: identity.video_id, title: identity.title, state: player.getPlayerState(), t: v.currentTime,
          paused: v.paused, ready: v.readyState, width: v.videoWidth, height: v.videoHeight,
          frames: v.getVideoPlaybackQuality().totalVideoFrames, advertising: player.classList.contains('ad-showing') };
      });
      media.push(state);
      return state;
    }
    try {
      await expect(root).toBeVisible();
      await frame.getByRole('button', { name: /播放视频|Play video/i }).click({ timeout: 18000 });
      await expect.poll(async () => (await sample()).state, { timeout: 25000 }).toBe(1);
      const first = await sample();
      expect(first).toMatchObject({ id, paused: false, advertising: false });
      expect(first.t).toBeGreaterThanOrEqual(34);
      expect(first.t).toBeLessThan(41);
      await expect.poll(async () => (await sample()).t).toBeGreaterThan(first.t + 7);
      const last = await sample();
      expect(last).toMatchObject({ id, paused: false, advertising: false });
      expect(last.width).toBeGreaterThan(0);
      expect(last.height).toBeGreaterThan(0);
      expect(last.frames).toBeGreaterThan(first.frames);
      await expect(video).toBeVisible();
      await page.locator('.canvas-video-viewer').screenshot({ path: info.outputPath('playing.png') });
      await root.press('k', { timeout: 5000 });
      await expect.poll(async () => (await sample()).paused).toBe(true);
      const paused = await sample();
      for (const action of ['小窗观看', '全屏观看', '返回小窗', '回到画布']) {
        await page.getByRole('button', { name: action, exact: true }).press('Enter');
        expect(await sample()).toMatchObject({ id, paused: true, t: paused.t });
      }
      await page.getByRole('button', { name: '播放遇到问题？' }).press('Enter');
      const checkpoint = await page.locator('.canvas-video-recovery').innerText();
      const seconds = Number(checkpoint.match(/中断位置 (\d+) 秒/)?.[1]);
      // Observations arrive every 400 ms and the retry URL accepts whole seconds.
      expect(Math.abs(paused.t - seconds)).toBeLessThan(1.5);
      media.push({ checkpoint: seconds, pausedAt: paused.t });
      await page.getByRole('button', { name: '重试播放' }).press('Enter');
      await frame.getByRole('button', { name: /播放视频|Play video/i }).click();
      await expect.poll(async () => (await sample()).state).toBe(1);
      const resumed = await sample();
      expect(resumed.id).toBe(id);
      expect(Math.abs(resumed.t - seconds)).toBeLessThan(3);
      media.push({ resumed: resumed.t });
      await page.getByRole('button', { name: '关闭观看' }).click();
      await expect(cover).toBeFocused();
      let sdkUnavailable = 0;
      await page.route('https://www.youtube.com/iframe_api', route => { sdkUnavailable++; return route.abort('failed'); });
      await cover.press('Enter');
      await page.getByRole('button', { name: '放大观看' }).click();
      await expect(frame.getByRole('button', { name: /播放视频|Play video/i })).toBeVisible();
      audit.reopenedAtPlayButton = true;
      await expect.poll(() => sdkUnavailable).toBe(1);
      await frame.getByRole('button', { name: /播放视频|Play video/i }).click();
      await expect.poll(async () => (await sample()).state).toBe(1);
      await expect.poll(async () => (await sample()).t).toBeGreaterThan(39);
      await page.getByRole('button', { name: '播放遇到问题？' }).press('Enter');
      await expect(page.locator('.canvas-video-recovery')).toContainText('重试将从分享起点 37 秒开始');
      await page.getByRole('button', { name: '重试播放' }).press('Enter');
      await frame.getByRole('button', { name: /播放视频|Play video/i }).click();
      await expect.poll(async () => (await sample()).state).toBe(1);
      const fallback = await sample();
      expect(fallback.id).toBe(id);
      expect(Math.abs(fallback.t - 37)).toBeLessThan(3);
      media.push({ sdkUnavailable, fallback: 37, actual: fallback.t });
      await openOriginalPage(page, page.getByRole('button', { name: '打开原页' }), originalUrl, info, { expectedTitle: first.title });
      expect(sdkUnavailable).toBe(2);
      expect(await history()).toEqual(beforeHistory);
      audit.sameHistory = true;
      expect(requests).toEqual([37, seconds, 37, 37].map(start => ({
        endpoint: youtubeWidgetUrl('/embed/' + id + '?start=' + start, workspace.origin), originOnly: true, authorization: false, cookie: false,
      })));
    } finally {
      if (!page.isClosed() && await page.locator('.canvas-video-viewer iframe').count().catch(() => 0)) {
        audit.screenText = (await frame.locator('body').innerText({ timeout: 3000 }).catch(() => '')).slice(0, 600);
        await page.locator('.canvas-video-viewer').screenshot({ path: info.outputPath('player-state.png'), timeout: 4000 }).catch(() => {});
      }
      writeFileSync(info.outputPath('public-playback.json'), JSON.stringify(audit, null, 2));
    }
  });
});

test.describe('可控嵌入对照', () => {
  test.beforeEach(async ({ page }) => { await page.route('https://www.youtube.com/iframe_api', route => route.abort()); });
  test.use({ metadataTransport: 'offline' });
  for (const paneWidth of [1360, 360]) test(`在 ${paneWidth}px 窗口将半倍视频贴顶、贴右，外站获得焦点后仍可关闭`, async ({ page, workspace }) => {
    await page.setViewportSize({ width: paneWidth, height: 740 });
    await page.route('https://www.youtube-nocookie.com/embed/**', route => route.fulfill({
      contentType: 'text/html; charset=utf-8', body: '<button>播放器控件</button>',
    }));
    const cover = await addVideo(page, 'https://youtu.be/M7lc1UVf-VE?t=37s');
    const zoomOut = page.getByRole('button', { name: '缩小', exact: true });
    for (let i = 0; i < 5 && await zoomOut.isEnabled(); i++) await zoomOut.click();
    await expect.poll(() => page.locator('.react-flow__viewport').evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBe(0.5);
    const pane = (await page.locator('.react-flow').boundingBox())!;
    const source = (await cover.boundingBox())!;
    const title = (await cover.locator('.canvas-video-title').boundingBox())!;
    const x = title.x + title.width / 2, y = title.y + title.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + pane.x + pane.width - source.x - source.width - 10, y + pane.y + 10 - source.y, { steps: 12 });
    await page.mouse.up();
    await expect.poll(async () => Math.abs((await cover.boundingBox())!.y - pane.y - 10)).toBeLessThan(3);
    const placed = (await cover.boundingBox())!;
    expect(Math.abs(pane.x + pane.width - placed.x - placed.width - 10)).toBeLessThan(3);
    await expect(cover).toBeEnabled();
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    const before = (await workspace.state()).videos![0]!.item.pose;
    const picture = cover.locator('.canvas-video-picture');
    // 封面部分藏在浮岛后，在画面与两排控件之间的交集内实际双击。
    const position = await picture.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const first = document.querySelector('.project-menu-trigger')!.getBoundingClientRect();
      const second = document.querySelector('.workspace-actions')!.getBoundingClientRect();
      const start = Math.max(first.bottom, rect.top);
      const end = second.top > first.bottom ? Math.min(second.top, rect.bottom) : rect.bottom;
      const x = rect.width / 2, y = (start + end) / 2 - rect.top;
      if (start >= end || !el.contains(document.elementFromPoint(rect.left + x, rect.top + y))) return null;
      return { x, y };
    });
    expect(position).not.toBeNull();
    await picture.dblclick({ position: position! });
    await page.getByRole('button', { name: '放大观看' }).click();
    const close = page.getByRole('button', { name: '关闭观看' });
    const box = (await close.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(pane.y);
    expect(box.y).toBeGreaterThanOrEqual((await page.getByRole('banner').boundingBox())!.height);
    expect(await close.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
    expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width + 1);
    const player = providerFrame(page, 'YouTube').getByRole('button', { name: '播放器控件' });
    await player.click();
    await close.click();
    await expect(cover).toBeFocused();

    await cover.press('Enter');
    await page.getByRole('button', { name: '放大观看' }).click();
    const panX = pane.x + 45, panY = pane.y + pane.height / 2;
    async function pan(dx: number, dy: number) {
      await page.mouse.move(panX, panY);
      await page.mouse.down({ button: 'middle' });
      await page.mouse.move(panX + dx, panY + dy, { steps: 5 });
      await page.mouse.up({ button: 'middle' });
    }
    // At one visible pixel the enlarged inline player still has reachable controls.
    const vertical = paneWidth === 1360;
    if (vertical) await pan(0, pane.y + 1 - placed.y - placed.height);
    else await pan(pane.x + pane.width - 1 - placed.x, 0);
    await expect(player).toBeInViewport();
    await player.click();
    await expect(close).toBeInViewport();
    const mediaFrame = page.locator('.canvas-video-viewer iframe'), playing = await mediaFrame.elementHandle();
    await pan(vertical ? 0 : 2, vertical ? -2 : 0);
    const outside = (await cover.boundingBox())!;
    if (vertical) expect(outside.y + outside.height).toBeLessThan(pane.y);
    else expect(outside.x).toBeGreaterThan(pane.x + pane.width);
    await expect(page.getByRole('button', { name: '定位视频' })).toBeInViewport();
    expect(await mediaFrame.evaluate((el, original) => el === original, playing)).toBe(true);
    await expect(mediaFrame).toBeHidden();
    await close.click();
    await expect(page.locator('.canvas-video-viewer')).toHaveCount(0);
    expect((await workspace.state()).videos![0]!.item.pose).toEqual(before);
  });

  test('观看时 Esc 取消正在绘制的分区，文字工具下关闭观看不会放置文字', async ({ page, workspace }) => {
    await page.route('https://www.youtube-nocookie.com/embed/**', route => route.fulfill({ body: 'player', contentType: 'text/html' }));
    const cover = await addVideo(page, 'https://youtu.be/M7lc1UVf-VE?t=37s');
    await cover.press('Enter');
    await page.getByRole('button', { name: '放大观看' }).click();
    const frame = page.locator('iframe[title="YouTube 视频播放器"]');
    await expect(frame).toBeVisible();
    await page.getByRole('button', { name: '分区', exact: true }).click();
    const pane = (await page.locator('.react-flow__pane').boundingBox())!;
    await page.mouse.move(pane.x + 45, pane.y + 90);
    await page.mouse.down();
    await page.mouse.move(pane.x + 240, pane.y + 190, { steps: 5 });
    await expect(page.locator('.canvas-frame-preview')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(frame).toBeVisible();
    await expect(page.locator('.canvas-frame-preview')).toHaveCount(0);
    await page.getByRole('button', { name: '文字', exact: true }).click();
    await page.getByRole('button', { name: '关闭观看' }).click();
    await expect(frame).toHaveCount(0);
    expect(await workspace.state()).toMatchObject({ frames: [], texts: [] });
  });

  test('单击选择，标题、封面及 Enter 打开，退出和重开保留原对象与历史', async ({ page, workspace }) => {
    const embeds: string[] = [];
    await page.route('https://www.youtube-nocookie.com/embed/**', async route => {
      embeds.push(route.request().url());
      await route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<button>播放器控件</button>' });
    });
    const cover = await addVideo(page, 'https://youtu.be/M7lc1UVf-VE?t=37s&si=share-only');
    await cover.click();
    await expect(cover).toHaveAttribute('aria-pressed', 'true');
    const frame = page.locator('iframe[title="YouTube 视频播放器"]');
    await expect(frame).toHaveCount(0);
    expect(embeds).toEqual([]);
    const before = await workspace.state();
    const history = async () => (await page.request.get(workspace.origin + '/api/mapping/projects/' + before.project.id + '/history')).json();
    const initialHistory = await history();
    for (const entry of ['标题', '键盘', '封面']) {
      if (entry === '键盘') await cover.press('Enter');
      else await cover.locator(entry === '标题' ? '.canvas-video-title' : '.canvas-video-picture').dblclick();
      const enlarge = page.getByRole('button', { name: '放大观看' });
      await expect(enlarge).toBeFocused();
      await enlarge.click();
      const inner = providerFrame(page, 'YouTube').getByRole('button', { name: '播放器控件' });
      await expect(inner).toBeVisible();
      const box = (await frame.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(200);
      if (entry === '键盘') await page.keyboard.press('Escape');
      else {
        await inner.click();
        const close = page.getByRole('button', { name: '关闭观看' });
        expect((await close.boundingBox())!.y).toBeLessThan(box.y);
        await close.click();
      }
      await expect(frame).toHaveCount(0);
      await expect(cover).toBeFocused();
    }
    expect(embeds).toEqual(Array(3).fill(youtubeWidgetUrl('https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?start=37', workspace.origin)));
    expect(await workspace.state()).toEqual(before);
    expect(await history()).toEqual(initialHistory);
    await page.reload();
    await expect(cover).toBeVisible();
    await expect(frame).toHaveCount(0);
    expect(embeds).toHaveLength(3);
  });
});

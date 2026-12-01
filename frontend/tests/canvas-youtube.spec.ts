import { writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from './writing-board-fixture';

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
      requests.push({ endpoint: url.pathname + url.search, originOnly: headers.referer === workspace.origin + '/',
        authorization: !!headers.authorization, cookie: !!headers.cookie });
    });
    const cover = await addVideo(page, 'https://youtu.be/' + id + '?t=37s');
    const project = (await workspace.state()).project;
    const history = async () => (await page.request.get(workspace.origin + '/api/mapping/projects/' + project.id + '/history')).json();
    const beforeHistory = await history();
    await cover.locator('.canvas-video-picture').dblclick();
    await page.getByRole('button', { name: '放大观看' }).click();
    const frame = page.frameLocator('iframe[title="YouTube 视频播放器"]');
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
      await expect.poll(async () => (await sample()).t).toBeGreaterThan(first.t + 3);
      const last = await sample();
      expect(last).toMatchObject({ id, paused: false, advertising: false });
      expect(last.width).toBeGreaterThan(0);
      expect(last.height).toBeGreaterThan(0);
      expect(last.frames).toBeGreaterThan(first.frames);
      await expect(video).toBeVisible();
      await page.locator('.canvas-video-viewer').screenshot({ path: info.outputPath('playing.png') });
      await root.press('k', { timeout: 5000 });
      await expect.poll(async () => (await sample()).paused).toBe(true);
      await page.getByRole('button', { name: '关闭观看' }).click();
      await expect(cover).toBeFocused();
      await cover.press('Enter');
      await page.getByRole('button', { name: '放大观看' }).click();
      await expect(frame.getByRole('button', { name: /播放视频|Play video/i })).toBeVisible();
      audit.reopenedAtPlayButton = true;
      await page.getByRole('button', { name: '关闭观看' }).click();
      expect(await history()).toEqual(beforeHistory);
      audit.sameHistory = true;
      expect(requests).toEqual(Array(2).fill({ endpoint: '/embed/' + id + '?start=37', originOnly: true, authorization: false, cookie: false }));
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
  test.use({ metadataTransport: 'offline' });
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
      const inner = frame.contentFrame().getByRole('button', { name: '播放器控件' });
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
    expect(embeds).toEqual(Array(3).fill('https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?start=37'));
    expect(await workspace.state()).toEqual(before);
    expect(await history()).toEqual(initialHistory);
    await page.reload();
    await expect(cover).toBeVisible();
    await expect(frame).toHaveCount(0);
    expect(embeds).toHaveLength(3);
  });
});

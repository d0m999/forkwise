import { writeFileSync } from 'node:fs';
import { makeTextPaste } from './video-paste-fixture';
import { test, expect } from './writing-board-fixture';

test.describe('哔哩哔哩官方站点实测', () => {
  test.skip(process.env.FORKWISE_LIVE_BILIBILI !== '1', '需使用真实公开多 P 样本及 Mac 正式 Chrome');
  test('从分享时间观看第二 P，画面与播放进度实际推进', async ({ page, workspace }, info) => {
    // 黑马程序员《Python零基础全套教程》P2「第一阶段-第一章-01-初识Python」。
    const bvid = 'BV1qW4y1a7fU', cid = '1572017681', duration = 416, start = 30;
    const url = 'https://www.bilibili.com/video/' + bvid + '/?p=2&t=' + start;
    const playedCids = new Set<string>();
    page.on('response', response => {
      const request = new URL(response.url());
      if (response.ok() && request.hostname === 'api.bilibili.com' && request.pathname.endsWith('/playurl')) {
        const value = request.searchParams.get('cid');
        if (value) playedCids.add(value);
      }
    });
    const paste = await makeTextPaste(page, info.project.use.headless === false);
    await paste(url);
    const cover = page.getByRole('button', { name: '哔哩哔哩视频链接' });
    await expect.poll(async () => (await workspace.state()).videos?.[0]?.content)
      .toMatchObject({ site: '哔哩哔哩', originalUrl: url, contentId: bvid, part: 2, startSeconds: start, metadataAttempted: true });
    const title = (await workspace.state()).videos![0]!.content.title;
    await cover.locator('.canvas-video-picture').dblclick();
    const viewer = page.getByRole('region', { name: '原地观看 哔哩哔哩' });
    await expect(viewer).toBeVisible();
    const enlarge = viewer.getByRole('button', { name: '放大观看' });
    if (await enlarge.isVisible()) await enlarge.click();
    const frame = viewer.frameLocator('iframe');
    const video = frame.locator('video').first();
    const samples: { time: number; duration: number; paused: boolean; width: number; height: number; frames: number }[] = [];
    async function sample() {
      const state = await video.evaluate(v => ({
        time: v.currentTime, duration: v.duration, paused: v.paused, width: v.videoWidth, height: v.videoHeight,
        frames: v.getVideoPlaybackQuality().totalVideoFrames,
      }));
      samples.push(state);
      return state;
    }
    try {
      await expect(video).toBeVisible();
      await expect.poll(async () => (await sample()).time).toBeCloseTo(start, 0);
      const first = await sample();
      expect(first.paused).toBe(true);
      expect(Math.abs(first.duration - duration)).toBeLessThan(1);
      await frame.locator('.bpx-player-play-pause-button').click({ timeout: 15000 });
      await expect.poll(async () => (await sample()).time, { timeout: 20000 }).toBeGreaterThan(first.time + 3);
      const last = await sample();
      expect(last.paused).toBe(false);
      expect(last.frames).toBeGreaterThan(first.frames);
      expect(Math.min(last.width, last.height)).toBeGreaterThan(0);
      expect(playedCids).toContain(cid);
      await viewer.screenshot({ path: info.outputPath('playing.png') });
      await viewer.getByRole('button', { name: '关闭观看' }).click();
      await expect(cover).toBeFocused();
      await expect(viewer).toHaveCount(0);
    } finally {
      writeFileSync(info.outputPath('public-playback.json'), JSON.stringify({ url, bvid, part: 2, cid, duration, start,
        title, playedCids: [...playedCids], samples }, null, 2));
      if (await viewer.isVisible().catch(() => false))
        await viewer.screenshot({ path: info.outputPath('player-state.png'), timeout: 3000 }).catch(() => {});
    }
  });
});

test.describe('两站共用一个播放器', () => {
  test.use({ metadataTransport: 'offline' });
  test('从 YouTube 切换至 AV 长链，键盘与画面外关闭返回对应对象', async ({ page, workspace }, info) => {
    const paste = await makeTextPaste(page, info.project.use.headless === false);
    await paste('https://youtu.be/M7lc1UVf-VE?t=37s');
    await expect(page.getByRole('button', { name: '添加视频链接' })).toBeEnabled();
    await paste('https://www.bilibili.com/video/av7492939551695375668/?p=3&t=15');
    const yt = page.getByRole('button', { name: 'YouTube视频链接' });
    const bili = page.getByRole('button', { name: '哔哩哔哩视频链接' });
    const ytTarget = 'https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?start=37';
    const biliTarget = 'https://player.bilibili.com/player.html?aid=7492939551695375668&p=3&t=15&autoplay=0';
    for (const target of [ytTarget, biliTarget]) await page.route(target,
      route => route.fulfill({ contentType: 'text/html', body: '<button>Player</button>' }));
    await expect(yt).toBeEnabled();
    await yt.press('Enter');
    await page.getByRole('button', { name: '放大观看' }).click();
    const frame = page.locator('.canvas-video-viewer iframe');
    await expect(frame).toHaveAttribute('src', ytTarget);
    await bili.press('Enter');
    await page.getByRole('button', { name: '放大观看' }).click();
    await expect(frame).toHaveCount(1);
    await expect(frame).toHaveAttribute('src', biliTarget);
    await frame.contentFrame().getByRole('button', { name: 'Player' }).click();
    await page.getByRole('button', { name: '关闭观看' }).click();
    await expect(frame).toHaveCount(0);
    await expect(bili).toBeFocused();
    expect((await workspace.state()).videos).toHaveLength(2);
  });
});

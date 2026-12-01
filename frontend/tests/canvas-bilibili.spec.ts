import { writeFileSync } from 'node:fs';
import type { ProjectState } from '../../backend/src/mapping/contracts';
import { makeTextPaste } from './video-paste-fixture';
import { stubVideoPlayer } from './video-player-fixture';
import { test, expect } from './writing-board-fixture';

test.describe('哔哩哔哩官方站点实测', () => {
  test.skip(process.env.FORKWISE_LIVE_BILIBILI !== '1', '需使用真实公开多 P 样本及 Mac 正式 Chrome');
  for (const entry of ['视频直链', '播放器 page 参数']) test(entry + '从分享时间观看第二 P，画面与播放进度实际推进', async ({ page, workspace }, info) => {
    // 黑马程序员《Python零基础全套教程》P2「第一阶段-第一章-01-初识Python」。
    const bvid = 'BV1qW4y1a7fU', cid = '1572017681', duration = 416, start = 30;
    const url = entry === '视频直链' ? 'https://www.bilibili.com/video/' + bvid + '/?p=2&t=' + start
      : 'https://player.bilibili.com/player.html?bvid=' + bvid + '&page=2&t=' + start;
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
    for (const target of [ytTarget, biliTarget]) await stubVideoPlayer(page, target);
    await expect(yt).toBeEnabled();
    await yt.press('Enter');
    await page.getByRole('button', { name: '放大观看' }).click();
    const frame = page.locator('.canvas-video-viewer iframe');
    await expect(frame).toHaveAttribute('src', ytTarget);
    await bili.press('Enter');
    await page.getByRole('button', { name: '放大观看' }).click();
    await expect(frame).toHaveCount(1);
    await expect(frame).toHaveAttribute('src', biliTarget);
    await frame.contentFrame().getByRole('button', { name: '播放器控件' }).click();
    await page.getByRole('button', { name: '关闭观看' }).click();
    await expect(frame).toHaveCount(0);
    await expect(bili).toBeFocused();
    expect((await workspace.state()).videos).toHaveLength(2);
  });
});

test('系列节目地址在粘贴时完整保留，显式添加时可打开原页', async ({ page, workspace }, info) => {
  const url = 'https://player.bilibili.com/player.html?bvid=BV1qW4y1a7fU&episodeId=232465';
  const paste = await makeTextPaste(page, info.project.use.headless === false);
  await paste(url);
  await expect(page.locator('.thought-card').getByText(url, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '添加视频链接' }).click();
  const dialog = page.getByRole('dialog', { name: '添加视频链接' });
  await dialog.getByLabel('视频链接').fill(url);
  await dialog.getByRole('button', { name: '添加', exact: true }).click();
  await expect(dialog.getByLabel('视频链接')).toHaveValue(url);
  const original = dialog.getByRole('link', { name: '打开原页' });
  await expect(original).toHaveAttribute('href', url);
  if (process.env.FORKWISE_LIVE_BILIBILI === '1') {
    const popup = page.waitForEvent('popup');
    await original.click();
    const tab = await popup;
    try {
      await expect(tab).toHaveURL(url);
      writeFileSync(info.outputPath('public-original-page.json'), JSON.stringify({ openedUrl: tab.url(), input: url }));
    } finally { await tab.close(); }
  }
  await expect(page.locator('iframe')).toHaveCount(0);
  expect((await workspace.state()).videos).toHaveLength(0);
});

test('旧项目中播放器别名恢复分 P，身份冲突和节目保留原页', async ({ page, workspace }) => {
  const path = process.env.FORKWISE_LEGACY_BILIBILI_PLAYER_PACKAGE;
  test.skip(!path, '使用 #93 首轮候选实际导出的旧包');
  const picker = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '导入项目包' }).click();
  await (await picker).setFiles(path!);
  const dialog = page.getByRole('dialog', { name: '导入项目包' });
  await dialog.getByLabel('新研究名称').fill('旧版播放器地址');
  await dialog.getByRole('button', { name: '导入为新研究' }).click();
  await expect(page.getByRole('tab', { selected: true })).toContainText('旧版播放器地址');
  const nodes = page.locator('.react-flow__node-canvasVideo');
  const projects = await (await page.request.get(workspace.origin + '/api/mapping/projects')).json() as ProjectState['project'][];
  const id = projects.find(p => p.name === '旧版播放器地址')!.id;
  const read = async (): Promise<ProjectState> => (await page.request.get(workspace.origin + '/api/mapping/projects/' + id)).json();
  const before = (await read()).videos!;
  for (const suffix of ['episodeId=232465', 'aid=941747210']) {
    const url = before.find(v => v.content.originalUrl.endsWith(suffix))!.content.originalUrl;
    const node = nodes.filter({ has: page.locator('[title=' + JSON.stringify(url) + ']') });
    await expect(node.getByRole('link', { name: '打开原页' })).toHaveAttribute('href', url);
    await node.getByRole('button', { name: '哔哩哔哩视频链接' }).press('Enter');
    await expect(page.locator('.canvas-video-viewer')).toHaveCount(0);
  }
  const old = before.find(v => v.content.originalUrl.includes('page=2'))!;
  expect(old.content.part).toBeNull();
  const target = 'https://player.bilibili.com/player.html?bvid=BV1qW4y1a7fU&p=2&t=30&autoplay=0';
  await stubVideoPlayer(page, target);
  const button = nodes.filter({ has: page.locator('[title=' + JSON.stringify(old.content.originalUrl) + ']') })
    .getByRole('button', { name: '哔哩哔哩视频链接' });
  await button.press('Enter');
  await page.getByRole('button', { name: '放大观看' }).click();
  await expect(page.locator('.canvas-video-viewer iframe')).toHaveAttribute('src', target);
  await page.getByRole('button', { name: '关闭观看' }).click();
  await expect(button).toBeFocused();
  expect((await read()).videos!.find(v => v.id === old.id)!.content.part).toBeNull();
});

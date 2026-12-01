import { makeTextPaste } from './video-paste-fixture';
import { openOriginalPage, providerFrame, youtubeWidgetUrl } from './video-player-fixture';
import { expect, test } from './writing-board-fixture';

test.use({ metadataTransport: true });
test.beforeEach(async ({ page }) => { await page.route('https://www.youtube.com/iframe_api', route => route.abort()); });

const sites = [
  { site: 'YouTube', url: 'https://youtu.be/M7lc1UVf-VE?t=37s&feature=shared',
    embed: 'https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?start=37' },
  { site: '哔哩哔哩', url: 'https://www.bilibili.com/video/BV1qW4y1a7fU/?p=2&share_source=copy_web&t=30',
    embed: 'https://player.bilibili.com/player.html?bvid=BV1qW4y1a7fU&p=2&t=30&autoplay=0' },
];

for (const { site, url, embed: baseEmbed } of sites) {
  for (const blocked of [true, false]) test(site + (blocked ? '禁止嵌入' : '访问受限') + '时可以主动打开原页', async ({ page, workspace }, info) => {
    const embed = site === 'YouTube' ? youtubeWidgetUrl(baseEmbed, workspace.origin) : baseEmbed;
    const paste = await makeTextPaste(page, info.project.use.headless === false);
    await page.route(embed, route => route.fulfill(blocked
      ? { status: 200, headers: { 'X-Frame-Options': 'DENY' }, body: '禁止嵌入' }
      : { status: 403, contentType: 'text/html; charset=utf-8', body: '此视频限制访问' }));
    await page.context().route(url, route => route.fulfill({ contentType: 'text/plain', body: '公开原页' }));
    await paste(url);
    await expect.poll(async () => (await workspace.state()).videos?.[0]?.content.metadataAttempted).toBe(true);
    const response = page.waitForResponse(embed);
    const cover = page.getByRole('button', { name: site + '视频链接' });
    await cover.press('Enter');
    const enlarge = page.getByRole('button', { name: '放大观看' });
    if (await enlarge.isVisible()) await enlarge.click();
    const delivered = await response;
    if (blocked) expect(delivered.headers()['x-frame-options']).toBe('DENY');
    else {
      expect(delivered.status()).toBe(403);
      await expect(providerFrame(page, site).getByText('此视频限制访问')).toBeVisible();
    }
    const link = page.getByRole('region', { name: '原地观看 ' + site }).getByRole('button', { name: '打开原页' });
    await openOriginalPage(page, link, url, info, { keyboard: blocked });
    await expect(cover).toBeFocused();
    expect((await workspace.state()).videos?.[0]?.content.originalUrl).toBe(url);
  });
}

test('浏览器阻止新标签时保留当前观看，允许后可以再次打开', async ({ page, workspace }, info) => {
  const { site, url, embed: baseEmbed } = sites[0]!;
  const embed = youtubeWidgetUrl(baseEmbed, workspace.origin);
  await page.route(embed, route => route.fulfill({ contentType: 'text/plain', body: '播放器' }));
  await page.context().route(url, route => route.fulfill({ contentType: 'text/plain', body: '原页' }));
  const paste = await makeTextPaste(page, info.project.use.headless === false);
  await paste(url);
  await expect.poll(async () => (await workspace.state()).videos?.[0]?.content.metadataAttempted).toBe(true);
  await page.getByRole('button', { name: site + '视频链接' }).press('Enter');
  await page.getByRole('button', { name: '放大观看' }).click();
  const viewer = page.getByRole('region', { name: '原地观看 ' + site });
  const original = viewer.getByRole('button', { name: '打开原页' });
  await page.evaluate(() => {
    const open = window.open;
    window.open = () => { window.open = open; return null; };
  });
  await original.click();
  await expect(viewer.getByRole('status')).toContainText('请允许打开新标签页');
  await expect(viewer.locator('iframe').contentFrame().locator('#video')).toHaveAttribute('src', embed);
  await openOriginalPage(page, original, url, info);
});

test('抖音、小红书和普通网站保留画布原文，显式添加保留输入并提示', async ({ page, workspace }, info) => {
  const paste = await makeTextPaste(page, info.project.use.headless === false);
  const samples = [
    ['来看这段分享 ', 'https://www.douyin.com/video/7189199917703859514?t=75'],
    ['小红书笔记 ', 'https://www.xiaohongshu.com/explore/698c6fae000000001a021826?xsec_source=pc_share'],
    ['', 'https://example.org/research?chapter=2'],
  ] as const;
  for (const [prefix, url] of samples) {
    const text = prefix + url;
    await paste(text);
    await expect(page.locator('.thought-card').getByText(text, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '添加视频链接' }).click();
    const dialog = page.getByRole('dialog', { name: '添加视频链接' });
    await dialog.getByLabel('视频链接').fill(url);
    await dialog.getByRole('button', { name: '添加', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('请粘贴 YouTube 或哔哩哔哩');
    await expect(dialog.getByLabel('视频链接')).toHaveValue(url);
    await dialog.getByRole('button', { name: '取消' }).click();
  }
  await workspace.restart();
  await workspace.open(page);
  const state = await workspace.state();
  expect(state.cards.map(card => card.body.blocks.map(block => block.text).join('\n'))).toEqual(samples.map(([prefix, url]) => prefix + url));
  expect(state.videos).toEqual([]);
  await expect(page.locator('.react-flow__node-canvasVideo')).toHaveCount(0);
});

import { writeFileSync } from 'node:fs';
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';

export function youtubeWidgetUrl(embed: string, origin: string) {
  return embed + '&enablejsapi=1&origin=' + encodeURIComponent(playerHost(origin));
}

export function playerHost(origin: string) {
  return 'http://forkwise-player.localhost:' + new URL(origin).port;
}

export function providerFrame(page: Page, site: string) {
  const frame = page.frameLocator('iframe[title="' + site + ' 视频播放器"]');
  return site === 'YouTube' ? frame.frameLocator('#video') : frame;
}

export async function recordPublicCover(cover: Locator, originalUrl: string, title: string | null, info: TestInfo) {
  expect(title?.trim()).toBeTruthy();
  const caption = cover.locator('.canvas-video-url');
  await expect(caption).toHaveAttribute('title', originalUrl);
  await expect(caption).toHaveText(title!);
  const image = cover.getByRole('img', { name: title + '的封面' });
  await expect(image).toBeVisible();
  const decoded = await image.evaluate(async el => {
    const picture = el as HTMLImageElement;
    await picture.decode();
    return { width: picture.naturalWidth, height: picture.naturalHeight, storage: picture.title };
  });
  expect(Math.min(decoded.width, decoded.height)).toBeGreaterThan(0);
  await cover.screenshot({ path: info.outputPath('pasted-cover.png') });
  writeFileSync(info.outputPath('pasted-cover.json'), JSON.stringify({ originalUrl, title, ...decoded }));
}

export async function stubVideoPlayer(page: Page, url: string) {
  if (new URL(url).hostname === 'www.youtube-nocookie.com')
    await page.route('https://www.youtube.com/iframe_api', route => route.abort());
  await page.route(url, route => route.fulfill({
    contentType: 'text/html; charset=utf-8', body: '<button>播放器控件</button>',
  }));
}

export async function blockNextPopup(page: Page) {
  await page.evaluate(() => {
    const open = window.open;
    window.open = () => { window.open = open; return null; };
  });
}

export async function openOriginalPage(page: Page, action: Locator, originalUrl: string, info: TestInfo,
  { trigger = 'click', expectedTitle }: { trigger?: 'click' | 'pressOnAction' | 'pressAtCurrentFocus'; expectedTitle?: string } = {}) {
  await expect(action).toHaveAttribute('title', originalUrl);
  expect(await action.evaluate(element => element.closest('a') === null)).toBe(true);
  expect(page.context().pages()).toEqual([page]);
  const navigation = page.context().waitForEvent('request', request => request.isNavigationRequest() && request.url() === originalUrl);
  const popup = page.waitForEvent('popup');
  if (trigger === 'pressAtCurrentFocus') await page.keyboard.press('Enter');
  else if (trigger === 'pressOnAction') await action.press('Enter');
  else await action.click();
  const tab = await popup;
  const first = await navigation;
  const evidence = { firstNavigation: first.url(), firstStatus: null as number | null,
    lastDocument: '', lastStatus: null as number | null, destination: '', title: '', failure: '', workbenchPlayerCount: -1 };
  async function recordDocument() {
    let last = first;
    while (last.redirectedTo()) last = last.redirectedTo()!;
    evidence.lastDocument = last.url();
    evidence.lastStatus = (await last.response())?.status() ?? null;
    return last;
  }
  try {
    expect(first.redirectedFrom()).toBeNull();
    expect((await first.allHeaders()).referer).toBeUndefined();
    evidence.firstStatus = (await first.response())?.status() ?? null;
    await tab.waitForURL(url => url.protocol === 'https:', { waitUntil: 'domcontentloaded' });
    const last = await recordDocument();
    expect(last.frame()).toBe(tab.mainFrame());
    expect(await tab.evaluate(() => window.opener === null)).toBe(true);
    await expect(page.locator('.canvas-video-viewer, iframe[title$=" 视频播放器"]')).toHaveCount(0);
    evidence.workbenchPlayerCount = 0;
    expect(evidence.lastStatus).toBeGreaterThanOrEqual(200);
    expect(evidence.lastStatus).toBeLessThan(300);
    if (expectedTitle) await expect.poll(() => tab.title()).toContain(expectedTitle);
  } catch (error) {
    const last = await recordDocument();
    evidence.failure = last.failure()?.errorText ?? String(error);
    throw error;
  } finally {
    evidence.destination = tab.url();
    evidence.title = await tab.title().catch(() => '');
    writeFileSync(info.outputPath('original-page.json'), JSON.stringify(evidence, null, 2));
    await tab.close();
  }
}

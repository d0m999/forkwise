import { writeFileSync } from 'node:fs';
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';

export async function stubVideoPlayer(page: Page, url: string) {
  await page.route(url, route => route.fulfill({
    contentType: 'text/html; charset=utf-8', body: '<button>播放器控件</button>',
  }));
}

export async function openOriginalPage(page: Page, link: Locator, originalUrl: string, info: TestInfo, keyboard = false) {
  await expect(link).toHaveAttribute('href', originalUrl);
  expect(page.context().pages()).toEqual([page]);
  const navigation = page.context().waitForEvent('request', request => request.isNavigationRequest() && request.url() === originalUrl);
  const popup = page.waitForEvent('popup');
  if (keyboard) await link.press('Enter');
  else await link.click();
  const tab = await popup;
  try {
    const first = await navigation;
    expect(first.redirectedFrom()).toBeNull();
    expect((await first.allHeaders()).referer).toBeUndefined();
    await tab.waitForURL(url => url.protocol === 'https:', { waitUntil: 'domcontentloaded' });
    expect(await tab.evaluate(() => window.opener === null)).toBe(true);
    await expect(page.locator('.canvas-video-viewer, iframe[title$=" 视频播放器"]')).toHaveCount(0);
    const status = (await first.response())?.status();
    expect(status).toBeGreaterThanOrEqual(200);
    expect(status).toBeLessThan(400);
    writeFileSync(info.outputPath('original-page.json'), JSON.stringify({
      firstNavigation: first.url(), status, destination: tab.url(), title: await tab.title(), workbenchPlayerCount: 0,
    }));
  } finally { await tab.close(); }
}

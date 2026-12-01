import type { Page } from '@playwright/test';

export async function stubVideoPlayer(page: Page, url: string) {
  await page.route(url, route => route.fulfill({
    contentType: 'text/html; charset=utf-8', body: '<button>播放器控件</button>',
  }));
}

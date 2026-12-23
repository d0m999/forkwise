import type { CDPSession, Page } from '@playwright/test';

// 两组对照使用同一段滚动手势。起点、步幅和是否到达边缘由各组实际测量。
export async function scrollToolbar(
  page: Page, remote: CDPSession, touch: boolean, x: number, y: number, step: number, direction: number,
) {
  if (touch) {
    for (let k = 0; k <= 8; k++) {
      await remote.send('Input.dispatchTouchEvent', {
        type: k ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: x - (step + 16 * direction) * k / 8, y, id: 1 }],
      });
      await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => done())));
    }
    await page.waitForTimeout(100);
    await remote.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.mouse.move(x, y);
    await page.mouse.wheel(step, 0);
  }
  await page.waitForTimeout(240);
}

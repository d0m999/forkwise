import type { CDPSession, Locator, Page } from '@playwright/test';

// 两组对照使用同一段滚动手势，起点和步幅取自各组实测的工具栏位置和滚动量。
export async function scrollToolbar(
  page: Page, remote: CDPSession, touch: boolean,
  { box, scrollLeft, direction }: {
    box: NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>;
    scrollLeft: number;
    direction: 1 | -1;
  },
) {
  const x = direction > 0 ? box.x + box.width - 14 : box.x + 12;
  const y = box.y + box.height / 2;
  const step = direction > 0 ? (touch ? 44 : 36) : -Math.min(130, scrollLeft + 10);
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

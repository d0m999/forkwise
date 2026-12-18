import { expect, test } from './writing-board-fixture';

test.use({ hasTouch: true });

for (const [width, height] of [[320,568], [850,400], [1440,900]] as const) {
  test(`粗指针 ${width}×${height} 创作工具、快捷栏、缩放与偏好设置的实际命中`, async ({ page, workspace: _workspace }) => {
    await page.setViewportSize({ width, height });
    const dock = page.locator('.canvas-tool-dock');
    const move = dock.getByRole('button', { name: '移动', exact: true });
    await expect(move).toBeVisible();
    const tools = page.locator('.canvas-tool-dock, .canvas-quick-tools, .canvas-zoom-tools');
    await expect(tools).toHaveCount(3);
    const misses = await tools.locator('button:visible').evaluateAll(buttons => buttons.flatMap(button => {
      const { x, y, width, height } = button.getBoundingClientRect();
      const icon = button.querySelector('svg')!.getBoundingClientRect();
      const size = button.closest('.canvas-tool-dock') ? 24 : button.closest('.canvas-zoom-tools') ? 16 : 20;
      const hit = [[width/2,height/2], [3, height/2], [width-3,height/2], [width/2,3], [width/2,height-3]]
        .every(([dx,dy]) => button.contains(document.elementFromPoint(x+dx!, y+dy!)));
      return width >= 44 && height >= 44 && icon.width === size && icon.height === size && hit
        ? [] : [{ name: button.ariaLabel, width, height, size: icon.width, hit }];
    }));
    expect(misses).toEqual([]);
    await move.tap({ position: { x: 3, y: 22 } });
    await expect(move).toHaveAttribute('aria-pressed', 'true');
    for (const control of await page.locator('.topbar .main-views button, .project-search-trigger').all()) {
      const { width,height } = (await control.boundingBox())!;
      expect(Math.min(width,height)).toBeGreaterThanOrEqual(44);
    }
    await page.locator('.workspace-brand').tap();
    await page.getByRole('button', { name: '偏好设置', exact: true }).tap();
    const motion = page.getByRole('combobox', { name: '减少动态效果' });
    await motion.scrollIntoViewIfNeeded();
    expect((await motion.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
}

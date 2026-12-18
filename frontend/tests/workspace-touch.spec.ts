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

test('切到英文后搜索图标不随桌面搜索框压缩', async ({page, workspace: _workspace}) => {
  await page.locator('.workspace-brand').tap();
  const nav = page.locator('#project-navigation');
  await nav.getByRole('button', {name: '语言', exact: true}).tap();
  await nav.getByRole('button', {name: 'English'}).tap();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.keyboard.press('Escape');
  if (await nav.isVisible()) await page.keyboard.press('Escape');
  const search = page.getByRole('button', {name: 'Search cards in this project'});
  for (const width of [654, 655, 656, 699, 700, 701, 799, 800, 801, 849, 850, 851, 959, 960, 961, 1023, 1024, 1025, 1440]) {
    await page.setViewportSize({width, height: 768});
    await search.tap({trial: true});
    const icon = await search.locator('svg').boundingBox();
    expect.soft([icon?.width, icon?.height], String(width)).toEqual([20, 20]);
  }
});

test('极矮触屏横滚两栏后每一项完整可点，预设、键盘和扩窗仍可用', async ({page, workspace: _workspace}) => {
  const dock = page.locator('.canvas-tool-dock');
  const quick = page.locator('.canvas-quick-tools');
  const tools = page.locator('.canvas-tool-dock .canvas-tool-button, .canvas-quick-tools button, .canvas-zoom-tools button');
  for (const [width, height] of [[320, 220], [320, 320], [320, 360], [320, 361], [320, 421], [550, 240], [640, 240], [850, 340]] as const) {
    await page.setViewportSize({ width, height });
    await expect(tools).toHaveCount(20);
    const empty = page.locator('.workspace-empty button');
    await empty.tap({ trial: true });
    const entry = (await empty.boundingBox())!;
    const styles = (await page.locator('.connector-style-panel').boundingBox())!;
    expect(entry.x + entry.width).toBeLessThanOrEqual(styles.x);
    const misses = await tools.evaluateAll(async buttons => {
      const failures = [];
      for (const button of buttons) {
        button.scrollIntoView({block: 'nearest', inline: 'nearest'});
        await new Promise(done => requestAnimationFrame(done));
        const {x, y, width, height} = button.getBoundingClientRect();
        const icon = button.querySelector('svg')!.getBoundingClientRect();
        const size = button.closest('.canvas-tool-dock') ? 24 : button.closest('.canvas-zoom-tools') ? 16 : 20;
        const hit = [[width/2, height/2],[3, height/2],[width-3, height/2],[width/2, 3],[width/2, height-3]]
          .every(([dx, dy]) => button.contains(document.elementFromPoint(x+dx!, y+dy!)));
        if (width < 44 || height < 44 || icon.width !== size || icon.height !== size || !hit) failures.push([button.ariaLabel, x, y, width, height, hit]);
      }
      return failures;
    });
    expect.soft(misses, width + '×' + height).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.setViewportSize({width: 320, height: 220});
  await quick.getByRole('button', {name: '更多操作'}).tap();
  await expect(page.getByRole('menu', {name: '复制操作'})).toBeInViewport({ratio: 1});
  await page.keyboard.press('Escape');
  await dock.getByRole('button', { name: '连线', exact: true }).tap();
  await page.getByRole('button', { name: '展开常用样式' }).tap();
  await page.getByRole('button', { name: '从画布中央起线' }).tap();
  await expect(page.getByRole('button', { name: '连线自由终点' })).toBeFocused();
  await page.keyboard.press('Escape');
  const shape = dock.getByRole('button', {name: '形状', exact: true});
  await shape.tap();
  const rectangle = dock.getByRole('menuitem', {name: '矩形', exact: true});
  await expect(rectangle).toBeInViewport({ratio: 1, timeout: 2000});
  await page.keyboard.press('Tab');
  await expect(rectangle).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(shape).toBeFocused();
  await shape.tap();
  await rectangle.tap();
  await expect(shape).toHaveAttribute('aria-pressed','true');
  await page.keyboard.press('Escape');
  const video = dock.getByRole('button', {name: '添加视频链接'});
  await video.focus();
  await expect(video).toBeInViewport({ratio: 1});
  await page.keyboard.press('Shift+Tab');
  await expect(dock.getByRole('button', {name: '图片', exact: true})).toBeFocused();
  await page.setViewportSize({width: 850, height: 400});
  await expect(dock.getByRole('button', {name: '复制', exact: true})).toBeInViewport({ratio: 1});
  await expect(video).toBeInViewport({ratio: 1});
});

for (const [width, height] of [[320,220], [320,433], [550,361], [850,400], [320,568], [1440,900]] as const) {
  test(`粗指针 ${width}×${height} 连线样式滚入后可点按尺寸、路径、两端标记和恢复`, async ({ page, workspace: _workspace }) => {
    await page.setViewportSize({ width, height });
    await page.locator('.canvas-tool-dock').getByRole('button', { name: '连线', exact: true }).tap();
    const panel = page.locator('.canvas > .connector-style-panel');
    const button = (name: string) => panel.getByRole('button', { name, exact: true });
    if (await button('展开常用样式').isVisible()) await button('展开常用样式').tap();
    const checkTargets = async (selector: string) => {
      const controls = panel.locator(selector);
      const misses = await controls.evaluateAll(async nodes => {
        const failures = [];
        for (const node of nodes) {
          node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          await new Promise(done => requestAnimationFrame(done));
          const { x,y,width,height } = node.getBoundingClientRect();
          const hit = [[width/2,height/2],[3,height/2],[width-3,height/2],[width/2,3],[width/2,height-3]]
            .every(([dx,dy]) => node.contains(document.elementFromPoint(x+dx!,y+dy!)));
          if (width < 44 || height < 44 || !hit) failures.push([node.ariaLabel || node.closest('label')?.innerText || node.textContent, width, height, hit]);
        }
        return failures;
      });
      expect.soft(misses).toEqual([]);
      expect(await panel.evaluate(n => n.scrollWidth)).toBe(await panel.evaluate(n => n.clientWidth));
    };
    await expect(panel.locator('[data-setting=lineWidth] select')).toBeVisible();
    await checkTargets('button, input, select');
    await panel.locator('[data-setting=lineWidth] select').selectOption('8');
    await button('曲线').tap();
    await expect(button('曲线')).toHaveAttribute('aria-pressed', 'true');
    for (const end of ['起点', '终点']) {
      await button(end + '标记').tap();
      await expect(panel.locator('.connector-markers [role=group] button')).toHaveCount(5);
      await checkTargets('.connector-markers [role=group] button');
      await button(end + '菱形').tap();
      await expect(button(end + '标记')).toHaveAttribute('aria-expanded', 'false');
    }
    await button('恢复默认样式').tap();
    await expect(panel.locator('[data-setting=lineWidth] select')).toHaveValue('4');
  });
}

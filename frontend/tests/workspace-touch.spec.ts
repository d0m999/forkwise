import { clickBlankCanvas, panBelowTopbar } from './canvas-blank-fixture';
import type { Page } from '@playwright/test';
import { expect, place, test } from './writing-board-fixture';
import { openExportMenu } from './topbar-fixture';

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
      const fullTarget = [1, width/2, width-1].every(dx => [1, height/2, height-1].every(dy =>
        button.contains(document.elementFromPoint(x+dx, y+dy))));
      const outside = [[-1, height/2], [width+1, height/2], [width/2, -1], [width/2, height+1]]
        .some(([dx,dy]) => button.contains(document.elementFromPoint(x+dx!, y+dy!)));
      return width >= 44 && height >= 44 && icon.width === size && icon.height === size && hit && fullTarget && !outside
        ? [] : [{ name: button.ariaLabel, width, height, size: icon.width, hit, fullTarget, outside }];
    }));
    expect(misses).toEqual([]);
    const select = dock.getByRole('button', { name: '选择', exact: true });
    for (const button of [move, select]) {
      const { x, y, width, height } = (await button.boundingBox())!;
      await page.touchscreen.tap(x + width - 1, y + height - 1);
      await expect(button).toHaveAttribute('aria-pressed', 'true');
    }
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

test('切到英文后搜索图标不随桌面搜索框压缩，窄画布署名不被底栏遮挡', async ({page, workspace: _workspace}) => {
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
  for (const [width, height] of [[851, 768], [850, 400], [320, 568]] as const) {
    await page.setViewportSize({ width, height });
    const link = page.getByRole('link', {name: 'React Flow attribution'});
    await expect(link).toBeInViewport({ ratio: 1 });
    const credit = (await page.locator('.react-flow__attribution').boundingBox())!;
    for (const item of await page.locator('.canvas-zoom-tools, .save-state, .canvas-tool-dock').all()) {
      const box = (await item.boundingBox())!;
      const overlaps = credit.x < box.x + box.width && box.x < credit.x + credit.width &&
        credit.y < box.y + box.height && box.y < credit.y + credit.height;
      expect.soft(overlaps, width + '×' + height + ' ' + await item.getAttribute('class')).toBe(false);
    }
    await link.tap({ trial: true, position: { x: 1, y: 5 }, timeout: 2500 });
  }
});

test('极矮触屏横滚两栏后每一项完整可点，预设、键盘和扩窗仍可用', async ({page, workspace: _workspace}) => {
  const dock = page.locator('.canvas-tool-dock');
  const quick = page.locator('.canvas-quick-tools');
  const tools = page.locator('.canvas-tool-dock .canvas-tool-button, .canvas-quick-tools button, .canvas-zoom-tools button');
  for (const [width, height] of [[320, 220], [320, 320], [320, 360], [320, 361], [320, 421], [550, 240], [640, 240], [850, 340]] as const) {
    await page.setViewportSize({ width, height });
    await expect(dock.locator('.canvas-tool-button')).toHaveCount(11);
    await expect(quick.locator('button')).toHaveCount(5);
    await expect(page.locator('.canvas-zoom-tools button')).toHaveCount(3);
    await expect(tools).toHaveCount(19);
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
  await expect(dock.getByRole('button', {name: '选择', exact: true})).toBeInViewport({ratio: 1});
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

test('极矮触屏提交长标题后，Tab 可见地走过卡内按钮和六项卡旁操作', async ({ page, workspace }) => {
  await page.setViewportSize({ width: 320, height: 220 });
  await page.locator('.workspace-empty button').tap();
  await page.touchscreen.tap(60, 110);
  const title = page.getByLabel('卡片标题', { exact: true });
  await expect(title).toBeFocused();
  await page.keyboard.type('Research ' + 'a'.repeat(91));
  await page.keyboard.press('Enter');
  const heading = page.locator('.thought-card .title-button');
  await expect(heading).toBeFocused();
  const viewport = page.locator('.react-flow__viewport');
  const transform = await viewport.evaluate(el => el.style.transform);
  const device = await page.context().newCDPSession(page);
  try {
    for (let step = 0; step <= 9; step++) {
      await device.send('Input.dispatchTouchEvent', {
        type: step ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: 145, y: 184 - step * 12 }],
      });
    }
    await device.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await device.detach();
  }
  await expect.poll(() => page.locator('.card-heading').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  expect(await viewport.evaluate(el => el.style.transform)).toBe(transform);
  const actions = page.locator('.card-actions.card-floating button');
  await expect(actions).toHaveCount(6);
  const order = [heading, page.locator('.move-handle'), ...await actions.all(), page.locator('.body-button')];
  for (const [i, button] of order.entries()) {
    if (i) await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    expect(await button.evaluate(el => {
      const rect = el.getBoundingClientRect();
      if (el.matches('.title-button')) {
        const range = document.createRange();
        range.selectNodeContents(el);
        const last = Array.from(range.getClientRects()).at(-1)!;
        const heading = el.parentElement!.getBoundingClientRect();
        return el.matches(':focus-visible') && last.top >= heading.top && last.bottom <= heading.bottom &&
          el.contains(document.elementFromPoint(last.left + last.width / 2, last.top + last.height / 2));
      }
      if (el.matches('.move-handle, .body-button')) {
        if (rect.width < 44 || rect.height < 44) return false;
        for (const y of [rect.top + 2, rect.bottom - 2]) {
          if (!el.contains(document.elementFromPoint(rect.left + rect.width / 2, y))) return false;
        }
      }
      const ring = el.closest('.card-actions') ? parseFloat(getComputedStyle(el).outlineOffset) < 0 : true;
      return ring && el.matches(':focus-visible') && el.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    }), String(i)).toBe(true);
  }
  for (const button of order.slice(0, -1).reverse()) {
    await page.keyboard.press('Shift+Tab');
    await expect(button).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('Research ' + 'a'.repeat(91));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.locator('.canvas-tool-dock').getByRole('button', { name: '选择', exact: true }).tap();
  expect((await workspace.state()).cards).toHaveLength(1);
});

test('极矮全屏写字板的历史与保存状态不挡导航、返回和关闭', async ({ page, workspace }) => {
  await place(page, '已有卡片');
  await page.setViewportSize({ width: 320, height: 220 });
  const board = page.getByRole('button', { name: '切换到写字板', exact: true });
  const close = page.getByRole('button', { name: '关闭正文', exact: true });
  await board.tap();
  await expect(close).toBeVisible();
  const controls = page.locator('.workspace-main > .canvas-history-tools button, .board-navigation button, .board-actions > button');
  expect(await controls.evaluateAll(buttons => buttons.every(button => {
    const rect = button.getBoundingClientRect();
    return rect.width >= 44 && rect.height >= 44 && rect.bottom <= innerHeight &&
      button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
  }))).toBe(true);
  await page.getByRole('button', { name: '返回画布', exact: true }).tap();
  await expect(close).toBeHidden();
  await board.tap();
  await close.tap();
  await expect(close).toBeHidden();
  expect((await workspace.state()).cards).toHaveLength(1);
});

test('极矮写字板铺满底边，Aa 在工具条下推开正文，Esc 后返回原位', async ({ page, workspace: _workspace }) => {
  await place(page, 'Research ' + 'a'.repeat(88) + 'END', 30, 112);
  await page.setViewportSize({ width: 320, height: 220 });
  await page.getByRole('button', { name: '切换到写字板', exact: true }).tap();
  const body = page.locator('.board-scroll');
  const aa = page.locator('[data-board-settings]');
  await expect(aa).toBeVisible();
  expect(await page.locator('.body-editor.board-full').evaluate(el => el.getBoundingClientRect().bottom)).toBe(220);
  const before = await body.evaluate((el: HTMLElement) => el.offsetTop);
  await aa.tap();
  const settings = page.locator('.board-reading');
  await expect(settings.locator('select').first()).toBeInViewport({ ratio: 1 });
  expect(await body.evaluate((el: HTMLElement) => el.offsetTop)).toBeGreaterThan(before);
  expect(await settings.evaluate(el => el.getBoundingClientRect().top >=
    document.querySelector('.board-toolbar')!.getBoundingClientRect().bottom)).toBe(true);
  expect(await aa.evaluate(el => {
    const r = el.getBoundingClientRect();
    return [r.top, r.bottom - 1].every(y => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
  })).toBe(true);
  await settings.locator('button').press('Escape');
  await expect(settings).toBeHidden();
  await expect(aa).toBeFocused();
  await expect(aa).toBeInViewport({ ratio: 1 });
  expect(await body.evaluate((el: HTMLElement) => el.offsetTop)).toBe(before);
});

test('极矮触屏 Q 锁定提交标题后，署名恢复不拦截下一次空白落卡', async ({ page, workspace }) => {
  await page.locator('.canvas-tool-dock').getByRole('button', { name: '选择', exact: true }).press('q');
  await page.setViewportSize({ width: 320, height: 220 });
  await page.locator('.workspace-empty button').tap();
  await page.touchscreen.tap(60, 111);
  const editor = page.getByLabel('卡片标题', { exact: true });
  await expect(editor).toBeFocused();
  await page.keyboard.type('Research');
  await page.keyboard.press('Enter');
  await expect(page.locator('.title-button')).toBeFocused();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  expect(await page.locator('.react-flow__pane').evaluate(el => document.elementFromPoint(8, 111) === el)).toBe(true);
  await page.touchscreen.tap(8, 111);
  await expect(editor).toBeFocused();
  expect((await workspace.state()).cards.map(card => card.item.pose)).toMatchObject([{ x: 60, y: 111 }, { x: 31, y: 115 }]);
});

test('极矮触屏单指画分区不平移画布，重开保留原落点和尺寸', async ({ page, workspace }) => {
  await page.setViewportSize({ width: 320, height: 220 });
  const dock = page.locator('.canvas-tool-dock');
  await dock.getByRole('button', { name: '选择', exact: true }).press('q');
  await dock.getByRole('button', { name: '分区', exact: true }).tap();
  const viewport = page.locator('.react-flow__viewport');
  const before = await viewport.evaluate(el => el.style.transform);
  const writes: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/mapping/execute')) writes.push(request.postDataJSON().type);
  });
  const device = await page.context().newCDPSession(page);
  try {
    for (let step = 0; step <= 8; step++) {
      await device.send('Input.dispatchTouchEvent', {
        type: step ? 'touchMove' : 'touchStart',
        touchPoints: [{ x: 70 + 4 * step, y: 113 + 4 * step, radiusX: 8, radiusY: 8 }],
      });
    }
    await device.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally {
    await device.detach();
  }
  expect(await viewport.evaluate(el => el.style.transform)).toBe(before);
  await expect(page.locator('.canvas-frame')).toHaveCount(1);
  expect(writes).toEqual(['frame.create']);
  await page.reload();
  await expect(page.locator('.canvas-frame')).toHaveCount(1);
  expect((await workspace.state()).frames![0]!.pose).toMatchObject({ x: 70, y: 113, width: 32, height: 32 });
});

test('极矮触屏在连线样式内连续短滑只滚面板，画布空白仍可起线', async ({page, workspace}) => {
  await page.setViewportSize({width: 320, height: 310});
  const connector = page.locator('.canvas-tool-dock').getByRole('button', {name: '连线', exact: true});
  await connector.tap();
  const panel = page.locator('.canvas > .connector-style-panel');
  await panel.getByRole('button', {name: '展开常用样式'}).tap();
  const box = (await panel.boundingBox())!;
  const viewport = page.locator('.react-flow__viewport');
  const before = await viewport.evaluate(el => el.style.transform);
  const writes: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/api/mapping/execute')) writes.push(request.postDataJSON().type);
  });
  const { appendFileSync } = await import('node:fs');
  const log = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
  const sessionId = crypto.randomUUID();
  const record = (event: string) => {
    if (log) appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), fixturePID: process.pid, event, sessionId }) + '\n');
  };
  const device = await page.context().newCDPSession(page);
  const swipe = async (x: number, y: number, dx: number, dy: number, cancel = false) => {
    for (let step = 0; step <= 8; step++) {
      await device.send('Input.dispatchTouchEvent', {type: step ? 'touchMove' : 'touchStart',
        touchPoints: [{x: x + dx * step / 8, y: y + dy * step / 8}]});
    }
    if (cancel) await expect(page.getByRole('img', {name: '连线预览'})).toBeVisible();
    await device.send('Input.dispatchTouchEvent', {type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: []});
  };
  try {
    record('cdp-session-open');
    // 旧布局滚到 73px 时，在颜色标签下沿短滑会从后方画布起线。
    await panel.evaluate(el => { el.scrollTop = 73; });
    expect(await panel.evaluate(el => el.scrollTop)).toBe(73);
    for (const down of [true, false]) {
      let remaining = Infinity;
      for (let step = 0; step < 32 && remaining > 1; step++) {
        await swipe(box.x + box.width / 2, box.y + (down ? box.height - 6 : 6), 0, (down ? -1 : 1) * (box.height - 12));
        await page.waitForTimeout(50);
        remaining = await panel.evaluate((el, down) => down ? el.scrollHeight - el.clientHeight - el.scrollTop : el.scrollTop, down);
        expect(writes).toEqual([]);
      }
      expect(remaining).toBeLessThanOrEqual(1);
      expect(await viewport.evaluate(el => el.style.transform)).toBe(before);
      await expect(panel.locator('input').first()).toBeEnabled();
    }
    await swipe(80, 160, 110, 0, true);
    await expect(page.getByRole('img', {name: '连线预览'})).toHaveCount(0);
    expect(await viewport.evaluate(el => el.style.transform)).toBe(before);
    expect(writes).toEqual([]);
    await connector.tap();
    // 已出现起线预览后再加一指，缩放结束也不能把原草稿写出去。
    await device.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: 115, y: 160, id: 1}]});
    await device.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: 100, y: 160, id: 1}]});
    await expect(page.getByRole('img', {name: '连线预览'})).toBeVisible();
    for (let step = 0; step <= 8; step++) {
      await device.send('Input.dispatchTouchEvent', {type: step ? 'touchMove' : 'touchStart',
        touchPoints: [{x: 100 - 5 * step, y: 160, id: 1}, {x: 180 + 5 * step, y: 160, id: 2}]});
    }
    await device.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    await expect(page.getByRole('img', {name: '连线预览'})).toHaveCount(0);
    await expect.poll(() => viewport.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBeGreaterThan(1);
    const zoomed = await viewport.evaluate(el => el.style.transform);
    expect(writes).toEqual([]);
    await expect(connector).toHaveAttribute('aria-pressed', 'true');
    await swipe(80, 160, 110, 0);
    await expect.poll(async () => (await workspace.state()).connectors).toHaveLength(1);
    expect(writes).toEqual(['connector.create']);
    expect(await viewport.evaluate(el => el.style.transform)).toBe(zoomed);
  } finally {
    await device.detach();
    record('cdp-session-detached');
  }
});

test('独立文字整块操作和混合选区保留快捷栏完整触控区', async ({page, workspace}) => {
  const projectId = (await workspace.state()).project.id;
  await workspace.execute(page, {commandId: crypto.randomUUID(), projectId, type: 'text.create', expected: null,
    payload: {id: 'weight', content: {runs: [{text: 'Alpha', bold: true}, {text: ' Beta'}],
      fontSize: 18, lineHeight: 1.5, align: 'left', widthMode: 'fixed', width: 160},
      pose: {x: 36, y: 62.25, width: 160, height: 27}}});
  await page.reload();
  const toolbar = page.locator('.text-actions');
  const quick = page.locator('.canvas-quick-tools');
  const undo = quick.getByRole('button', {name: '撤销', exact: true});
  const more = quick.getByRole('button', {name: '更多操作'});
  for (const [width, height] of [[850, 400], [320, 568]] as const) {
    await page.setViewportSize({width, height});
    // 320px 时文字中心正好被第二行的引用按钮挡住，先平移露出原文。
    if (width === 320) await panBelowTopbar(page);
    await page.locator('.canvas-text-content').tap();
    for (const editing of [false, true]) {
      if (editing) {
        await toolbar.getByRole('button', {name: '编辑文字', exact: true}).tap();
        await page.locator('.canvas-text-input').press('ControlOrMeta+a');
        await expect(toolbar.getByRole('button', {name: '加粗文字'})).toHaveAttribute('aria-pressed', 'false');
      }
      const text = (await page.locator(editing ? '.canvas-text-input' : '.canvas-text-content').boundingBox())!;
      const bar = (await toolbar.boundingBox())!;
      expect(bar.y + bar.height <= text.y || bar.y >= text.y + text.height).toBe(true);
      expect(bar.y + bar.height).toBeLessThanOrEqual((await quick.boundingBox())!.y);
      const heights = await toolbar.evaluate(async el => {
        const sizes = [];
        for (let i = 0; i < 4; i++) {
          await new Promise(resolve => requestAnimationFrame(resolve));
          sizes.push(el.getBoundingClientRect().height);
        }
        return sizes;
      });
      expect(new Set(heights).size).toBe(1);
      for (const control of [undo, more]) await control.tap({trial: true, position: {x: 22, y: 3}});
      for (const control of await toolbar.locator('button, input').all()) {
        await control.scrollIntoViewIfNeeded();
        const box = (await control.boundingBox())!;
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        await expect(control).toBeInViewport({ratio: 1});
      }
      if (editing) expect(await page.evaluate(() => getSelection()?.toString())).toBe('Alpha Beta');
    }
    await more.tap({position: {x: 22, y: 3}});
    await expect(page.getByRole('menu', {name: '复制操作'})).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  }
});

test('选中卡片后，极矮触屏能滚动长导出错误并点按署名与卡片操作', async ({ page, workspace: _workspace }) => {
  await place(page, '核对卡片');
  await page.setViewportSize({ width: 320, height: 320 });
  const message = '下载可读摘要失败，请检查项目文件后再试。'.repeat(20);
  await page.route('**/api/mapping/projects/*/export.md?*', route =>
    route.fulfill({ status: 503, json: { message } }));
  const menu = await openExportMenu(page);
  await menu.getByRole('menuitem', { name: '下载可读摘要（Markdown）', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const panel = page.locator('.save-state');
  await expect(panel.getByRole('alert')).toHaveText(message);
  for (const [width, height] of [[320, 320], [550, 240], [640, 240]] as const) {
    await page.setViewportSize({ width, height });
    await panel.hover({ timeout: 2500 });
    await page.mouse.wheel(0, 160);
    await expect.poll(() => panel.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
    await page.mouse.wheel(0, -1000);
    await expect.poll(() => panel.evaluate(node => node.scrollTop)).toBe(0);
    const link = page.getByRole('link', { name: 'React Flow attribution' });
    await link.tap({ trial: true, position: { x: 45, y: 5 }, timeout: 2500 });
    const card = page.getByRole('toolbar', { name: '卡片操作' });
    for (const button of [card.locator('button').first(), card.locator('button').last()]) {
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport({ ratio: 1, timeout: 2500 });
      const box = (await button.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
  }
});

test('窄窗导入图片等待保存时，英文状态文字完整可见', async ({ page, workspace: _workspace }) => {
  await switchToEnglish(page);
  await page.locator('.canvas-tool-dock .canvas-tool-button').first().press('q');
  await expect(page.locator('.canvas-tool-lock')).toBeVisible();
  const gate = Promise.withResolvers<void>();
  await page.route('**/api/mapping/execute', async route => {
    if (route.request().postDataJSON().type === 'asset.save') await gate.promise;
    await route.continue();
  });
  try {
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.canvas-tool-dock').getByRole('button', { name: 'Image', exact: true }).tap();
    await (await chooser).setFiles({ name: 'delay.svg', mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"></svg>') });
    const status = page.locator('.save-state > [role="status"]');
    await expect(status).toHaveText('Processing image · Not saved');
    for (const height of [220, 280, 281, 432, 433, 540, 541, 568]) {
      await page.setViewportSize({ width: 320, height });
      await expect(status).toBeVisible();
      await expect.poll(() => status.evaluate(node => {
        const container = node.parentElement!;
        const box = container.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(node);
        const lines = [...range.getClientRects()];
        return lines.length > 0 && container.scrollHeight <= container.clientHeight &&
          lines.every(line => line.top >= box.top && line.bottom <= box.bottom && line.left >= box.left && line.right <= box.right);
      }), { timeout: 1500 }).toBe(true);
      const create = page.locator('.workspace-empty button');
      await expect(create).toBeInViewport({ ratio: 1 });
      await expect.poll(() => create.evaluate(node => {
        const box = node.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(node);
        const lines = [...range.getClientRects()];
        if (Math.min(box.width, box.height) < 44 || !lines.length ||
            lines.some(line => line.top < box.top || line.bottom > box.bottom || line.left < box.left || line.right > box.right)) return false;
        for (let x = -21.5; x < 22; x++) {
          for (let y = -21.5; y < 22; y++) {
            if (!node.contains(document.elementFromPoint(box.x + box.width / 2 + x, box.y + box.height / 2 + y))) return false;
          }
        }
        return true;
      })).toBe(true);
      if (height === 220 || height === 433 || height === 540 || height === 541) {
        await create.tap();
        await page.locator('.canvas-tool-dock .canvas-tool-button').first().press('Shift');
        const placement = page.getByText('Click the canvas to place a card', { exact: true });
        await expect(placement).toBeInViewport({ ratio: 1 });
        await expect.poll(() => placement.evaluate(node => {
          const text = document.createRange();
          text.selectNodeContents(node);
          const lines = [...text.getClientRects()];
          const bars = document.querySelectorAll('.canvas-quick-tools, .canvas-tool-dock, .canvas-tool-feedback, .canvas-tool-hint');
          return lines.length > 0 && lines.every(line => [...bars].every(bar => {
            const box = bar.getBoundingClientRect();
            return line.right <= box.left || line.left >= box.right || line.bottom <= box.top || line.top >= box.bottom;
          }));
        })).toBe(true);
        await page.getByRole('button', { name: 'Cancel image import' }).tap({ trial: true });
        await page.keyboard.press('Escape');
        await expect(create).toBeVisible();
      }
    }
    await page.getByRole('button', { name: 'Cancel image import' }).tap();
  } finally {
    gate.resolve();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('320×220 重试保存时创作栏仍能滚入最后一枚按钮', async ({ page, workspace }) => {
  let attempts = 0;
  await page.route('**/api/mapping/execute', async route => {
    if (route.request().postDataJSON().type !== 'thought.create' || ++attempts > 1) return route.continue();
    return route.fulfill({ status: 503, json: { code: 'UNAVAILABLE', message: '暂时不能保存' } });
  });
  const dock = page.locator('.canvas-tool-dock');
  await dock.getByRole('button', { name: '卡片', exact: true }).tap();
  await page.locator('.react-flow__pane').tap({ position: { x: 170, y: 170 } });
  const retry = page.getByRole('button', { name: '重试保存', exact: true });
  await expect(retry).toBeVisible();
  await page.setViewportSize({ width: 320, height: 220 });
  const last = dock.getByRole('button', { name: '添加视频链接' });
  await last.scrollIntoViewIfNeeded();
  await retry.scrollIntoViewIfNeeded();
  for (const button of [last, retry]) {
    await expect(button).toBeInViewport({ ratio: 1 });
    const box = (await button.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    expect(await button.evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(x + width/2, y + height/2));
    })).toBe(true);
  }
  await retry.tap();
  await expect.poll(async () => (await workspace.state()).cards.length).toBe(1);
  expect(attempts).toBe(2);
});

async function switchToEnglish(page: Page) {
  await page.locator('.workspace-brand').tap();
  const nav = page.locator('#project-navigation');
  await nav.getByRole('button', { name: '语言', exact: true }).tap();
  await nav.getByRole('button', { name: 'English' }).tap();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.keyboard.press('Escape');
  if (await nav.isVisible()) await page.keyboard.press('Escape');
}

async function checkSelectionTools(page: Page, width: number, height: number, hasCard: boolean) {
  const card = page.locator('.card-actions.card-floating');
  const chat = page.locator('.chat-context-tools');
  await page.setViewportSize({ width, height });
  await expect(card.locator('button:visible')).toHaveCount(hasCard ? 6 : 0);
  await expect(chat.locator('button:visible')).toHaveCount(2);
  const quick = page.locator('.canvas-quick-tools');
  await expect(quick.locator('button:visible')).toHaveCount(5);
  const dock = page.locator('.canvas-tool-dock .canvas-tool-button:visible');
  await expect(dock).toHaveCount(11);
  const misses = await card.or(chat).or(quick).locator('button:visible').or(dock).evaluateAll(async buttons => {
    const failures = [];
    await document.fonts.ready;
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const bars = document.querySelectorAll('.card-actions.card-floating, .chat-context-tools, .canvas-quick-tools, .canvas-tool-dock, .canvas-zoom-tools, .save-state, .react-flow__attribution, .connector-style-panel');
    for (const bar of bars) {
      if (!bar.matches('.card-actions, .chat-context-tools')) continue;
      const a = bar.getBoundingClientRect();
      for (const other of bars) {
        const b = other.getBoundingClientRect();
        if (bar !== other && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
          failures.push([bar.className, other.className]);
        }
      }
    }
    for (const button of buttons) {
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      await new Promise(done => requestAnimationFrame(done));
      const { x, y, width, height, right, bottom } = button.getBoundingClientRect();
      const hit = [1, width / 2, width - 1].every(dx => [1, height / 2, height - 1].every(dy =>
        button.contains(document.elementFromPoint(x + dx, y + dy))));
      const bar = button.closest('.card-actions, .chat-context-tools, .canvas-quick-tools, .canvas-tool-dock')!.getBoundingClientRect();
      const visible = x >= bar.x && right <= bar.right && y >= bar.y && bottom <= bar.bottom;
      const range = document.createRange();
      range.selectNodeContents(button);
      const clipped = [...range.getClientRects()].some(r => r.x < x || r.right > right || r.y < y || r.bottom > bottom);
      if (width < 44 || height < 44 || !hit || !visible || clipped) {
        failures.push({ name: button.ariaLabel ?? button.textContent, width, height, hit, visible, clipped });
      }
    }
    return failures;
  });
  expect.soft(misses, width + '×' + height).toEqual([]);
}

for (const language of ['zh-CN', 'en']) {
  test(`三栏矮窗选卡后，锁定放置说明与卡片操作分开显示（${language}）`, async ({ page, workspace: _workspace }) => {
    await place(page, '卡片', 100, 65);
    await page.keyboard.press('q');
    const en = language === 'en';
    if (en) await switchToEnglish(page);
    const card = page.locator('.card-actions.card-floating');
    await page.setViewportSize({ width: 960, height: 768 });
    await card.getByRole('button', { name: en ? 'Writing board' : '写字板', exact: true }).tap();
    await page.getByRole('button', { name: en ? 'Side by side' : '与画布并排', exact: true }).tap();
    await page.getByRole('button', { name: en ? 'Codex chat' : 'Codex 对话', exact: true }).tap();
    await page.setViewportSize({ width: 960, height: 374 });
    await page.locator('.canvas-tool-dock').getByRole('button', { name: en ? 'Card' : '卡片', exact: true }).tap();
    await expect(page.locator('.canvas-tool-lock')).toBeVisible();
    await expect(card).toBeVisible();
    const feedback = page.locator('.canvas-tool-feedback');
    await expect(feedback).toBeVisible();
    await expect.poll(() => feedback.evaluate(node => {
      const a = node.getBoundingClientRect();
      const b = document.querySelector('.card-actions.card-floating')!.getBoundingClientRect();
      return a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
    }), { timeout: 1500 }).toBe(true);
    await page.setViewportSize({ width: 960, height: 400 });
    // 按钮中心命中时，外侧轮廓仍可能被横滚容器完全裁掉。
    for (const bar of [card, page.locator('.chat-context-tools')]) {
      await bar.locator('button').first().press('Tab');
      const focused = bar.locator('button:focus-visible');
      await expect(focused).toBeInViewport({ ratio: 1 });
      expect(await focused.evaluate(button => {
        const style = getComputedStyle(button);
        const width = parseFloat(style.outlineWidth);
        return width > 0 && width + parseFloat(style.outlineOffset) <= 0;
      })).toBe(true);
    }
    await card.locator('button').nth(1).press('Tab');
    const hint = card.getByRole('tooltip');
    await expect(hint).toBeInViewport({ ratio: 1 });
    const box = (await hint.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual((await feedback.boundingBox())!.y);
  });

  test(`粗指针选中卡片后，卡片操作和选区对话逐项滚入后完整可点（${language}）`, async ({ page, workspace: _workspace }) => {
    await place(page, '卡片', 100, 65);
    if (language === 'en') await switchToEnglish(page);
    const card = page.locator('.card-actions.card-floating');
    const chat = page.locator('.chat-context-tools');
    for (const [width, height] of [
      [320, 220], [320, 360], [320, 361], [320, 374], [320, 400], [320, 401], [320, 432],
      [320, 433], [320, 520], [320, 521], [320, 540], [320, 541], [320, 568], [320, 640], [320, 641], [850, 400], [1440, 900],
      [960, 768], [960, 541], [960, 540], [960, 400], [960, 375], [960, 374], [960, 360],
    ] as const) {
      if (width === 960 && height === 768) {
        await card.getByRole('button', { name: language === 'en' ? 'Writing board' : '写字板' }).tap();
        await page.getByRole('button', { name: language === 'en' ? 'Side by side' : '与画布并排', exact: true }).tap();
        await page.getByRole('button', { name: language === 'en' ? 'Codex chat' : 'Codex 对话', exact: true }).tap();
      }
      await checkSelectionTools(page, width, height, true);
      if ((width === 320 && [220, 360, 432, 433, 568, 640, 641].includes(height)) || width === 850 || width === 960) {
        await page.locator('.canvas-zoom-tools button').first().press('q');
        const lock = page.locator('.canvas-quick-tools .canvas-tool-lock');
        await expect(lock).toBeVisible();
        await checkSelectionTools(page, width, height, true);
        // 用户不应先横滚到末尾才能确认工具锁定状态。
        for (const end of [false, true]) {
          await page.locator('.canvas-quick-tools').evaluate((bar, end) => { bar.scrollLeft = end ? bar.scrollWidth : 0; }, end);
          await expect.soft(lock).toBeInViewport({ ratio: 1, timeout: 1000 });
          const visible = await lock.evaluate(async icon => {
            await new Promise(done => requestAnimationFrame(done));
            const { x, y, width, height } = icon.getBoundingClientRect();
            return width === 16 && height === 16 && [1, 8, 15].every(dx => [1, 8, 15].every(dy =>
              icon.contains(document.elementFromPoint(x + dx, y + dy))));
          });
          expect.soft(visible, width + '×' + height + (end ? ' 末端' : ' 起点')).toBe(true);
        }
        const zoom = page.locator('.canvas-zoom-tools button');
        if (height === 433 || (width === 960 && height === 360)) {
          for (const [index, button] of (await zoom.all()).entries()) {
            if (index > 0) await page.keyboard.press('Tab');
            await expect(button).toBeFocused();
            const clip = (await button.boundingBox())!;
            const hint = '.canvas-zoom-tools :focus-visible::after';
            const white = await page.screenshot({ clip, style: hint + ' { color: white !important; }' });
            const black = await page.screenshot({ clip, style: hint + ' { color: black !important; }' });
            expect(white.equals(black)).toBe(false);
            await expect(button.locator('svg')).toHaveCSS('height', '16px');
          }
        }
        await zoom.first().press('q');
        await expect(lock).toBeHidden();
      }
      if (height === 361) {
        const more = card.locator('button').last();
        await more.focus();
        await expect(card.getByRole('tooltip')).toBeInViewport({ ratio: 1 });
        await more.tap();
        await expect(page.locator('.card-popup')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(more).toBeFocused();
        await expect(more).toBeInViewport({ ratio: 1 });
        await chat.locator('button').first().focus();
        await page.keyboard.press('Tab');
        await expect(chat.locator('button').last()).toBeFocused();
      }
      if (height === 521) {
        await card.locator('button').first().tap();
        await expect(page.locator('.thought-card textarea').first()).toBeFocused();
        await page.keyboard.press('Escape');
      }
    }
  });

  test(`粗指针选中已有连线时，选区对话避开样式面板（${language}）`, async ({ page, workspace }) => {
    await workspace.execute(page, {
      commandId: crypto.randomUUID(), projectId: (await workspace.state()).project.id, type: 'connector.create', expected: null,
      payload: { id: 'touch-line', start: { kind: 'free', point: { x: 240, y: 380 } }, end: { kind: 'free', point: { x: 640, y: 380 } } },
    });
    await page.reload();
    await page.getByRole('button', { name: '普通连线', exact: true }).tap();
    if (language === 'en') await switchToEnglish(page);
    for (const [width, height] of [[320, 220], [320, 400], [640, 400], [641, 400], [851, 340], [851, 400]] as const) {
      await expect(page.locator('.connector-style-panel')).toBeVisible();
      await checkSelectionTools(page, width, height, false);
    }
  });
}

for (const [width, height, offset] of [
  [320, 433, 65], [320, 433, 120], [320, 521, 120], [320, 541, 65],
  [320, 541, 120], [320, 568, 120], [960, 400, 65], [960, 400, 120],
] as const) {
  test(`粗指针 ${width}×${height} 在 y=${offset} 双击标题时浮栏不抢第二击`, async ({ page, workspace: _workspace }) => {
    await place(page, '卡片', 100, offset);
    if (width === 960) {
      await page.getByRole('button', { name: '写字板', exact: true }).click();
      await page.getByRole('button', { name: '与画布并排', exact: true }).click();
      await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    }
    await page.setViewportSize({ width, height });
    const card = page.locator('.card-actions.card-floating');
    const title = page.locator('.title-button');
    const editor = page.getByLabel('卡片标题', { exact: true });
    if (width === 960) await page.locator('.react-flow__pane').click({ position: { x: 18, y: 6 } });
    else {
      await expect(page.locator('.workspace')).toHaveAttribute('data-compact-topbar', 'true');
      await clickBlankCanvas(page);
    }
    await expect(card).toHaveCount(0);
    const pose = (await _workspace.state()).cards[0]!.item.pose;
    await panBelowTopbar(page);
    expect((await _workspace.state()).cards[0]!.item.pose).toEqual(pose);
    const center = await title.evaluate(button => {
      const range = document.createRange();
      range.selectNodeContents(button);
      const rect = range.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
    await expect(title).toBeVisible();
    expect(await title.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), center)).toBe(true);
    await page.mouse.dblclick(center.x, center.y);
    await expect(editor).toBeFocused();
    await editor.press('Escape');
    await expect(editor).toHaveCount(0);
    await expect(title).toHaveText('卡片');
  });
}

test('固定导航在极矮分栏中避开选卡快捷栏和卡旁操作', async ({ page, workspace: _workspace }) => {
  await place(page, '保留选区', 30, 90);
  await page.route('**/api/agent-chat/status*', route => route.fulfill({ json: { loggedIn: false, modelAvailable: false } }));
  await page.getByRole('button', { name: 'Codex 对话', exact: true }).tap();
  await page.locator('.chat-divider').press('End');
  await page.locator('.canvas-tool-dock').getByRole('button', { name: '选择', exact: true }).press('q');
  await expect(page.locator('.canvas-tool-lock')).toBeVisible();
  await page.locator('.workspace-brand').tap();
  const nav = page.locator('#project-navigation');
  await nav.getByRole('button', { name: '保持展开' }).tap();
  await page.setViewportSize({ width: 800, height: 220 });
  await expect(page.locator('.canvas')).toHaveCSS('width', '400px');
  const quick = page.locator('.canvas-quick-tools');
  await quick.getByRole('button', { name: '重做', exact: true }).press('Tab');
  await expect(quick.getByRole('button', { name: '删除', exact: true })).toBeFocused();
  await expect.poll(() => nav.evaluate(panel => {
    const bottom = panel.getBoundingClientRect().bottom;
    return [...document.querySelectorAll('.canvas-quick-tools, .card-actions, .chat-context-tools, .canvas-tool-hint')]
      .every(element => !element.getBoundingClientRect().width || element.getBoundingClientRect().top >= bottom);
  }), { timeout: 1500 }).toBe(true);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const more = quick.getByRole('button', { name: '更多操作' });
  await expect(more).toBeFocused();
  const preferences = nav.getByRole('button', { name: '偏好设置', exact: true });
  const box = (await preferences.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height - 2);
  await expect(page.locator('.workspace-settings')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.workspace-settings')).toBeHidden();
  await more.tap();
  await expect(page.getByRole('menu', { name: '复制操作' })).toBeVisible();
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
});

test('窄触屏 Tab 和 Shift+Tab 逐项露全快捷栏和创作栏的按钮', async ({ page, workspace: _workspace }) => {
  await page.setViewportSize({ width: 320, height: 320 });
  const quick = page.locator('.canvas-quick-tools');
  const dock = page.locator('.canvas-tool-dock');
  const undo = quick.getByRole('button', { name: '撤销', exact: true });
  await expect(undo).toBeVisible();
  for (let i = 0; i < 50 && !await undo.evaluate(node => node === document.activeElement); i++)
    await page.keyboard.press('Tab');
  await expect(undo).toBeFocused();
  const buttons = quick.or(dock).locator('button.canvas-tool-button:not(:disabled)');
  const count = await buttons.count();
  expect(count).toBeGreaterThan(11);
  for (const step of [1, -1]) {
    for (let i = step === 1 ? 0 : count - 2; i >= 0 && i < count; i += step) {
      if (step < 0 || i > 0) await page.keyboard.press(step === 1 ? 'Tab' : 'Shift+Tab');
      const button = buttons.nth(i);
      await expect(button).toBeFocused();
      await expect.soft(button).toBeInViewport({ ratio: 1, timeout: 500 });
    }
  }
});

test('触屏横滚创作栏时，屏外视频按钮保留焦点，提示随按钮隐藏和恢复', async ({ page, workspace: _workspace }) => {
  const dock = page.locator('.canvas-tool-dock');
  const video = dock.getByRole('button', { name: '添加视频链接' });
  const hint = video.getByRole('tooltip');
  await place(page, '卡片', 100, 65);
  for (const [width, height] of [[320, 433], [320, 320], [960, 400]] as const) {
    if (width === 960) {
      await page.setViewportSize({ width: 1360, height: 900 });
      await page.getByRole('button', { name: '写字板', exact: true }).click();
      await page.getByRole('button', { name: '与画布并排', exact: true }).click();
      await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    }
    await page.setViewportSize({ width, height });
    await dock.evaluate(bar => { bar.scrollLeft = bar.scrollWidth; });
    await video.tap();
    const dialog = page.getByRole('dialog', { name: '添加视频链接' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(video).toBeFocused();
    await expect(hint).toBeInViewport({ ratio: 1 });
    const tip = (await hint.boundingBox())!;
    const quick = (await page.locator('.canvas-quick-tools').boundingBox())!;
    expect(tip.y + tip.height).toBeLessThanOrEqual(quick.y);
    await dock.evaluate(bar => { bar.scrollLeft = 0; });
    await expect(video).not.toBeInViewport();
    await expect(hint).toBeHidden({ timeout: 2500 });
    await expect(video).toBeFocused();
    await dock.evaluate(bar => { bar.scrollLeft = bar.scrollWidth; });
    await expect(hint).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Shift+Tab');
    await expect(dock.getByRole('button', { name: '图片', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(video).toBeFocused();
    await expect(hint).toBeInViewport({ ratio: 1 });
  }
});

test.describe('细指针下选卡和图片反馈共存', () => {
  test.use({ hasTouch: false });
  test('选卡时吸附提示避开卡旁操作，焦点和悬停不改变操作栏位置', async ({ page, workspace: _workspace }) => {
    await place(page, '保留选区', 280, 90);
    await page.setViewportSize({ width: 960, height: 320 });
    const bar = page.locator('.card-actions.card-floating');
    const snap = page.locator('.canvas-tool-dock [data-snap-tool]');
    const hint = snap.locator('.canvas-tool-hint');
    await page.mouse.move(2, 2);
    await expect(bar).toBeVisible();
    const initial = await bar.boundingBox();
    for (const input of ['hover', 'Tab']) {
      if (input === 'hover') await snap.hover();
      else {
        await page.mouse.move(2, 2);
        await page.locator('.canvas-tool-dock').getByRole('button', { name: '移动', exact: true }).press('Tab');
        await expect(snap).toBeFocused();
      }
      await expect(hint).toBeVisible();
      await expect.poll(() => hint.evaluate(node => {
        const a = node.getBoundingClientRect(), b = document.querySelector('.card-actions.card-floating')!.getBoundingClientRect();
        return a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      }), { timeout: 2000 }).toBe(true);
      expect(await bar.boundingBox()).toEqual(initial);
    }
  });

  test('键盘聚焦吸附时悬停卡旁图标只显示图标名称，移开后恢复吸附提示', async ({ page, workspace: _workspace }) => {
    await place(page, '保留选区', 30, 90);
    await page.setViewportSize({ width: 320, height: 401 });
    const dock = page.locator('.canvas-tool-dock');
    const snap = dock.locator('[data-snap-tool]');
    const bar = page.locator('.card-actions.card-floating');
    await page.mouse.move(2, 2);
    await dock.getByRole('button', { name: '移动', exact: true }).press('Tab');
    await expect(snap).toBeFocused();
    await expect(snap.getByRole('tooltip')).toBeVisible();
    const initial = await bar.boundingBox();
    await bar.getByRole('button', { name: '更多', exact: true }).hover();
    await expect(page.getByRole('tooltip')).toHaveText(['更多'], { timeout: 2000 });
    await expect(snap).toBeFocused();
    expect(await bar.boundingBox()).toEqual(initial);
    await page.mouse.move(2, 2);
    await expect(snap.getByRole('tooltip')).toBeVisible();
    await expect(snap).toBeFocused();
  });

  test('窄窗吸附提示换行后文字仍在背景内，避开顶栏和选区操作', async ({ page, workspace: _workspace }) => {
    await place(page, '保留选区', 30, 90);
    const snap = page.locator('.canvas-tool-dock [data-snap-tool]');
    for (const height of [401, 440, 410]) {
      await page.setViewportSize({ width: 320, height });
      await snap.hover();
      const hint = snap.locator('.canvas-tool-hint');
      await expect(hint).toBeVisible();
      await expect.poll(() => hint.evaluate(node => {
        const box = node.getBoundingClientRect(), text = document.createRange();
        text.selectNodeContents(node);
        return [...text.getClientRects()].every(r => r.left >= box.left && r.right <= box.right &&
          r.top >= box.top && r.bottom <= box.bottom) &&
          [...document.querySelectorAll('.topbar, .card-actions, .chat-context-tools')].every(element => {
            const r = element.getBoundingClientRect();
            return box.right <= r.left || r.right <= box.left || box.bottom <= r.top || r.bottom <= box.top;
          });
      }), { timeout: 2000 }).toBe(true);
    }
  });

  test('宽画布上方有空间时，放置说明和图片反馈不把操作栏推离卡片', async ({ page, workspace: _workspace }) => {
    await place(page, '保留选区', 280, 150);
    const bar = page.locator('.card-actions.card-floating');
    await expect(bar).toBeVisible();
    const expectNearby = async () => {
      const box = (await bar.boundingBox())!;
      expect(box.x).toBeLessThan(420);
      expect(box.x + box.width).toBeGreaterThan(420);
      expect(150 - box.y - box.height).toBeGreaterThanOrEqual(0);
      expect(150 - box.y - box.height).toBeLessThanOrEqual(20);
    };
    const dock = page.locator('.canvas-tool-dock');
    await dock.getByRole('button', { name: '卡片', exact: true }).click();
    await expectNearby();
    await dock.getByRole('button', { name: '选择', exact: true }).click();
    const { retry } = await failImageAndSelectCard(page);
    await expectNearby();
    await retry.click({ timeout: 2000 });
  });

  async function failImageAndSelectCard(page: Page) {
    const dock = page.locator('.canvas-tool-dock');
    await dock.getByRole('button', { name: '选择', exact: true }).press('q');
    let saves = 0;
    await page.route('**/api/mapping/execute', route => {
      if (route.request().postDataJSON().type === 'asset.save' && ++saves === 1)
        return route.fulfill({ status: 503, json: { code: 'SAVE_FAILED', message: '原件暂时未保存' } });
      return route.continue();
    });
    const chooser = page.waitForEvent('filechooser');
    await dock.getByRole('button', { name: '图片', exact: true }).click();
    await (await chooser).setFiles({ name: 'retry.svg', mimeType: 'image/svg+xml',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"></svg>') });
    const retry = page.getByRole('button', { name: '重试图片保存' });
    await expect(retry).toBeVisible();
    await dock.getByRole('button', { name: '卡片', exact: true }).click();
    return { retry, saveCount: () => saves };
  }

  test('宽画布下方的选卡不会挡住图片重试', async ({ page, workspace: _workspace }) => {
    await place(page, '保留选区', 280, 590);
    await page.setViewportSize({ width: 960, height: 720 });
    const { retry, saveCount } = await failImageAndSelectCard(page);
    await page.locator('.card-actions.card-floating button').nth(1).press('Tab');
    await expect(page.locator('.card-tooltip')).toBeVisible();
    await retry.click({ timeout: 2000 });
    await expect.poll(saveCount).toBe(2);
  });

  test('侧栏压窄画布后，选区对话、卡旁提示和图片重试仍能分别操作', async ({ page, workspace: _workspace }) => {
    await page.route('**/api/agent-chat/status*', route => route.fulfill({ json: { loggedIn: false, modelAvailable: false } }));
    await place(page, '保留选区', 30, 115);
    await page.getByRole('button', { name: 'Codex 对话', exact: true }).click();
    const { retry, saveCount } = await failImageAndSelectCard(page);
    await page.mouse.move(2, 2);
    for (const width of [800, 920]) {
      await page.setViewportSize({ width, height: 400 });
      const divider = page.locator('.chat-divider');
      await expect(divider).toHaveAttribute('aria-valuemax', String(width - 400));
      await divider.press('End');
      await expect(page.locator('.canvas')).toHaveCSS('width', '400px');
      await page.locator('.card-actions.card-floating button').nth(1).press('Tab');
      const tip = page.locator('.card-tooltip');
      await expect(tip).toBeVisible();
      await expect.poll(() => tip.evaluate(node => {
        const a = node.getBoundingClientRect(), b = document.querySelector('.canvas-tool-feedback')!.getBoundingClientRect();
        return a.right <= b.left || a.bottom <= b.top;
      })).toBe(true);
      const chat = page.locator('.chat-context-tools button');
      await chat.last().press('Shift+Tab');
      await expect(chat.first()).toBeFocused();
      await chat.first().click({ trial: true, timeout: 2000 });
    }
    await retry.click({ timeout: 2000 });
    await expect.poll(saveCount).toBe(2);
  });
});

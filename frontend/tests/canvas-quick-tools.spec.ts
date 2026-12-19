import { expect, test } from './writing-board-fixture';
import { connectorCardPair, connectorWorldPoint } from './connector-ui-fixture';

test('快捷栏在空栈和空选区禁用相应操作，窄窗换行后菜单仍可用键盘操作', async ({ page, workspace }) => {
  const tools = page.getByRole('group', { name: '快捷操作' });
  const dock = page.getByRole('group', { name: '创作工具' });
  const zoom = page.getByLabel('画布视图', { exact: true });
  const creation = dock.locator('.canvas-tool-button');
  await expect(creation).toHaveCount(11);
  for (const [index, name] of ['选择', '移动', '对齐吸附', '分区', '卡片', '连线', '文字', '形状', '画笔', '图片', '添加视频链接'].entries()) {
    await expect(creation.nth(index)).toHaveAccessibleName(name);
  }
  const actions = tools.locator('button, [role=separator]');
  await expect(actions).toHaveCount(6);
  for (const [index, name] of ['撤销', '重做', '', '删除', '创建副本', '更多操作'].entries()) {
    if (!name) await expect(actions.nth(index)).toHaveRole('separator');
    else {
      await expect(actions.nth(index)).toHaveAccessibleName(name);
      if (index < 5) await expect(actions.nth(index)).toBeDisabled();
    }
  }
  const more = tools.getByRole('button', { name: '更多操作' });
  const menu = page.getByRole('menu', { name: '复制操作' });
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    await expect.poll(async () => {
      const [quick, create, view] = await Promise.all([tools.boundingBox(), dock.boundingBox(), zoom.boundingBox()]);
      if (!quick || !create || !view) return false;
      return Math.abs(quick.x - create.x) < 1 && quick.y + quick.height < create.y &&
        Math.abs(create.x + create.width / 2 - width / 2) < 1 && view.x < 36 &&
        (view.x + view.width <= create.x || view.y >= create.y + create.height) &&
        (width > 390 || create.height > 70);
    }).toBe(true);
    if (width === 1440) {
      const bar = (await dock.boundingBox())!;
      const quick = (await tools.boundingBox())!;
      expect(720 - bar.y - bar.height).toBe(18);
      expect(bar.y - quick.y - quick.height).toBe(6);
      expect(await creation.evaluateAll(buttons => buttons.map(button => {
        const { width, height } = button.getBoundingClientRect();
        return [width, height];
      })))
        .toEqual(Array(11).fill([36, 36]));
      for (const [group, positions] of [[dock, [2, 4, 9]], [tools, [2]]] as const) {
        const buttons = await group.locator('.canvas-tool-button').all();
        const rules = group.locator('.canvas-tool-divider');
        await expect(rules).toHaveCount(positions.length);
        for (const [index, position] of positions.entries()) {
          const rule = (await rules.nth(index).boundingBox())!;
          const before = (await buttons[position - 1]!.boundingBox())!;
          const after = (await buttons[position]!.boundingBox())!;
          expect([rule.width, rule.height]).toEqual([1, 17]);
          expect(rule.x).toBeGreaterThan(before.x + before.width);
          expect(rule.x + rule.width).toBeLessThan(after.x);
        }
      }
    }
    const pen = dock.getByRole('button', { name: '画笔', exact: true });
    await pen.click();
    const brush = dock.getByRole('menu', { name: '画笔类型' });
    await expect(brush.getByRole('menuitem')).toHaveText(['普通笔', '荧光笔']);
    await expect(brush).toBeInViewport({ ratio: 1 });
    const brushBox = (await brush.boundingBox())!;
    expect(brushBox.y + brushBox.height).toBeLessThanOrEqual((await tools.boundingBox())!.y);
    await more.click();
    await expect(brush).toBeHidden();
    await expect(menu).toBeInViewport({ ratio: 1 });
    const popup = (await menu.boundingBox())!;
    expect(popup.y + popup.height).toBeLessThanOrEqual((await tools.boundingBox())!.y);
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await more.press('Enter');
  await expect(menu.getByRole('menuitem', { name: '粘贴' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  await expect(dock.getByRole('button', { name: '复制', exact: true })).toHaveCount(0);
  await more.click();
  await expect(menu).toHaveCount(1);
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await more.click();
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  expect((await workspace.state()).cards).toHaveLength(0);
});

for (const width of [1360, 320]) test(`${width}px 非原始缩放下只复制选中的普通线，副本偏移 24 画布单位，删除和历史不影响原件`, async ({ page, workspace }) => {
  const pair = await connectorCardPair(page, workspace);
  const projectId = (await workspace.state()).project.id;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.create', expected: null,
    payload: { id: 'quick-line', path: 'straight', start: pair.expected.start, end: pair.expected.end } });
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  const before = await workspace.state();
  const start = await connectorWorldPoint(page, pair.start), end = await connectorWorldPoint(page, pair.end);
  const tools = page.getByRole('group', { name: '快捷操作' });
  const button = (name: string) => tools.getByRole('button', { name, exact: true });
  await page.getByRole('button', { name: '缩小', exact: true }).click();
  await expect.poll(() => page.locator('.react-flow__viewport').evaluate(node => new DOMMatrix(getComputedStyle(node).transform).a)).toBeLessThan(1);
  const line = page.getByRole('button', { name: '普通连线', exact: true });
  await line.click();
  if (width === 320) {
    await page.setViewportSize({ width, height: 720 });
    const dock = page.getByRole('group', { name: '创作工具' });
    await expect.poll(async () => (await dock.boundingBox())!.height).toBeGreaterThan(70);
  }
  await button('创建副本').click();
  await expect(line).toHaveCount(2);
  const tip = button('创建副本').getByRole('tooltip');
  await expect(tip).toBeInViewport({ ratio: 1 });
  const hint = (await tip.boundingBox())!;
  const panel = (await page.locator('.canvas > .connector-style-panel').boundingBox())!;
  expect(hint.x + hint.width <= panel.x || hint.y >= panel.y + panel.height).toBe(true);
  const copied = await workspace.state();
  const copy = copied.connectors!.find(value => value.id !== 'quick-line')!;
  expect(copy).toMatchObject({
    start: { kind: 'free', point: { x: start.x + 24, y: start.y + 24 } },
    end: { kind: 'free', point: { x: end.x + 24, y: end.y + 24 } },
  });
  expect(copied.cards).toEqual(before.cards);
  expect(copied.connectors).toContainEqual(before.connectors![0]);
  await expect(line.and(page.locator('[aria-pressed=true]'))).toHaveAttribute('data-connector-id', copy.id);
  await button('删除').click();
  await expect(line).toHaveCount(1);
  await expect(button('删除')).toBeDisabled();
  expect((await workspace.state()).connectors).toEqual(before.connectors);
  await button('撤销').click();
  await expect(line).toHaveCount(2);
  await expect(page.locator('svg[data-connector-id="' + copy.id + '"]')).toBeVisible();
  await button('重做').click();
  await expect(line).toHaveCount(1);
  await expect(button('重做')).toBeDisabled();
  const after = await workspace.state();
  expect(after.connectors).toEqual(before.connectors);
  expect(after.cards).toEqual(before.cards);
});

test('画笔菜单跟随两种笔的最近颜色与实际工具，不改变设置', async ({ page, workspace }) => {
  const endpoint = workspace.origin + '/api/workspace/appearance';
  const data = {
    recentPen: { color: '#123456', width: 2, opacity: 1 },
    recentHighlighter: { color: '#abcdef', width: 10, opacity: 0.4 },
  };
  expect((await page.request.put(endpoint, { headers: { Origin: workspace.origin }, data })).ok()).toBe(true);
  await page.reload();
  await page.setViewportSize({ width: 320, height: 568 });
  const trigger = page.getByRole('button', { name: '画笔', exact: true });
  const menu = page.getByRole('menu', { name: '画笔类型' });
  await trigger.click();
  await expect(menu.locator('[aria-current=true]')).toHaveCount(0);
  for (const [index, color] of ['rgb(18, 52, 86)', 'rgb(171, 205, 239)'].entries()) {
    const item = menu.getByRole('menuitem').nth(index);
    await expect(item.locator('svg')).toHaveCSS('width', '16px');
    await expect(item.locator('.pen-swatch')).toHaveCSS('background-color', color);
    await item.click();
    await expect(menu).toBeHidden();
    await expect(trigger).toHaveAttribute('aria-pressed', 'true');
    await trigger.click();
    await expect(menu.locator('[aria-current=true]')).toHaveText([index ? '荧光笔' : '普通笔']);
    await expect(page.locator('.canvas-tool-feedback')).toBeHidden();
  }
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('拖动绘制荧光笔迹')).toBeVisible();
  expect(await (await page.request.get(endpoint)).json()).toMatchObject(data);
});

test('窄屏连续撤销重做后选线和新建连线时收起历史提示，系统连线名跟随语言', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.create', expected: null,
    payload: { id: 'history-line', start: { kind: 'free', point: { x: 70, y: 180 } }, end: { kind: 'free', point: { x: 220, y: 180 } } } });
  await page.reload();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const notice = page.locator('.history-notice');
  for (const english of [false, true]) {
    if (english) {
      await button('项目导航').click();
      await button('语言').press('Enter');
      await button('English').click();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize(english ? { width: 390, height: 844 } : { width: 320, height: 568 });
    await button(english ? 'Undo' : '撤销').click();
    await expect(notice).toHaveText(english ? 'Undone: Connector' : '已撤销：连线');
    await button(english ? 'Redo' : '重做').click();
    await expect(notice).toHaveText(english ? 'Redone: Connector' : '已重做：连线');
    await expect(notice).toBeInViewport({ ratio: 1 });
    expect(await notice.evaluate(node => {
      const box = node.getBoundingClientRect();
      return [...document.querySelectorAll('.topbar, .connector-style-panel, .canvas-quick-tools, .canvas-tool-hint, .save-state')]
        .filter(control => {
          const rect = control.getBoundingClientRect();
          return rect.width && rect.height && rect.left < box.right && rect.right > box.left && rect.top < box.bottom && rect.bottom > box.top;
        }).map(control => control.className);
    })).toEqual([]);
    const line = button(english ? 'Connector line' : '普通连线');
    await line.click();
    await expect(line).toHaveAttribute('aria-pressed', 'true');
    await expect(notice).toBeHidden({ timeout: 500 });
    if (english) {
      await button('Duplicate').click();
      await expect(line).toHaveCount(2);
      await button('Undo').click();
      await expect(notice).toHaveText('Undone: Connector');
      await button('Redo').click();
      await expect(notice).toHaveText('Redone: Connector');
    }
    await page.keyboard.press('Escape');
  }
  await button('Undo').click();
  await expect(notice).toHaveText('Undone: Connector');
  await button('Connector').click();
  await expect(notice).toBeHidden({ timeout: 500 });
});

test('窄窗绘制和放置期间，快捷栏提示、操作反馈和历史结果互不遮挡', async ({ page, workspace }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const feedback = page.locator('.canvas-tool-feedback');
  const notice = page.locator('.history-notice');
  const hint = page.getByRole('tooltip');
  await button('画笔').click();
  await page.getByRole('menuitem', { name: '荧光笔', exact: true }).click();
  await expect(feedback).toContainText('拖动绘制荧光笔迹');
  await page.mouse.move(30, 200);
  await page.mouse.down();
  await page.mouse.move(135, 225, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await workspace.state()).strokes?.length).toBe(1);
  for (const action of ['撤销', '重做']) {
    await button(action).click();
    await expect(notice).toHaveText('已' + action + '：荧光笔');
    await expect(hint).toContainText(action);
    await expect(feedback).toBeVisible();
    const [tip, message, result] = await Promise.all([hint.boundingBox(), feedback.boundingBox(), notice.boundingBox()]);
    expect(tip!.y + tip!.height).toBeLessThanOrEqual(message!.y);
    for (const box of [tip!, message!]) {
      expect(box.x >= result!.x + result!.width || box.x + box.width <= result!.x ||
        box.y >= result!.y + result!.height || box.y + box.height <= result!.y).toBe(true);
    }
  }
  await page.mouse.move(20, 180);
  await page.locator('#project-canvas').press('ControlOrMeta+z');
  await expect(notice).toHaveText('已撤销：荧光笔');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(notice).toHaveText('已重做：荧光笔');
  // 先让历史结果独立完成定位，再移入提示。
  await notice.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  for (const [name, focus] of [['撤销', false], ['重做', false], ['撤销', true]] as const) {
    if (focus) {
      await page.mouse.move(20, 180);
      await button('重做').focus();
      await page.keyboard.press('Shift+Tab');
      await expect(button(name)).toBeFocused();
      await page.keyboard.press('ControlOrMeta+z');
      await expect(notice).toHaveText('已撤销：荧光笔');
    } else {
      await button(name).hover();
    }
    await expect(hint).toContainText(name);
    await expect.poll(async () => {
      const [tip, result] = await Promise.all([hint.boundingBox(), notice.boundingBox()]);
      return tip && result && (result.y + result.height <= tip.y || result.x + result.width <= tip.x || tip.x + tip.width <= result.x);
    }, { timeout: 1500 }).toBe(true);
  }
  await button('更多操作').click();
  await expect(page.getByRole('menu', { name: '复制操作' })).toBeVisible();
  await expect(feedback).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(feedback).toBeVisible();
  await expect(button('画笔')).toHaveAttribute('aria-pressed', 'true');
  await button('卡片').click();
  await page.mouse.move(20, 180);
  await button('重做').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(button('撤销')).toBeFocused();
  await expect(hint).toContainText('撤销');
  await expect(feedback).toContainText('点击画布放置卡片');
  const tip = (await hint.boundingBox())!;
  expect(tip.y + tip.height).toBeLessThanOrEqual((await feedback.boundingBox())!.y);
});

import { test, expect, place } from './writing-board-fixture';

test('写字板逐项预览、关闭和确认，Aa 同步且重开保留代码原文及其他偏好', async ({ page, workspace }) => {
  await place(page, '恢复范围');
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  const d = page.locator('.workspace-settings');
  const reset = b('恢复本页默认值');
  const preview = page.getByRole('dialog', { name: '恢复本页默认值 · 写字板' });
  const read = async () => (await page.request.get(workspace.origin + '/api/workspace/appearance')).json();
  const pose = () => page.locator('.react-flow__viewport').evaluate(el => getComputedStyle(el).transform);
  const before = await pose();
  await b('编辑正文').click();
  await page.locator('#card-body').click();
  await b('插入块').click();
  await page.getByRole('menuitem', { name: '代码块', exact: true }).click();
  await page.keyboard.insertText('    return 12');
  await expect.poll(async () => (await workspace.state()).cards[0]!.body.blocks[0]!.text).toBe('    return 12');
  const widthKey = 'forkwise:writing-board-width:' + (await workspace.state()).project.id;
  await page.evaluate(key => localStorage.setItem(key, '544'), widthKey);
  const original = (await workspace.state()).cards[0]!.body;
  await b('Aa').click();
  await b('写字板设置').click();
  await expect(reset).toBeDisabled({ timeout: 2500 });
  await d.getByRole('button', { name: '外观', exact: true }).click();
  await d.getByRole('switch', { name: '工具提示' }).click();
  await d.getByRole('button', { name: '写字板', exact: true }).click();
  for (const [name, value] of Object.entries({ 正文字体: 'georgia', 正文字号: '20', 行高: '36', 展开宽度: 'full', 代码字号: '18', 'Tab 缩进': '4' }))
    await d.getByRole('combobox', { name, exact: true }).selectOption(value);
  await d.getByRole('switch', { name: '显示行号' }).click();
  await reset.click();
  await expect(preview).toContainText('Georgia');
  await expect(preview).toContainText(/20 px.*16 px/);
  await expect(preview).toContainText(/36 px.*28 px/);
  await expect(preview).toContainText(/18 px.*14 px/);
  await expect(preview).not.toContainText('工具提示');
  await page.keyboard.press('Escape');
  await expect(preview).not.toBeVisible();
  await expect(d.getByLabel('正文字号')).toHaveValue('20');
  await reset.click();
  await preview.getByRole('button', { name: '确认恢复' }).click();
  await expect(reset).toBeDisabled();
  await expect.poll(read).toMatchObject({ bodyFont: 'system', bodySize: 16, bodyLineHeight: 28, boardWidth: 'standard',
    codeNumbers: false, codeSize: 14, codeTab: 2, tooltips: false });
  await d.getByRole('button', { name: '关闭', exact: true }).click();
  await b('Aa').click();
  await expect(page.getByLabel('正文字体')).toHaveValue('system');
  await b('Aa').click();
  await b('返回画布').click();
  expect(await pose()).toBe(before);
  await page.reload();
  await b('编辑正文').click();
  await expect(page.locator('#card-body pre')).toHaveCSS('font-size', '14px');
  expect(await page.evaluate(key => localStorage.getItem(key), widthKey)).toBe('544');
  expect((await workspace.state()).cards[0]!.body).toEqual(original);
});

test('外观和画布分别确认，关闭与取消零写入，语言恢复浏览器匹配，快捷偏好同步', async ({ page, workspace }) => {
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  const d = page.locator('.workspace-settings');
  const endpoint = workspace.origin + '/api/workspace/appearance';
  const read = async () => (await page.request.get(endpoint)).json();
  const writes: object[] = [];
  page.on('request', request => {
    if (request.url() === endpoint && request.method() === 'PUT') writes.push(request.postDataJSON());
  });
  await b('项目导航').click();
  await b('设置').click();
  await expect(b('恢复本页默认值')).toHaveCount(0);
  await b('快捷键').click();
  await expect(b('恢复本页默认值')).toHaveCount(0);
  await b('画布与操作').click();
  await expect(b('恢复本页默认值')).toBeDisabled();
  for (const toggle of await d.getByRole('switch').all()) await toggle.click();
  await b('触控板').click();
  await b('外观').click();
  await b('雾蓝灰').click();
  await b('深色').click();
  await d.getByRole('switch', { name: '工具提示' }).click();
  await b('English').click();
  await expect.poll(read).toMatchObject({ language: 'en', theme: 'mist', mode: 'dark', tooltips: false, toolLock: true, inputDevice: 'trackpad' });
  const count = writes.length;
  const preview = page.getByRole('dialog', { name: 'Reset page to defaults · Appearance' });
  for (const name of ['Cancel', 'Close']) {
    await b('Reset page to defaults').click();
    await expect(preview).toContainText('Follow browser (简体中文)');
    await expect(preview.locator('tbody tr')).toHaveCount(4);
    await preview.getByRole('button', { name, exact: true }).click();
    await expect(b('Reset page to defaults')).toBeFocused();
  }
  expect(writes).toHaveLength(count);
  await b('Reset page to defaults').click();
  await b('Confirm reset').click();
  await expect(b('恢复本页默认值')).toBeDisabled();
  await expect(d.getByRole('article')).toBeFocused();
  await expect.poll(read).toMatchObject({ theme: 'apricot', mode: 'light', tooltips: true, toolLock: true });
  expect(await read()).not.toHaveProperty('language');
  await b('画布与操作').click();
  await b('恢复本页默认值').click();
  await expect(d.locator('tbody tr')).toHaveCount(7);
  await b('确认恢复').click();
  await expect.poll(read).toMatchObject({ toolLock: false, edgeAutoScroll: true, fullCardSelection: true,
    pasteAtCursor: true, canvasDots: true, alignmentSnap: true, inputDevice: 'auto' });
  await page.reload();
  await b('项目导航').click();
  await b('偏好设置').click();
  await expect(d.getByRole('switch', { name: '工具锁定' })).not.toBeChecked();
  await expect(d.getByRole('button', { name: '自动', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const tab = await page.context().newPage();
  await tab.addInitScript(() => Object.defineProperty(navigator, 'languages', { value: ['en'] }));
  await workspace.open(tab, 'Saved locally');
  await expect(tab.locator('html')).toHaveAttribute('lang', 'en');
  await tab.close();
});

test('新建样式整页只同步改变属性，保留最近透明度和路径，单工具恢复使用整套用户默认', async ({ page, workspace }) => {
  const endpoint = workspace.origin + '/api/workspace/appearance';
  const read = async () => (await page.request.get(endpoint)).json();
  const connector = { path: 'straight', style: { color: '#ff0000', width: 4, opacity: 1, startMarker: 'none', endMarker: 'open-arrow', dash: 'solid' } };
  const recent = { path: 'curve', style: { ...connector.style, width: 8, opacity: 0.5, dash: 'dashed' } };
  const user = { color: '#aabbcc', width: 8, opacity: 1 };
  const seed = { defaultConnector: connector, recentConnector: recent, defaultPen: user, recentPen: { ...user, opacity: 0 },
    defaultShape: { fill: '#ffffff', stroke: '#cbd5e1', opacity: 1, strokeWidth: 1 },
    recentShape: { fill: '#ABCDEF', stroke: '#ff0000', opacity: 0, strokeWidth: 8 },
    defaultHighlighter: { color: '#f4e9b9', width: 4, opacity: 0.4 } };
  expect((await page.request.put(endpoint, { headers: { Origin: workspace.origin }, data: seed })).ok()).toBe(true);
  await page.reload();
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await b('项目导航').click();
  await b('设置').click();
  await b('新建样式').click();
  await b('普通笔').click();
  await page.locator('.workspace-settings').getByRole('button', { name: '恢复默认样式' }).click();
  await expect.poll(read).toMatchObject({ recentPen: user, recentConnector: recent });
  await b('恢复本页默认值').click();
  const preview = page.getByRole('dialog', { name: '恢复本页默认值 · 新建样式' });
  await expect(preview).toContainText('连线 / 形状 / 普通笔 / 荧光笔');
  await expect(preview).toContainText('无填充');
  await expect(preview).not.toContainText('不透明度');
  await b('确认恢复').click();
  await expect.poll(read).toMatchObject({
    recentConnector: { path: 'curve', style: { color: '#626e81', width: 8, opacity: 0.5, dash: 'dashed' } },
    recentShape: { stroke: '#ff0000', opacity: 0, strokeWidth: 8 },
    defaultPen: { color: '#403b36', width: 2 }, recentHighlighter: { width: 10 },
  });
  expect((await read()).recentShape).not.toHaveProperty('fill');
  await page.reload();
  await b('项目导航').click();
  await b('设置').click();
  await b('新建样式').click();
  await expect(b('恢复本页默认值')).toBeDisabled();
});

test('同语言手选也可清除，写失败重试仍跟随浏览器，拒绝后回滚', async ({ page, workspace }) => {
  const url = workspace.origin + '/api/workspace/appearance';
  const read = async () => (await page.request.get(url)).json();
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await b('项目导航').click();
  await b('设置').click();
  await b('外观').click();
  await expect(b('恢复本页默认值')).toBeDisabled();
  await page.locator('.workspace-settings').getByRole('button', { name: '简体中文' }).click();
  await expect.poll(read).toHaveProperty('language', 'zh-CN');
  await page.route(url, route => route.fulfill({ status: 503 }), { times: 1 });
  await b('恢复本页默认值').click();
  await expect(page.getByText('跟随浏览器 (简体中文)')).toBeVisible();
  await b('确认恢复').click();
  await expect(b('重试保存外观')).toBeVisible();
  expect(await read()).toHaveProperty('language', 'zh-CN');
  await b('重试保存外观').click();
  await expect.poll(read).not.toHaveProperty('language');
  await b('雾蓝灰').click();
  await expect.poll(read).toHaveProperty('theme', 'mist');
  await page.route(url, route => route.fulfill({ status: 403 }), { times: 1 });
  await b('恢复本页默认值').click();
  await b('确认恢复').click();
  await expect(page.locator('.workspace-settings').getByText('无权更改外观，当前更改未保存。')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'mist');
  await expect(b('恢复本页默认值')).toHaveCount(0);
});

test('颜色大小写等价时保留最近色，透明度小数差异预览和同步一致', async ({ page, workspace }) => {
  const endpoint = workspace.origin + '/api/workspace/appearance';
  const style = { color: '#626E81', width: 8, opacity: 0.99999, startMarker: 'none', endMarker: 'open-arrow', dash: 'solid' };
  const seed = { defaultConnector: { path: 'straight', style },
    recentConnector: { path: 'curve', style: { ...style, opacity: 0.5, color: '#ff0000' } } };
  expect((await page.request.put(endpoint, { headers: { Origin: workspace.origin }, data: seed })).ok()).toBe(true);
  await page.reload();
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await b('项目导航').click();
  await b('设置').click();
  await b('新建样式').click();
  await b('恢复本页默认值').click();
  const preview = page.locator('.page-reset dialog');
  await expect(preview).toContainText('99.999%', { timeout: 2000 });
  await expect(preview).not.toContainText('线条颜色');
  await b('确认恢复').click();
  const read = async () => (await page.request.get(endpoint)).json();
  await expect.poll(read).toMatchObject({ recentConnector: { path: 'curve', style: { width: 4, color: '#ff0000' } } });
  expect((await read()).recentConnector.style.opacity ?? 1).toBe(1);
});

test('确认框打开时前一笔偏好写入迟到拒绝，回到设置关闭按钮', async ({ page, workspace }) => {
  const b = (name: string) => page.getByRole('button', { name, exact: true });
  await b('项目导航').click();
  await b('设置').click();
  await b('外观').click();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(workspace.origin + '/api/workspace/appearance', async route => {
    await gate;
    await route.fulfill({ status: 403 });
  });
  try {
    await b('雾蓝灰').click();
    await b('恢复本页默认值').click();
    await expect(page.locator('.page-reset dialog')).toBeVisible();
  } finally { release(); }
  await expect(page.locator('.page-reset')).toHaveCount(0);
  await expect(page.locator('.workspace-settings header > button')).toBeFocused({ timeout: 2000 });
});

for (const hasTouch of [false, true]) test.describe(hasTouch ? '触控重置' : '鼠标重置', () => {
  test.use({ hasTouch });
  test('英文窄窗关闭按钮与外观表头不拆词，长透明度值不撑宽确认框', async ({ page, workspace }) => {
    const style = { color: '#626E81', width: 8, opacity: 0.1234567890123456, startMarker: 'none', endMarker: 'open-arrow', dash: 'solid' };
    const data = { language: 'en', theme: 'mist', defaultConnector: { path: 'straight', style } };
    expect((await page.request.put(workspace.origin + '/api/workspace/appearance', { headers: { Origin: workspace.origin }, data })).ok()).toBe(true);
    await page.setViewportSize({ width: 320, height: 568 });
    await page.reload();
    await page.locator('.workspace-brand').click();
    await page.locator('#project-navigation').getByRole('button', { name: 'Settings', exact: true }).click();
    const trigger = page.locator('.page-reset > button');
    const preview = page.locator('.page-reset dialog');
    for (const label of ['Appearance', 'Creation styles']) {
      await page.locator('.workspace-settings nav select').selectOption({ label });
      await trigger.click();
      const close = preview.getByRole('button', { name: 'Close' });
      await expect(close).toBeFocused();
      await expect(preview.locator('thead th').first()).toHaveText(label);
      if (label === 'Creation styles') await expect(preview).toContainText('12.34567890123456%');
      for (const width of [320, 390, 430]) {
        await page.setViewportSize({ width, height: 568 });
        await expect(preview).toBeInViewport({ ratio: 1 });
        expect(await preview.evaluate(dialog => [dialog, dialog.querySelector('.reset-changes')!]
          .every(node => node.scrollWidth <= node.clientWidth))).toBe(true);
        const words = label === 'Appearance' ? [close, preview.locator('thead th').first()] : [close];
        for (const word of words) expect(await word.evaluate(node => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return range.getClientRects().length;
        })).toBe(1);
      }
      await page.keyboard.press('Shift+Tab');
      await expect(preview.getByRole('button', { name: 'Confirm reset' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
    }
  });
});

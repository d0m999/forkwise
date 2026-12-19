import { preserveClipboard } from './clipboard-fixture';
import { test, expect, place } from './writing-board-fixture';

test('代码显示与 Tab 偏好独立于阅读字号，换行、复制与重开保留混合缩进', async ({ page, workspace }, info) => {
  await place(page, '代码偏好');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('编辑正文').click();
  const ed = page.locator('.paragraph-editor');
  await ed.click();
  await button('插入块').click();
  await page.getByRole('menuitem', { name: '代码块', exact: true }).click();
  const pre = ed.locator('pre');
  const original = '  <script>window.bad=true</script>' + 'abc'.repeat(48) + '\n\n    end';
  await pre.evaluate((el, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  }, original);
  await expect.poll(async () => (await workspace.state()).cards[0]!.body.blocks[0]!.text).toBe(original);
  await expect(pre).toHaveCSS('font-size', '14px');
  await button('Aa').click();
  await expect(page.getByLabel('代码字号')).toHaveCount(0);
  await button('写字板设置').click();
  const d = page.getByRole('dialog', { name: '设置', exact: true });
  await expect(d.getByLabel('Tab 缩进')).toHaveValue('2', { timeout: 2000 });
  await d.getByLabel('正文字号').selectOption('20');
  await expect(pre).toHaveCSS('font-size', '14px');
  await d.getByLabel('显示行号').click();
  await d.getByLabel('代码字号').selectOption('18');
  await d.getByLabel('Tab 缩进').selectOption('4');
  await d.getByRole('button', { name: '关闭' }).click();
  await expect(pre).toHaveCSS('font-size', '18px');
  await expect(ed).toHaveCSS('font-size', '20px');
  const numbers = page.locator('.code-numbers span');
  await expect(numbers).toHaveText(['1','2','3']);
  const x = (await numbers.first().boundingBox())!.x;
  expect(await pre.evaluate(el => { el.scrollLeft = 70; return el.scrollLeft; })).toBeGreaterThan(0);
  expect((await numbers.first().boundingBox())!.x).toBe(x);
  await pre.click();
  await button('自动换行').click();
  await expect(pre).toHaveCSS('white-space', 'pre-wrap');
  await expect.poll(async () => (await numbers.last().boundingBox())!.y - (await numbers.first().boundingBox())!.y).toBeGreaterThan(60);
  const guard = await preserveClipboard(page, info, original, false);
  try {
    await button('复制代码').click();
    await guard.wrote(original);
  } finally {
    await guard.restore();
  }
  await pre.evaluate(el => {
    const selection = getSelection()!;
    selection.selectAllChildren(el);
  });
  expect(await page.evaluate(() => getSelection()!.toString())).toBe(original);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  await expect.poll(async () => (await workspace.state()).cards[0]!.body.blocks[0]!.text).toBe(original + '    ');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('next');
  const after = original + '    \n    next';
  await expect.poll(async () => (await workspace.state()).cards[0]!.body.blocks[0]!.text).toBe(after);
  await expect(page.locator('.board-status')).toHaveText('正文已保存');
  await workspace.restart();
  await workspace.open(page);
  await button('代码偏好').click();
  await button('编辑正文').click();
  await expect(pre).toHaveCSS('font-size', '18px');
  await expect(numbers).toHaveText(['1','2','3','4']);
  await expect(pre.locator('script')).toHaveCount(0);
  expect((await workspace.state()).cards[0]!.body.blocks[0]!.text).toBe(after);
  await button('Aa').click();
  await button('写字板设置').click();
  await expect(d.getByLabel('Tab 缩进')).toHaveValue('4');
  await d.getByLabel('Tab 缩进').selectOption('2');
  await d.getByRole('button', { name: '关闭' }).click();
  await pre.click();
  await pre.evaluate(el => getSelection()!.collapse(el, 0));
  await page.keyboard.press('Tab');
  await expect.poll(async () => (await workspace.state()).cards[0]!.body.blocks[0]!.text).toBe('  ' + after);
  await ed.press('Meta+z');
  await expect.poll(async () => (await workspace.state()).cards[0]!.body.blocks[0]!.text).toBe(after);
});

test('搜索字号区分阅读排版与代码块，定位不改值', async ({ page, workspace }) => {
  await place(page, '字号');
  await page.getByRole('button', { name: '编辑正文', exact: true }).click();
  await page.getByRole('button', { name: 'Aa', exact: true }).click();
  await page.getByRole('button', { name: '写字板设置' }).click();
  const d = page.locator('.workspace-settings');
  await d.getByRole('button', { name: '外观' }).click();
  await d.getByRole('searchbox', { name: '搜索设置' }).fill('字号');
  await expect(d.getByRole('button', { name: /正文字号.*阅读排版/ })).toBeVisible();
  await d.getByRole('button', { name: /代码字号.*代码块/ }).click();
  await expect(d.getByLabel('代码字号')).toBeFocused();
  await expect(d.getByLabel('代码字号')).toHaveValue('14');
  await expect(d.getByLabel('正文字号')).toHaveValue('16');
});

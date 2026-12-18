import { expect, place, test } from './writing-board-fixture';

test.use({ hasTouch: true });

test('触屏从 Logo 进入双语七页，跨断点保留焦点，四页逐一预览取消、确认并重开', async ({ page, workspace }, testInfo) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const dialog = page.locator('.workspace-settings');
  const nav = dialog.locator('nav');
  const article = dialog.getByRole('article');
  const wide = { width: 1360, height: 900 };
  const narrow = { width: 360, height: 640 };
  const reset = button('恢复本页默认值');
  const open = async () => {
    await button('项目导航').tap();
    await button('设置').tap();
    await expect(dialog.locator('header > button')).toBeFocused();
  };
  await place(page, '双语阅读', 520, 270);
  await open();
  for (const labels of [
    ['AI 与隐私说明', '快捷键', '备份与恢复', '外观', '写字板', '画布与操作', '新建样式'],
    ['AI and privacy', 'Keyboard shortcuts', 'Backup and restore', 'Appearance', 'Writing board', 'Canvas and controls', 'Creation styles'],
  ]) {
    await expect(nav.getByRole('button')).toHaveText(labels);
    for (const [i, label] of labels.entries()) {
      const current = nav.getByRole('button', { name: label, exact: true });
      await current.tap();
      await current.focus();
      for (const viewport of [wide, narrow]) {
        await page.setViewportSize(viewport);
        const dropdown = nav.getByRole('combobox');
        if (viewport === narrow) {
          await expect(dropdown).toBeFocused();
          await expect(dropdown.locator('option:checked')).toHaveText(label);
          await dropdown.selectOption({ label: labels[(i + 1) % labels.length]! });
          await dropdown.selectOption({ label });
        }
        await expect(article).toHaveAccessibleName(label);
        await expect(article.locator('#settings-page')).toBeInViewport();
        await expect(article).not.toHaveText(label);
        await expect(article.getByRole('button', { name: /恢复本页默认值|Reset page to defaults/ })).toHaveCount(i < 3 ? 0 : 1);
        if (i === 1) await expect(article.locator('button,select,input:not([type=search])')).toHaveCount(0);
        const layout = await article.evaluate(node => {
          const style = getComputedStyle(node);
          const controls = [...node.querySelectorAll('button,select,input')].map(el => el.getBoundingClientRect()).filter(r => r.width);
          return { padding: parseFloat(style.paddingLeft), line: parseFloat(style.lineHeight), overflow: node.scrollWidth - node.clientWidth,
            overlap: controls.some((a, j) => controls.slice(j + 1).some(b =>
              Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top))) };
        });
        expect(layout.padding).toBeGreaterThan(0);
        expect(layout.line).toBeGreaterThan(14);
        expect(layout.overflow).toBe(0);
        expect(layout.overlap).toBe(false);
        if (process.env.FORKWISE_BACKUP_CAPTURE === '1') {
          console.log(label, viewport.width, layout);
          await page.screenshot({ path: testInfo.outputPath(label + '-' + viewport.width + '.png') });
        }
      }
      await page.setViewportSize(wide);
      await expect(current).toBeFocused();
    }
    const search = nav.getByRole('searchbox');
    for (const term of ['费用概览', '自定义键位', '界面密度', 'Usage and costs', 'Custom keybindings', 'Interface density']) {
      await search.fill(term);
      await expect(nav.getByRole('button')).toHaveCount(0);
    }
    await search.clear();
    await nav.getByRole('button', { name: labels[3]!, exact: true }).tap();
    if (labels[3] === '外观') {
      await dialog.getByRole('switch', { name: '工具提示' }).tap();
      await article.getByRole('button', { name: 'English' }).tap();
      await dialog.locator('header > button').tap();
      await button('Project navigation').tap();
      await button('Edit body').tap();
      await expect(button('Card list')).toBeVisible();
      await expect(button('Card list')).not.toHaveAttribute('title');
      await button('Project navigation').tap();
      await button('Settings').tap();
    } else await article.getByRole('button', { name: '简体中文' }).tap();
  }
  const read = async () => (await page.request.get(workspace.origin + '/api/workspace/appearance')).json();
  for (const [label, field, changed, initial] of [
    ['外观', '工具提示', 'false', 'true'],
    ['画布与操作', '工具锁定', 'true', 'false'],
    ['写字板', '正文字号', '20', '16'],
    ['新建样式', '线宽', '8', '4'],
  ] as const) {
    await nav.getByRole('button', { name: label, exact: true }).tap();
    const toggle = field === '工具提示' || field === '工具锁定';
    const control = article.getByRole(toggle ? 'switch' : 'combobox', { name: field, exact: true });
    if (toggle) {
      if (field === '工具锁定') await control.tap();
    } else await control.selectOption(changed);
    await reset.tap();
    const preview = page.getByRole('dialog', { name: '恢复本页默认值 · ' + label });
    await expect(preview).toContainText(field);
    const before = await read();
    await preview.getByRole('button', { name: '取消' }).tap();
    await expect(reset).toBeFocused();
    if (toggle) await expect(control).toHaveAttribute('aria-checked', changed);
    else await expect(control).toHaveValue(changed);
    expect(await read()).toEqual(before);
    await reset.tap();
    await preview.getByRole('button', { name: '确认恢复' }).tap();
    await expect(reset).toBeDisabled();
    await expect(article).toBeFocused();
    await page.reload();
    await open();
    await nav.getByRole('button', { name: label, exact: true }).tap();
    await expect(reset).toBeDisabled();
    if (toggle) await expect(control).toHaveAttribute('aria-checked', initial);
    else await expect(control).toHaveValue(initial);
  }
});

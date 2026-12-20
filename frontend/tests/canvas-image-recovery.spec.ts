import { test, expect } from './writing-board-fixture';

test('原件保存失败显示文件名与原因，明确重试同一资源请求后只创建一次独立图片', async ({ page, workspace }) => {
  const source = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="green"/></svg>';
  let refused = false;
  const requests: any[] = [];
  await page.route('**/api/mapping/execute', async route => {
    const command = route.request().postDataJSON();
    if (command.type !== 'asset.save') return route.continue();
    requests.push(command);
    if (!refused) { refused = true; return route.fulfill({ status: 503, json: { code: 'SAVE_FAILED', message: '原件存储暂时失败' } }); }
    await route.continue();
  });
  const chooser = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '图片', exact: true }).click();
  await (await chooser).setFiles({ name: '需重试.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(source) });
  await expect.poll(() => refused).toBe(true);
  expect((await workspace.state()).images).toEqual([]);
  await expect(page.getByRole('alert').filter({ hasText: '需重试.svg' })).toContainText('原件存储暂时失败');
  expect(await page.getByRole('button', { name: '重试图片保存', exact: true }).count()).toBe(1);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.locator('.canvas-quick-tools [aria-haspopup=menu]').hover();
  const hint = page.getByRole('tooltip');
  await expect(hint).toBeVisible();
  const tip = (await hint.boundingBox())!;
  const feedback = (await page.locator('.canvas-tool-feedback').boundingBox())!;
  expect(tip.y + tip.height).toBeLessThanOrEqual(feedback.y);
  const empty = page.locator('.workspace-empty');
  await expect(empty.getByRole('button')).toBeInViewport({ ratio: 1 });
  expect(await empty.evaluate((node, top) => [...node.children].filter(child =>
    getComputedStyle(child).clipPath === 'none' && child.getBoundingClientRect().bottom > top
  ).map(child => child.tagName), tip.y)).toEqual([]);
  const status = (await page.locator('.save-state').boundingBox())!;
  const dock = (await page.locator('.canvas-tool-dock').boundingBox())!;
  const credit = (await page.locator('.react-flow__attribution').boundingBox())!;
  expect(status.y).toBeGreaterThanOrEqual(dock.y + dock.height);
  expect(status.x).toBeGreaterThanOrEqual(credit.x + credit.width);
  await page.getByRole('button', { name: '取消图片导入' }).click({ trial: true });
  await page.getByRole('button', { name: '重试图片保存', exact: true }).click();
  await expect.poll(async () => (await workspace.state()).images?.length).toBe(1);
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  expect(requests[1]).toEqual(requests[0]);
  const saved = await workspace.state();
  expect(saved.images![0]!.content.assetId).toBe(requests[0].payload.id);
  const history = await (await page.request.get(workspace.origin + '/api/mapping/projects/' + saved.project.id + '/history')).json();
  expect(history.undo.map((action: any) => action.label)).toEqual(['image.create']);
});

test('未知附加字段的图片恢复记录原字节保留，不猜测恢复且不阻塞新的合法图片', async ({ page, workspace }) => {
  const projectId = (await workspace.state()).project.id, key = 'forkwise:canvas-image-input:v1:future-input';
  const raw = JSON.stringify({ schema: 1, input: { name: '未知.svg', placement: { projectId, x: 10, y: 20, maxWidth: 500, maxHeight: 400 },
    asset: { commandId: 'future-asset', projectId, type: 'asset.save', expected: null,
      payload: { id: 'future-original', name: '未知.svg', mime: 'image/svg+xml', base64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"/>').toString('base64') } },
    futureTransform: { preserve: '未识别输入不能规范化丢弃' } } });
  await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key, raw }); await page.reload();
  await expect(page.getByRole('tab', { selected: true })).toBeVisible();
  expect(await page.getByRole('button', { name: '恢复未确认图片', exact: true }).count(), '未知字段不应被当成已知请求供猜测恢复').toBe(0);
  await expect(page.getByRole('alert').filter({ hasText: '部分未确认图片记录无法识别' })).toBeVisible();
  const trigger = page.getByRole('button', { name: '图片', exact: true }); await expect(trigger).toBeEnabled();
  const chooser = page.waitForEvent('filechooser'); await trigger.click();
  await (await chooser).setFiles({ name: '合法新图.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="green"/></svg>') });
  await expect(page.getByRole('img', { name: '合法新图.svg', exact: true })).toBeVisible();
  expect((await workspace.state()).images).toHaveLength(1);
  expect(await page.evaluate(key => localStorage.getItem(key), key)).toBe(raw);
});

test('已落盘图片丢创建ACK后跨服务重启和刷新，明确恢复重放原请求且不重复创建', async ({ page, workspace }) => {
  const source = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="green"/></svg>';
  let lost = false;
  const requests: any[] = [];
  await page.route('**/api/mapping/execute', async route => {
    const command = route.request().postDataJSON();
    if (command.type !== 'image.create') return route.continue();
    requests.push(command);
    if (!lost) { const response = await route.fetch(); expect(response.status()).toBe(200); lost = true; return route.abort('failed'); }
    await route.continue();
  });
  const chooser = page.waitForEvent('filechooser'); await page.getByRole('button', { name: '图片', exact: true }).click();
  await (await chooser).setFiles({ name: '确认丢失.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(source) });
  await expect.poll(() => lost).toBe(true);
  await expect(page.getByRole('alert').filter({ hasText: '确认丢失.svg' })).toBeVisible();
  const committed = await workspace.state();
  expect(committed.images).toHaveLength(1);
  page.on('dialog', dialog => dialog.accept());
  await workspace.restart(); await page.reload();
  await expect(page.getByRole('img', { name: '确认丢失.svg', exact: true })).toBeVisible();
  expect(await page.getByRole('button', { name: '恢复未确认图片', exact: true }).count(), '刷新后仍应保留原图片任务的恢复入口').toBe(1);
  await expect(page.getByRole('status')).not.toHaveText('已保存到本机');
  await page.getByRole('button', { name: '恢复未确认图片', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  expect(requests.at(-1)).toEqual(requests[0]);
  expect((await workspace.state()).images).toEqual(committed.images);
  const history = await (await page.request.get(workspace.origin + '/api/mapping/projects/' + committed.project.id + '/history')).json();
  expect(history.undo.map((action: any) => action.label)).toEqual(['image.create']);
});

for (const [width, height] of [[1280, 800], [320, 568], [320, 220]] as const) test(`${width}×${height}px 新图保存失败时可单独取消，再恢复同项目的旧图`, async ({ page, workspace }) => {
  await page.setViewportSize({ width, height });
  const requests: any[] = [];
  await page.route('**/api/mapping/execute', async route => {
    const command = route.request().postDataJSON();
    if (command.type !== 'asset.save') return route.continue();
    requests.push(command);
    if (requests.length <= 2) return route.fulfill({ status: 503, json: { code: 'SAVE_FAILED', message: '原件存储暂时失败' } });
    await route.continue();
  });
  const recover = page.getByRole('button', { name: '恢复未确认图片', exact: true });
  for (const name of ['旧图.svg', '新图.svg']) {
    await page.locator('.react-flow__pane').evaluate((element, name) => {
      const data = new DataTransfer();
      const source = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="${name === '旧图.svg' ? 'green' : 'red'}"/></svg>`;
      data.items.add(new File([source], name, { type: 'image/svg+xml' }));
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, name);
    await expect(page.getByRole('alert').filter({ hasText: name })).toContainText('原件存储暂时失败');
    if (name === '旧图.svg') {
      await page.reload();
      await expect(recover).toBeVisible();
      await expect(recover).toBeEnabled();
    }
  }
  await expect(recover).toBeDisabled();
  await expect(page.locator('.canvas-tool-feedback')).toHaveJSProperty('scrollTop', 0);
  const cancel = page.getByRole('button', { name: '取消图片导入', exact: true });
  const [current, previous] = await Promise.all([cancel.boundingBox(), recover.boundingBox()]);
  expect(current!.y + current!.height).toBeLessThanOrEqual(previous!.y);
  if (width === 320 && height === 220) {
    await page.locator('.workspace-empty button').click();
    const placement = page.getByText('点击画布放置卡片', { exact: true });
    await expect(placement).toBeInViewport({ ratio: 1 });
    const before = await placement.boundingBox();
    const retry = page.getByRole('button', { name: '重试图片保存', exact: true });
    await retry.scrollIntoViewIfNeeded();
    await expect(retry).toBeInViewport({ ratio: 1 });
    await expect.poll(() => retry.evaluate(node => {
      const panel = node.closest('.canvas-tool-feedback')!;
      const box = node.getBoundingClientRect();
      const edge = document.elementFromPoint(box.right - 8, box.y + box.height / 2);
      return panel.scrollTop > 0 && panel.getBoundingClientRect().right - box.right >= 16 && node.contains(edge);
    })).toBe(true);
    expect(await placement.boundingBox()).toEqual(before);
    await page.keyboard.press('Escape');
    await expect(placement).toBeHidden();
  }
  await cancel.click();
  await expect(cancel).toBeHidden();
  await expect(recover).toBeEnabled();
  const pasteHint = page.locator('.workspace-empty p');
  await expect.poll(() => pasteHint.evaluate(node => getComputedStyle(node).clipPath !== 'none' ||
    node.getBoundingClientRect().bottom <= document.querySelector('.canvas-tool-feedback')!.getBoundingClientRect().top
  )).toBe(true);
  expect((await workspace.state()).images).toEqual([]);
  await recover.click();
  await expect(page.getByRole('img', { name: '旧图.svg', exact: true })).toBeVisible();
  await expect(recover).toBeHidden();
  expect(requests).toHaveLength(3);
  expect(requests[2]).toEqual(requests[0]);
  expect((await workspace.state()).images?.map(image => image.content.assetId)).toEqual([requests[0].payload.id]);
});

import { test, expect } from './writing-board-fixture';
import type { Command } from '../../backend/src/mapping/contracts';
import { connectorSurfaceBox, connectorSvgEnds, seedConnectorCard } from './connector-ui-fixture';

test('单卡取消和保存后仍可操作同一条旧静止线及其标签', async ({ page, workspace }) => {
  const card = await seedConnectorCard(page, workspace, 'drag-card', 130, 150);
  const fixed = await seedConnectorCard(page, workspace, 'fixed-card', 710, 270);
  const projectId = (await workspace.state()).project.id;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.create', expected: null,
    payload: { id: 'follows-card', start: { kind: 'bound', itemId: card.item.id, side: 'right' },
      end: { kind: 'bound', itemId: fixed.item.id, side: 'left' } } });
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.create', expected: null,
    payload: { id: 'old-line', start: { kind: 'free', point: { x: 470, y: 440 } },
      end: { kind: 'free', point: { x: 690, y: 510 } } } });
  const seeded = (await workspace.state()).connectors!.find(value => value.id === 'old-line')!;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.label', expected: seeded.versionId,
    payload: { id: seeded.id, label: { text: '旧标签', position: 0.5, fontSize: 16, color: '#202b3a', bold: false } } });
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');

  const movingNode = page.locator('.react-flow__node[data-id="' + card.item.id + '"]');
  const following = page.locator('svg[data-connector-id="follows-card"] path');
  const line = page.locator('svg[data-connector-id="old-line"]');
  const path = line.locator('path');
  const label = page.getByRole('button', { name: '连线文字', exact: true });
  const toolbar = page.getByRole('toolbar', { name: '卡片操作', exact: true });
  const before = await workspace.state();
  const startBox = await connectorSurfaceBox(page, card.item.id);
  const originalFollow = await connectorSvgEnds(following);
  const originalStatic = await connectorSvgEnds(path);
  const dragCommands: Command[] = [];
  const record = (request: import('@playwright/test').Request) => {
    if (!request.url().endsWith('/api/mapping/execute')) return;
    const command: Command = request.postDataJSON();
    if (command.type === 'pose.move' || command.type === 'pose.batch') dragCommands.push(command);
  };

  async function previewCardDrag() {
    await movingNode.locator('.title-button').click();
    await expect(toolbar).toBeVisible();
    // 静止时为直拉入口留 20px，拖动时回到普通浮栏间距 12px。
    await expect.poll(async () => {
      const box = (await toolbar.boundingBox())!;
      return startBox.y - box.y - box.height;
    }).toBeCloseTo(20, 0);
    await page.keyboard.down('Alt');
    await page.mouse.move(startBox.x + 80, startBox.y + startBox.height - 12);
    await page.mouse.down();
    await page.mouse.move(startBox.x + 180, startBox.y + startBox.height + 48, { steps: 8 });
    await expect.poll(async () => (await connectorSurfaceBox(page, card.item.id)).x).toBeCloseTo(startBox.x + 100, 0);
    const moved = await connectorSurfaceBox(page, card.item.id);
    await expect.poll(async () => (await connectorSvgEnds(following)).start.x).toBeCloseTo(moved.x + moved.width, 0);
    expect(moved.y).toBeCloseTo(startBox.y + 60, 0);
    await expect.poll(async () => {
      const box = (await toolbar.boundingBox())!;
      return moved.y - box.y - box.height;
    }).toBeCloseTo(12, 0);
    const preview = await connectorSvgEnds(following);
    expect(preview.start.y).toBeCloseTo(moved.y + moved.height / 2, 0);
    expect(preview.end).toEqual(originalFollow.end);
    expect(await connectorSvgEnds(path)).toEqual(originalStatic);
    expect(dragCommands).toHaveLength(0);
    expect(await workspace.state()).toEqual(before);
    return moved;
  }

  page.on('request', record);
  try {
    await previewCardDrag();
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await connectorSurfaceBox(page, card.item.id)).x).toBeCloseTo(startBox.x, 0);
    await page.mouse.up();
    await page.keyboard.up('Alt');
    expect(await connectorSvgEnds(following)).toEqual(originalFollow);
    expect(await workspace.state()).toEqual(before);
    expect(dragCommands).toHaveLength(0);

    const moved = await previewCardDrag();
    const saved = page.waitForResponse(response => response.url().endsWith('/api/mapping/execute') &&
      response.request().postDataJSON()?.type === 'pose.move');
    await page.mouse.up();
    await page.keyboard.up('Alt');
    expect((await saved).status()).toBe(200);
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    expect(dragCommands).toHaveLength(1);
    const persisted = (await workspace.state()).cards.find(value => value.id === card.id)!.item.pose;
    expect(persisted).toMatchObject({ x: card.item.pose.x + 100, y: card.item.pose.y + 60 });
    const from = await path.evaluate(element => {
      const path = element as SVGPathElement;
      const point = path.getPointAtLength(path.getTotalLength() / 4);
      const screen = new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM()!);
      return { x: screen.x, y: screen.y };
    });
    await page.mouse.click(from.x, from.y);
    await expect(line).toHaveAttribute('aria-pressed', 'true');
    await line.press('Enter');
    await expect(line).toBeFocused();
    await label.dblclick();
    const editor = page.getByRole('textbox', { name: '连线文字', exact: true });
    await expect(editor).toBeFocused();
    await editor.fill('同一条旧线');
    await editor.press('Control+Enter');
    await expect(label).toHaveText('同一条旧线');

    const pathBefore = await path.getAttribute('d'), labelBefore = (await label.boundingBox())!;
    const lineSaved = page.waitForResponse(response => response.url().endsWith('/api/mapping/execute') &&
      response.request().postDataJSON()?.type === 'connector.move');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + 40, { steps: 7 });
    await page.mouse.up();
    expect((await lineSaved).status()).toBe(200);
    await expect.poll(async () => (await connectorSvgEnds(path)).start.x).toBeCloseTo(originalStatic.start.x + 60, 0);
    expect(await path.getAttribute('d')).toBe(pathBefore);
    const labelAfter = (await label.boundingBox())!;
    expect(labelAfter.x - labelBefore.x).toBeCloseTo(60, 0);
    expect(labelAfter.y - labelBefore.y).toBeCloseTo(40, 0);

    const handle = page.getByRole('button', { name: '连线终点', exact: true });
    const target = await connectorSurfaceBox(page, fixed.item.id);
    const reconnected = page.waitForResponse(response => response.url().endsWith('/api/mapping/execute') &&
      response.request().postDataJSON()?.type === 'connector.reconnect');
    await handle.hover();
    await page.mouse.down();
    await page.mouse.move(target.x + target.width, target.y + target.height / 2, { steps: 7 });
    await page.mouse.up();
    expect((await reconnected).status()).toBe(200);
    const curve = page.getByRole('group', { name: '连线路径', exact: true }).getByRole('button', { name: '曲线', exact: true });
    await expect(curve).toBeEnabled();
    await curve.press('Enter');
    await expect(curve).toHaveAttribute('aria-pressed', 'true');
    await expect(curve).toBeFocused();
    const after = (await workspace.state()).connectors!.find(value => value.id === seeded.id)!;
    expect(after).toMatchObject({ path: 'curve', start: { kind: 'free', point: { x: 530, y: 480 } },
      end: { kind: 'bound', itemId: fixed.item.id, side: 'right' }, label: { text: '同一条旧线' } });
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('已保存到本机');
    expect(await connectorSurfaceBox(page, card.item.id)).toEqual(moved);
    await expect(label).toHaveText('同一条旧线');
    expect((await workspace.state()).connectors!.find(value => value.id === seeded.id)).toEqual(after);
  } finally {
    page.off('request', record);
    await page.keyboard.up('Alt');
    await page.mouse.up();
  }
});

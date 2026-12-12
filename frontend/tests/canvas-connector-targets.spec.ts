import type { Locator } from '@playwright/test';
import { test, expect } from './writing-board-fixture';
import { createFrameCommand } from '../src/canvas-frame-commands';
import { connectorSurfaceBox, connectorSvgEnds, seedConnectorCard } from './connector-ui-fixture';

function countBounds(surface: Locator) {
  return surface.evaluateHandle(element => {
    const count = { value: 0 };
    const bounds = element.getBoundingClientRect.bind(element);
    element.getBoundingClientRect = () => { count.value++; return bounds(); };
    return count;
  });
}

test('拖动卡片和随动文字时两端同步，固定的另一端不重复测量', async ({ page, workspace }) => {
  const card = await seedConnectorCard(page, workspace, 'moving', 100, 120);
  const fixed = await seedConnectorCard(page, workspace, 'fixed', 740, 300);
  const projectId = (await workspace.state()).project.id;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'text.create', expected: null,
    payload: { id: 'note', content: { runs: [{ text: '跟随卡片' }], fontSize: 18, lineHeight: 1.5, align: 'left', widthMode: 'fixed', width: 190 },
      pose: { x: 400, y: 450, width: 190, height: 27 } } });
  const text = (await workspace.state()).texts![0]!;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'attachment.attach',
    expected: { attachment: null, target: { itemId: card.item.id, versionId: card.item.versionId }, containment: null },
    payload: { itemId: text.item.id, targetItemId: card.item.id } });
  for (const [id, target] of [['follows', text], ['fixed', fixed]] as const) {
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.create', expected: null,
      payload: { id, start: { kind: 'bound', itemId: card.item.id, side: 'right' }, end: { kind: 'bound', itemId: target.item.id, side: 'left' } } });
  }
  await page.reload();
  await expect(page.getByRole('status')).toHaveText('已保存到本机');
  const paired = page.locator('svg[data-connector-id="follows"] path');
  const stationary = page.locator('svg[data-connector-id="fixed"] path');
  const fixedEnd = (await connectorSvgEnds(stationary)).end;
  const box = await connectorSurfaceBox(page, card.item.id);
  const note = await connectorSurfaceBox(page, text.item.id, 'article.canvas-text');
  await page.keyboard.down('Alt');
  await page.mouse.move(box.x + 80, box.y + box.height - 12);
  await page.mouse.down();
  try {
    await page.mouse.move(box.x + 100, box.y + box.height, { steps: 3 });
    await expect.poll(async () => (await connectorSvgEnds(paired)).start.x).toBeCloseTo(box.x + box.width + 20, 0);
    const surface = page.locator(`.react-flow__node[data-id="${fixed.item.id}"] article.thought-card`);
    const reads = await countBounds(surface);
    for (const delta of [40, 65, 90]) {
      await page.mouse.move(box.x + 80 + delta, box.y + box.height - 12 + delta);
      await expect.poll(async () => (await connectorSvgEnds(paired)).start.x).toBeCloseTo(box.x + box.width + delta, 0);
      const moved = await connectorSurfaceBox(page, card.item.id);
      const follower = await connectorSurfaceBox(page, text.item.id, 'article.canvas-text');
      expect(follower.x).toBeCloseTo(note.x + delta, 0);
      expect(follower.y).toBeCloseTo(note.y + delta, 0);
      const ends = await connectorSvgEnds(paired);
      expect(ends.start.x).toBeCloseTo(moved.x + moved.width, 0);
      expect(ends.start.y).toBeCloseTo(moved.y + moved.height / 2, 0);
      expect(ends.end.x).toBeCloseTo(follower.x, 0);
      expect(ends.end.y).toBeCloseTo(follower.y + follower.height / 2, 0);
      expect((await connectorSvgEnds(stationary)).end).toEqual(fixedEnd);
    }
    expect(await reads.evaluate(count => count.value)).toBe(0);

    // Without a visibility signal, the next move must measure the whole scene again.
    await surface.evaluate(element => Object.defineProperty(element, 'checkVisibility', { value: undefined }));
    await page.mouse.move(box.x + 195, box.y + box.height + 103);
    await expect.poll(async () => (await connectorSvgEnds(paired)).start.x).toBeCloseTo(box.x + box.width + 115, 0);
    expect(await reads.evaluate(count => count.value)).toBeGreaterThan(0);
    expect((await connectorSvgEnds(stationary)).end).toEqual(fixedEnd);
  } finally {
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.keyboard.up('Alt');
  }
});

test.describe('节点仅提供初始尺寸', () => {
  test.use({ metadataTransport: 'offline' });
  for (const kind of ['形状', '视频']) test(`连续拖动卡片时固定${kind}不重复测量`, async ({ page, workspace }) => {
    const card = await seedConnectorCard(page, workspace);
    const projectId = (await workspace.state()).project.id;
    const pose = { x: 810, y: 280, width: 280, height: 160 };
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, expected: null, ...(kind === '形状'
      ? { type: 'shape.create', payload: { id: 'shape', content: { shapeType: 'rectangle', shortText: '固定形状' }, pose } }
      : { type: 'video.create', payload: { id: 'video', url: 'https://www.bilibili.com/video/BV1xx411c7mD/', pose } }) });
    const state = await workspace.state();
    const target = (kind === '形状' ? state.shapes : state.videos)![0]!;
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.create', expected: null,
      payload: { id: 'pair', start: { kind: 'bound', itemId: card.item.id, side: 'right' },
        end: { kind: 'bound', itemId: target.item.id, side: 'left' } } });
    await page.reload();
    const path = page.locator('svg[data-connector-id="pair"] path');
    const surface = page.locator(kind === '形状' ? '.react-flow__node-canvasShape div[role=img]' : '.canvas-video-placeholder');
    const end = (await connectorSvgEnds(path)).end;
    const box = await connectorSurfaceBox(page, card.item.id);
    await page.keyboard.down('Alt');
    await page.mouse.move(box.x + 80, box.y + box.height - 12);
    await page.mouse.down();
    try {
      await page.mouse.move(box.x + 100, box.y + box.height, { steps: 3 });
      await expect.poll(async () => (await connectorSvgEnds(path)).start.x).toBeCloseTo(box.x + box.width + 20, 0);
      const reads = await countBounds(surface);
      await page.mouse.move(box.x + 180, box.y + box.height + 50, { steps: 5 });
      await expect.poll(async () => (await connectorSvgEnds(path)).start.x).toBeCloseTo(box.x + box.width + 100, 0);
      expect((await connectorSvgEnds(path)).end).toEqual(end);
      expect(await reads.evaluate(count => count.value)).toBe(0);
    } finally {
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await page.keyboard.up('Alt');
    }
  });
});

test('分区编辑冲突后放弃草稿，再拖动同 ID 的新外框时连线贴边', async ({ page, workspace }) => {
  const state = await workspace.state(), projectId = state.project.id;
  await workspace.execute(page, createFrameCommand(state, [], { x: 150, y: 150, width: 300, height: 200 }));
  const frame = (await workspace.state()).frames![0]!;
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'connector.create', expected: null,
    payload: { id: 'frame-tip', start: { kind: 'bound', itemId: frame.id, targetKind: 'frame', side: 'right' },
      end: { kind: 'free', point: { x: 750, y: 450 } } } });
  await page.reload();
  const path = page.locator('svg[data-connector-id="frame-tip"] path');
  await expect(path).toHaveCount(1);
  const original = await connectorSvgEnds(path);
  const outline = page.locator(`[data-frame-id="${frame.id}"]`);
  await page.getByRole('button', { name: frame.name, exact: true }).dblclick();
  const editor = page.getByRole('textbox', { name: '分区名称', exact: true });
  await editor.fill('本地草稿');
  await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'frame.edit', expected: frame.versionId,
    payload: { id: frame.id, name: '外部更新', background: null } });
  await expect(outline).toHaveAccessibleName('分区：外部更新');
  const old = await outline.elementHandle();
  const conflict = page.waitForResponse(response => response.url().endsWith('/api/mapping/execute') &&
    response.request().postDataJSON().type === 'frame.edit');
  await editor.press('Enter');
  expect((await conflict).status()).toBe(409);
  await page.getByRole('button', { name: '放弃本次分区操作', exact: true }).click();
  const name = page.getByRole('button', { name: '外部更新', exact: true });
  await expect(name).toBeFocused();
  expect(await old!.evaluate(element => element.isConnected)).toBe(false);
  const box = (await name.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  try {
    await page.mouse.move(box.x + 120, box.y + 50, { steps: 5 });
    const moved = (await outline.boundingBox())!;
    expect(moved.x + moved.width).toBeCloseTo(original.start.x + 100, 0);
    await expect.poll(async () => (await connectorSvgEnds(path)).start.x).toBeCloseTo(moved.x + moved.width, 0);
    const ends = await connectorSvgEnds(path);
    expect(ends.start.y).toBeCloseTo(moved.y + moved.height / 2, 0);
    expect(ends.end).toEqual(original.end);
  } finally { await page.mouse.up(); }
});

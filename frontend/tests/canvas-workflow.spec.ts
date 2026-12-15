import { expect, test } from './writing-board-fixture';
import { fiveMembers } from './group-selection-fixture';
import { connectorSurfaceBox, connectorWorldPoint } from './connector-ui-fixture';
import { canvasClipboardGuard, expectedContainerClipboard } from './container-copy-clipboard-fixture';
import { readCanvasCopySample } from './clipboard-fixture';

test.use({ headless: true, viewport: { width: 1680, height: 1340 } });

for (const sidebar of [true, false]) {
  test(`Codex ${sidebar ? '展开' : '收起'}时连续创作、专注拖动与框选复制后撤销重开`, async ({ page, workspace, headless }, info) => {
    expect(headless).toBe(true);
    expect(process.env.FORKWISE_SYSTEM_CLIPBOARD).not.toBe('1');
    expect(process.env.FORKWISE_CANVAS_CLIPBOARD_GUARD).toBeFalsy();
    await page.route('**/api/agent-chat/status*', route => route.fulfill({ json: { loggedIn: false, modelAvailable: false } }));
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const canvas = page.locator('#project-canvas');
    const side = page.getByRole('complementary', { name: 'Codex 对话', exact: true });
    const saved = page.locator('.save-state').getByRole('status', { includeHidden: true });
    // 服务端提交后，等工作台读回同一版本再开始下一次手势。
    const renderedState = async () => {
      const state = await workspace.state();
      await expect(page.locator('.workspace')).toHaveAttribute('data-revision', String(state.project.revision));
      await expect(saved).toHaveText('已保存到本机');
      return state;
    };
    const { before } = await fiveMembers(page, workspace);
    const projectId = before.project.id;
    const title = '工厂扩产对折旧与单位成本的长期影响，需要结合投产进度、良率和产能利用率逐季核对';
    await workspace.execute(page, { projectId, commandId: crypto.randomUUID(), type: 'frame.create',
      expected: { frame: null, groups: {}, containment: {}, poses: {} },
      payload: { id: 'forecast', itemIds: [], parentId: null, pose: { x: 920, y: 350, width: 200, height: 160 } } });
    await workspace.execute(page, { projectId, commandId: crypto.randomUUID(), type: 'connector.create', expected: null,
      payload: { id: 'baseline', path: 'straight', start: { kind: 'free', point: { x: 150, y: 630 } },
        end: { kind: 'free', point: { x: 640, y: 660 } } } });
    await workspace.execute(page, { projectId, commandId: crypto.randomUUID(), type: 'thought.create', expected: null,
      payload: { id: 'cost', title, text: '待核对', x: 170, y: 910 } });
    const layout = page.waitForResponse(r => r.url().endsWith('/api/mapping/execute') && r.request().postDataJSON()?.type === 'card.layout');
    await page.reload();
    expect((await layout).ok()).toBe(true);
    await expect(saved).toHaveText('已保存到本机');
    if (sidebar) await button('Codex 对话').click();
    await expect(side).toBeVisible({ visible: sidebar });
    const initial = await renderedState();
    const card = initial.cards.find(c => c.id === 'cost')!;
    const box = () => connectorSurfaceBox(page, card.item.id);
    const currentCard = async () => (await workspace.state()).cards.find(c => c.id === card.id)!;

    await button('普通连线').click();
    await button('曲线').press('Enter');
    await expect.poll(async () => (await workspace.state()).connectors![0]).toMatchObject({ id: 'baseline', path: 'curve' });
    await expect(button('曲线')).toBeFocused();
    await page.mouse.click(800, 640);
    const creation = page.getByRole('group', { name: '新建连线样式' });
    await expect(creation).toBeVisible();
    if (sidebar) await button('展开常用样式').click();
    const width = creation.getByRole('combobox', { name: '线宽' });
    const defaultWidth = await width.inputValue();
    await width.selectOption('8');
    await expect(width).toHaveValue('8');
    await button('恢复默认样式').click();
    await expect(width).toHaveValue(defaultWidth);

    await canvas.press('q');
    await expect.poll(async () => (await (await page.request.get(workspace.origin + '/api/workspace/appearance')).json()).toolLock).toBe(true);
    await button('连线').click();
    await expect(button('直线')).toHaveAttribute('aria-pressed', 'true');
    const preview = page.getByRole('img', { name: '连线预览', exact: true });
    for (const [index, y] of [720, 805].entries()) {
      await expect(button('连线')).toBeEnabled();
      await page.mouse.move(165, y);
      await page.mouse.down();
      await page.mouse.move(630, y + 30, { steps: 8 });
      await expect(preview).toBeVisible();
      await page.mouse.up();
      await expect(preview).toBeHidden();
      await expect(button('普通连线')).toHaveCount(index + 2);
      await expect(saved).toHaveText('已保存到本机');
      await expect.poll(async () => (await workspace.state()).connectors).toHaveLength(index + 2);
      await expect(button('连线')).toHaveAttribute('aria-pressed', 'true');
    }
    const lines = (await workspace.state()).connectors!;
    expect(lines.find(c => c.id === 'baseline')!.path).toBe('curve');
    for (const line of lines.filter(c => c.id !== 'baseline')) {
      expect(line).toMatchObject({ path: 'straight', style: { width: Number(defaultWidth), dash: 'solid' } });
    }
    await button('选择').click();
    await button('项目导航').click();
    await button('专注模式').press('Enter');
    const exit = button('退出专注模式');
    await expect(exit).toBeFocused();
    await expect(creation).toBeHidden();
    await expect(side).toBeVisible({ visible: sidebar });

    // 边缘平移后用新的视口换算落点，保留按下位置到卡片左上角的偏移。
    const frame = (await canvas.locator('.react-flow__renderer').first().boundingBox())!;
    const start = await box();
    const grab = { x: start.x + 45, y: start.y + start.height - 9 };
    const from = await connectorWorldPoint(page, grab);
    const drop = { x: Math.round(frame.x + frame.width * 0.55), y: 1020 };
    await page.keyboard.down('Alt');
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(frame.x + frame.width - 5, drop.y, { steps: 10 });
    await expect.poll(async () => (await connectorWorldPoint(page, grab)).x).toBeGreaterThan(from.x + 20);
    await page.mouse.move(drop.x, drop.y);
    const to = await connectorWorldPoint(page, drop);
    await page.mouse.up();
    await page.keyboard.up('Alt');
    await expect.poll(async () => (await currentCard()).item.pose.x).not.toBe(card.item.pose.x);
    const original = await renderedState();
    const moved = original.cards.find(c => c.id === card.id)!.item.pose;
    expect(Math.abs(moved.x - card.item.pose.x - to.x + from.x)).toBeLessThan(2);
    expect(Math.abs(moved.y - card.item.pose.y - to.y + from.y)).toBeLessThan(2);

    const rect = await box();
    const selected = page.locator('.react-flow__node.selected');
    await page.mouse.click(rect.x - 60, rect.y);
    await expect(selected).toHaveCount(0);
    await page.mouse.move(rect.x - 35, rect.y - 35);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.width + 35, rect.y + rect.height + 35, { steps: 8 });
    await page.mouse.up();
    await expect(selected).toHaveCount(1);
    await expect(selected).toHaveAttribute('data-id', card.item.id);

    expect(await workspace.state()).toEqual(original);
    const ids = [card.item.id];
    const { objects } = expectedContainerClipboard(original, ids, ids);
    const snapshot = { kind: 'forkwise-canvas-snapshot', version: 1, objects, connectors: [], sourceProjectId: projectId };
    const guard = await canvasClipboardGuard(page, info, projectId, snapshot, title, workspace.origin);
    try {
      await canvas.press('Meta+c');
      await expect.poll(async () => (await readCanvasCopySample(page)).raw).toBe(JSON.stringify(snapshot));
      await guard.copied();
      const cursor = { x: 300, y: 990 };
      await page.mouse.move(cursor.x, cursor.y);
      const target = await connectorWorldPoint(page, cursor);
      await canvas.press('Meta+v');
      await expect.poll(async () => (await workspace.state()).cards).toHaveLength(original.cards.length + 1);
      const copy = (await renderedState()).cards.find(c => !original.cards.some(old => old.id === c.id))!;
      expect(copy.title).toBe(title);
      const { x, y, width, height } = copy.item.pose;
      expect(x + width / 2).toBeCloseTo(target.x, 2);
      expect(y + height / 2).toBeCloseTo(target.y, 2);
    } finally {
      await guard.restore();
    }
    await canvas.press('Meta+z');
    await expect.poll(async () => (await workspace.state()).cards).toEqual(original.cards);
    await renderedState();
    await exit.press('Enter');
    await expect(button('项目导航')).toBeFocused();
    await expect(side).toBeVisible({ visible: sidebar });
    await expect(creation).toBeVisible();
    await expect(saved).toHaveText('已保存到本机');
    await workspace.restart();
    await workspace.open(page);
    const reopened = await workspace.state();
    expect(reopened.cards).toEqual(original.cards);
    expect(reopened.connectors).toEqual(lines);
    expect(reopened.groups).toEqual(initial.groups);
    expect(reopened.frames).toEqual(initial.frames);
    expect(reopened.shapes).toEqual(initial.shapes);
    expect(reopened.images).toEqual(initial.images);
    expect(reopened.texts).toEqual(initial.texts);
    expect(reopened.strokes).toEqual(initial.strokes);
  });
}

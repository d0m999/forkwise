import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import { formatCanvasReference, parseCanvasReference } from '../../backend/src/mapping/card-reference';
import { createFrameCommand } from '../src/canvas-frame-commands';
import { expect, test } from './writing-board-fixture';

test('正式工作台批准固定选区两列布局，编译 MCP 恢复回执并核对撤销重做', async ({ page, workspace }, testInfo) => {
  const backend = resolve('../backend');
  const build = JSON.parse(readFileSync(resolve(backend, 'dist/workspace/build-info.json'), 'utf8'));
  const projectId = (await workspace.state()).project.id;
  const run = (type: string, expected: unknown, payload: object) => workspace.execute(page, {
    projectId, commandId: crypto.randomUUID(), type, expected, payload,
  });
  const history = async () => (await page.request.get(`${workspace.origin}/api/mapping/projects/${projectId}/history`)).json();
  const dialog = page.getByRole('dialog', { name: '外部 Agent 授权' });
  const operations = dialog.getByRole('region', { name: '选区整理记录' });
  const navigation = page.getByRole('button', { name: '项目导航', exact: true });
  async function openAccess() {
    if (await navigation.getAttribute('aria-expanded') !== 'true') await navigation.click();
    await page.getByRole('button', { name: '外部 Agent 授权', exact: true }).click();
    await expect(dialog).toBeVisible();
  }
  const evidence: Record<string, unknown> = { build };
  const client = new Client({ name: 'workspace-stdio-layout', version: '1.0.0' });
  let transport: StdioClientTransport | undefined, pid: number | null = null;
  const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
  async function ok(name: string, args: Record<string, unknown> = {}) {
    const reply = await call(name, args);
    expect(reply.isError, JSON.stringify(reply.content)).toBeFalsy();
    return (reply.structuredContent as { response: any }).response;
  }
  const ref = (kind: 'card' | 'group' | 'frame' | 'connector', id: string) => formatCanvasReference(projectId, { kind, id });
  const cards = ['card-a', 'card-b', 'card-c', 'card-d', 'card-e', 'card-f'];
  const targets = cards.map(id => ref('card', id));

  try {
    await workspace.execute(page, createFrameCommand(await workspace.state(), [], { x: 70, y: 90, width: 1060, height: 680 }));
    const frame = (await workspace.state()).frames![0]!;
    const positions = [[110, 155], [443, 115], [780, 165], [135, 420], [463, 370], [798, 435]];
    for (const [index, id] of cards.entries()) {
      await run('thought.create', null, { id, title: '合成卡片 ' + id, text: '布局验证内容',
        x: positions[index]![0], y: positions[index]![1] });
    }
    await run('thought.create', null, { id: 'adjacent', title: '邻近卡片保持原样', text: '', x: 45, y: 790 });
    await run('shape.create', null, { id: 'note', content: { shapeType: 'rectangle', shortText: '随动批注' },
      pose: { x: 1150, y: 500, width: 130, height: 65 } });
    const seeded = await workspace.state();
    const host = seeded.cards.find(card => card.id === 'card-c')!;
    const annotation = seeded.shapes!.find(shape => shape.id === 'note')!;
    const neighbor = seeded.cards.find(card => card.id === 'adjacent')!;
    await run('attachment.attach', { attachment: null, containment: null, target: { itemId: host.item.id, versionId: host.item.versionId } },
      { itemId: annotation.item.id, targetItemId: host.item.id });
    await run('connector.create', null, { id: 'line', start: { kind: 'bound', itemId: host.item.id, side: 'right' },
      end: { kind: 'bound', itemId: neighbor.item.id, side: 'left' } });
    await page.reload();
    await expect(page.getByRole('button', { name: '合成卡片 card-a', exact: true })).toBeVisible();
    for (const id of cards) await expect.poll(async () => (await workspace.state()).cards.find(card => card.id === id)?.item.heightPolicy?.necessaryHeight)
      .toBeGreaterThan(0);

    await openAccess();
    await dialog.getByLabel('Agent 名称').fill('选区整理验证');
    await dialog.getByRole('button', { name: '生成待授权凭据' }).click();
    const token = await dialog.getByLabel('待授权凭据').inputValue();
    transport = new StdioClientTransport({ command: process.execPath, args: ['dist/src/mcp.js'], cwd: backend,
      env: { PATH: process.env.PATH ?? '', FORKWISE_URL: workspace.origin, FORKWISE_AGENT_TOKEN: token }, stderr: 'pipe' });
    await client.connect(transport);
    pid = transport.pid;
    const { id: sessionId } = await ok('forkwise_request_external_access', { scope: {
      objects: { kind: 'cards', cardIds: cards }, actions: ['card.read', 'canvas.read', 'canvas.layout'],
    } });
    await dialog.getByRole('button', { name: '刷新', exact: true }).click();
    await dialog.getByRole('button', { name: '审阅授权' }).click();
    await dialog.getByRole('button', { name: '批准授权' }).click();
    await expect(dialog.getByRole('heading', { name: '选区整理验证 有效' })).toBeVisible();
    expect(await ok('forkwise_external_access')).toMatchObject({ state: 'active', effective: {
      confirmation: expect.arrayContaining([{ action: 'canvas.layout', requirement: 'per_operation', available: true }]),
    } });
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    if (await navigation.getAttribute('aria-expanded') === 'true') await navigation.click();

    await page.getByRole('img', { name: '随动批注', exact: true }).click();
    await page.getByRole('button', { name: frame.name, exact: true }).click({ modifiers: ['Shift'] });
    await expect(page.locator(`[data-frame-id="${frame.id}"]`)).toHaveAttribute('data-selected', 'true');
    await expect(page.locator(`.react-flow__node[data-id="${annotation.item.id}"]`)).toHaveClass(/selected/);
    await page.getByRole('button', { name: '分享选区给外部 Agent', exact: true }).click();
    const share = page.getByRole('dialog', { name: '分享选区给外部 Agent' });
    await share.getByLabel('接收会话').selectOption(sessionId);
    await share.getByLabel('包括获准卡片的一跳连线').check();
    await share.getByRole('button', { name: '核对分享范围' }).click();
    const shared = share.getByRole('list', { name: '将分享的已保存对象' });
    await expect(shared).toContainText('随动批注');
    await expect(shared).toContainText('合成卡片 card-c');
    await expect(shared).not.toContainText('邻近卡片保持原样');
    await share.getByRole('button', { name: '确认分享' }).click();
    const shareId = await share.getByLabel('分享编号').inputValue();
    await share.getByRole('button', { name: '关闭', exact: true }).click();

    const original = await workspace.state();
    const oldHistory = await history();
    const input = { projectId, commandId: crypto.randomUUID(), shareId, intent: { kind: 'two-columns', targets, gap: 24 } };
    const pending = await ok('forkwise_preview_canvas_layout', input);
    expect(pending.diff.basis.targets).toHaveLength(6);
    expect(pending.diff.connectors).toHaveLength(1);
    expect(JSON.stringify(pending)).not.toContain('adjacent');
    const submission = { ...input, previewId: pending.previewId };
    expect(await call('forkwise_execute_canvas_layout', submission)).toMatchObject({
      isError: true, structuredContent: { error: { code: 'APPROVAL_REQUIRED' } },
    });
    expect(await history()).toEqual(oldHistory);
    await openAccess();
    const operation = operations.getByRole('article', { name: '选区整理 ' + input.commandId, exact: true });
    await expect(operation).toContainText('布局基准');
    await expect(operation).toContainText('附着于 合成卡片 card-c');
    await expect(operation).toContainText('普通连线 line');
    await operation.screenshot({ path: testInfo.outputPath('layout-preview.png') });
    // The server commits through the official browser route, but the
    // response is lost before the originating client reads the returned receipt.
    await page.evaluate(() => {
      const send = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await send(input, init);
        if (typeof input === 'string' && input.endsWith('/external-layout') &&
          typeof init?.body === 'string' && JSON.parse(init.body).action === 'execute' && response.ok) {
          await response.text();
          throw new TypeError('测试中丢弃已写入的整理回执');
        }
        return response;
      };
    });
    await operation.getByRole('button', { name: '批准并执行整理', exact: true }).click();
    await expect(operations.getByRole('alert')).toContainText('测试中丢弃');
    const receipt = await ok('forkwise_execute_canvas_layout', submission);
    expect(receipt).toEqual(await ok('forkwise_canvas_layout_receipt', { projectId, commandId: input.commandId }));
    expect(receipt.externalLayout.diff).toEqual(pending.diff);
    expect(receipt).toMatchObject({ approvedBy: 'local-owner', externalLayout: { actor: { id: sessionId }, status: 'applied' } });
    await operations.getByRole('button', { name: '刷新选区整理记录' }).click();
    await expect(operation).toContainText('已有回执');
    await operation.getByRole('listitem').filter({ hasText: '合成卡片 card-a' })
      .filter({ has: page.getByRole('button', { name: '定位' }) }).getByRole('button', { name: '定位' }).click();
    await expect(dialog).not.toBeVisible();

    const cardNode = (id: string) => page.locator(`.react-flow__node[data-id="${original.cards.find(card => card.id === id)!.item.id}"]`);
    const transform = (id: string) => cardNode(id).evaluate(node => {
      const matrix = new DOMMatrix(getComputedStyle(node).transform);
      return { x: matrix.e, y: matrix.f };
    });
    const lineStart = () => page.locator('.canvas-connector[data-connector-id="line"]').evaluate((svg: SVGSVGElement) => {
      const start = svg.querySelector('path')!.getPointAtLength(0);
      return { x: start.x + parseFloat(svg.style.left), y: start.y + parseFloat(svg.style.top) };
    });
    const moved = await workspace.state();
    const newPose = (id: string) => moved.cards.find(card => card.id === id)!.item.pose;
    for (const id of cards) await expect.poll(() => transform(id)).toEqual({ x: newPose(id).x, y: newPose(id).y });
    expect(newPose('card-a').x).toBe(newPose('card-c').x);
    expect(newPose('card-b').x).toBe(newPose('card-f').x);
    expect(newPose('card-a').y).toBe(newPose('card-b').y);
    await expect.poll(lineStart).toEqual(pending.diff.connectors[0].after.start.point);
    expect(moved.cards.find(card => card.id === 'adjacent')!.item).toEqual(original.cards.find(card => card.id === 'adjacent')!.item);
    expect(moved.frames).toEqual(original.frames);
    expect(moved.containment).toEqual(original.containment);
    expect(moved.attachments).toEqual(original.attachments);
    const historyAfter = await history();
    expect(historyAfter.undo).toHaveLength(oldHistory.undo.length + 1);
    expect(historyAfter.undo.at(-1)).toMatchObject({ id: input.commandId, approvedBy: 'local-owner', actor: { id: sessionId } });
    await page.screenshot({ path: testInfo.outputPath('layout-applied.png') });

    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect.poll(lineStart).toEqual(pending.diff.connectors[0].before.start.point);
    const compare = async (expected: typeof original) => expect.poll(async () => {
      const current = await workspace.state();
      return { cards: current.cards.map(card => [card.id, card.item.id, card.item.pose]),
        annotation: current.shapes![0]!.item.pose, line: current.connectors![0],
        frames: current.frames, relation: current.containment, attachment: current.attachments };
    }).toEqual({ cards: expected.cards.map(card => [card.id, card.item.id, card.item.pose]),
      annotation: expected.shapes![0]!.item.pose, line: expected.connectors![0],
      frames: expected.frames, relation: expected.containment, attachment: expected.attachments });
    await compare(original);
    await page.getByRole('button', { name: '重做', exact: true }).click();
    await expect.poll(lineStart).toEqual(pending.diff.connectors[0].after.start.point);
    await compare(moved);
    await workspace.restart();
    await page.goto('about:blank');
    await workspace.open(page);
    expect(await ok('forkwise_execute_canvas_layout', submission)).toEqual(receipt);
    await openAccess();
    await expect(operation).toContainText('已有回执');
    const structure = { projectId, commandId: crypto.randomUUID(), shareId,
      intent: { kind: 'group-create', targets: targets.slice(0, 2) } };
    const grouped = await ok('forkwise_preview_canvas_layout', structure);
    const created = grouped.diff.objects.find((change: { kind: string }) => change.kind === 'group');
    const groupId = parseCanvasReference(created.reference).id;
    const groupRecord = operations.getByRole('article', { name: '选区整理 ' + structure.commandId, exact: true });
    await operations.getByRole('button', { name: '刷新选区整理记录' }).click();
    await expect(groupRecord).toContainText('成员 合成卡片 card-a、合成卡片 card-b');
    await groupRecord.getByRole('button', { name: '批准并执行整理', exact: true }).click();
    await expect(groupRecord).toContainText('已有回执');
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    const outline = page.locator(`.canvas-group-outline[data-group-id="${groupId}"]`);
    await expect(outline).toBeVisible();
    const structured = await workspace.state();
    const group = structured.groups!.find(candidate => candidate.id === groupId)!;
    const members = original.cards.filter(card => cards.slice(0, 2).includes(card.id)).map(card => card.item.id);
    expect(group.memberItemIds).toEqual(members);
    expect(structured.frames![0]!.memberItemIds).toContain(group.itemId);
    expect(structured.frames![0]!.memberItemIds).not.toContain(members[0]);
    expect((await history()).undo.at(-1)).toMatchObject({ id: structure.commandId, approvedBy: 'local-owner' });
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(outline).toHaveCount(0);
    await expect.poll(async () => (await workspace.state()).frames![0]!.memberItemIds).toEqual(moved.frames![0]!.memberItemIds);
    await page.getByRole('button', { name: '重做', exact: true }).click();
    await expect(outline).toBeVisible();
    await expect.poll(async () => (await workspace.state()).groups!.find(candidate => candidate.id === groupId)?.memberItemIds)
      .toEqual(members);
    expect((await workspace.state()).connectors).toEqual(moved.connectors);
    await page.screenshot({ path: testInfo.outputPath('layout-group-redone.png') });
    await openAccess();
    await dialog.getByRole('button', { name: '撤销授权' }).click();
    await expect(dialog.getByRole('heading', { name: '选区整理验证 已撤销' })).toBeVisible();
    expect(await call('forkwise_canvas_layout_receipt', { projectId, commandId: input.commandId })).toMatchObject({ isError: true });
    Object.assign(evidence, { commandId: input.commandId, shareId, projectId, revision: receipt.revision, groupCommandId: structure.commandId, groupId });
  } finally {
    try { await client.close(); } finally { await transport?.close(); }
    if (pid !== null) {
      expect(transport?.pid).toBeNull();
      expect(() => process.kill(pid!, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
      Object.assign(evidence, { mcp: { pid, reclaimed: true } });
    }
    await testInfo.attach('layout-resources', { contentType: 'application/json', body: JSON.stringify(evidence) });
  }
});

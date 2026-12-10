import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import { pdf } from '../../backend/tests/fixtures/pdf';
import { createFrameCommand } from '../src/canvas-frame-commands';
import { expect, test } from './writing-board-fixture';

test('从正式画布固定分享混合选区，外部 MCP 续页、定位和重开均受保存版本与会话限制', async ({ page, workspace }, testInfo) => {
  const projectId = (await workspace.state()).project.id;
  const execute = (type: string, payload: unknown, expected: unknown = null) =>
    workspace.execute(page, { projectId, commandId: crypto.randomUUID(), type, expected, payload });
  const backend = resolve('../backend');
  const buildInfo = JSON.parse(readFileSync(resolve(backend, 'dist/workspace/build-info.json'), 'utf8'));
  const history = async () => (await page.request.get(`${workspace.origin}/api/mapping/projects/${projectId}/history`)).json();
  const outer = createFrameCommand(await workspace.state(), [], { x: 60, y: 80, width: 900, height: 640 });
  await workspace.execute(page, outer);
  const inner = createFrameCommand(await workspace.state(), [], { x: 160, y: 215, width: 650, height: 390 });
  await workspace.execute(page, inner);
  await execute('thought.create', { id: 'alpha', title: '共同观察', text: '首卡正文', x: 205, y: 265 });
  await execute('thought.create', { id: 'beta', title: '共同观察', text: '次卡正文', x: 460, y: 365 });
  await execute('thought.create', { id: 'outside-card', title: '共同观察 隐私标题', text: 'outside-secret', x: 710, y: 470 });
  await execute('shape.create', { id: 'saved-shape', content: { shapeType: 'rectangle', shortText: '定位形状' },
    pose: { x: 495, y: 245, width: 125, height: 70 } });
  const before = await workspace.state();
  const cardA = before.cards.find(card => card.id === 'alpha')!;
  const outside = before.cards.find(card => card.id === 'outside-card')!;
  await execute('connector.create', { id: 'audited-line', start: { kind: 'bound', itemId: cardA.item.id, side: 'right' },
    end: { kind: 'bound', itemId: outside.item.id, side: 'left' } });
  await page.reload();
  await expect(page.getByRole('button', { name: '共同观察', exact: true })).toHaveCount(2);
  const navigation = page.getByRole('button', { name: '项目导航', exact: true });
  async function openAccess() {
    if (await navigation.getAttribute('aria-expanded') !== 'true') await navigation.click();
    await page.getByRole('button', { name: '外部 Agent 授权', exact: true }).click();
    return page.getByRole('dialog', { name: '外部 Agent 授权' });
  }

  const client = new Client({ name: 'workspace-share-fixture', version: '1.0.0' });
  let transport: StdioClientTransport | undefined;
  let pid: number | null = null;
  const tool = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
  const output = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await tool(name, args);
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    return (result.structuredContent as { response: any }).response;
  };
  const shareEvidence: Record<string, unknown> = { buildInfo };
  try {
    const authorization = await openAccess();
    await authorization.getByLabel('Agent 名称').fill('本机复核会话');
    await authorization.getByRole('button', { name: '生成待授权凭据' }).click();
    const token = await authorization.getByLabel('待授权凭据').inputValue();
    transport = new StdioClientTransport({ command: process.execPath, args: ['dist/src/mcp.js'], cwd: backend,
      env: { PATH: process.env.PATH ?? '', FORKWISE_URL: workspace.origin, FORKWISE_AGENT_TOKEN: token }, stderr: 'pipe' });
    await client.connect(transport);
    pid = transport.pid;
    const scope = { objects: { kind: 'cards', cardIds: ['alpha', 'beta'] }, actions: ['card.read', 'canvas.read'] };
    await output('forkwise_request_external_access', { scope });
    await authorization.getByRole('button', { name: '刷新', exact: true }).click();
    await authorization.getByRole('button', { name: '审阅授权' }).click();
    await authorization.getByRole('button', { name: '批准授权' }).click();
    await expect(authorization.getByRole('heading', { name: '本机复核会话 有效' })).toBeVisible();
    await authorization.getByRole('button', { name: '关闭', exact: true }).click();
    if (await navigation.getAttribute('aria-expanded') === 'true') await navigation.click();
    const oldIndex = await output('forkwise_read_map', { projectId, view: 'index' });
    expect(oldIndex.items.map((item: { id: string }) => item.id)).toEqual(['alpha', 'beta']);

    await page.getByRole('button', { name: '分区1', exact: true }).click();
    const shareButton = page.getByRole('button', { name: '分享选区给外部 Agent', exact: true });
    await shareButton.click();
    const modal = page.getByRole('dialog', { name: '分享选区给外部 Agent' });
    const sessionId = (await output('forkwise_external_access')).id;
    await modal.getByLabel('接收会话').selectOption(sessionId);
    await modal.getByLabel('包括获准卡片的一跳连线').check();
    await modal.getByRole('button', { name: '核对分享范围' }).click();
    const members = modal.getByRole('list', { name: '将分享的已保存对象' });
    await expect(members.getByText('卡片 · 共同观察', { exact: true })).toHaveCount(2);
    await expect(members.getByText('形状 · 定位形状', { exact: true })).toBeVisible();
    await expect(members).not.toContainText('隐私标题');
    const historyBefore = await history();
    await modal.getByRole('button', { name: '确认分享' }).click();
    const shareId = await modal.getByLabel('分享编号').inputValue();
    expect(await history()).toEqual(historyBefore);
    await page.screenshot({ path: testInfo.outputPath('workspace-share-confirmed.png') });
    await modal.getByRole('button', { name: '关闭', exact: true }).click();

    const [definition] = await output('forkwise_list_workspace_shares', { projectId });
    expect(definition).toMatchObject({ shareId, projectId, sharedRevision: historyBefore.revision });
    const snapshot = definition.initialSnapshot;
    const args = { projectId, shareId };
    const search = (input: Record<string, unknown>) => output('forkwise_search_shared_cards', {
      ...args, query: { snapshot, text: '共同观察', tagIds: [], limit: 1, ...input },
    });
    const read = (input: Record<string, unknown>) => output('forkwise_read_workspace_share', { ...args, query: { snapshot, ...input } });

    const first = await search({});
    expect(first).toMatchObject({ totalItems: 2, coverage: { start: 0, end: 1, complete: false } });
    expect(first.nextCursor).toBeTruthy();
    const frame = await read({ view: 'frame', frameId: outer.payload.id });
    expect(frame).toMatchObject({ gap: 'restricted', items: expect.arrayContaining([
      expect.objectContaining({ kind: 'frame', id: inner.payload.id }), expect.objectContaining({ kind: 'shape', id: 'saved-shape' }),
    ]) });
    expect(JSON.stringify(frame)).not.toContain('outside-card');
    const links = await read({ view: 'neighbors', cardId: 'alpha' });
    expect(links).toMatchObject({ gap: 'restricted', totalItems: 1,
      items: [{ kind: 'connector', id: 'audited-line', endpoints: {
        start: { kind: 'bound', itemId: cardA.item.id, target: { kind: 'card', id: cardA.id } }, end: { kind: 'restricted' },
      } }] });
    expect(JSON.stringify(links)).not.toContain(outside.item.id);

    // Move the UI selection and save changes after pinning the first page.
    await page.getByRole('img', { name: '定位形状', exact: true }).click();
    await page.locator('[data-connector-id="audited-line"]').press('Shift+Enter');
    await shareButton.click();
    await modal.getByLabel('接收会话').selectOption(sessionId);
    await modal.getByRole('button', { name: '核对分享范围' }).click();
    await expect(members.locator('li')).toHaveCount(2);
    await expect(members).toContainText('形状 · 定位形状');
    await expect(members).toContainText('连线 · audited-line');
    await modal.getByRole('button', { name: '确认分享' }).click();
    const secondShareId = await modal.getByLabel('分享编号').inputValue();
    expect(secondShareId).not.toBe(shareId);
    await modal.getByRole('button', { name: '关闭', exact: true }).click();
    const saved = await workspace.state();
    await execute('thought.title', { id: 'beta', title: '保存后改名' }, saved.cards.find(card => card.id === 'beta')!.versionId);
    await execute('shape.create', { id: 'later-shape', content: { shapeType: 'rectangle', shortText: '后来加入' },
      pose: { x: 330, y: 440, width: 80, height: 55 } });
    const later = await workspace.state();
    expect(later.containment?.find(row => row.id === later.shapes?.find(shape => shape.id === 'later-shape')?.item.id)?.parent)
      .toEqual({ kind: 'frame', id: inner.payload.id });
    const second = await search({ cursor: first.nextCursor });
    expect(second).toMatchObject({ totalItems: 2, snapshot, revision: first.revision, items: [{ title: '共同观察' }] });
    expect(new Set([first.items[0].reference, second.items[0].reference]).size).toBe(2);
    const reopened = await output('forkwise_open_workspace_share', args);
    expect(reopened.revision).toBeGreaterThan(first.revision);
    const current = await read({ snapshot: reopened.snapshot, view: 'frame', frameId: outer.payload.id });
    expect(JSON.stringify(current)).not.toContain('later-shape');
    expect(current.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'beta', label: '保存后改名' })]));

    const reference = current.items.find((row: { id: string }) => row.id === 'saved-shape').reference;
    const betaNode = page.locator(`.react-flow__node[data-id="${saved.cards.find(card => card.id === 'beta')!.item.id}"]`);
    await betaNode.getByRole('button', { name: '保存后改名', exact: true }).dblclick();
    await page.getByLabel('卡片标题', { exact: true }).fill('未发送到外部的草稿');
    await page.getByRole('button', { name: '打开卡片引用', exact: true }).click();
    const refDialog = page.getByRole('dialog', { name: '打开卡片引用' });
    await refDialog.getByRole('textbox', { name: '卡片引用' }).fill(reference);
    await refDialog.getByRole('button', { name: '打开', exact: true }).click();
    await expect(refDialog).toBeHidden();
    const locatedShape = page.locator(`.react-flow__node[data-id="${later.shapes!.find(shape => shape.id === 'saved-shape')!.item.id}"]`);
    await expect(locatedShape).toHaveClass(/selected/);
    await expect.poll(async () => (await workspace.state()).cards.find(card => card.id === 'beta')?.title).toBe('未发送到外部的草稿');
    expect(JSON.stringify(await read({ snapshot: reopened.snapshot, view: 'selection' }))).not.toContain('未发送到外部的草稿');
    await page.screenshot({ path: testInfo.outputPath('workspace-reference-located.png') });
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, 'writeText', { value: async (value: string) => {
        document.body.dataset.testCopiedReference = value;
      } });
    });
    await page.getByRole('button', { name: '复制画布对象引用', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute('data-test-copied-reference', reference);

    const assetId = 'saved-pdf';
    await execute('asset.save', { id: assetId, kind: 'file', name: '原件.pdf', mime: 'application/pdf',
      base64: pdf(['retained PDF reference']).toString('base64') });
    await page.getByRole('button', { name: '打开卡片引用', exact: true }).click();
    await refDialog.getByRole('textbox', { name: '卡片引用' }).fill(`forkwise:pdf/${projectId}/${assetId}`);
    const popup = page.waitForEvent('popup');
    await refDialog.getByRole('button', { name: '打开', exact: true }).click();
    const original = await popup;
    try {
      await expect(original).toHaveURL(new RegExp(`/assets/${assetId}/content\\?disposition=inline$`));
      await expect(refDialog).toBeHidden();
    } finally { await original.close(); }

    await workspace.restart();
    await workspace.open(page);
    expect(await tool('forkwise_read_workspace_share', { ...args, query: { snapshot, view: 'selection' } })).toMatchObject({ isError: true });
    const restarted = await output('forkwise_open_workspace_share', args);
    expect((await read({ snapshot: restarted.snapshot, view: 'selection' })).items.map((row: { id: string }) => row.id))
      .toEqual(expect.arrayContaining(['alpha', 'beta', 'saved-shape', 'audited-line', outer.payload.id, inner.payload.id]));
    const management = await openAccess();
    await management.getByRole('button', { name: '撤销授权' }).click();
    await expect(management.getByRole('heading', { name: '本机复核会话 已撤销' })).toBeVisible();
    expect(await tool('forkwise_open_workspace_share', args)).toMatchObject({ isError: true });
    shareEvidence.fixture = { sharedRevision: first.revision, reopenedRevision: reopened.revision, restartedRevision: restarted.revision,
      resultCount: first.totalItems, frameMembers: frame.totalItems, selectedShape: 'saved-shape', revoked: true };
  } finally {
    pid ??= transport?.pid ?? null;
    try { await client.close(); } finally { await transport?.close(); }
    if (pid !== null) expect(() => process.kill(pid!, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
    await testInfo.attach('workspace-share-stdio', { contentType: 'application/json',
      body: JSON.stringify({ ...shareEvidence, stdioPid: pid, stdioReclaimed: true }) });
  }
});

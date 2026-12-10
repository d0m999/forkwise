import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import { pdf } from '../../backend/tests/fixtures/pdf';
import { createFrameCommand } from '../src/canvas-frame-commands';
import { createTestProject } from './project-fixture';
import { preserveClipboard } from './clipboard-fixture';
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
  await execute('connector.create', { id: 'visible-line', start: { kind: 'bound', itemId: cardA.item.id, side: 'bottom' },
    end: { kind: 'bound', itemId: before.cards.find(card => card.id === 'beta')!.item.id, side: 'left' } });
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
    await expect(members.locator('li').filter({ hasText: '共同观察' })).toHaveText([
      /共同观察.*alpha/, /共同观察.*beta/,
    ]);
    await expect(members.getByText('形状 · 定位形状', { exact: true })).toBeVisible();
    await expect(members).not.toContainText('隐私标题');
    const historyBefore = await history();
    // Use Chrome's own same-origin request and withhold only its completed
    // confirmation from the client. Fetch Metadata remains browser-owned.
    await page.evaluate(() => {
      const send = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const response = await send(input, init);
        if (typeof input === 'string' && input.endsWith('/external-shares') &&
          typeof init?.body === 'string' && JSON.parse(init.body).action === 'share' && response.status === 201) {
          await response.text();
          throw new TypeError('synthetic loss after committed share');
        }
        return response;
      };
    });
    const initialAck = page.waitForResponse(response => response.url().endsWith('/external-shares') &&
      response.request().postDataJSON().action === 'share');
    await modal.getByRole('button', { name: '确认分享' }).click();
    const initialResponse = await initialAck;
    expect(initialResponse.status()).toBe(201);
    const persistedShareId = (await initialResponse.json()).shareId;
    await expect(modal.getByRole('button', { name: '重试确认分享' })).toBeEnabled();
    await modal.getByRole('button', { name: '关闭', exact: true }).click();
    await page.reload();
    await shareButton.click();
    const retryAck = page.waitForResponse(response => response.url().endsWith('/external-shares') &&
      response.request().postDataJSON().action === 'share');
    await modal.getByRole('button', { name: '重试确认分享' }).click();
    const retryResponse = await retryAck;
    expect(retryResponse.status()).toBe(200);
    const originalKey = await initialResponse.request().headerValue('idempotency-key');
    expect(originalKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(await retryResponse.request().headerValue('idempotency-key')).toBe(originalKey);
    expect(retryResponse.request().postDataJSON()).toEqual(initialResponse.request().postDataJSON());
    await expect(modal.getByLabel('分享编号')).toBeVisible();
    const shareId = await modal.getByLabel('分享编号').inputValue();
    expect(shareId).toBe(persistedShareId);
    expect(await history()).toEqual(historyBefore);
    await page.screenshot({ path: testInfo.outputPath('workspace-share-confirmed.png') });
    await modal.getByRole('button', { name: '关闭', exact: true }).click();

    const definitions = await output('forkwise_list_workspace_shares', { projectId });
    expect(definitions).toHaveLength(1);
    const [definition] = definitions;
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
    const frameFirst = await read({ view: 'frame', frameId: outer.payload.id, limit: 1 });
    const frameSecond = await read({ view: 'frame', frameId: outer.payload.id, limit: 1, cursor: frameFirst.nextCursor });
    expect([...frameFirst.items, ...frameSecond.items]).toEqual(frame.items.slice(0, 2));
    expect(frameSecond).toMatchObject({ revision: frameFirst.revision, coverage: { start: 1, end: 2 } });
    const links = await read({ view: 'neighbors', cardId: 'alpha' });
    expect(links).toMatchObject({ gap: 'restricted', totalItems: 2 });
    expect(links.items.find((line: { id: string }) => line.id === 'audited-line')).toMatchObject({ kind: 'connector', endpoints: {
      start: { kind: 'bound', itemId: cardA.item.id, target: { kind: 'card', id: cardA.id } }, end: { kind: 'restricted' },
    } });
    expect(JSON.stringify(links)).not.toContain(outside.item.id);
    const linksFirst = await read({ view: 'neighbors', cardId: 'alpha', limit: 1 });
    const linksSecond = await read({ view: 'neighbors', cardId: 'alpha', limit: 1, cursor: linksFirst.nextCursor });
    expect([...linksFirst.items, ...linksSecond.items]).toEqual(links.items);
    expect(linksSecond).toMatchObject({ revision: linksFirst.revision, coverage: { start: 1, end: 2, complete: true } });
    const smallSearch = await tool('forkwise_search_shared_cards', { ...args, query: { snapshot, text: '共同观察', tagIds: [], budget: 1 } });
    expect(smallSearch).toMatchObject({ isError: true, structuredContent: { error: {
      code: 'BUDGET_TOO_SMALL', details: { budgetUnit: 'utf8_bytes', requiredBytes: expect.any(Number) },
    } } });
    const tinyReadArgs = { view: 'frame', frameId: outer.payload.id, snapshot, budget: 1 };
    const smallRead = await tool('forkwise_read_workspace_share', { ...args, query: tinyReadArgs });
    expect(smallRead).toMatchObject({ isError: true, structuredContent: { error: {
      code: 'BUDGET_TOO_SMALL', details: { budgetUnit: 'utf8_bytes', requiredBytes: expect.any(Number) },
    } } });
    const availableBytes = (smallRead.structuredContent as { error: { details: { requiredBytes: number } } }).error.details.requiredBytes;
    expect(await tool('forkwise_read_workspace_share', { ...args, query: { ...tinyReadArgs, budget: availableBytes } }))
      .toMatchObject({ isError: true, structuredContent: { error: {
        code: 'ITEM_EXCEEDS_BUDGET', details: { budgetUnit: 'utf8_bytes', requiredBytes: expect.any(Number) },
      } } });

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
    const clipboard = await preserveClipboard(page, testInfo, reference, false);
    try {
      await page.getByRole('button', { name: '复制对象引用', exact: true }).click();
      await clipboard.wrote(reference);
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(reference);
    } finally { await clipboard.restore(); }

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

test('同项目与跨项目卡片及非卡片引用均保留未提交的分区名称和背景', async ({ page, workspace }) => {
  const state = await workspace.state();
  const projectId = state.project.id;
  const frame = createFrameCommand(state, [], { x: 90, y: 100, width: 510, height: 380 });
  await workspace.execute(page, frame);
  const shape = (projectId: string, id: string) => workspace.execute(page, {
    commandId: crypto.randomUUID(), projectId, type: 'shape.create', expected: null,
    payload: { id, content: { shapeType: 'rectangle', shortText: id }, pose: { x: 670, y: 315, width: 150, height: 70 } },
  });
  const card = (projectId: string, id: string) => workspace.execute(page, {
    commandId: crypto.randomUUID(), projectId, type: 'thought.create', expected: null,
    payload: { id, title: id, text: '引用正文', x: 640, y: 180 },
  });
  await shape(projectId, '本项目对象');
  await card(projectId, '本项目卡片');
  await createTestProject(page, '另一研究项目');
  const otherId = (await page.getByRole('tab', { selected: true }).getAttribute('data-project-id'))!;
  await shape(otherId, '另一项目对象');
  await card(otherId, '另一项目卡片');
  await page.getByRole('tab').filter({ hasText: state.project.name }).click();
  await page.getByRole('button', { name: '分区1', exact: true }).dblclick();
  const name = page.getByRole('textbox', { name: '分区名称' });
  const background = page.getByRole('textbox', { name: '分区背景' });
  await name.fill('未提交的分区名称');
  await background.fill('#ddeeff');

  for (const [project, kind, id] of [
    [otherId, 'card', '另一项目卡片'], [projectId, 'card', '本项目卡片'],
    [otherId, 'shape', '另一项目对象'], [projectId, 'shape', '本项目对象'],
  ] as const) {
    await page.getByRole('button', { name: '打开卡片引用', exact: true }).click();
    const refDialog = page.getByRole('dialog', { name: '打开卡片引用' });
    await refDialog.getByRole('textbox', { name: '卡片引用' })
      .fill(`forkwise:${kind}/${encodeURIComponent(project)}/${encodeURIComponent(id)}`);
    await refDialog.getByRole('button', { name: '打开', exact: true }).click();
    await expect(refDialog.getByRole('alert')).toContainText('请先保存分区修改');
    await refDialog.getByRole('button', { name: '取消', exact: true }).click();
    await expect(name).toHaveValue('未提交的分区名称');
    await expect(background).toHaveValue('#ddeeff');
    await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('data-project-id', projectId);
  }

  await page.getByRole('button', { name: '保存分区' }).click();
  await expect(page.getByRole('button', { name: '未提交的分区名称', exact: true })).toBeVisible();
  expect((await workspace.state()).frames).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: frame.payload.id, name: '未提交的分区名称', background: '#ddeeff' }),
  ]));
  await page.getByRole('button', { name: '打开卡片引用', exact: true }).click();
  const refDialog = page.getByRole('dialog', { name: '打开卡片引用' });
  await refDialog.getByRole('textbox', { name: '卡片引用' })
    .fill(`forkwise:card/${encodeURIComponent(otherId)}/${encodeURIComponent('另一项目卡片')}`);
  await refDialog.getByRole('button', { name: '打开', exact: true }).click();
  await expect(refDialog).toBeHidden();
  await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('data-project-id', otherId);
  await expect(page.getByRole('complementary', { name: '写字板' }).getByRole('heading', { name: '另一项目卡片' })).toBeVisible();
});

test('同名卡过滤后显示实际获准 ID，快照容量拒绝后可以重新核对范围', async ({ page, workspace }) => {
  const state = await workspace.state();
  const projectId = state.project.id;
  await workspace.execute(page, createFrameCommand(state, [], { x: 60, y: 75, width: 680, height: 440 }));
  for (const [id, x] of [['approved-only', 170], ['private-peer', 405]] as const) {
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId, type: 'thought.create', expected: null,
      payload: { id, title: '同名聚焦', text: `正文 ${id}`, x, y: 190 } });
  }
  await page.reload();
  await expect(page.getByRole('button', { name: '同名聚焦', exact: true })).toHaveCount(2);
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '外部 Agent 授权', exact: true }).click();
  const authorization = page.getByRole('dialog', { name: '外部 Agent 授权' });
  await authorization.getByLabel('Agent 名称').fill('单卡复核会话');
  await authorization.getByRole('button', { name: '生成待授权凭据' }).click();
  await authorization.getByRole('button', { name: '审阅授权' }).click();
  await authorization.getByRole('checkbox', { name: '同名聚焦 approved-only', exact: true }).check();
  await authorization.getByRole('checkbox', { name: '查阅本人分享的非卡片对象', exact: true }).check();
  await authorization.getByRole('button', { name: '批准授权' }).click();
  await expect(authorization.getByRole('heading', { name: '单卡复核会话 有效' })).toBeVisible();
  await authorization.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '项目导航', exact: true }).click();
  await page.getByRole('button', { name: '分区1', exact: true }).click();
  await page.getByRole('button', { name: '分享选区给外部 Agent', exact: true }).click();
  const modal = page.getByRole('dialog', { name: '分享选区给外部 Agent' });
  await modal.getByLabel('接收会话').selectOption({ index: 1 });
  await modal.getByRole('button', { name: '核对分享范围' }).click();
  const members = modal.getByRole('list', { name: '将分享的已保存对象' });
  const approved = members.locator('li').filter({ hasText: '同名聚焦' });
  await expect(approved).toHaveCount(1);
  await expect(approved).toContainText('approved-only');
  await expect(members).not.toContainText('private-peer');

  await page.route('**/api/mapping/projects/*/external-shares', route => route.fulfill({ status: 503,
    json: { code: 'SNAPSHOT_CAPACITY', message: '固定快照容量不足，请缩小选区或等待旧快照失效' },
  }), { times: 1 });
  await modal.getByRole('button', { name: '确认分享' }).click();
  await expect(modal.getByRole('alert')).toContainText('固定快照容量不足');
  await expect(modal.getByRole('button', { name: '核对分享范围' })).toBeEnabled();
  await modal.getByRole('button', { name: '核对分享范围' }).click();
  await expect(approved).toContainText('approved-only');
});

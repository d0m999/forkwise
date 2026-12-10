import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import { formatCardReference } from '../../backend/src/mapping/card-reference';
import { expect, test } from './writing-board-fixture';

test.use({ actionTimeout: 10_000 });

test('正式工作台和编译 stdio 精确授权改标题，确认卡面影响、恢复回执和撤销重做', async ({ page, workspace }, testInfo) => {
  const backend = resolve('../backend');
  const build = JSON.parse(readFileSync(join(backend, 'dist/workspace/build-info.json'), 'utf8'));
  const clients: { client: Client; transport: StdioClientTransport; pid: number | null }[] = [];
  const resources: { pid: number; reclaimed: boolean }[] = [];
  await page.addInitScript(() => {
    let text = '';
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (value: string) => { text = value; },
      readText: async () => text } });
  });
  const projectId = (await workspace.state()).project.id;
  const projectPath = `/api/mapping/projects/${projectId}`;
  const history = async () => (await (await page.request.get(workspace.origin + projectPath + '/history')).json());
  const execute = (type: string, expected: unknown, payload: object) => workspace.execute(page, {
    projectId, commandId: crypto.randomUUID(), type, expected, payload,
  });
  const card = async (id: string) => (await workspace.state()).cards.find(value => value.id === id)!;
  const readTitle = async (id: string) => (await card(id)).title;
  const commands: string[] = [];
  const request = async (id: string, title: string) => ({ commandId: crypto.randomUUID(), projectId,
    reference: formatCardReference(projectId, id), expectedTitleVersion: (await card(id)).versionId, title });
  const openAccess = async () => {
    const navigation = page.getByRole('button', { name: '项目导航', exact: true });
    if (await navigation.getAttribute('aria-expanded') !== 'true') await navigation.click();
    await page.getByRole('button', { name: '外部 Agent 授权', exact: true }).click();
    return page.getByRole('dialog', { name: '外部 Agent 授权' });
  };
  const dialog = page.getByRole('dialog', { name: '外部 Agent 授权' });
  const operations = dialog.getByRole('region', { name: '改标题记录' });
  const operation = (commandId: string) => operations.getByRole('article', { name: `改标题 ${commandId}`, exact: true });
  const refresh = () => operations.getByRole('button', { name: '刷新改标题记录', exact: true }).click();
  const close = () => dialog.getByRole('button', { name: '关闭', exact: true }).click();
  const success = async (result: Awaited<ReturnType<Client['callTool']>>) => {
    expect(result.isError ?? false, JSON.stringify(result)).toBe(false);
    return (result.structuredContent as { response: any }).response;
  };
  async function authorize(label: string) {
    await dialog.getByLabel('Agent 名称').fill(label);
    await dialog.getByRole('button', { name: '生成待授权凭据' }).click();
    await expect(dialog.getByText(`将凭据交给 ${label}。`, { exact: false })).toBeVisible();
    const token = await dialog.getByLabel('待授权凭据').inputValue();
    const client = new Client({ name: 'workspace-stdio-card-title', version: '1.0.0' });
    const transport = new StdioClientTransport({ command: process.execPath, args: ['dist/src/mcp.js'], cwd: backend,
      env: { PATH: process.env.PATH ?? '', FORKWISE_URL: workspace.origin, FORKWISE_AGENT_TOKEN: token }, stderr: 'pipe' });
    const handle = { client, transport, pid: null as number | null };
    clients.push(handle);
    await client.connect(transport);
    handle.pid = transport.pid;
    const tool = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
    const requested = await success(await tool('forkwise_request_external_access', { scope: {
      objects: { kind: 'cards', cardIds: ['target-a', 'target-b'] }, actions: ['card.read', 'card.title', 'canvas.read'],
    } }));
    await dialog.getByRole('button', { name: '刷新', exact: true }).click();
    const row = dialog.locator('article').filter({ has: page.getByRole('heading', { name: `${label} 待审批`, exact: true }) });
    await row.getByRole('button', { name: '审阅授权', exact: true }).click();
    await row.getByRole('button', { name: '批准授权', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: `${label} 有效`, exact: true })).toBeVisible();
    return { tool, id: requested.id };
  }

  try {
    for (const [id, x, text] of [['target-a', 160, '保留 A 正文'], ['target-b', 580, '保留 B 正文']] as const)
      await execute('thought.create', null, { id, title: '两个同名', text, x, y: 160 });
    await page.reload();
    await expect(page.locator('.thought-card .title-button').filter({ hasText: '两个同名' })).toHaveCount(2);
    await expect.poll(async () => (await card('target-a')).item.heightPolicy?.necessaryHeight).toBeGreaterThan(0);
    await expect.poll(async () => (await card('target-b')).item.heightPolicy?.necessaryHeight).toBeGreaterThan(0);
    await execute('shape.create', null, { id: 'attached-annotation', content: { shapeType: 'rectangle', shortText: '随动批注' },
      pose: { x: 640, y: 340, width: 150, height: 90 } });
    const note = (await workspace.state()).shapes![0]!.item;
    const other = await card('target-b');
    await execute('attachment.attach', { attachment: null, containment: null,
      target: { itemId: other.item.id, versionId: other.item.versionId } }, { itemId: note.id, targetItemId: other.item.id });

    await openAccess();
    const originalAgent = await authorize('标题执行代理');
    const peer = await authorize('另一独立代理');
    await expect(operations).toBeVisible();
    const cancelledInput = await request('target-a', '取消的标题');
    const cancelledPreview = await success(await originalAgent.tool('forkwise_preview_card_title', cancelledInput));
    commands.push(cancelledInput.commandId);
    const beforeCancel = await history();
    await refresh();
    await operation(cancelledInput.commandId).getByRole('button', { name: '取消改标题', exact: true }).click();
    await expect(operation(cancelledInput.commandId)).toContainText('已取消');
    expect(await history()).toEqual(beforeCancel);
    expect(await originalAgent.tool('forkwise_execute_card_title', { ...cancelledInput, previewId: cancelledPreview.previewId }))
      .toMatchObject({ isError: true, structuredContent: { error: { code: 'PREVIEW_CANCELLED' } } });

    const former = await card('target-a');
    await operations.getByText('预先授权一次改标题', { exact: true }).click();
    await operations.getByLabel('执行 Agent').selectOption(originalAgent.id);
    await operations.getByLabel('目标卡片').selectOption('target-a');
    await operations.getByLabel('新标题', { exact: true }).fill('只改 A');
    await operations.getByRole('button', { name: '准备精确授权', exact: true }).click();
    const exact = operations.getByRole('article').filter({ hasText: '只改 A' });
    await exact.getByRole('button', { name: '核对卡面影响', exact: true }).click();
    await expect(exact).toContainText('卡面高度和布局不变');
    await exact.getByRole('button', { name: '仅授权 Agent 执行', exact: true }).click();
    await exact.getByRole('button', { name: '复制已授权的 MCP 参数', exact: true }).click();
    const exactPayload = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
    commands.push(exactPayload.commandId);
    expect(exactPayload).toMatchObject({ projectId, reference: formatCardReference(projectId, 'target-a'),
      expectedTitleVersion: former.versionId, title: '只改 A' });
    expect(exactPayload).not.toHaveProperty('previewId');
    const exactReceipt = await success(await originalAgent.tool('forkwise_execute_card_title', exactPayload));
    expect(exactReceipt).toMatchObject({ changedIds: ['target-a'], externalTitle: { status: 'applied', reference: exactPayload.reference } });
    expect((await card('target-a')).body).toEqual(former.body);
    expect(await card('target-b')).toEqual(other);
    await refresh();
    await expect(exact).toContainText('实际标题版本');

    const longTitle = Array.from({ length: 11 }, (_, index) => `第 ${index + 1} 行，用正式卡面观察换行高度`).join('\n');
    const blocked = await request('target-b', longTitle);
    const blockedPreview = await success(await originalAgent.tool('forkwise_preview_card_title', blocked));
    commands.push(blocked.commandId);
    await refresh();
    const beforeBlocked = await history();
    await operation(blocked.commandId).getByRole('button', { name: '核对卡面影响', exact: true }).click();
    await expect(operations.getByRole('alert')).toContainText('会改变卡片高度并移动附着批注');
    expect(await originalAgent.tool('forkwise_execute_card_title', { ...blocked, previewId: blockedPreview.previewId }))
      .toMatchObject({ isError: true, structuredContent: { error: { code: 'APPROVAL_REQUIRED' } } });
    expect(await history()).toEqual(beforeBlocked);
    expect((await workspace.state()).shapes![0]!.item).toEqual(note);

    await execute('thought.create', null, { id: 'private-other-end', title: '私有对侧', text: '不交付的正文', x: 900, y: 190 });
    const foreign = await card('private-other-end');
    await execute('shape.create', null, { id: 'authorized-group-member', content: { shapeType: 'rectangle', shortText: '组合成员' },
      pose: { x: 515, y: 205, width: 40, height: 55 } });
    const member = (await workspace.state()).shapes!.find(shape => shape.id === 'authorized-group-member')!;
    await execute('group.create', { groups: { 'title-group': null }, containment: { [former.item.id]: null, [member.item.id]: null } },
      { id: 'title-group', itemIds: [former.item.id, member.item.id] });
    const group = (await workspace.state()).groups!.find(value => value.id === 'title-group')!;
    const opposite = { kind: 'bound', itemId: foreign.item.id, side: 'left' };
    for (const [id, start] of [
      ['title-line', { kind: 'bound', itemId: former.item.id, side: 'bottom' }],
      ['group-line', { kind: 'bound', targetKind: 'group', itemId: group.itemId, side: 'bottom' }],
      ['fixed-top', { kind: 'bound', itemId: former.item.id, side: 'top' }],
    ] as const) await execute('connector.create', null, { id, start, end: opposite });

    const rename = await request('target-a', longTitle);
    const firstPreview = await success(await originalAgent.tool('forkwise_preview_card_title', rename));
    commands.push(rename.commandId);
    await refresh();
    await operation(rename.commandId).getByRole('button', { name: '核对卡面影响', exact: true }).click();
    await expect(operations.getByRole('alert')).toContainText('请先与此外部会话分享受影响的组合、成员及连线');
    const sharingRevision = (await workspace.state()).project.revision;
    const shared = await page.evaluate(async ({ url, sessionId, revision, members }) => {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json',
        'X-Forkwise-Workspace-Approval': sessionStorage.getItem('forkwise.workspaceApproval')!, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ action: 'share', sessionId, revision, targets: members, includeAdjacentConnectors: false }) });
      return { status: response.status, data: await response.json() };
    }, { url: `${projectPath}/external-shares`, sessionId: originalAgent.id, revision: sharingRevision,
      members: [{ kind: 'group', id: group.id }, { kind: 'connector', id: 'title-line' }, { kind: 'connector', id: 'group-line' }] });
    expect(shared.status, JSON.stringify(shared.data)).toBe(201);
    await operation(rename.commandId).getByRole('button', { name: '核对卡面影响', exact: true }).click();
    await expect(operation(rename.commandId).getByRole('button', { name: '定位连线 title-line', exact: true })).toBeVisible();
    await operation(rename.commandId).getByRole('button', { name: '仅授权 Agent 执行', exact: true }).click();
    await expect(operation(rename.commandId)).toContainText('已授权执行');
    const bound = (await workspace.state()).connectors!.find(line => line.id === 'title-line')!;
    await execute('connector.reconnect', bound.versionId, { id: bound.id, endpoint: 'start',
      value: { kind: 'bound', itemId: former.item.id, side: 'right' } });
    expect(await originalAgent.tool('forkwise_execute_card_title', { ...rename, previewId: firstPreview.previewId }))
      .toMatchObject({ isError: true, structuredContent: { error: { code: 'VERSION_CONFLICT' } } });
    expect(await readTitle('target-a')).toBe('只改 A');
    await operation(rename.commandId).getByRole('button', { name: '取消改标题', exact: true }).click();
    await expect(operation(rename.commandId)).toContainText('已取消');
    const preview = await success(await originalAgent.tool('forkwise_preview_card_title', rename));
    expect(preview.previewId).not.toBe(firstPreview.previewId);
    const submission = { ...rename, previewId: preview.previewId };
    await refresh();
    await operation(rename.commandId).getByRole('button', { name: '核对卡面影响', exact: true }).click();
    await expect(operation(rename.commandId)).toContainText(/卡面高度 \d+ → \d+/);
    await expect(operation(rename.commandId).getByRole('button', { name: '定位组合 title-group', exact: true })).toBeVisible();
    await expect(operation(rename.commandId).getByRole('button', { name: '定位连线 group-line', exact: true })).toBeVisible();
    await expect(operation(rename.commandId)).not.toContainText('fixed-top');
    await operation(rename.commandId).screenshot({ path: testInfo.outputPath('card-title-preview.png') });
    await operation(rename.commandId).getByRole('button', { name: '仅授权 Agent 执行', exact: true }).click();
    await expect(operation(rename.commandId)).toContainText('已授权执行');
    await execute('thought.title', other.versionId, { id: other.id, title: '无关修改' });
    const fixed = (await workspace.state()).connectors!.find(line => line.id === 'fixed-top')!;
    const unrelated = await execute('connector.style', fixed.versionId, { id: fixed.id, style: { color: '#ff0000' } });
    const connectors = (await workspace.state()).connectors;
    const route = `${workspace.origin}${projectPath}/external-operations`;
    // Let Chrome deliver the request and its real origin headers, then lose
    // only this write acknowledgement at the calling page.
    await page.evaluate(endpoint => {
      const send = window.fetch;
      window.fetch = async (input, init) => {
        const response = await send(input, init);
        if (response.url === endpoint && init?.method === 'POST' && typeof init.body === 'string' &&
            JSON.parse(init.body).action === 'execute') {
          window.fetch = send;
          await response.body?.cancel();
          throw new TypeError('丢失原改标题回应');
        }
        return response;
      };
    }, route);
    const receiveOwner = page.waitForResponse(response => response.url() === route && response.request().method() === 'POST' &&
      response.request().postDataJSON()?.action === 'execute');
    const [agentResult] = await Promise.all([
      originalAgent.tool('forkwise_execute_card_title', submission),
      operation(rename.commandId).getByRole('button', { name: '批准并执行', exact: true }).click(),
    ]);
    expect((await receiveOwner).status()).toBe(200);
    await expect(operations.getByRole('alert')).toContainText('丢失原改标题回应');
    const result = await success(agentResult);
    const query = { projectId, commandId: rename.commandId };
    const receipt = await success(await originalAgent.tool('forkwise_card_title_receipt', query));
    expect(receipt).toEqual(result);
    expect(receipt).toMatchObject({ revision: unrelated.revision + 1, commandId: rename.commandId,
      approvedBy: 'local-owner', externalTitle: { actor: { id: originalAgent.id, type: 'agent' }, title: { after: longTitle }, layout: {} } });
    expect(receipt.externalTitle.layout.afterHeight).toBeGreaterThan(receipt.externalTitle.layout.beforeHeight);
    expect(receipt.externalTitle.layout.connectors.map(({ id, end }: { id: string; end: string }) => [id, end]))
      .toEqual([['title-line', 'start'], ['group-line', 'start']]);
    expect(JSON.stringify(receipt)).not.toContain(foreign.id);
    expect(JSON.stringify(receipt)).not.toContain(foreign.item.id);
    expect((await workspace.state()).connectors).toEqual(connectors);
    expect((await card('target-a')).item.pose.height).toBe(receipt.externalTitle.layout.afterHeight);
    expect((await card('target-a')).body).toEqual(former.body);
    expect(await readTitle('target-b')).toBe('无关修改');
    expect((await workspace.state()).shapes![0]!.item).toEqual(note);
    expect(await peer.tool('forkwise_card_title_receipt', query)).toMatchObject({ isError: true, structuredContent: { error: { code: 'NOT_FOUND' } } });
    expect(await originalAgent.tool('forkwise_execute_card_title', { ...submission, title: '异请求' }))
      .toMatchObject({ isError: true, structuredContent: { error: { code: 'IDEMPOTENCY_MISMATCH' } } });

    await refresh();
    const record = operation(rename.commandId);
    await expect(record).toContainText('已有回执');
    await expect(record).toContainText(receipt.externalTitle.title.afterVersion);
    await record.getByRole('button', { name: '定位卡片', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page.locator(`.react-flow__node.selected[data-id="${former.item.id}"] .title-button`)).toContainText('第 11 行');
    const worldStart = (id: string) => page.locator(`.canvas-connector[data-connector-id="${id}"]`).evaluate((svg: SVGSVGElement) => {
      const start = svg.querySelector('path')!.getPointAtLength(0);
      return { x: start.x + parseFloat(svg.style.left), y: start.y + parseFloat(svg.style.top) };
    });
    for (const change of receipt.externalTitle.layout.connectors) await expect.poll(() => worldStart(change.id)).toEqual(change.after);
    const afterRename = await history();
    expect(afterRename.revision).toBe(receipt.revision);
    expect(afterRename.undo.at(-1)).toMatchObject({ id: rename.commandId, label: 'thought.title', approvedBy: 'local-owner' });
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect.poll(() => readTitle('target-a')).toBe('只改 A');
    expect((await card('target-a')).item.pose.height).toBe(receipt.externalTitle.layout.beforeHeight);
    for (const change of receipt.externalTitle.layout.connectors) await expect.poll(() => worldStart(change.id)).toEqual(change.before);
    await page.getByRole('button', { name: '重做', exact: true }).click();
    await expect.poll(() => readTitle('target-a')).toBe(longTitle);
    const final = await history();
    expect(final.revision).toBe(receipt.revision + 2);
    expect((await card('target-a')).item.pose.height).toBe(receipt.externalTitle.layout.afterHeight);
    for (const change of receipt.externalTitle.layout.connectors) await expect.poll(() => worldStart(change.id)).toEqual(change.after);
    expect((await workspace.state()).connectors).toEqual(connectors);

    await workspace.restart();
    await page.goto('about:blank');
    await workspace.open(page);
    await expect(page.locator('.thought-card .title-button').filter({ hasText: '第 11 行' })).toBeVisible();
    expect(await success(await originalAgent.tool('forkwise_execute_card_title', submission))).toEqual(receipt);
    await openAccess();
    await expect(operation(rename.commandId)).toContainText(receipt.externalTitle.title.afterVersion);
    await operation(rename.commandId).screenshot({ path: testInfo.outputPath('card-title-receipt.png') });
    const grant = dialog.locator('article').filter({ has: page.getByRole('heading', { name: '标题执行代理 有效', exact: true }) });
    await grant.getByRole('button', { name: '撤销授权', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: '标题执行代理 已撤销', exact: true })).toBeVisible();
    expect(await originalAgent.tool('forkwise_card_title_receipt', query)).toMatchObject({ isError: true });
    await close();
    expect(await history()).toEqual(final);
  } finally {
    try {
      const stopped = await Promise.allSettled(clients.map(async ({ client, transport, pid }) => {
        try { await client.close(); } finally { await transport.close(); }
        expect(transport.pid).toBeNull();
        if (pid !== null) {
          expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
          resources.push({ pid, reclaimed: true });
        }
      }));
      const errors = stopped.flatMap(result => result.status === 'rejected' ? [result.reason] : []);
      if (errors.length) throw new AggregateError(errors, '正式工作台改标题 stdio 清理失败');
    } finally {
      await testInfo.attach('card-title-resources', { contentType: 'application/json', body: JSON.stringify({ build, commands, resources }) });
    }
  }
});

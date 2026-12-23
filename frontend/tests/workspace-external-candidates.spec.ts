import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import { formatCanvasReference, parseCardReference } from '../../backend/src/mapping/card-reference';
import { captureSpatial } from '../../backend/src/mapping/frame-spatial';
import { createFrameCommand } from '../src/canvas-frame-commands';
import { expect, place, test } from './writing-board-fixture';
import { createTestProject } from './project-fixture';
import { openExternalAccess, openRename, selectProject } from './topbar-fixture';

test('同名项目切换后，授权选区、批准候选后的刷新和定位都跟随当前项目', async ({ page, workspace }) => {
  await place(page, '甲项目的卡片');
  const first = await workspace.state();
  await createTestProject(page, '乙项目');
  const rename = await openRename(page);
  await rename.getByLabel('项目名称').fill(first.project.name);
  await rename.getByRole('button', { name: '保存名称' }).click();
  await expect(rename).toBeHidden();
  const secondId = (await page.getByRole('tab', { selected: true }).getAttribute('data-project-id'))!;
  expect(secondId).not.toBe(first.project.id);
  await place(page, '乙项目的第一张卡', 180, 200);
  await place(page, '乙项目的第二张卡', 590, 200);
  await selectProject(page, first.project.id);
  await page.getByRole('button', { name: '甲项目的卡片', exact: true }).click();
  const dialog = await openExternalAccess(page);
  await dialog.getByLabel('Agent 名称').fill('只在甲项目输入');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await selectProject(page, secondId);
  await page.getByRole('button', { name: '乙项目的第二张卡', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 720 });
  await openExternalAccess(page);
  await expect(dialog.getByLabel('Agent 名称')).toHaveValue('');
  await dialog.getByLabel('Agent 名称').fill('乙项目候选');
  await dialog.getByRole('button', { name: '生成待授权凭据' }).click();
  const token = await dialog.getByLabel('待授权凭据').inputValue();
  await dialog.getByRole('button', { name: '审阅授权' }).click();
  await expect(dialog.getByRole('checkbox', { name: /甲项目的卡片/ })).toHaveCount(0);
  await expect(dialog.getByRole('checkbox', { name: /乙项目的第一张卡/ })).not.toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: /乙项目的第二张卡/ })).toBeChecked();
  await dialog.getByRole('checkbox', { name: /添加 AI 候选/ }).check();
  await dialog.getByRole('button', { name: '批准授权' }).click();
  await expect(dialog.getByRole('heading', { name: '乙项目候选 有效' })).toBeVisible();

  const commandId = crypto.randomUUID();
  const preview = await page.request.post(`${workspace.origin}/api/mapping/external-access/projects/${secondId}/candidate/preview`, {
    headers: { Authorization: `Bearer ${token}`, Origin: workspace.origin },
    data: { commandId, text: '乙项目的新候选', target: { x: 390, y: 450, frame: null }, sources: [] },
  });
  expect(preview.ok()).toBe(true);
  await dialog.getByRole('button', { name: '刷新候选记录' }).click();
  const operation = dialog.getByRole('article', { name: `AI 候选 ${commandId}` });
  await operation.getByRole('button', { name: '选中这段内容' }).click();
  // Hold periodic synchronization so only the approval callback can refresh the canvas.
  const projectPath = `/api/mapping/projects/${secondId}`;
  let resume!: () => void;
  const held = new Promise<void>(resolve => { resume = resolve; });
  await page.route(`**${projectPath}/changes?*`, async route => { await held; await route.continue(); });
  try {
    const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === projectPath + '/map', { timeout: 5000 });
    await operation.getByRole('button', { name: '批准并添加到画布' }).click();
    expect((await refreshed).ok()).toBe(true);
    await operation.getByRole('button', { name: '定位候选卡' }).click();
    await expect(dialog).toBeHidden();
    const candidate = page.getByRole('article').filter({ hasText: '乙项目的新候选' });
    await expect(candidate).toBeFocused();
    await expect(candidate.getByRole('button', { name: '查看外部 AI 候选来源' })).toBeVisible();
    await expect.poll(() => candidate.evaluate(card => {
      const box = card.getBoundingClientRect();
      return card.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }), { timeout: 3000 }).toBe(true);
    await expect(page.getByRole('tab', { selected: true })).toHaveAttribute('data-project-id', secondId);
  } finally { resume(); }
  expect(await (await page.request.get(`${workspace.origin}/api/mapping/projects/${first.project.id}`)).json()).toEqual(first);
  // 工具仍在等待落点时，候选的来源按钮也应只打开来源。
  await page.getByRole('button', { name: '卡片', exact: true }).click();
  await page.getByRole('button', { name: '查看外部 AI 候选来源' }).click();
  await expect(page.getByRole('dialog', { name: '外部 AI 候选来源' })).toBeVisible();
  expect((await (await page.request.get(`${workspace.origin}${projectPath}`)).json()).cards).toHaveLength(3);
});

test('正式工作台选中并批准候选，编译 MCP 竞交与回执恢复只建一卡一步', async ({ page, workspace }, testInfo) => {
  const backend = resolve('../backend');
  const build = JSON.parse(readFileSync(resolve(backend, 'dist/workspace/build-info.json'), 'utf8'));
  const projectId = (await workspace.state()).project.id;
  const run = (type: string, expected: unknown, payload: object) => workspace.execute(page, {
    projectId, commandId: crypto.randomUUID(), type, expected, payload,
  });
  const history = async () => (await page.request.get(`${workspace.origin}/api/mapping/projects/${projectId}/history`)).json();
  const dialog = page.getByRole('dialog', { name: '外部 Agent 授权' });
  const operations = dialog.getByRole('region', { name: '外部 AI 候选记录' });
  const closeAccess = () => dialog.getByRole('button', { name: '关闭', exact: true }).click();

  const client = new Client({ name: 'workspace-stdio-candidates', version: '1.0.0' });
  let transport: StdioClientTransport | undefined, pid: number | null = null;
  const resourceLog = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
  const evidence: Record<string, unknown> = { build };
  const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
  async function ok(name: string, args: Record<string, unknown> = {}) {
    const reply = await call(name, args);
    expect(reply.isError, JSON.stringify(reply.content)).toBeFalsy();
    return (reply.structuredContent as { response: any }).response;
  }

  try {
    const outerRequest = createFrameCommand(await workspace.state(), [], { x: 80, y: 100, width: 1050, height: 690 });
    await workspace.execute(page, { ...outerRequest, payload: { ...outerRequest.payload, parentId: null } });
    const outerState = await workspace.state();
    const outer = outerState.frames!.find(row => row.id === outerRequest.payload.id)!;
    const frameRequest = createFrameCommand(outerState, [], { x: 120, y: 145, width: 910, height: 590 });
    await workspace.execute(page, { ...frameRequest, placement: { expected: captureSpatial(outerState, { itemIds: [] }) },
      payload: { ...frameRequest.payload, parentId: outer.id } });
    const frame = (await workspace.state()).frames!.find(row => row.id === frameRequest.payload.id)!;
    const sourceTitle = '候选的合成原卡 ' + '甲'.repeat(135) + ' 可回查的标题尾部';
    await run('thought.create', null, { id: 'candidate-source', title: sourceTitle, text: '可回查的已保存原文', x: 165, y: 230 });
    await run('thought.create', null, { id: 'scope-secret', title: '不足权限原卡名称', text: '不足权限原卡正文', x: 1320, y: 250 });
    const initial = await workspace.state();
    const source = initial.cards.find(row => row.id === 'candidate-source')!;
    const denied = initial.cards.find(row => row.id === 'scope-secret')!;
    await run('connector.create', null, { id: 'candidate-existing-line', start: { kind: 'bound', itemId: source.item.id, side: 'right' },
      end: { kind: 'free', point: { x: 590, y: 145 } } });
    await page.reload();
    await expect(page.getByRole('button', { name: source.title, exact: true })).toBeVisible();
    await openExternalAccess(page);
    await dialog.getByLabel('Agent 名称').fill('候选提交验证');
    await dialog.getByRole('button', { name: '生成待授权凭据' }).click();
    const token = await dialog.getByLabel('待授权凭据').inputValue();
    transport = new StdioClientTransport({ command: process.execPath, args: ['dist/src/mcp.js'], cwd: backend,
      env: { PATH: process.env.PATH ?? '', FORKWISE_URL: workspace.origin, FORKWISE_AGENT_TOKEN: token }, stderr: 'pipe' });
    await client.connect(transport);
    pid = transport.pid;
    if (resourceLog) appendFileSync(resourceLog, `${JSON.stringify({ event: 'mcp-spawn', pid, directory: workspace.directory })}\n`);
    const { id: sessionId } = await ok('forkwise_request_external_access', { scope: {
      objects: { kind: 'cards', cardIds: [source.id] }, actions: ['card.read', 'canvas.read', 'candidate.add'],
    } });
    await dialog.getByRole('button', { name: '刷新', exact: true }).click();
    await dialog.getByRole('button', { name: '审阅授权' }).click();
    await dialog.getByRole('button', { name: '批准授权' }).click();
    await expect(dialog.getByRole('heading', { name: '候选提交验证 有效' })).toBeVisible();
    expect(await ok('forkwise_external_access')).toMatchObject({ effective: { confirmation: expect.arrayContaining([
      { action: 'candidate.add', requirement: 'per_operation', available: true },
    ]) } });
    await closeAccess();
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: outer.name, exact: true }).click();
    await page.getByRole('button', { name: '分享选区给外部 Agent', exact: true }).click();
    const share = page.getByRole('dialog', { name: '分享选区给外部 Agent' });
    await share.getByLabel('接收会话').selectOption(sessionId);
    await share.getByRole('button', { name: '核对分享范围' }).click();
    await expect(share.getByRole('list', { name: '将分享的已保存对象' })).toContainText(source.title);
    await share.getByRole('button', { name: '确认分享' }).click();
    const shareId = await share.getByLabel('分享编号').inputValue();
    await share.getByRole('button', { name: '关闭', exact: true }).click();

    const oldState = await workspace.state(), oldHistory = await history();
    const paragraph = '外部 Agent 写下这段合成研究文字。\n请勿把结论当成原作者的话。';
    const frameRef = formatCanvasReference(projectId, { kind: 'frame', id: frame.id });
    const sourceRef = formatCanvasReference(projectId, { kind: 'card', id: source.id });
    const input = { projectId, commandId: crypto.randomUUID(), text: paragraph, target: { x: 515, y: 320, frame: frameRef, shareId },
      sources: [
        { kind: 'card', reference: sourceRef, part: 'body', version: source.body.versionId },
        { kind: 'card', reference: sourceRef, part: 'title', version: source.versionId },
        { kind: 'card', reference: formatCanvasReference(projectId, { kind: 'card', id: denied.id }), part: 'title', version: denied.versionId },
        { kind: 'pdf', reference: 'https://example.invalid/not-a-local-pdf', version: 'unavailable', firstPage: 1, lastPage: 2 },
      ] };
    const preview = await ok('forkwise_preview_candidate', input);
    const submission = { projectId, commandId: input.commandId, previewId: preview.previewId };
    const operation = operations.getByRole('article', { name: `AI 候选 ${input.commandId}`, exact: true });
    await openExternalAccess(page);
    await expect(operation.getByLabel('待添加段落')).toHaveJSProperty('textContent', paragraph);
    await expect(operation).toContainText(`目标位置（515, 320） · 分区 ${frame.name}`);
    await expect(operation).toContainText('外层分区');
    await expect(operation).toContainText(formatCanvasReference(projectId, { kind: 'frame', id: outer.id }));
    await expect(operation).toContainText(source.body.versionId);
    await expect(operation.getByLabel('保存的标题版本')).toHaveJSProperty('textContent', sourceTitle);
    await expect(operation).toContainText('未能核验指定 PDF 原件和页段');
    await expect(operation).not.toContainText('不足权限原卡名称');
    await expect(operation).not.toContainText('example.invalid');
    await expect(operation.getByRole('button', { name: '仅批准 Agent 添加' })).toHaveCount(0);
    await operation.screenshot({ path: testInfo.outputPath('candidate-preview.png') });
    expect(await call('forkwise_execute_candidate', submission)).toMatchObject({
      isError: true, structuredContent: { error: { code: 'APPROVAL_REQUIRED' } },
    });
    await operation.getByRole('button', { name: '选中这段内容' }).click();
    await expect(operation).toContainText('已选中这段内容，待本人批准');
    expect(await call('forkwise_execute_candidate', submission)).toMatchObject({
      isError: true, structuredContent: { error: { code: 'APPROVAL_REQUIRED' } },
    });
    expect(await history()).toEqual(oldHistory);
    await operation.getByRole('button', { name: '仅批准 Agent 添加' }).click();
    await expect(operation.getByRole('button', { name: '添加到画布', exact: true })).toBeEnabled();
    expect(await history()).toEqual(oldHistory);

    // Both clients submit, and both successful response deliveries are dropped.
    await page.evaluate(() => {
      const send = window.fetch.bind(window);
      window.fetch = async (resource, init) => {
        const response = await send(resource, init);
        if (typeof resource === 'string' && resource.endsWith('/external-candidates') &&
          typeof init?.body === 'string' && JSON.parse(init.body).action === 'execute' && response.ok) {
          await response.text();
          throw new TypeError('测试丢弃已写入的候选回执');
        }
        return response;
      };
    });
    const receive = transport.onmessage!;
    let sawDroppedResult = false;
    transport.onmessage = message => {
      if ('result' in message &&
          (message.result.structuredContent as { response?: { commandId?: string } } | undefined)?.response?.commandId === input.commandId) {
        sawDroppedResult = true;
        transport!.onmessage = receive;
        return;
      }
      receive(message);
    };
    const lost = client.callTool({ name: 'forkwise_execute_candidate', arguments: submission }, undefined, { timeout: 3000 });
    await Promise.all([
      operation.getByRole('button', { name: '添加到画布', exact: true }).click(), expect(lost).rejects.toThrow('Request timed out'),
    ]);
    expect(sawDroppedResult).toBe(true);
    await expect(operations.getByRole('alert')).toContainText('测试丢弃已写入的候选回执');
    const receipt = await ok('forkwise_execute_candidate', submission);
    expect(await ok('forkwise_execute_candidate', submission)).toEqual(receipt);
    expect(await ok('forkwise_candidate_receipt', { projectId, commandId: input.commandId })).toEqual(receipt);
    expect(receipt).toMatchObject({ approvedBy: 'local-owner', externalCandidate: { action: 'candidate.add', actor: { id: sessionId },
      target: { x: 515, y: 320, frame: frameRef }, versions: { containment: expect.any(String) } } });
    const candidateId = parseCardReference(receipt.externalCandidate.reference).cardId;
    await operations.getByRole('button', { name: '刷新候选记录' }).click();
    await operation.getByRole('button', { name: '定位候选卡' }).click();
    await expect(dialog).not.toBeVisible();
    const candidate = page.locator(`.react-flow__node[data-id="${receipt.externalCandidate.itemId}"]`);
    await expect(candidate).toBeVisible();
    await expect(candidate).toHaveClass(/selected/);
    const saved = (await workspace.state()).cards.find(row => row.id === candidateId)!;
    expect(saved).toMatchObject({ item: { id: receipt.externalCandidate.itemId, pose: { x: 515, y: 320 } },
      body: { blocks: [{ type: 'text', text: paragraph }] }, aiOrigin: { mode: 'real', external: { approvedBy: 'local-owner', agent: { id: sessionId },
        sources: [{ kind: 'card', reference: sourceRef, version: source.body.versionId }, { kind: 'card', reference: sourceRef, version: source.versionId }],
        gaps: [{ reason: 'unverified' }, { reason: 'pdf-unverified' }] } } });
    const after = await workspace.state(), finalHistory = await history();
    expect(after.cards.filter(row => row.id !== candidateId)).toEqual(oldState.cards);
    expect(after.connectors).toEqual(oldState.connectors);
    expect(after.containment?.find(row => row.id === saved.item.id)?.parent).toEqual({ kind: 'frame', id: frame.id });
    expect(finalHistory.undo).toHaveLength(oldHistory.undo.length + 1);
    expect(finalHistory.undo.at(-1)).toMatchObject({ id: input.commandId, target: { id: candidateId }, approvedBy: 'local-owner' });
    const reopened = await ok('forkwise_open_workspace_share', { projectId, shareId });
    const shared = await ok('forkwise_read_workspace_share', { projectId, shareId, query: { view: 'selection', snapshot: reopened.snapshot } });
    expect(JSON.stringify(shared)).not.toContain(candidateId);

    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect(candidate).toHaveCount(0);
    await page.getByRole('button', { name: '重做', exact: true }).click();
    await expect(candidate).toBeVisible();
    expect((await workspace.state()).cards.find(row => row.id === candidateId)?.aiOrigin).toEqual(saved.aiOrigin);
    expect((await workspace.state()).containment?.find(row => row.id === saved.item.id)?.parent).toEqual({ kind: 'frame', id: frame.id });

    await run('body.edit', source.body.versionId, { id: source.id, blocks: [{ ...source.body.blocks[0], text: '原卡后来编辑过的正文' }] });
    await run('thought.title', source.versionId, { id: source.id, title: '原卡后来改过的标题' });
    await workspace.restart();
    await page.goto('about:blank');
    await workspace.open(page);
    expect(await ok('forkwise_execute_candidate', submission)).toEqual(receipt);
    await candidate.getByRole('button', { name: '查看外部 AI 候选来源' }).click();
    const provenance = page.getByRole('dialog', { name: '外部 AI 候选来源' });
    await expect(provenance).toContainText('批准人 local-owner');
    await expect(provenance).toContainText(receipt.externalCandidate.displayVersion);
    await expect(provenance).toContainText(source.body.versionId);
    await expect(provenance).toContainText('来源缺口');
    await provenance.getByRole('button', { name: '查看保存的标题版本' }).click();
    await expect(provenance.getByLabel('保存的标题版本')).toHaveJSProperty('textContent', sourceTitle);
    await provenance.getByRole('button', { name: '查看保存的正文版本' }).click();
    await expect(provenance.getByLabel('保存的正文版本')).toHaveText('可回查的已保存原文');
    await provenance.screenshot({ path: testInfo.outputPath('candidate-provenance.png') });
    await provenance.getByRole('button', { name: '关闭', exact: true }).click();
    await openExternalAccess(page);
    await dialog.getByRole('button', { name: '撤销授权', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: '候选提交验证 已撤销' })).toBeVisible();
    expect(await call('forkwise_candidate_receipt', { projectId, commandId: input.commandId })).toMatchObject({ isError: true });
    await closeAccess();
    const revision = (await workspace.state()).project.revision;
    const archive = await page.request.get(`${workspace.origin}/api/mapping/projects/${projectId}/export.package?revision=${revision}`);
    expect(archive.ok()).toBe(true);
    await workspace.execute(page, { commandId: crypto.randomUUID(), projectId: crypto.randomUUID(), type: 'project.import', expected: null,
      payload: { name: '候选来源副本', base64: (await archive.body()).toString('base64'), workspaceDirectory: { mode: 'default' } } });
    await page.reload();
    const restoredTab = page.getByRole('tab', { name: '候选来源副本', exact: true });
    await expect(restoredTab).toBeVisible();
    await restoredTab.click();
    await expect(restoredTab).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('button', { name: '查看外部 AI 候选来源' }).click();
    await expect(provenance).toContainText(sourceRef);
    await expect(provenance.getByRole('button', { name: '定位原卡当前位置' })).toHaveCount(0);
    await provenance.getByRole('button', { name: '查看保存的标题版本' }).click();
    await expect(provenance.getByLabel('保存的标题版本')).toHaveJSProperty('textContent', sourceTitle);
    await provenance.getByRole('button', { name: '查看保存的正文版本' }).click();
    await expect(provenance.getByLabel('保存的正文版本')).toHaveText('可回查的已保存原文');
    Object.assign(evidence, { projectId, commandId: input.commandId, candidateId, shareId, revision: receipt.revision,
      displayVersion: receipt.externalCandidate.displayVersion });
  } finally {
    try { await client.close(); } finally { await transport?.close(); }
    if (pid !== null) {
      expect(transport?.pid).toBeNull();
      expect(() => process.kill(pid!, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
      if (resourceLog) appendFileSync(resourceLog, `${JSON.stringify({ event: 'mcp-closed', pid, directory: workspace.directory })}\n`);
      Object.assign(evidence, { mcp: { pid, reclaimed: true } });
    }
    await testInfo.attach('candidate-resources', { contentType: 'application/json', body: JSON.stringify(evidence) });
  }
});

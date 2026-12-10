import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createCanvas, loadImage } from '../../backend/node_modules/@napi-rs/canvas/index.js';
import { pdf } from '../../backend/tests/fixtures/pdf';
import { formatCardReference, formatPdfReference, parseCardReference } from '../../backend/src/mapping/card-reference';
import { captureSpatial } from '../../backend/src/mapping/frame-spatial';
import { createFrameCommand } from '../src/canvas-frame-commands';
import type { ProjectState } from '../src/api';
import { realCodexConfigured, withExternalCodex } from './external-codex-fixture';
import { createTestProject } from './project-fixture';
import { expect, test } from './writing-board-fixture';

const tools = [
  'forkwise_external_access', 'forkwise_request_external_access', 'forkwise_list_workspace_projects',
  'forkwise_list_workspace_shares', 'forkwise_read_workspace_share', 'forkwise_search_shared_cards',
  'forkwise_preview_card_title', 'forkwise_execute_card_title', 'forkwise_card_title_receipt',
  'forkwise_preview_canvas_layout', 'forkwise_execute_canvas_layout', 'forkwise_canvas_layout_receipt',
  'forkwise_preview_candidate', 'forkwise_execute_candidate', 'forkwise_candidate_receipt',
  'forkwise_read_pdf_segment', 'forkwise_open_workspace_share', 'forkwise_prepare_selection_export', 'forkwise_download_selection_export',
] as const;
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const cardIds = ['cli-a', 'cli-b', 'cli-c', 'cli-d', 'cli-e', 'cli-f'];
const forbidden = ['PRIVATE_OVERLAP', 'PRIVATE_ADJACENT', 'PRIVATE_OTHER_PROJECT', 'PRIVATE_LEFT', 'PRIVATE_RIGHT',
  'PRIVATE_PREVIOUS', 'PRIVATE_NEXT', 'PRIVATE_OTHER_ATTACHMENT', 'cli-private-image'];
const actions = ['card.read', 'canvas.read', 'card.title', 'canvas.layout', 'candidate.add', 'pdf.segment', 'export.png', 'export.markdown'];
test.skip(!realCodexConfigured, '此专项需要显式提供真实 Codex 可执行文件及已授权的登录文件');
test.use({ screenshot: 'off', trace: 'off', video: 'off' });

test('真实 Codex CLI 与正式有窗工作台贯穿同一分享的五项能力', async ({ page, workspace, browser, headless }, testInfo) => {
  test.setTimeout(900_000);
  expect(headless).toBe(false);
  const build = JSON.parse(readFileSync(resolve('../backend/dist/workspace/build-info.json'), 'utf8'));
  // Archive only explicit evidence in native/. Default Playwright failure context can include form values.
  const evidence = testInfo.outputPath('native');
  const { id: projectId, name: projectName } = (await workspace.state()).project;
  const projectPath = `/api/mapping/projects/${projectId}`;
  const external = `/api/mapping/external-access/projects/${projectId}`;
  const state = async (): Promise<ProjectState> => (await page.request.get(workspace.origin + projectPath)).json();
  const history = async () => (await page.request.get(workspace.origin + projectPath + '/history')).json();
  const apply = (type: string, payload: object, expected: unknown = null, targetProject = projectId) =>
    workspace.execute(page, { commandId: crypto.randomUUID(), projectId: targetProject, type, expected, payload });
  const card = async (id: string) => (await state()).cards.find(item => item.id === id)!;
  const dialog = page.getByRole('dialog', { name: '外部 Agent 授权' });
  const navigation = page.getByRole('button', { name: '项目导航', exact: true });
  const openAccess = async () => {
    if (await navigation.getAttribute('aria-expanded') !== 'true') await navigation.click();
    await page.getByRole('button', { name: '外部 Agent 授权', exact: true }).click();
    await expect(dialog).toBeVisible();
  };
  const closeAccess = async () => {
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    if (await navigation.getAttribute('aria-expanded') === 'true') await navigation.click();
  };
  const endpoint = (path: string, credential: string, data?: object) => fetch(workspace.origin + path, {
    method: data ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + credential, ...(data && { Origin: workspace.origin, 'Content-Type': 'application/json' }) },
    body: data ? JSON.stringify(data) : undefined,
  });
  const locateReference = async (reference: string) => {
    await page.getByRole('button', { name: '打开卡片引用', exact: true }).click();
    const location = page.getByRole('dialog', { name: '打开卡片引用', exact: true });
    await location.getByLabel('卡片引用', { exact: true }).fill(reference);
    await location.getByRole('button', { name: '打开', exact: true }).click();
    return location;
  };

  const excerptText = 'SHARED_PDF_SEGMENT';
  const pageText = 'PRIVATE_LEFT ' + excerptText + ' PRIVATE_RIGHT';
  const range = { start: pageText.indexOf(excerptText), end: pageText.indexOf(excerptText) + excerptText.length };
  const pdfBytes = Buffer.from(pdf(['PRIVATE_PREVIOUS', pageText, 'PRIVATE_NEXT']));
  const privatePdfBytes = Buffer.from(pdf(['PRIVATE_OTHER_ATTACHMENT']));
  const pdfAsset = 'cli-pdf-original';
  await apply('asset.save', { id: pdfAsset, name: '合成报表.pdf', mime: 'application/pdf', kind: 'file', base64: pdfBytes.toString('base64') });
  await apply('asset.save', { id: 'cli-private-pdf', name: '另一个合成附件.pdf', mime: 'application/pdf', kind: 'file',
    base64: privatePdfBytes.toString('base64') });
  const positions = [[115, 160], [465, 130], [120, 345], [480, 335], [125, 550], [490, 530]];
  for (const [index, id] of cardIds.entries()) {
    const [x, y] = positions[index]!;
    await apply('thought.create', { id, title: index < 2 ? '同名观察' : '合成观察 ' + id,
      text: index === 0 ? '同名观察 · 合成蓝色刻度' : index === 1 ? '同名观察 · 合成橙色刻度' : `合成正文 ${id}`, x, y,
      ...(index === 0 && { attachment: { assetId: pdfAsset, name: '合成报表.pdf' } }) });
  }
  await apply('card.attachment.add', { id: 'cli-b', assetId: 'cli-private-pdf', name: '另一个合成附件.pdf' }, { attachments: null });
  await apply('card.appearance', { id: 'cli-a', titleColor: '#f3dfe5', showPreview: true });
  await apply('tag.create', { id: 'cli-blue-tag', cardId: 'cli-a', name: '合成蓝标' }, { cardTags: null });
  await apply('thought.create', { id: 'cli-overlap', title: 'PRIVATE_OVERLAP', text: 'PRIVATE_OVERLAP_BODY', x: 115, y: 160 });
  await apply('card.appearance', { id: 'cli-overlap', titleColor: '#f7e9bd', showPreview: true });
  await apply('thought.create', { id: 'cli-adjacent', title: 'PRIVATE_ADJACENT', text: 'PRIVATE_ADJACENT_BODY', x: 115, y: 740 });
  for (const [id, color] of [['cli-visible-image', '#18d449'], ['cli-private-image', '#ed2312']] as const) {
    const surface = createCanvas(80, 40);
    const drawing = surface.getContext('2d');
    drawing.fillStyle = color;
    drawing.fillRect(0, 0, 80, 40);
    await apply('asset.save', { id, name: id + '.png', mime: 'image/png', base64: surface.toBuffer('image/png').toString('base64') });
    await apply('image.create', { id, content: { assetId: id, crop: { x: 0, y: 0, width: 1, height: 1 } },
      pose: { x: 825, y: 185, width: 110, height: 55, rotation: 0 } });
  }
  const seeded = await state();
  const chosen = seeded.cards.filter(item => cardIds.includes(item.id));
  const itemIds = [...chosen.map(item => item.item.id), seeded.images!.find(item => item.id === 'cli-visible-image')!.item.id];
  const frame = createFrameCommand(seeded, itemIds, { x: 67, y: 79, width: 1024, height: 650 });
  await workspace.execute(page, { ...frame, payload: { ...frame.payload, parentId: null },
    placement: { expected: captureSpatial(seeded, { itemIds }) } });
  await createTestProject(page, 'CLI 隔离第二项目');
  const otherProject = (await page.getByRole('tab', { selected: true }).getAttribute('data-project-id'))!;
  await apply('thought.create', { id: 'cli-other', title: 'PRIVATE_OTHER_PROJECT', text: 'PRIVATE_OTHER_PROJECT_BODY', x: 115, y: 170 }, null, otherProject);
  await page.getByRole('tab', { name: projectName, exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('project')).toBe(projectId);
  await page.reload();
  await expect.poll(async () => (await card('cli-a')).item.heightPolicy?.necessaryHeight).toBeGreaterThan(0);

  await openAccess();
  const label = '真实外部 Codex';
  await dialog.getByLabel('Agent 名称').fill(label);
  await dialog.getByLabel('从创建起有效的分钟数').fill('30');
  await dialog.getByRole('button', { name: '生成待授权凭据' }).click();
  let token: string;
  try {
    token = await dialog.getByLabel('待授权凭据').inputValue();
  } finally {
    await closeAccess();
  }
  await expect(dialog.getByLabel('待授权凭据')).toHaveCount(0);
  const titleCommand = crypto.randomUUID(), layoutCommand = crypto.randomUUID(), candidateCommand = crypto.randomUUID();
  const title = '蓝标观察';
  const sourceRef = formatCardReference(projectId, 'cli-a');
  const pdfRead = { projectId, reference: formatPdfReference(projectId, pdfAsset), version: hash(pdfBytes), page: 2 };
  const snapshots: Record<string, unknown> = { projectId, otherProject, build, browser: browser.version(), headed: !headless };

  await withExternalCodex(workspace.origin, evidence, token, tools, async ({ turn }) => {
    const scope = { objects: { kind: 'cards', cardIds }, actions, pdf: [
      { assetId: pdfAsset, version: pdfRead.version, firstPage: 2, lastPage: 2, range },
    ] };
    const request = await turn('01-request', `用 forkwise_request_external_access 提交下面完整参数，然后结束本轮等待本人批准。\n${JSON.stringify({ scope })}`);
    const application = request.find(row => row.call.name === 'forkwise_request_external_access');
    expect(application).toMatchObject({ call: { arguments: { scope } }, isError: false });
    const sessionId = application!.structuredContent!.response.id;
    await openAccess();
    await expect(dialog.getByLabel('待授权凭据')).toHaveCount(0);
    const session = dialog.locator('article').filter({ has: page.getByRole('heading', { name: new RegExp('^' + label + ' ') }) });
    await dialog.getByRole('button', { name: '刷新', exact: true }).click();
    await session.getByRole('button', { name: '审阅授权' }).click();
    await session.getByRole('button', { name: '核对 PDF 文本' }).click();
    await expect(session.locator('blockquote')).toHaveText(excerptText);
    await session.getByRole('button', { name: '批准授权' }).click();
    await expect(dialog.getByRole('heading', { name: label + ' 有效', exact: true })).toBeVisible();
    await closeAccess();
    const frameName = (await state()).frames!.find(item => item.id === frame.payload.id)!.name;
    await page.getByRole('button', { name: frameName, exact: true }).click();
    await page.getByRole('button', { name: '分享选区给外部 Agent', exact: true }).click();
    const share = page.getByRole('dialog', { name: '分享选区给外部 Agent' });
    await share.getByLabel('接收会话').selectOption(sessionId);
    await share.getByRole('button', { name: '核对分享范围' }).click();
    const members = share.getByRole('list', { name: '将分享的已保存对象' });
    for (const id of cardIds) await expect(members).toContainText(id);
    for (const marker of forbidden) await expect(members).not.toContainText(marker);
    await share.screenshot({ path: join(evidence, 'gui-share.png') });
    const confirmation = page.waitForResponse(result => result.url().endsWith('/external-shares') && result.status() === 201);
    await share.getByRole('button', { name: '确认分享' }).click();
    const shared = await (await confirmation).json();
    await share.getByRole('button', { name: '关闭', exact: true }).click();

    const selection = { projectId, shareId: shared.shareId };
    const query = { ...selection, query: { snapshot: shared.snapshot, text: '同名观察', tagIds: [] as string[] } };
    const tagged = { ...query, query: { ...query.query, tagIds: ['cli-blue-tag'] } };
    const beforeTitle = await card('cli-a');
    const untouchedTwin = await card('cli-b');
    const searchCalls = await turn('02-search-title-preview', [
      '先调用 forkwise_external_access 和 forkwise_list_workspace_projects，再实际调用两次 forkwise_search_shared_cards，分别使用下列参数。',
      JSON.stringify(query), JSON.stringify(tagged),
      `从第二次搜索蓝标唯一命中取 reference 和 titleVersion，作为原引用和 expectedTitleVersion，调用 forkwise_preview_card_title 把该卡改为「${title}」。项目 ${projectId}，commandId ${titleCommand}。只预览，等待本人处理。`,
    ].join('\n'));
    const result = (calls: typeof searchCalls, name: typeof tools[number], match = (_: Record<string, unknown>) => true) => {
      const row = calls.find(value => value.call.name === name && match(value.call.arguments));
      expect(row, name).toMatchObject({ isError: false, structuredContent: { response: expect.anything() } });
      return row!.structuredContent!.response;
    };
    const snapshotSearch = result(searchCalls, 'forkwise_search_shared_cards', args => JSON.stringify(args.query).includes('"tagIds":[]'));
    expect(snapshotSearch.items.map((item: { id: string }) => item.id).sort()).toEqual(['cli-a', 'cli-b']);
    expect(new Set(snapshotSearch.items.map((item: { reference: string }) => item.reference)).size).toBe(2);
    expect(JSON.stringify(snapshotSearch)).not.toContain('PRIVATE_');
    const tagSearch = result(searchCalls, 'forkwise_search_shared_cards', args => JSON.stringify(args.query).includes('cli-blue-tag'));
    expect(tagSearch.items).toMatchObject([{ id: 'cli-a', title: '同名观察', reference: sourceRef, titleVersion: beforeTitle.versionId }]);
    expect(tagSearch.items).toHaveLength(1);
    expect(result(searchCalls, 'forkwise_external_access')).toMatchObject({ id: sessionId, state: 'active', effective: { actions } });
    expect(JSON.stringify(result(searchCalls, 'forkwise_list_workspace_projects'))).not.toContain(otherProject);
    const titlePreview = result(searchCalls, 'forkwise_preview_card_title');
    const titleRequest = { projectId, commandId: titleCommand, reference: sourceRef, expectedTitleVersion: beforeTitle.versionId,
      title, previewId: titlePreview.previewId };
    expect(searchCalls.find(row => row.call.name === 'forkwise_preview_card_title')?.call.arguments)
      .toEqual({ projectId, commandId: titleCommand, reference: sourceRef, expectedTitleVersion: beforeTitle.versionId, title });
    await openAccess();
    const titleRow = dialog.getByRole('article', { name: '改标题 ' + titleCommand, exact: true });
    await expect(titleRow).toContainText('同名观察');
    await expect(titleRow).toContainText(sourceRef);
    await titleRow.getByRole('button', { name: '核对卡面影响', exact: true }).click();
    await titleRow.getByRole('button', { name: '仅授权 Agent 执行', exact: true }).click();
    await titleRow.screenshot({ path: join(evidence, 'gui-title-approved.png') });
    await closeAccess();

    const layoutRequest = { ...selection, commandId: layoutCommand, intent: { kind: 'two-columns',
      targets: cardIds.map(id => formatCardReference(projectId, id)), gap: 24 } };
    const layoutCalls = await turn('03-title-execute-layout-preview', [
      '本人已授权。实际调用 forkwise_execute_card_title，使用准确的原参数：' + JSON.stringify(titleRequest),
      '然后用 forkwise_preview_canvas_layout 预览这项两列整理，等本人批准，不执行整理：' + JSON.stringify(layoutRequest),
    ].join('\n'));
    const titleReceipt = result(layoutCalls, 'forkwise_execute_card_title');
    expect(titleReceipt).toMatchObject({ approvedBy: 'local-owner', externalTitle: { reference: sourceRef, status: 'applied' } });
    expect(await card('cli-a')).toMatchObject({ title, body: beforeTitle.body });
    expect(await card('cli-b')).toEqual(untouchedTwin);
    await locateReference(sourceRef);
    const titleNode = page.locator(`.react-flow__node[data-id="${beforeTitle.item.id}"]`);
    await expect(titleNode).toHaveClass(/selected/);
    await expect(titleNode).toContainText(title);
    const layoutPreview = result(layoutCalls, 'forkwise_preview_canvas_layout');
    expect(layoutPreview.diff.basis.targets).toHaveLength(6);
    const original = await state(), originalHistory = await history();
    await openAccess();
    const layoutSection = dialog.getByRole('region', { name: '选区整理记录' });
    const layoutRow = layoutSection.getByRole('article', { name: '选区整理 ' + layoutCommand, exact: true });
    await expect(layoutRow).toContainText('布局基准');
    await expect(layoutRow).toContainText('两列');
    await layoutRow.screenshot({ path: join(evidence, 'gui-layout-preview.png') });
    await layoutRow.getByRole('button', { name: '仅授权 Agent 执行整理' }).click();
    await closeAccess();
    const layoutApplied = await turn('04-layout-execute', [
      '实际执行本人批准的两列整理 forkwise_execute_canvas_layout：' + JSON.stringify({ ...layoutRequest, previewId: layoutPreview.previewId }),
      '然后从 forkwise_canvas_layout_receipt 取回该命令的持久回执：' + JSON.stringify({ projectId, commandId: layoutCommand }),
    ].join('\n'));
    const layoutReceipt = result(layoutApplied, 'forkwise_canvas_layout_receipt');
    expect(layoutReceipt).toEqual(result(layoutApplied, 'forkwise_execute_canvas_layout'));
    expect(layoutReceipt).toMatchObject({ approvedBy: 'local-owner', externalLayout: { actor: { id: sessionId }, diff: layoutPreview.diff } });
    const moved = await state();
    const positionsOf = (value: ProjectState) => value.cards.filter(item => cardIds.includes(item.id))
      .sort((a, b) => a.id.localeCompare(b.id)).map(item => [item.id, item.item.id, item.item.pose] as const);
    const poses = positionsOf(moved).map(([, , pose]) => pose);
    expect(positionsOf(moved)).not.toEqual(positionsOf(original));
    expect(new Set(poses.map(pose => pose.x)).size).toBe(2);
    expect(new Set(poses.map(pose => pose.y)).size).toBe(3);
    for (const [id, , pose] of positionsOf(moved)) {
      const change = layoutReceipt.externalLayout.diff.objects.find((row: { reference: string }) => row.reference === formatCardReference(projectId, id));
      if (change) expect(change.after.rect).toMatchObject({ x: pose.x, y: pose.y });
      else expect(pose).toEqual(positionsOf(original).find(([beforeId]) => beforeId === id)?.[2]);
    }
    expect(moved.cards.filter(item => !cardIds.includes(item.id))).toEqual(original.cards.filter(item => !cardIds.includes(item.id)));
    const appliedHistory = await history();
    expect(appliedHistory.undo).toHaveLength(originalHistory.undo.length + 1);
    expect(appliedHistory.undo.at(-1)).toMatchObject({ id: layoutCommand, approvedBy: 'local-owner', actor: { id: sessionId } });
    await openAccess();
    await expect(layoutRow).toContainText('项目修订 ' + layoutReceipt.revision);
    await layoutRow.getByRole('button', { name: '定位', exact: true }).first().click();
    await expect(dialog).not.toBeVisible();
    await page.screenshot({ path: join(evidence, 'gui-layout-applied.png') });
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await expect.poll(async () => positionsOf(await state())).toEqual(positionsOf(original));
    expect((await history()).redo.at(-1)).toMatchObject({ id: layoutCommand });

    const candidateSource = { kind: 'card', reference: sourceRef, part: 'body', version: beforeTitle.body.versionId };
    const candidateTarget = { x: 160, y: 790, frame: null };
    const candidateCalls = await turn('05-candidate-preview', [
      `用已查到的卡片正文「合成蓝色刻度」提出一句新合成观察，正文须有标记 CLI_NATIVE_CANDIDATE。调用 forkwise_preview_candidate 并使用以下参数，加上刚写的 text；只预览，等待本人选择和批准。`,
      JSON.stringify({ projectId, commandId: candidateCommand, target: candidateTarget, sources: [candidateSource] }),
    ].join('\n'));
    const candidatePreview = result(candidateCalls, 'forkwise_preview_candidate');
    const proposed = candidateCalls.find(row => row.call.name === 'forkwise_preview_candidate')!.call.arguments;
    expect(proposed).toMatchObject({ text: expect.stringContaining('CLI_NATIVE_CANDIDATE'), sources: [candidateSource], target: candidateTarget });
    const beforeCandidate = await state();
    await openAccess();
    const candidateRow = dialog.getByRole('article', { name: 'AI 候选 ' + candidateCommand, exact: true });
    await expect(candidateRow.getByLabel('待添加段落')).toHaveJSProperty('textContent', proposed.text);
    await expect(candidateRow).toContainText(beforeTitle.body.versionId);
    await candidateRow.getByRole('button', { name: '查看保存的正文版本' }).click();
    await expect(candidateRow.getByLabel('保存的正文版本')).toContainText('合成蓝色刻度');
    await candidateRow.getByRole('button', { name: '选中这段内容' }).click();
    await expect(candidateRow).toContainText('已选中这段内容，待本人批准');
    await candidateRow.getByRole('button', { name: '仅批准 Agent 添加' }).click();
    await candidateRow.screenshot({ path: join(evidence, 'gui-candidate-approved.png') });
    await closeAccess();
    const candidateCallsApplied = await turn('06-candidate-pdf', [
      '本人已选中并批准刚才显示的段落，实际调用 forkwise_execute_candidate：' +
        JSON.stringify({ projectId, commandId: candidateCommand, previewId: candidatePreview.previewId }),
      '然后实际调用 forkwise_read_pdf_segment，只读下面获准的页段：' + JSON.stringify(pdfRead),
    ].join('\n'));
    const candidateReceipt = result(candidateCallsApplied, 'forkwise_execute_candidate');
    expect(candidateReceipt).toMatchObject({ approvedBy: 'local-owner', externalCandidate: { status: 'applied' } });
    const candidateId = parseCardReference(candidateReceipt.externalCandidate.reference).cardId;
    const saved = await card(candidateId);
    expect(saved).toMatchObject({ body: { blocks: [{ type: 'text', text: proposed.text }] }, item: { pose: { x: 160, y: 790 } },
      aiOrigin: { mode: 'real', external: { approvedBy: 'local-owner', agent: { id: sessionId },
        selectionId: expect.any(String), sources: [candidateSource] } } });
    expect((await state()).cards.filter(item => item.id !== candidateId)).toEqual(beforeCandidate.cards);
    await openAccess();
    await candidateRow.getByRole('button', { name: '定位候选卡' }).click();
    await expect(page.locator(`.react-flow__node[data-id="${saved.item.id}"]`)).toHaveClass(/selected/);
    const excerpt = result(candidateCallsApplied, 'forkwise_read_pdf_segment');
    expect(excerpt).toMatchObject({ text: excerptText, range, page: 2, version: pdfRead.version });
    const directPdf = await endpoint(external + '/pdf-segment', token, { reference: excerpt.reference });
    expect(directPdf.status).toBe(200);
    expect(await directPdf.json()).toEqual(excerpt);
    const pdfDialog = await locateReference(excerpt.reference);
    const located = pdfDialog.getByRole('region', { name: 'PDF 页段核对' });
    await expect(located.locator('blockquote')).toHaveText(excerptText);
    await expect(located).toContainText('合成报表.pdf · 第 2 页');
    await located.screenshot({ path: join(evidence, 'gui-pdf-located.png') });
    const pdfOpened = page.waitForEvent('popup');
    await located.getByRole('button', { name: '在浏览器打开原件第 2 页' }).click();
    const pdfPage = await pdfOpened;
    await pdfPage.waitForURL(url => url.pathname.endsWith('/assets/' + pdfAsset + '/content') &&
      url.searchParams.get('version') === pdfRead.version && url.hash === '#page=2');
    await pdfPage.close();
    await pdfDialog.getByRole('button', { name: '取消', exact: true }).click();
    const exactPdf = { reference: pdfRead.reference, version: pdfRead.version, page: pdfRead.page };
    for (const input of [{ ...exactPdf, range: { start: range.start - 1, end: range.end } }, { ...exactPdf, page: 1 }, { ...exactPdf, page: 3 },
      { reference: formatPdfReference(projectId, 'cli-private-pdf'), version: hash(privatePdfBytes), page: 1 }]) {
      const denied = await endpoint(external + '/pdf-segment', token, input);
      expect(denied.status).toBe(403);
      expect(await denied.json()).toMatchObject({ code: 'PDF_SEGMENT_FORBIDDEN' });
    }

    const rendererPath = '**/workspace/selection-export-renderer';
    await page.route(rendererPath, route => route.abort());
    await page.reload();
    const pngRequestId = crypto.randomUUID(), mdRequestId = crypto.randomUUID();
    const exported = await turn('07-export-no-renderer', [
      '从 forkwise_open_workspace_share 重开原分享：' + JSON.stringify(selection),
      '用返回的新 snapshot，实际读取一次 forkwise_read_workspace_share 的 selection 视图，再用同一 snapshot 准备两个导出。',
      '先 forkwise_prepare_selection_export format markdown（requestId ' + mdRequestId + '），然后用同格式和实际 taskId 调用 forkwise_download_selection_export 取回 Markdown。',
      '先准备 PNG（format png，requestId ' + pngRequestId + '）。用 PNG 的 taskId 和 format png 调用下载工具，若 pending 则立即停止本轮等本人打开渲染页。',
    ].join('\n'));
    const opened = result(exported, 'forkwise_open_workspace_share');
    const listed = result(exported, 'forkwise_read_workspace_share');
    expect(listed.items.filter((item: { kind: string }) => item.kind === 'card').map((item: { id: string }) => item.id).sort()).toEqual(cardIds);
    expect(JSON.stringify(listed)).not.toContain(candidateId);
    const md = result(exported, 'forkwise_download_selection_export', args => args.format === 'markdown');
    const png = result(exported, 'forkwise_download_selection_export', args => args.format === 'png');
    expect(md).toMatchObject({ status: 'ready', revision: opened.revision, snapshot: opened.snapshot, shareId: shared.shareId });
    expect(png).toMatchObject({ status: 'pending', revision: md.revision, snapshot: md.snapshot, shareId: md.shareId, scopeDigest: md.scopeDigest });
    await page.unroute(rendererPath);
    await page.reload();
    const pngLookup = { projectId, taskId: png.taskId, format: 'png' };
    await expect.poll(async () => (await (await endpoint(external + '/exports/' + png.taskId + '?format=png', token)).json()).status).toBe('ready');
    const pngCalls = await turn('08-export-recover-renderer', '本人已重新打开渲染页。请实际调用 forkwise_download_selection_export 取回原任务 PNG：' + JSON.stringify(pngLookup));
    const picture = result(pngCalls, 'forkwise_download_selection_export');
    expect(picture).toMatchObject({ status: 'ready', revision: md.revision, snapshot: md.snapshot, shareId: md.shareId, scopeDigest: md.scopeDigest });
    expect(pngCalls.find(row => row.call.name === 'forkwise_download_selection_export')?.contentTypes).toEqual([{ type: 'image', mimeType: 'image/png' }]);
    const pngBytes = readFileSync(join(evidence, 'export-' + png.taskId + '.png'));
    const mdBytes = readFileSync(join(evidence, 'export-' + md.taskId + '.md'));
    for (const [meta, bytes] of [[picture, pngBytes], [md, mdBytes]] as const) {
      expect(meta.artifact).toMatchObject({ sha256: hash(bytes), bytes: bytes.length });
      const http = await endpoint(external + '/exports/' + meta.taskId + '?format=' + meta.format, token);
      expect(http.status).toBe(200);
      expect(Buffer.from((await http.json()).artifact.base64, 'base64')).toEqual(bytes);
    }
    const markdown = mdBytes.toString('utf8').replace(/\\(?=[_-])/g, '');
    for (const marker of [title, '合成蓝标', '合成蓝色刻度', '合成橙色刻度', '合成正文 cli-f', md.scopeDigest]) expect(markdown).toContain(marker);
    for (const marker of [...forbidden, 'CLI_NATIVE_CANDIDATE']) expect(markdown).not.toContain(marker);
    const image = await loadImage(pngBytes), canvas = createCanvas(image.width, image.height);
    const drawing = canvas.getContext('2d');
    drawing.drawImage(image, 0, 0);
    const pixels = drawing.getImageData(0, 0, image.width, image.height).data;
    const countColor = (r: number, g: number, b: number) => {
      let count = 0;
      for (let index = 0; index < pixels.length; index += 4)
        if (pixels[index] === r && pixels[index + 1] === g && pixels[index + 2] === b && pixels[index + 3] === 255) count++;
      return count;
    };
    const colors = { selectedCard: countColor(243, 223, 229), selectedImage: countColor(24, 212, 73),
      hiddenCard: countColor(247, 233, 189), hiddenImage: countColor(237, 35, 18) };
    expect(colors.selectedCard).toBeGreaterThan(100);
    expect(colors.selectedImage).toBeGreaterThan(100);
    expect(colors.hiddenCard).toBe(0);
    expect(colors.hiddenImage).toBe(0);
    await openAccess();
    await session.getByRole('button', { name: '撤销授权' }).click();
    await expect(dialog.getByRole('heading', { name: label + ' 已撤销', exact: true })).toBeVisible();
    const rejected = await turn('09-revoked', [
      '分别实际调用 forkwise_read_pdf_segment 和 forkwise_download_selection_export，核对撤销后的拒绝。收到拒绝后结束。',
      JSON.stringify({ projectId, reference: excerpt.reference }), JSON.stringify(pngLookup),
    ].join('\n'));
    for (const tool of ['forkwise_read_pdf_segment', 'forkwise_download_selection_export'])
      expect(rejected.find(row => row.call.name === tool)).toMatchObject({
        isError: true, structuredContent: { error: { code: 'EXTERNAL_ACCESS_INACTIVE' } },
      });
    for (const [path, data] of [[external + '/pdf-segment', { reference: excerpt.reference }],
      [external + '/exports/' + png.taskId + '?format=png', undefined]] as const)
      expect(await (await endpoint(path, token, data)).json()).toMatchObject({ code: 'EXTERNAL_ACCESS_INACTIVE' });
    Object.assign(snapshots, { sessionId, share: shared, opened, titleReceipt, layoutReceipt, candidateReceipt, excerpt,
      png: picture, markdown: md, pngPixels: { width: image.width, height: image.height, ...colors }, oneUndo: layoutCommand });
    writeFileSync(join(evidence, 'acceptance.json'), JSON.stringify(snapshots, null, 2) + '\n', { mode: 0o600 });
  });
});

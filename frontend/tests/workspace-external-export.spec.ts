import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createCanvas, loadImage } from '../../backend/node_modules/@napi-rs/canvas/index.js';
import Database from '../../backend/node_modules/better-sqlite3/lib/index.js';
import { Client } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import { captureSpatial } from '../../backend/src/mapping/frame-spatial';
import { EXPORT_CLAIM_PATH, EXPORT_COMPLETE_PATH } from '../../backend/src/mapping/external-export-contracts';
import { createFrameCommand } from '../src/canvas-frame-commands';
import { EXPORT_PADDING } from '../src/canvas-export-markers';
import { createTestProject } from './project-fixture';
import { expect, test } from './writing-board-fixture';

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const rendererPath = '**/workspace/selection-export-renderer';

test('外部 stdio 从同一快照取回两种成品，并在正式工作台恢复隔离 PNG 渲染', async ({ page, workspace }, testInfo) => {
  const backend = resolve('../backend');
  const build = JSON.parse(readFileSync(resolve(backend, 'dist/workspace/build-info.json'), 'utf8'));
  const { id: projectId, name: projectName } = (await workspace.state()).project;
  const apply = (type: string, payload: object, expected: unknown = null, project = projectId) =>
    workspace.execute(page, { commandId: crypto.randomUUID(), projectId: project, type, expected, payload });
  const history = async () => (await page.request.get(workspace.origin + '/api/mapping/projects/' + projectId + '/history')).json();
  const saveImage = async (id: string, colors: [string, string], project = projectId) => {
    const surface = createCanvas(80, 40), context = surface.getContext('2d');
    for (const [index, fill] of colors.entries()) {
      context.fillStyle = fill;
      context.fillRect(index * 40, 0, 40, 40);
    }
    const base64 = surface.toBuffer('image/png').toString('base64');
    await apply('asset.save', { id, name: id + '.png', mime: 'image/png', base64 }, null, project);
    return base64;
  };
  const chosenMedia = await saveImage('allowed-media', ['#af23dc', '#18d449']);
  const privateMedia = await saveImage('private-media', ['#ed2312', '#ed2312']);
  const framePose = { x: 60, y: 85, width: 850, height: 460 };
  const positions = { bottom: { x: 120, y: 170 }, top: { x: 275, y: 190 }, image: { x: 635, y: 210 } };
  const [bottomId, topId, privateId] = ['chosen-bottom', 'chosen-top', 'private-overlap-card'];
  for (const [id, title, text, point, color] of [
    [bottomId, '橘皮研究', '固定正文 A', positions.bottom, '#f3dfe5'],
    [topId, '双层观察', '固定正文 B', positions.top, '#dceee2'],
    [privateId, 'UNSELECTED_OVERLAP_CARD', 'UNSELECTED_PRIVATE_BODY', positions.bottom, '#f7e9bd'],
  ] as const) {
    await apply('thought.create', { id, title, text, ...point });
    await apply('card.appearance', { id, titleColor: color, showPreview: true });
  }
  await apply('tag.create', { id: 'chosen-tag', cardId: bottomId, name: '合成正文标签' }, { cardTags: null });
  const seeded = await workspace.state();
  const bottom = seeded.cards.find(card => card.id === bottomId)!;
  const top = seeded.cards.find(card => card.id === topId)!;
  const hidden = seeded.cards.find(card => card.id === privateId)!;
  await apply('body.edit', { id: bottomId, requiredAssetIds: ['private-media'], blocks: [
    { id: 'text-allowed', type: 'text', text: '固定正文 A · ![普通可见文本](https://example.invalid/DO_NOT_FETCH)' },
    { id: 'private-embedded-picture', type: 'image', assetId: 'private-media', name: 'private-media.png',
      mime: 'image/png', naturalWidth: 80, naturalHeight: 40, caption: '已写图注', alt: 'UNAUTHORIZED_ALT' },
  ] }, bottom.body.versionId);
  for (const [id, assetId, crop] of [
    ['chosen-image', 'allowed-media', { x: 0.5, y: 0, width: 0.5, height: 1 }],
    ['unselected-image', 'private-media', { x: 0, y: 0, width: 1, height: 1 }],
  ] as const) {
    await apply('image.create', { id, content: { assetId, crop }, pose: { ...positions.image, width: 120, height: 80, rotation: 0 } });
  }
  for (const [id, x] of [['chosen-shape-a', 635], ['chosen-shape-b', 770]] as const)
    await apply('shape.create', { id, content: { shapeType: 'rectangle', shortText: id }, pose: { x, y: 410, width: 120, height: 70 } });
  await apply('thought.create', { id: 'label-front', title: '最上层卡片', text: '前景卡片', x: 230, y: 275 });
  for (const [id, end, label] of [
    ['allowed-relation', top, '公开关系'],
    ['private-relation', hidden, 'PRIVATE_EDGE_LABEL'],
  ] as const) {
    await apply('connector.create', { id, start: { kind: 'bound', itemId: bottom.item.id, side: 'bottom' },
      end: { kind: 'bound', itemId: end.item.id, side: 'right' } });
    const line = (await workspace.state()).connectors!.find(value => value.id === id)!;
    await apply('connector.label', { id, label: { text: label, position: 0.5, fontSize: 20, color: '#9929ae', bold: true } }, line.versionId);
  }
  const before = await workspace.state();
  const image = before.images!.find(value => value.id === 'chosen-image')!;
  const itemIds = [bottom.item.id, top.item.id, image.item.id, ...before.shapes!.map(shape => shape.item.id),
    before.cards.find(card => card.id === 'label-front')!.item.id];
  const frame = createFrameCommand(before, itemIds, framePose);
  await workspace.execute(page, { ...frame, payload: { ...frame.payload, parentId: null },
    placement: { expected: captureSpatial(before, { itemIds }) } });
  // Legacy or package values can use general strings. Only established colors enter the render projection.
  const database = new Database(resolve(workspace.directory, 'workspace.sqlite'));
  try {
    database.prepare("UPDATE mapping_frames SET value=json_set(value, '$.background', ?) WHERE project_id=? AND id=?")
      .run('linear-gradient(red, blue)', projectId, frame.payload.id);
    database.prepare("UPDATE mapping_cards SET value=json_set(value, '$.appearance', json(?)) WHERE project_id=? AND id=?")
      .run(JSON.stringify({ id: 'legacy-appearance', versionId: crypto.randomUUID(), titleColor: 'tomato', showPreview: true }), projectId, 'label-front');
  } finally {
    database.close();
  }
  await workspace.execute(page, createFrameCommand(await workspace.state(), [], { x: 70, y: 610, width: 6000, height: 140 }));
  await createTestProject(page, '选区渲染的另一项目');
  const otherProject = (await page.getByRole('tab', { selected: true }).getAttribute('data-project-id'))!;
  await apply('thought.create', { id: 'private-other', title: 'OTHER_PROJECT_CONTENT', text: 'CROSS_PROJECT_PRIVATE', x: 100, y: 180 }, null, otherProject);
  await page.getByRole('tab', { name: projectName, exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('project')).toBe(projectId);
  await page.route(rendererPath, route => route.abort());
  await page.reload();

  const authorization = page.getByRole('dialog', { name: '外部 Agent 授权' });
  const navigation = page.getByRole('button', { name: '项目导航', exact: true });
  const openAccess = async () => {
    if (await navigation.getAttribute('aria-expanded') !== 'true') await navigation.click();
    await page.getByRole('button', { name: '外部 Agent 授权', exact: true }).click();
    await expect(authorization).toBeVisible();
  };
  const resourceLog = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
  const client = new Client({ name: 'workspace-selection-export-stdio', version: '1.0.0' });
  let transport: StdioClientTransport | undefined;
  let processId: number | null = null;
  const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
  const response = async (name: string, args: Record<string, unknown> = {}) => {
    const answer = await call(name, args);
    expect(answer.isError, JSON.stringify(answer.content)).toBeFalsy();
    return (answer.structuredContent as { response: any }).response;
  };
  const prepareName = 'forkwise_prepare_selection_export';
  const downloadName = 'forkwise_download_selection_export';
  const same = (taskId: string, format: string) => ({ projectId, taskId, format });
  const endpoint = (id = projectId) => workspace.origin + '/api/mapping/external-access/projects/' + id + '/exports';
  const receiptUrl = (task: string, format: string, id?: string) => endpoint(id) + '/' + task + '?format=' + format;
  const bearer = (token: string) => ({ Authorization: 'Bearer ' + token });
  const ownerComplete = (targetProject: string, taskId: string, completion: object) => page.evaluate(async ({ path, targetProject, taskId, completion }) => {
    const result = await fetch(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json',
        'X-Forkwise-Workspace-Approval': sessionStorage.getItem('forkwise.workspaceApproval')! },
      body: JSON.stringify({ ...completion, projectId: targetProject, taskId }),
    });
    return { status: result.status, body: await result.json() };
  }, { path: EXPORT_COMPLETE_PATH, targetProject, taskId, completion });
  const getBytes = async (taskId: string, format: 'png' | 'markdown') => {
    const result = await call(downloadName, same(taskId, format));
    expect(result.isError).toBeFalsy();
    const content = (result.content as { type: string; data?: string; text?: string; mimeType?: string }[])[0]!;
    const meta = (result.structuredContent as { response: any }).response;
    expect(meta.status).toBe('ready');
    expect(content.type).toBe(format === 'png' ? 'image' : 'text');
    const bytes = format === 'png' ? Buffer.from(content.data!, 'base64') : Buffer.from(content.text!, 'utf8');
    expect(meta.artifact).toMatchObject({ bytes: bytes.length, sha256: hash(bytes), mimeType: format === 'png' ? 'image/png' : 'text/markdown' });
    expect(meta.artifact).not.toHaveProperty('base64');
    return { bytes, meta };
  };

  try {
    await openAccess();
    await authorization.getByLabel('Agent 名称').fill('选区成品联验');
    await authorization.getByRole('button', { name: '生成待授权凭据' }).click();
    const token = await authorization.getByLabel('待授权凭据').inputValue();
    transport = new StdioClientTransport({ command: process.execPath, args: ['dist/src/mcp.js'], cwd: backend,
      env: { PATH: process.env.PATH ?? '', FORKWISE_URL: workspace.origin, FORKWISE_AGENT_TOKEN: token }, stderr: 'pipe' });
    await client.connect(transport);
    processId = transport.pid;
    if (resourceLog) appendFileSync(resourceLog, JSON.stringify({ event: 'mcp-spawn', pid: processId, directory: workspace.directory }) + '\n');
    expect((await client.listTools()).tools.map(tool => tool.name)).toEqual(expect.arrayContaining([prepareName, downloadName, 'forkwise_read_map']));
    await response('forkwise_request_external_access', { scope: {
      objects: { kind: 'project' }, actions: ['export.png', 'export.markdown'],
    } });
    await authorization.getByRole('button', { name: '刷新', exact: true }).click();
    await authorization.getByRole('button', { name: '审阅授权' }).click();
    await expect(authorization.getByRole('button', { name: '批准授权' })).toBeDisabled();
    await expect(authorization.getByText('导出选区需要启用', { exact: false })).toBeVisible();
    await authorization.getByRole('checkbox', { name: '查阅卡片', exact: true }).check();
    await authorization.getByRole('checkbox', { name: '查阅本人分享的非卡片对象', exact: true }).check();
    await authorization.getByRole('button', { name: '批准授权' }).click();
    const session = authorization.locator('article').filter({ has: page.getByRole('heading', { name: '选区成品联验 有效' }) });
    await expect(session).toBeVisible();
    await expect(session.getByText('导出 PNG', { exact: false })).toContainText('已开放');
    const sessionId = (await response('forkwise_external_access')).id;
    await authorization.getByRole('button', { name: '关闭', exact: true }).click();
    if (await navigation.getAttribute('aria-expanded') === 'true') await navigation.click();

    await page.getByRole('button', { name: '分区1', exact: true }).click();
    await page.getByRole('button', { name: '分享选区给外部 Agent', exact: true }).click();
    const modal = page.getByRole('dialog', { name: '分享选区给外部 Agent' });
    await modal.getByLabel('接收会话').selectOption(sessionId);
    await modal.getByLabel('包括获准卡片的一跳连线').check();
    await modal.getByRole('button', { name: '核对分享范围' }).click();
    const members = modal.getByRole('list', { name: '将分享的已保存对象' });
    await expect(members).toContainText('chosen-image');
    await expect(members).not.toContainText('unselected-image');
    await expect(members).not.toContainText('UNSELECTED_OVERLAP_CARD');
    const recorded = page.waitForResponse(result => result.url().endsWith('/external-shares') && result.status() === 201);
    await modal.getByRole('button', { name: '确认分享' }).click();
    const { shareId, snapshot, revision } = await (await recorded).json();
    await modal.getByRole('button', { name: '关闭', exact: true }).click();

    await apply('thought.title', { id: bottomId, title: '快照后改名' }, bottom.versionId);
    await expect(page.getByRole('button', { name: '快照后改名', exact: true })).toBeVisible();
    const historyBefore = await history();
    await page.getByRole('button', { name: '放大', exact: true }).click();
    await page.getByRole('tab', { name: '选区渲染的另一项目', exact: true }).click();
    await expect(page.getByRole('button', { name: 'OTHER_PROJECT_CONTENT', exact: true })).toBeVisible();

    const mdRequest = { projectId, shareId, snapshot, requestId: crypto.randomUUID(), format: 'markdown' };
    const pngRequest = { ...mdRequest, requestId: crypto.randomUUID(), format: 'png' };
    const markdown = await response(prepareName, mdRequest);
    const png = await response(prepareName, pngRequest);
    const second = await response(prepareName, { ...pngRequest, requestId: crypto.randomUUID() });
    expect(markdown).toMatchObject({ revision, snapshot, shareId, status: 'ready',
      coverage: { total: 9, included: 8, gaps: expect.arrayContaining(['restricted_relations', 'restricted_materials']) } });
    expect(png).toMatchObject({ revision, snapshot, shareId, scopeDigest: markdown.scopeDigest, status: 'pending',
      coverage: markdown.coverage, recovery: { path: '/?project=' + projectId } });
    expect(await response(prepareName, pngRequest)).toEqual(png);
    expect(await call(prepareName, { ...pngRequest, format: 'markdown' })).toMatchObject({
      isError: true, structuredContent: { error: { code: 'IDEMPOTENCY_MISMATCH' } },
    });
    const directPrepare = await fetch(endpoint(), { method: 'POST',
      headers: { ...bearer(token), Origin: workspace.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: pngRequest.requestId, shareId, snapshot, format: 'png' }) });
    expect(await directPrepare.json()).toEqual(png);
    expect(await response(downloadName, same(png.taskId, 'png'))).toEqual(png);
    expect((await fetch(receiptUrl(png.taskId, 'png', otherProject), { headers: bearer(token) })).status).toBe(403);
    expect((await fetch(receiptUrl(png.taskId, 'markdown'), { headers: bearer(token) })).status).toBe(404);
    const selfReported = await fetch(workspace.origin + EXPORT_COMPLETE_PATH, {
      method: 'POST', headers: { ...bearer(token), Origin: workspace.origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId, taskId: png.taskId, lease: crypto.randomUUID(), result: { status: 'ready', base64: privateMedia } }),
    });
    expect(selfReported.status).toBe(403);

    const md = await getBytes(markdown.taskId, 'markdown');
    const mdText = md.bytes.toString('utf8');
    expect(mdText).toContain('橘皮研究');
    expect(mdText).toContain('固定正文 A');
    expect(mdText).toContain('固定正文 B');
    expect(mdText).toContain('合成正文标签');
    expect(mdText).toContain('公开关系');
    expect(mdText).toContain('已写图注');
    expect(mdText).toContain('纳入 8 / 9 个分享对象');
    const frameSummary = mdText.split('## 分区\n\n')[1]!.split('\n## ')[0]!;
    expect(frameSummary).toContain('  - 橘皮研究');
    expect(frameSummary).toContain('  - 图片 chosen\\-image');
    expect(frameSummary).not.toContain('UNSELECTED');
    expect(mdText).toContain('超出分享范围的关系已省略');
    expect(mdText).toContain('revision：' + revision);
    expect(mdText).toContain('固定选区校验值：' + png.scopeDigest);
    for (const marker of ['![', 'UNAUTHORIZED_ALT', 'UNSELECTED_OVERLAP_CARD', 'UNSELECTED_PRIVATE_BODY',
      'PRIVATE_EDGE_LABEL', 'private-media', 'private-relation', 'OTHER_PROJECT_CONTENT', '快照后改名'])
      expect(mdText).not.toContain(marker);

    const rendererRequests: string[] = [];
    page.on('request', request => {
      if (request.frame().url().endsWith('/workspace/selection-export-renderer')) rendererRequests.push(request.url());
    });
    const claimResponse = page.waitForResponse(result => result.url().endsWith(EXPORT_CLAIM_PATH) && result.ok());
    const frameResponse = page.waitForResponse(result => result.url().endsWith('/workspace/selection-export-renderer') && result.ok());
    let allowCompletion!: () => void;
    const held = new Promise<void>(resolve => { allowCompletion = resolve; });
    let recordCompletion!: (completion: object) => void;
    const seenCompletion = new Promise<object>(resolve => { recordCompletion = resolve; });
    await page.route('**' + EXPORT_COMPLETE_PATH, async route => {
      const data = route.request().postDataJSON();
      if (data.taskId === png.taskId && route.request().frame().url().endsWith('/workspace/selection-export-renderer')) {
        recordCompletion(data);
        await held;
      }
      await route.continue();
    });
    await page.unroute(rendererPath);
    await page.reload();
    const rendererCsp = (await (await frameResponse).headerValue('content-security-policy'))!;
    expect(rendererCsp.split(';').find(directive => directive.trim().startsWith('connect-src '))?.trim())
      .toBe('connect-src ' + workspace.origin + EXPORT_CLAIM_PATH + ' ' + workspace.origin + EXPORT_COMPLETE_PATH);
    const assignment = await (await claimResponse).json();
    expect(assignment).toMatchObject({ taskId: png.taskId, projectId, scene: { project: { id: projectId, revision },
      cards: [{ id: bottomId, title: '橘皮研究' }, { id: topId, title: '双层观察' },
        { id: 'label-front', appearance: { titleColor: '#edf1fa' } }],
      frames: [{ id: frame.payload.id, background: null }],
      images: [{ id: 'chosen-image' }], connectors: [{ id: 'allowed-relation' }] },
      media: [{ id: 'allowed-media', mime: 'image/png', base64: chosenMedia }] });
    for (const marker of ['UNSELECTED', 'UNAUTHORIZED_ALT', 'private-overlap', 'private-media', 'private-relation', 'OTHER_PROJECT_CONTENT',
      '快照后改名', 'linear-gradient', 'tomato'])
      expect(JSON.stringify(assignment)).not.toContain(marker);
    let layerEvidence: { cardRank: number; labelRank: number } | undefined;
    try {
      const completion = await seenCompletion;
      const renderer = page.frames().find(value => value.url().endsWith('/workspace/selection-export-renderer'))!;
      layerEvidence = await renderer.evaluate(() => ({
        cardRank: Number(getComputedStyle([...document.querySelectorAll<HTMLElement>('.react-flow__node')]
          .find(node => node.textContent?.includes('最上层卡片'))!).zIndex),
        labelRank: Number(getComputedStyle(document.querySelector('.connector-label')!).zIndex),
      }));
      expect(layerEvidence.cardRank).toBeGreaterThanOrEqual(6);
      expect(layerEvidence.labelRank).toBe(layerEvidence.cardRank + 1);
      expect(await ownerComplete(projectId, second.taskId, completion)).toMatchObject({ status: 409,
        body: { code: 'EXPORT_RENDER_LEASE_INVALID' } });
      expect(await ownerComplete(otherProject, png.taskId, completion)).toMatchObject({ status: 404 });
      expect(await ownerComplete(projectId, png.taskId, { lease: assignment.lease, result: { status: 'ready', base64: 'QUJD' } }))
        .toMatchObject({ status: 422, body: { code: 'INVALID_EXPORT_PNG' } });
      await page.getByRole('tab', { name: projectName, exact: true }).click();
      await expect(page.getByRole('button', { name: '快照后改名', exact: true })).toBeVisible();
    } finally {
      allowCompletion();
    }
    await expect.poll(async () => (await response(downloadName, same(png.taskId, 'png'))).status).toBe('ready');
    const picture = await getBytes(png.taskId, 'png');
    expect(picture.meta).toMatchObject({ revision: md.meta.revision, shareId: md.meta.shareId, snapshot: md.meta.snapshot,
      scopeDigest: md.meta.scopeDigest });
    const directPng = await (await fetch(receiptUrl(png.taskId, 'png'), { headers: bearer(token) })).json();
    expect(Buffer.from(directPng.artifact.base64, 'base64')).toEqual(picture.bytes);
    expect(directPng.artifact.sha256).toBe(picture.meta.artifact.sha256);
    const directMd = await (await fetch(receiptUrl(markdown.taskId, 'markdown'), { headers: bearer(token) })).json();
    expect(Buffer.from(directMd.artifact.base64, 'base64')).toEqual(md.bytes);
    expect(rendererRequests.some(url => url.endsWith(EXPORT_CLAIM_PATH))).toBeTruthy();
    expect(rendererRequests.some(url => url.endsWith(EXPORT_COMPLETE_PATH))).toBeTruthy();
    expect(rendererRequests.filter(url => !url.startsWith(workspace.origin) || /\/assets\/.*\/content|\/map\?|DO_NOT_FETCH/.test(url))).toEqual([]);

    const decoded = await loadImage(picture.bytes);
    const canvas = createCanvas(decoded.width, decoded.height), ctx = canvas.getContext('2d');
    ctx.drawImage(decoded, 0, 0);
    expect(decoded.width).toBe(framePose.width + 2 * EXPORT_PADDING);
    expect(decoded.height).toBeGreaterThan(framePose.height + 2 * EXPORT_PADDING);
    expect(decoded.height).toBeLessThan(framePose.height + 2 * EXPORT_PADDING + 44);
    const origin = { x: EXPORT_PADDING - framePose.x, y: decoded.height - EXPORT_PADDING - framePose.height - framePose.y };
    const pixel = (x: number, y: number) => [...ctx.getImageData(origin.x + x, origin.y + y, 1, 1).data];
    expect(pixel(220, 177)).toEqual([243, 223, 229, 255]);
    expect(pixel(385, 198)).toEqual([220, 238, 226, 255]);
    expect(pixel(647, 232)).toEqual([24, 212, 73, 255]);
    expect(pixel(742, 268)).toEqual([24, 212, 73, 255]);
    expect(pixel(625, 232)).not.toEqual([24, 212, 73, 255]);
    expect(pixel(765, 232)).not.toEqual([24, 212, 73, 255]);
    const data = ctx.getImageData(0, 0, decoded.width, decoded.height).data;
    let forbiddenPixels = 0;
    let labelPixelsAboveFrontCard = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index] === 237 && data[index + 1] === 35 && data[index + 2] === 18 ||
          data[index] === 175 && data[index + 1] === 35 && data[index + 2] === 220 ||
          data[index] === 247 && data[index + 1] === 233 && data[index + 2] === 189) forbiddenPixels++;
    }
    for (let y = 278; y < 327; y++) for (let x = 350; x < 460; x++)
      if (pixel(x, y).slice(0, 3).join(',') === '153,41,174') labelPixelsAboveFrontCard++;
    expect(labelPixelsAboveFrontCard).toBeGreaterThan(10);
    expect(forbiddenPixels).toBe(0);
    writeFileSync(testInfo.outputPath('selection.png'), picture.bytes, { mode: 0o600 });
    writeFileSync(testInfo.outputPath('selection.md'), md.bytes, { mode: 0o600 });

    await page.getByRole('button', { name: '分区2', exact: true }).click();
    await page.getByRole('button', { name: '分享选区给外部 Agent', exact: true }).click();
    await modal.getByLabel('接收会话').selectOption(sessionId);
    await modal.getByRole('button', { name: '核对分享范围' }).click();
    const oversizedShare = page.waitForResponse(result => result.url().endsWith('/external-shares') && result.status() === 201);
    await modal.getByRole('button', { name: '确认分享' }).click();
    const oversized = await (await oversizedShare).json();
    await modal.getByRole('button', { name: '关闭', exact: true }).click();
    const tooWide = await response(prepareName, { projectId, shareId: oversized.shareId, snapshot: oversized.snapshot,
      requestId: crypto.randomUUID(), format: 'png' });
    await expect.poll(async () => (await response(downloadName, same(tooWide.taskId, 'png'))).status).toBe('failed');
    const oversizedResult = await response(downloadName, same(tooWide.taskId, 'png'));
    expect(oversizedResult).toMatchObject({ error: { code: 'EXPORT_SIZE_LIMIT', message: expect.stringContaining('缩小选区') } });
    expect(oversizedResult).not.toHaveProperty('artifact');
    expect((await getBytes(png.taskId, 'png')).bytes).toEqual(picture.bytes);

    await openAccess();
    await authorization.getByLabel('Agent 名称').fill('同项目其他凭据');
    await authorization.getByRole('button', { name: '生成待授权凭据' }).click();
    const otherToken = await authorization.getByLabel('待授权凭据').inputValue();
    await authorization.getByRole('button', { name: '审阅授权' }).click();
    await authorization.getByRole('checkbox', { name: '橘皮研究 chosen-bottom', exact: true })
      .or(authorization.getByRole('checkbox', { name: '快照后改名 chosen-bottom', exact: true })).check();
    await authorization.getByRole('checkbox', { name: '导出 PNG', exact: true }).check();
    await authorization.getByRole('checkbox', { name: '导出 Markdown', exact: true }).check();
    await authorization.getByRole('button', { name: '批准授权' }).click();
    await expect(authorization.getByRole('heading', { name: '同项目其他凭据 有效' })).toBeVisible();
    for (const [id, format] of [[png.taskId, 'png'], [markdown.taskId, 'markdown']]) {
      expect((await fetch(receiptUrl(id, format), { headers: bearer(otherToken) })).status).toBe(404);
    }
    await session.getByRole('button', { name: '撤销授权', exact: true }).click();
    await expect(authorization.getByRole('heading', { name: '选区成品联验 已撤销' })).toBeVisible();
    for (const [id, format] of [[png.taskId, 'png'], [markdown.taskId, 'markdown']]) {
      expect(await call(downloadName, same(id, format))).toMatchObject({ isError: true,
        structuredContent: { error: { code: 'EXTERNAL_ACCESS_INACTIVE' } } });
      const denied = await fetch(receiptUrl(id, format), { headers: bearer(token) });
      expect(await denied.json()).toMatchObject({ code: 'EXTERNAL_ACCESS_INACTIVE' });
    }
    expect(await history()).toEqual(historyBefore);
    writeFileSync(testInfo.outputPath('selection-evidence.json'), JSON.stringify({
      build, shareId, snapshot, revision, coverage: png.coverage, markdown: md.meta, png: picture.meta,
      forbiddenPixels, rendererRequests, rendererCsp, layerEvidence, labelPixelsAboveFrontCard, oversizedResult,
    }, null, 2), { mode: 0o600 });
  } finally {
    if (transport) {
      await client.close();
      if (resourceLog) appendFileSync(resourceLog, JSON.stringify({ event: 'mcp-closed', pid: processId,
        pidAfterClose: transport.pid, directory: workspace.directory }) + '\n');
    }
  }
});

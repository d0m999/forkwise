import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '../../backend/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
import { formatPdfReference } from '../../backend/src/mapping/card-reference';
import type { PdfSegmentResult } from '../../backend/src/mapping/pdf-segment-contracts';
import { pdf } from '../../backend/tests/fixtures/pdf';
import { createTestProject } from './project-fixture';
import { expect, test } from './writing-board-fixture';

test('工作台授权 PDF 页段，编译 stdio 和 HTTP 读同一原件，精确引用可定位并可撤权', async ({ page, workspace }, testInfo) => {
  const backend = resolve('../backend');
  const build = JSON.parse(readFileSync(resolve(backend, 'dist/workspace/build-info.json'), 'utf8'));
  const { id: projectId, name: projectName } = (await workspace.state()).project;
  const apply = (type: string, payload: object, expected: unknown = null, targetProject = projectId) =>
    workspace.execute(page, { commandId: crypto.randomUUID(), projectId: targetProject, type, expected, payload });
  const save = async (id: string, name: string, bytes: Buffer, targetProject = projectId) => {
    await apply('asset.save', { id, name, mime: 'application/pdf', kind: 'file', base64: bytes.toString('base64') }, null, targetProject);
    return createHash('sha256').update(bytes).digest('hex');
  };
  const pageText = 'PRIVATE_LEFT 😀 SHARED_EXCERPT PRIVATE_RIGHT';
  const start = pageText.indexOf('😀'), end = pageText.indexOf(' PRIVATE_RIGHT');
  const primaryAsset = 'pdf-original';
  const primaryName = '原始合成报表.pdf';
  const reference = formatPdfReference(projectId, primaryAsset);
  const originalVersion = await save(primaryAsset, primaryName, pdf(['PREVIOUS_PAGE', pageText.replace('😀', '@'), 'FOLLOWING_PAGE'], true));
  const replaced = 'pdf-replaced';
  const replacementVersion = await save(replaced, '新版合成报表.pdf', pdf(['REPLACEMENT_PDF']));
  await createTestProject(page, '另一隔离项目');
  const otherProject = (await page.getByRole('tab', { selected: true }).getAttribute('data-project-id'))!;
  const otherVersion = await save(primaryAsset, '跨项目同 ID.pdf', pdf(['OTHER_PROJECT_MARKER']), otherProject);
  await page.getByRole('tab', { name: projectName, exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('project')).toBe(projectId);
  await apply('thought.create', {
    id: 'card-with-pdf', title: '合成报表卡', text: 'PRIVATE_CARD_BODY', x: 135, y: 210,
    attachment: { assetId: primaryAsset, name: '卡片中的不同名称.pdf' },
  });
  await page.reload();

  const dialog = page.getByRole('dialog', { name: '外部 Agent 授权' });
  const nav = page.getByRole('button', { name: '项目导航', exact: true });
  async function openAccess() {
    if (await nav.getAttribute('aria-expanded') !== 'true') await nav.click();
    await page.getByRole('button', { name: '外部 Agent 授权', exact: true }).click();
    await expect(dialog).toBeVisible();
  }
  const client = new Client({ name: 'workspace-pdf-stdio', version: '1.0.0' });
  let transport: StdioClientTransport | undefined;
  const resourceLog = process.env.FORKWISE_ISSUE10_RESOURCE_LOG;
  let pid: number | null = null;
  const call = (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
  const segment = (args: Record<string, unknown>) => call('forkwise_read_pdf_segment', { projectId, ...args });
  const result = async (args: Record<string, unknown>) => {
    const reply = await segment(args);
    expect(reply.isError, JSON.stringify(reply.content)).toBeFalsy();
    return (reply.structuredContent as { response: PdfSegmentResult }).response;
  };
  try {
    await openAccess();
    await dialog.getByLabel('Agent 名称').fill('外部页段联验');
    await dialog.getByRole('button', { name: '生成待授权凭据' }).click();
    const token = await dialog.getByLabel('待授权凭据').inputValue();
    transport = new StdioClientTransport({ command: process.execPath, args: ['dist/src/mcp.js'], cwd: backend,
      env: { PATH: process.env.PATH ?? '', FORKWISE_URL: workspace.origin, FORKWISE_AGENT_TOKEN: token }, stderr: 'pipe' });
    await client.connect(transport);
    pid = transport.pid;
    if (resourceLog) appendFileSync(resourceLog, JSON.stringify({ event: 'mcp-spawn', pid, directory: workspace.directory }) + '\n');
    expect((await client.listTools()).tools.map(tool => tool.name)).toContain('forkwise_read_pdf_segment');
    const { structuredContent, isError } = await call('forkwise_request_external_access', { scope: {
      objects: { kind: 'cards', cardIds: ['card-with-pdf'] }, actions: ['pdf.segment'],
      pdf: [{ assetId: primaryAsset, version: originalVersion, firstPage: 2, lastPage: 2, range: { start: start - 1, end: end + 1 } }],
    } });
    expect(isError, JSON.stringify(structuredContent)).toBeFalsy();
    const basic = { reference, version: originalVersion, page: 2 };
    expect(await segment(basic)).toMatchObject({ isError: true, structuredContent: { error: { code: 'EXTERNAL_ACCESS_INACTIVE' } } });
    await dialog.getByRole('button', { name: '刷新', exact: true }).click();
    await dialog.getByRole('button', { name: '审阅授权' }).click();
    const grant = dialog.getByRole('list', { name: 'PDF 授权对象' });
    await expect(grant).toContainText(primaryName);
    await expect(grant).toContainText(originalVersion);
    await expect(grant).not.toContainText('卡片中的不同名称.pdf');
    await expect(grant.getByLabel('仅分享页内指定区间')).toBeChecked();
    await grant.getByLabel('PDF 末页').fill('3');
    await expect(dialog.getByRole('button', { name: '批准授权' })).toBeDisabled();
    await grant.getByLabel('PDF 末页').fill('2');
    await expect(grant.getByLabel('仅分享页内指定区间')).toBeChecked();
    await expect(grant.getByLabel('PDF 页内起点（UTF-16）')).toHaveValue(String(start - 1));
    await grant.getByLabel('PDF 页内起点（UTF-16）').fill(String(start));
    await grant.getByLabel('PDF 页内终点（不含）').fill(String(end));
    await grant.getByRole('button', { name: '核对 PDF 文本' }).click();
    await expect(grant.locator('blockquote')).toHaveText('😀 SHARED_EXCERPT');
    await grant.screenshot({ path: testInfo.outputPath('pdf-grant.png') });
    await dialog.getByRole('button', { name: '批准授权' }).click();
    await expect(dialog.getByRole('heading', { name: '外部页段联验 有效' })).toBeVisible();
    await expect(dialog.getByRole('list', { name: '已批准的 PDF 页段' })).toContainText(`UTF-16 [${start}, ${end})`);
    expect(await call('forkwise_external_access')).toMatchObject({ structuredContent: { response: { effective: {
      actions: ['pdf.segment'], pdf: [{ assetId: primaryAsset, version: originalVersion, firstPage: 2, lastPage: 2, range: { start, end } }],
      confirmation: [{ action: 'pdf.segment', available: true, requirement: 'none' }],
    } } } });
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();

    const excerpt = await result(basic);
    expect(excerpt).toEqual({ assetId: primaryAsset, name: primaryName, version: originalVersion, page: 2, normalizer: 'pdf-text@1',
      range: { start, end }, coverage: { complete: true, limitedBy: null }, reference: expect.any(String), text: '😀 SHARED_EXCERPT' });
    const http = (project: string, input: object) => fetch(workspace.origin + '/api/mapping/external-access/projects/' + project + '/pdf-segment', {
      method: 'POST', headers: { Origin: workspace.origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    const direct = await http(projectId, { reference: excerpt.reference });
    expect(direct.status).toBe(200);
    expect(await direct.json()).toEqual(excerpt);
    for (const input of [
      { ...basic, page: 1 }, { ...basic, page: 3 }, { ...basic, range: { start: start - 1, end } },
      { ...basic, range: { start, end: end + 1 } }, { reference: formatPdfReference(projectId, replaced), version: replacementVersion, page: 1 },
    ]) {
      expect(await segment(input)).toMatchObject({ isError: true, structuredContent: { error: { code: 'PDF_SEGMENT_FORBIDDEN' } } });
      const denied = await http(projectId, input);
      expect(denied.status).toBe(403);
      expect(await denied.json()).toMatchObject({ code: 'PDF_SEGMENT_FORBIDDEN' });
    }
    const otherDenied = await http(otherProject, { reference: formatPdfReference(otherProject, primaryAsset), version: otherVersion, page: 1 });
    expect(otherDenied.status).toBe(403);
    expect(await otherDenied.json()).toMatchObject({ code: 'PROJECT_FORBIDDEN' });
    for (const path of [
      `/assets/${primaryAsset}`, `/assets/${primaryAsset}/content`, '/cards/card-with-pdf/pdfs', '/cards/card-with-pdf/identity',
    ]) expect((await fetch(`${workspace.origin}/api/mapping/projects/${projectId}${path}`,
      { headers: { Authorization: 'Bearer ' + token } })).status).toBe(403);
    expect((await call('forkwise_read_asset', { projectId, id: primaryAsset })).isError).toBe(true);
    const card = (await workspace.state()).cards.find(card => card.id === 'card-with-pdf')!;
    await apply('card.attachment.remove', { id: card.id, attachmentId: card.attachments!.items[0]!.id },
      { attachments: card.attachments!.versionId });
    const afterRemove = (await workspace.state()).cards.find(row => row.id === card.id)!;
    await apply('card.attachment.add', { id: card.id, assetId: replaced, name: '新版合成报表.pdf' },
      { attachments: afterRemove.attachments?.versionId ?? null });
    expect(await result({ reference: excerpt.reference })).toEqual(excerpt);

    await page.getByRole('button', { name: '打开卡片引用', exact: true }).click();
    const cited = page.getByRole('dialog', { name: '打开卡片引用', exact: true });
    await cited.getByLabel('卡片引用', { exact: true }).fill(excerpt.reference);
    await cited.getByRole('button', { name: '打开', exact: true }).click();
    const located = cited.getByRole('region', { name: 'PDF 页段核对' });
    await expect(located).toContainText(`${primaryName} · 第 2 页 · UTF-16 [${start}, ${end})`);
    await expect(located.locator('blockquote')).toHaveText(excerpt.text);
    await located.screenshot({ path: testInfo.outputPath('pdf-reference.png') });
    const opened = page.waitForEvent('popup');
    await located.getByRole('button', { name: '在浏览器打开原件第 2 页' }).click();
    const pdfTab = await opened;
    await pdfTab.waitForURL(url => url.pathname.endsWith('/assets/' + primaryAsset + '/content') &&
      url.searchParams.get('version') === originalVersion && url.hash === '#page=2');
    await pdfTab.close();
    await cited.getByRole('button', { name: '取消', exact: true }).click();

    await openAccess();
    await dialog.getByRole('button', { name: '撤销授权' }).click();
    await expect(dialog.getByRole('heading', { name: '外部页段联验 已撤销' })).toBeVisible();
    expect(await segment({ reference: excerpt.reference })).toMatchObject({ isError: true, structuredContent: { error: { code: 'EXTERNAL_ACCESS_INACTIVE' } } });
    expect(await (await http(projectId, { reference: excerpt.reference })).json()).toMatchObject({ code: 'EXTERNAL_ACCESS_INACTIVE' });

    await dialog.getByLabel('Agent 名称').fill('本人选择整页');
    await dialog.getByRole('button', { name: '生成待授权凭据' }).click();
    const pickedToken = await dialog.getByLabel('待授权凭据').inputValue();
    const picked = dialog.getByRole('article').filter({ has: page.getByRole('heading', { name: '本人选择整页 待审批' }) });
    await expect(picked).toBeVisible();
    await picked.getByRole('button', { name: '审阅授权' }).click();
    await picked.getByLabel('整个项目', { exact: true }).check();
    await picked.getByRole('checkbox', { name: '查阅卡片', exact: true }).uncheck();
    await picked.getByLabel('选择 PDF 所在卡片').selectOption(card.id);
    await picked.getByRole('button', { name: '授权 新版合成报表.pdf', exact: true }).click();
    await picked.getByRole('button', { name: '批准授权' }).click();
    await expect(dialog.getByRole('heading', { name: '本人选择整页 有效' })).toBeVisible();
    const wholePage = await fetch(workspace.origin + '/api/mapping/external-access/projects/' + projectId + '/pdf-segment', {
      method: 'POST', headers: { Origin: workspace.origin, Authorization: 'Bearer ' + pickedToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference: formatPdfReference(projectId, replaced), version: replacementVersion, page: 1 }),
    });
    expect(wholePage.status).toBe(200);
    expect(await wholePage.json()).toMatchObject({ text: 'REPLACEMENT_PDF', coverage: { complete: true, limitedBy: null } });
    await testInfo.attach('pdf-native-evidence', { body: JSON.stringify({ build, lookup: excerpt, originalPageOpened: true,
      attachmentReplacementRetainedOriginal: true, directHttpMatchesStdio: true, revokedOldReference: true, ownerPickedWholePage: true }),
    contentType: 'application/json' });
  } finally {
    await client.close();
    if (resourceLog && pid) appendFileSync(resourceLog, JSON.stringify({ event: 'mcp-closed', pid, directory: workspace.directory }) + '\n');
  }
});

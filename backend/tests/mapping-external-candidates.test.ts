import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatCanvasReference, parseCardReference } from '../src/mapping/card-reference.js';
import type { ExternalAction } from '../src/mapping/external-access-contracts.js';
import type { ExternalCandidateRequest } from '../src/mapping/external-candidate-contracts.js';
import { captureSpatial } from '../src/mapping/frame-spatial.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { Mapping } from '../src/mapping/mapping.js';
import { openMapping } from '../src/mapping/storage.js';
import { readZip, writeZip } from '../src/mapping/zip-store.js';
import { checkWorkspaceRestore, writeWorkspaceSnapshot } from '../src/mapping/workspace-backup-snapshot.js';

const projectId = 'candidate-project', origin = 'http://127.0.0.1:8987';
const agents = `/api/mapping/external-access/projects/${projectId}/candidate`;
const owners = `/api/mapping/projects/${projectId}/external-candidates`;
const bodyVersion = (project: string) => `/api/mapping/projects/${project}/candidate-source/body-version`;
const sourceTitle = '合成原卡 ' + '甲'.repeat(144) + ' 必核的标题尾部';
let directory: string;
let mapping: ReturnType<typeof openMapping>, app: ReturnType<typeof createWorkspaceApp>;
let ownerToken: string, owner: ReturnType<typeof mapping.access.authenticate>;
let failReceipt: boolean;

function open() {
  mapping = openMapping(directory, { checkpoint: (phase, change) => {
    if (failReceipt && phase === 'receipt' && change.externalCandidate) throw new Error('受控候选提交失败');
  } });
  app = createWorkspaceApp(mapping, origin, () => new Response(''));
}

function run(type: string, expected: unknown, payload: object, extra?: object) {
  return mapping.execute({ commandId: crypto.randomUUID(), projectId, type, expected, payload, ...extra }, owner);
}

const state = () => mapping.read({ type: 'project', projectId }, owner);
const history = () => mapping.read({ type: 'history', projectId }, owner);
const card = (id: string) => state().cards.find(row => row.id === id)!;
const ref = (kind: 'card' | 'frame', id: string, project = projectId) => formatCanvasReference(project, { kind, id });

function session(actions: ExternalAction[] = ['candidate.add', 'card.read', 'canvas.read'], cardIds = ['source']) {
  const invite = mapping.access.openExternal(owner, projectId, { label: '合成外部代理', lifetimeMinutes: 60 });
  mapping.access.manageExternal(owner, projectId, invite.session.id, { action: 'approve', scope: {
    objects: { kind: 'cards', cardIds }, actions,
  } });
  return invite;
}

function share(sessionId: string, frameId: string) {
  const result = mapping.externalShares.select(projectId, { action: 'share', revision: history().revision,
    sessionId, requestKey: crypto.randomUUID(), targets: [{ kind: 'frame', id: frameId }], includeAdjacentConnectors: false }, owner);
  expect(result.body).toHaveProperty('shareId');
  return 'shareId' in result.body ? result.body.shareId : '';
}

async function http(path: string, data?: unknown, token?: string, proof = true) {
  const response = await app.request(origin + path, { method: data === undefined ? 'GET' : 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : { Cookie: `forkwise_workspace_8987=${ownerToken}`,
      'Sec-Fetch-Site': 'same-origin', ...(proof ? { 'X-Forkwise-Workspace-Approval': mapping.access.workspaceProof(owner) } : {}) }),
      ...(data === undefined ? {} : { Origin: origin, 'Content-Type': 'application/json' }) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  return { code: response.status, data: await response.json() };
}

async function ok(path: string, data?: unknown, token?: string) {
  const result = await http(path, data, token);
  expect(result.code, JSON.stringify(result.data)).toBe(200);
  return result.data;
}

async function preview(request: ExternalCandidateRequest, token: string) {
  const { previewId } = await ok(agents + '/preview', request, token);
  const rows = await ok(owners);
  return rows.find((row: { previewId: string }) => row.previewId === previewId);
}

async function select({ previewId, displayVersion }: { previewId: string; displayVersion: string }) {
  const picked = await ok(owners, { action: 'select', previewId, displayVersion });
  return { previewId, displayVersion, selectionId: picked.selectionId };
}

function proposal(source = card('source')): ExternalCandidateRequest {
  return { commandId: crypto.randomUUID(), text: '  第一行保留空格\n第二行是合成文本', target: { x: 1400, y: 140, frame: null },
    sources: [{ kind: 'card', reference: ref('card', source.id), part: 'body', version: source.body.versionId }] };
}

function rewritePackage(base64: string, update: (manifest: Record<string, any>) => void) {
  const files = readZip(Buffer.from(base64, 'base64'));
  const manifest = JSON.parse(files.get('forkwise-project.json')!.toString('utf8'));
  update(manifest);
  files.set('forkwise-project.json', Buffer.from(JSON.stringify(manifest)));
  return writeZip([...files].map(([name, data]) => ({ name, data }))).toString('base64');
}

beforeEach(() => {
  vi.setSystemTime(new Date('2026-12-10T08:00:00Z'));
  failReceipt = false;
  directory = mkdtempSync(join(tmpdir(), 'forkwise-external-candidate-'));
  open();
  ownerToken = mapping.access.issue('human', ['*']);
  owner = mapping.access.authenticate(ownerToken);
  run('project.create', null, { name: '候选测试工作台' });
  run('thought.create', null, { id: 'source', title: sourceTitle, text: '合成原文', x: 120, y: 170 });
  run('thought.create', null, { id: 'denied', title: '禁止泄露的标题', text: '禁止泄露的正文', x: 1750, y: 160 });
  run('connector.create', null, { id: 'original-line', start: { kind: 'bound', itemId: card('source').item.id, side: 'right' },
    end: { kind: 'free', point: { x: 700, y: 210 } } });
  const pose = { x: 20, y: 20, width: 1000, height: 700 };
  run('frame.create', { frame: null, groups: {}, containment: {}, poses: {} }, { id: 'frame', itemIds: [], pose, parentId: null },
    { placement: { expected: captureSpatial(state(), { itemIds: [] }) } });
});

afterEach(() => {
  mapping.close();
  rmSync(directory, { recursive: true, force: true });
  vi.useRealTimers();
});

it('冻结正文、可核来源和实际分区，竞交只建一卡一步，回执恢复、撤销重做保留来历', async () => {
  const { token, session: agent } = session();
  const shareId = share(agent.id, 'frame');
  const external = mapping.access.authenticate(token);
  const shareMembers = () => mapping.externalShares.layoutMembers(projectId, shareId, external,
    { objects: { kind: 'cards', cardIds: ['source'] }, actions: ['card.read', 'canvas.read'] });
  const originalShare = shareMembers();
  const original = state(), originalHistory = history();
  const request = proposal();
  request.target = { x: 430, y: 210, frame: ref('frame', 'frame'), shareId };
  request.sources.push(
    { kind: 'card', reference: ref('card', 'source'), part: 'title', version: card('source').versionId },
    { kind: 'card', reference: ref('card', 'denied'), part: 'title', version: card('denied').versionId },
    { kind: 'card', reference: ref('card', 'source', 'other-project'), part: 'body', version: card('source').body.versionId },
    { kind: 'pdf', reference: 'https://example.invalid/不读取这个地址', version: 'missing', firstPage: 1, lastPage: 2 },
    { kind: 'unverified', reference: 'javascript:这种文字不可作为来源' },
  );
  const pending = await preview(request, token);
  expect(pending.display).toMatchObject({ text: request.text, title: '外部 Agent 候选',
    target: { x: 430, y: 210, frame: { reference: ref('frame', 'frame'), version: original.frames![0]!.versionId } },
    sources: [{ kind: 'card', reference: ref('card', 'source'), part: 'body', bodyId: card('source').body.id },
      { kind: 'card', reference: ref('card', 'source'), part: 'title', title: sourceTitle }],
    gaps: [{ index: 3, reason: 'unverified' }, { index: 4, reason: 'unverified' },
      { index: 5, reason: 'pdf-unverified' }, { index: 6, reason: 'unverified' }] });
  expect(JSON.stringify(pending)).not.toMatch(/禁止泄露|example\.invalid|javascript|other-project/);
  const previewSource = { kind: 'preview', previewId: pending.previewId, displayVersion: pending.displayVersion, sourceIndex: 0 } as const;
  expect(await http(bodyVersion(projectId), previewSource, undefined, false)).toEqual({ code: 200, data: card('source').body });
  expect(await http(bodyVersion(projectId), previewSource, token)).toMatchObject({ code: 403 });
  expect(await http(bodyVersion(projectId), { ...previewSource, displayVersion: crypto.randomUUID() })).toMatchObject({ code: 404 });
  expect(await http(bodyVersion(projectId), { ...previewSource, sourceIndex: 1 })).toMatchObject({ code: 404 });
  const submission = { commandId: request.commandId, previewId: pending.previewId };
  expect(await http(agents + '/execute', submission, token)).toMatchObject({ code: 409, data: { code: 'APPROVAL_REQUIRED' } });
  const choice = { previewId: pending.previewId, displayVersion: pending.displayVersion };
  expect(await http(owners, { action: 'select', ...choice }, token)).toMatchObject({ code: 403 });
  expect(await http(owners, { action: 'select', ...choice }, undefined, false)).toMatchObject({ code: 403 });
  expect(await http(owners, { action: 'approve', ...choice, selectionId: crypto.randomUUID() }))
    .toMatchObject({ code: 409, data: { code: 'SELECTION_REQUIRED' } });
  const selected = await select(pending);
  expect(await http(agents + '/execute', submission, token)).toMatchObject({ code: 409, data: { code: 'APPROVAL_REQUIRED' } });
  expect(state()).toEqual(original);
  expect(history()).toEqual(originalHistory);
  await ok(owners, { action: 'approve', ...selected });
  failReceipt = true;
  expect(await http(agents + '/execute', submission, token)).toMatchObject({ code: 503 });
  failReceipt = false;
  expect(state()).toEqual(original);
  expect(history()).toEqual(originalHistory);
  const [committed, receipt] = await Promise.all([ok(owners, { action: 'execute', ...selected }), ok(agents + '/execute', submission, token)]);
  expect(receipt).toMatchObject({ approvedBy: owner.actor.id, commandId: request.commandId, externalCandidate: {
    action: 'candidate.add', actor: { id: agent.id, type: 'agent' }, displayVersion: pending.displayVersion,
    target: { x: 430, y: 210, frame: ref('frame', 'frame') }, versions: { containment: expect.any(String) },
  } });
  expect(JSON.stringify(receipt)).not.toContain('合成原卡');
  const id = parseCardReference(receipt.externalCandidate.reference).cardId;
  const committedSource = { kind: 'card', cardId: id, displayVersion: pending.displayVersion, sourceIndex: 0 } as const;
  const created = card(id);
  expect(created).toMatchObject({ body: { blocks: [{ type: 'text', text: request.text }] }, item: { pose: { x: 430, y: 210 } },
    aiOrigin: { mode: 'real', external: { agent: { id: agent.id }, approvedBy: owner.actor.id, selectionId: selected.selectionId,
      displayVersion: pending.displayVersion, sources: pending.display.sources.map(({ title: _, ...source }: Record<string, unknown>) => source),
      gaps: pending.display.gaps } } });
  expect(JSON.stringify(created.aiOrigin)).not.toContain('必核的标题尾部');
  expect(committed.receipt.externalCandidate.origin).toEqual(created.aiOrigin && 'external' in created.aiOrigin && created.aiOrigin.external);
  expect(state().containment?.find(row => row.id === created.item.id)?.parent).toEqual({ kind: 'frame', id: 'frame' });
  expect(state().cards.filter(row => row.id !== id)).toEqual(original.cards);
  expect(state().connectors).toEqual(original.connectors);
  expect(shareMembers()).toEqual(originalShare);
  expect(history().undo).toHaveLength(originalHistory.undo.length + 1);
  expect(history().undo.at(-1)).toMatchObject({ id: request.commandId, target: { id }, label: 'external.candidate.add', actor: { id: agent.id } });
  run('history.undo', history().revision, {});
  expect(state().cards).toEqual(original.cards);
  expect(state().containment?.find(row => row.id === created.item.id)?.parent ?? null).toBeNull();
  run('history.redo', history().revision, {});
  expect(card(id).aiOrigin).toEqual(created.aiOrigin);
  expect(state().containment?.find(row => row.id === created.item.id)?.parent).toEqual({ kind: 'frame', id: 'frame' });
  run('thought.title', card(id).versionId, { id, title: '后来编辑候选标题' });
  const source = card('source');
  run('thought.title', source.versionId, { id: 'source', title: '后来编辑原卡标题' });
  const renamed = card('source');
  run('thought.delete', { thought: renamed.versionId, body: renamed.body.versionId, pose: renamed.item.versionId,
    appearance: null, connectors: { 'original-line': state().connectors![0]!.versionId } }, { id: 'source' });
  vi.setSystemTime(new Date('2026-12-10T08:16:00Z'));
  mapping.close();
  open();
  owner = mapping.access.authenticate(ownerToken);
  expect(await ok(agents + '/execute', submission, token)).toEqual(receipt);
  expect(await ok(agents + '/receipt?commandId=' + request.commandId, undefined, token)).toEqual(receipt);
  const versionPath = `/versions/externalCandidateTitle/source/${source.versionId}`;
  const retained = { id: source.id, versionId: source.versionId, title: sourceTitle };
  expect(await ok('/api/mapping/projects/' + projectId + versionPath)).toEqual(retained);
  expect(await http(bodyVersion(projectId), committedSource, undefined, false)).toEqual({ code: 200, data: source.body });
  expect(await http(bodyVersion(projectId), committedSource, token)).toMatchObject({ code: 403 });
  expect(await http('/api/mapping/projects/' + projectId + versionPath, undefined, token)).toMatchObject({ code: 403 });
  const exported = mapping.fullPackage(projectId, owner, '2026-12-10T08:16:00Z').toString('base64');
  expect(mapping.previewImport(exported, owner).failures).toEqual([]);
  const restoredProject = 'restored-candidate';
  mapping.execute({ type: 'project.import', expected: null, commandId: crypto.randomUUID(), projectId: restoredProject,
    payload: { name: '候选恢复', base64: exported } }, owner);
  const copy = mapping.read({ type: 'project', projectId: restoredProject }, owner).cards.find(row => row.title === '后来编辑候选标题')!;
  expect(copy.aiOrigin).toEqual(created.aiOrigin);
  expect(await http(bodyVersion(restoredProject), previewSource, undefined, false)).toMatchObject({ code: 404 });
  expect(await http(bodyVersion(restoredProject), committedSource, undefined, false)).toMatchObject({ code: 404 });
  expect(await http(bodyVersion(restoredProject), { ...committedSource, cardId: copy.id }, undefined, false))
    .toEqual({ code: 200, data: source.body });
  expect(await ok('/api/mapping/projects/' + restoredProject + versionPath)).toEqual(retained);
  expect(await ok(`/api/mapping/projects/${restoredProject}/versions/body/${source.body.id}/${source.body.versionId}`)).toEqual(source.body);
  const malformed = rewritePackage(exported, manifest => {
    const index = manifest.mapping.cards.findIndex((row: { id: string }) => row.id === id);
    manifest.mapping.cards[index].aiOrigin.external.sources[0].reference = '无效的原卡引用';
    manifest.mapping.stored.cards[index].json = JSON.stringify(manifest.mapping.cards[index]);
  });
  expect(mapping.previewImport(malformed, owner).failures).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: expect.stringMatching(/mapping\.cards\[\d+\]\.aiOrigin$/), code: 'RECORD_FIELD' }),
  ]));
  const missingVersions = rewritePackage(exported, manifest => {
    const index = manifest.mapping.versions.findIndex((row: { domain: string; versionId: string }) =>
      row.domain === 'externalCandidateTitle' && row.versionId === source.versionId);
    expect(index).toBeGreaterThanOrEqual(0);
    manifest.mapping.versions.splice(index, 1);
    manifest.mapping.stored.versions.splice(index, 1);
  });
  expect(mapping.previewImport(missingVersions, owner).failures).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: expect.stringMatching(/\.aiOrigin\.external\.sources\[1\]$/), code: 'VERSION_MISSING' }),
  ]));

  const live = new Database(join(directory, 'workspace.sqlite'), { fileMustExist: true });
  const snapshotPath = join(directory, 'verify-candidate-sources.sqlite');
  try {
    await writeWorkspaceSnapshot(live, snapshotPath);
    expect(() => checkWorkspaceRestore(live, snapshotPath)).not.toThrow();
    const restoredDb = new Database(snapshotPath, { fileMustExist: true });
    const restored = new Mapping(restoredDb);
    try {
      restoredDb.exec('BEGIN');
      const local = restored.access.authenticate(restored.access.issue('human', [projectId]));
      expect(restoredDb.prepare('SELECT 1 FROM workspace_external_operations').get()).toBeUndefined();
      const key = restored.externalCandidates.bodySource(projectId, previewSource, local);
      expect(restored.read({ type: 'version', domain: 'body', projectId, ...key }, local)).toEqual(source.body);
      expect(() => restored.externalCandidates.bodySource(restoredProject, { ...committedSource, cardId: copy.id }, local))
        .toThrow(expect.objectContaining({ code: 'PROJECT_FORBIDDEN' }));
    } finally {
      restoredDb.exec('ROLLBACK');
      restored.close();
    }
    const snapshot = new Database(snapshotPath, { fileMustExist: true });
    try {
      const broken = structuredClone(card(id));
      if (!broken.aiOrigin || !('external' in broken.aiOrigin)) throw new Error('夹具缺少候选来历');
      broken.aiOrigin.external.sources[0]!.version = 'missing-fixed-body-version';
      snapshot.prepare('UPDATE mapping_cards SET value=? WHERE id=? AND project_id=?').run(JSON.stringify(broken), id, projectId);
    } finally {
      snapshot.close();
    }
    expect(() => checkWorkspaceRestore(live, snapshotPath)).toThrow('备份中的外部候选缺少一致的固定来源版本');
    const receiptSnapshot = new Database(snapshotPath, { fileMustExist: true });
    try {
      receiptSnapshot.prepare('UPDATE mapping_cards SET value=? WHERE id=? AND project_id=?').run(JSON.stringify(card(id)), id, projectId);
      const row = receiptSnapshot.prepare('SELECT receipt FROM mapping_receipts WHERE project_id=? AND command_id=?')
        .get(projectId, request.commandId) as { receipt: string };
      const invalid = JSON.parse(row.receipt);
      invalid.externalCandidate.display.sources[1].title = '与固定记录不一致的标题';
      receiptSnapshot.prepare('UPDATE mapping_receipts SET receipt=? WHERE project_id=? AND command_id=?')
        .run(JSON.stringify(invalid), projectId, request.commandId);
    } finally {
      receiptSnapshot.close();
    }
    expect(() => checkWorkspaceRestore(live, snapshotPath)).toThrow('备份中的外部候选缺少一致的固定来源版本');
  } finally {
    live.close();
  }
  expect(await http(agents + '/receipt?commandId=' + request.commandId, undefined, session(undefined, ['denied']).token)).toMatchObject({ code: 404 });
  mapping.access.manageExternal(owner, projectId, agent.id, { action: 'revoke' });
  expect(await http(agents + '/receipt?commandId=' + request.commandId, undefined, token)).toMatchObject({ code: 403 });
});

it('提议内容变化、真实落点变化、超范围、取消、过期和撤权均不写入候选', async () => {
  const { token, session: agent } = session();
  const request = proposal();
  const proposed = await preview(request, token);
  const initialCount = state().cards.length;
  const submit = { commandId: request.commandId, previewId: proposed.previewId };
  for (const edited of [{ text: request.text + '变更' }, { sources: [] }, { target: { x: 1770, y: 30, frame: null } }]) {
    expect(await http(agents + '/preview', { ...request, ...edited }, token))
      .toMatchObject({ code: 409, data: { code: 'IDEMPOTENCY_MISMATCH' } });
    expect(await http(agents + '/execute', { ...submit, ...edited }, token)).toMatchObject({ code: 400 });
  }
  expect(await http(agents + '/preview', { ...request, displayed: true }, token)).toMatchObject({ code: 400 });
  const generic = { projectId, commandId: crypto.randomUUID(), expected: null, type: 'thought.create',
    payload: { id: 'fake', title: '假候选', text: '越权文本', x: 1, y: 1 } };
  expect(await http('/api/mapping/execute', generic, token)).toMatchObject({ code: 403 });
  const direct = { ...generic, type: 'external.candidate.add', payload: { id: crypto.randomUUID(), displayVersion: proposed.displayVersion, x: 1, y: 1 } };
  expect(await http('/api/mapping/execute', direct, token)).toMatchObject({ code: 403 });
  expect(await http('/api/mapping/execute', direct)).toMatchObject({ code: 403 });
  const selected = await select(proposed);
  await ok(owners, { action: 'approve', ...selected });
  const source = card('source');
  run('body.edit', source.body.versionId, { id: source.id, blocks: [{ ...source.body.blocks[0], text: '原卡的新正文' }] });
  expect(await http(agents + '/execute', submit, token)).toMatchObject({ code: 409, data: { code: 'VERSION_CONFLICT' } });
  await ok(owners, { action: 'cancel', previewId: proposed.previewId });
  expect(await http(agents + '/execute', submit, token)).toMatchObject({ code: 409, data: { code: 'PREVIEW_CANCELLED' } });
  const repeated = await preview(request, token);
  expect(repeated.displayVersion).not.toBe(proposed.displayVersion);
  expect(repeated.display.gaps).toEqual([{ index: 1, reason: 'unverified' }]);
  expect(await http(owners, { action: 'select', previewId: repeated.previewId, displayVersion: proposed.displayVersion }))
    .toMatchObject({ code: 409, data: { code: 'PREVIEW_CHANGED' } });

  const inFrame = { ...proposal(), target: { x: 430, y: 210, frame: ref('frame', 'frame'), shareId: share(agent.id, 'frame') } };
  const frameChoice = await select(await preview(inFrame, token));
  await ok(owners, { action: 'approve', ...frameChoice });
  const frame = state().frames![0]!;
  run('frame.edit', frame.versionId, { id: frame.id, name: '分区名称已更新', background: frame.background });
  expect(await http(agents + '/execute', { commandId: inFrame.commandId, previewId: frameChoice.previewId }, token))
    .toMatchObject({ code: 409, data: { code: 'VERSION_CONFLICT', message: '候选需要在工作台重新核对并预览' } });
  const wrongFrame = { ...proposal(), target: { x: 430, y: 210, frame: null } };
  const waiting = await ok(agents + '/preview', wrongFrame, token);
  const expectedWaiting = { projectId, commandId: wrongFrame.commandId, previewId: expect.any(String), expiresAt: expect.any(String),
    confirmation: 'workspace_required' };
  expect(waiting).toEqual(expectedWaiting);
  const ownerBlocked = await preview(wrongFrame, token);
  expect(ownerBlocked).toMatchObject({ status: 'pending', reviewError: expect.stringContaining('落点') });
  expect(ownerBlocked.display).not.toHaveProperty('target');
  expect(await ok(agents + '/preview', wrongFrame, token)).toEqual(waiting);
  expect(await http(agents + '/execute', { commandId: wrongFrame.commandId, previewId: waiting.previewId }, token))
    .toMatchObject({ code: 409, data: { code: 'APPROVAL_REQUIRED' } });
  const unrelated = session(['candidate.add']);
  const noRead = await preview(proposal(), unrelated.token);
  expect(noRead.display).toMatchObject({ sources: [], gaps: [{ index: 1, reason: 'unverified' }] });
  expect(await http('/api/mapping/projects/' + projectId + '/map?view=index', undefined, unrelated.token)).toMatchObject({ code: 403 });
  const otherShare = { ...inFrame, commandId: crypto.randomUUID() };
  expect(await ok(agents + '/preview', otherShare, unrelated.token)).toEqual({ ...expectedWaiting, commandId: otherShare.commandId });
  expect((await preview(otherShare, unrelated.token)).display).not.toHaveProperty('target');

  const expiring = await select(await preview(request, token));
  await ok(owners, { action: 'approve', ...expiring });
  vi.setSystemTime(new Date('2026-12-10T08:16:00Z'));
  expect(await http(agents + '/execute', { commandId: request.commandId, previewId: expiring.previewId }, token))
    .toMatchObject({ code: 409, data: { code: 'PREVIEW_EXPIRED' } });
  const revoked = await select(await preview(request, token));
  await ok(owners, { action: 'approve', ...revoked });
  const unchangedHistory = history();
  mapping.access.manageExternal(owner, projectId, agent.id, { action: 'revoke' });
  expect(await http(agents + '/execute', { commandId: request.commandId, previewId: revoked.previewId }, token)).toMatchObject({ code: 403 });
  expect(await http(owners, { action: 'execute', ...revoked })).toMatchObject({ code: 403 });
  expect(history()).toEqual(unchangedHistory);
  expect(state().cards).toHaveLength(initialCount);
});

it('兼容正规长卡片引用，未展示的重叠分区独立编辑且真正改变落点才拒绝', async () => {
  const identifier = '核'.repeat(160);
  run('thought.create', null, { id: identifier, title: '长引用来源', text: '', x: 1450, y: 140 });
  const source = card(identifier);
  const { token, session: agent } = session(undefined, [identifier]);
  const pose = { x: 100, y: 110, width: 720, height: 390 };
  run('frame.create', { frame: null, groups: {}, containment: {}, poses: {} }, { id: 'reviewed-frame', itemIds: [], pose, parentId: null },
    { placement: { expected: captureSpatial(state(), { itemIds: [] }) } });
  const request = proposal(source);
  expect(request.sources[0]!.reference.length).toBeGreaterThan(1200);
  request.target = { x: 430, y: 210, frame: ref('frame', 'reviewed-frame'), shareId: share(agent.id, 'reviewed-frame') };
  const view = await preview(request, token);
  expect(view.display).toMatchObject({ sources: [{ reference: ref('card', identifier) }],
    target: { frame: { reference: request.target.frame } } });
  const choice = await select(view);
  await ok(owners, { action: 'approve', ...choice });
  const unrelated = state().frames!.find(frame => frame.id === 'frame')!;
  run('frame.edit', unrelated.versionId, { id: unrelated.id, name: '未展示的重叠分区改名', background: unrelated.background });
  const moved = state().frames!.find(frame => frame.id === unrelated.id)!;
  run('frame.move', { frame: moved.versionId, groups: {}, containment: {}, poses: {} }, { id: moved.id, dx: 0, dy: 245 });
  const result = await ok(agents + '/execute', { commandId: request.commandId, previewId: choice.previewId }, token);
  expect(result.externalCandidate.target.frame).toBe(request.target.frame);
  const changedWinner = { ...request, commandId: crypto.randomUUID() };
  const oldChoice = await select(await preview(changedWinner, token));
  await ok(owners, { action: 'approve', ...oldChoice });
  run('frame.create', { frame: null, groups: {}, containment: {}, poses: {} }, { id: 'winner-now', itemIds: [], pose, parentId: null },
    { placement: { expected: captureSpatial(state(), { itemIds: [] }) } });
  expect(await http(agents + '/execute', { commandId: changedWinner.commandId, previewId: oldChoice.previewId }, token))
    .toMatchObject({ code: 409, data: { code: 'VERSION_CONFLICT', message: '候选需要在工作台重新核对并预览' } });
});

it('嵌套落点只向本人展示实际外层链，批准和写入要求同一固定分享覆盖各层', async () => {
  const { token, session: agent } = session();
  const pose = { x: 100, y: 110, width: 720, height: 390 };
  run('frame.create', { frame: null, groups: {}, containment: {}, poses: {} }, { id: 'inner', itemIds: [], pose, parentId: 'frame' },
    { placement: { expected: captureSpatial(state(), { itemIds: [] }) } });
  const proposed = proposal();
  proposed.target = { x: 430, y: 210, frame: ref('frame', 'inner'), shareId: share(agent.id, 'inner') };
  const blocked = await preview(proposed, token);
  expect(blocked).toMatchObject({ reviewError: expect.stringContaining('同一固定选区分享') });
  expect(blocked.display).not.toHaveProperty('target');
  expect(await http(owners, { action: 'select', previewId: blocked.previewId, displayVersion: blocked.displayVersion }))
    .toMatchObject({ code: 409, data: { code: 'PREVIEW_CHANGED' } });
  expect(await ok(agents + '/preview', proposed, token)).toMatchObject({ confirmation: 'workspace_required' });

  const prepared = { ...proposed, commandId: crypto.randomUUID(), target: { ...proposed.target, shareId: share(agent.id, 'frame') } };
  const review = await preview(prepared, token);
  const outer = state().frames!.find(frame => frame.id === 'frame')!;
  expect(review.display.target.frame).toMatchObject({ reference: ref('frame', 'inner'),
    ancestors: [{ reference: ref('frame', 'frame'), version: outer.versionId, name: outer.name }] });
  const choice = await select(review);
  await ok(owners, { action: 'approve', ...choice });
  run('frame.edit', outer.versionId, { id: outer.id, name: '展示中的外层标题已变化', background: outer.background });
  expect(await http(agents + '/execute', { commandId: prepared.commandId, previewId: choice.previewId }, token))
    .toMatchObject({ code: 409, data: { code: 'VERSION_CONFLICT', message: '候选需要在工作台重新核对并预览' } });
  await ok(owners, { action: 'cancel', previewId: review.previewId });
  const again = await select(await preview(prepared, token));
  const applied = await ok(owners, { action: 'execute', ...again });
  const { itemId } = applied.receipt.externalCandidate;
  expect(state().containment?.find(edge => edge.id === itemId)?.parent).toEqual({ kind: 'frame', id: 'inner' });
  expect(state().frames!.find(frame => frame.id === outer.id)?.memberItemIds).toEqual(['inner']);
});

it('旧完整包已允许的长标题能保存候选来历并通过再次导出校验', () => {
  const longTitle = '旧完整包标题 ' + '甲'.repeat(10_005) + ' 不能省略的尾部';
  const longBodyId = 'legacy-body-id-' + 'a'.repeat(180);
  const importedProjectId = 'long-title-import';
  const old = mapping.fullPackage(projectId, owner, '2026-12-10T08:00:00Z').toString('base64');
  const archive = rewritePackage(old, manifest => {
    const index = manifest.mapping.cards.findIndex((row: { id: string }) => row.id === 'source');
    const current = manifest.mapping.cards[index];
    current.title = longTitle;
    const bodyIndex = manifest.mapping.versions.findIndex((row: { domain: string; id: string }) => row.domain === 'body' && row.id === current.body.id);
    const version = manifest.mapping.versions[bodyIndex];
    current.body.id = longBodyId;
    version.id = longBodyId;
    version.value.id = longBodyId;
    manifest.mapping.stored.cards[index].json = JSON.stringify(current);
    manifest.mapping.stored.versions[bodyIndex].id = longBodyId;
    manifest.mapping.stored.versions[bodyIndex].json = JSON.stringify(version.value);
  });
  expect(mapping.previewImport(archive, owner).failures).toEqual([]);
  mapping.execute({ type: 'project.import', expected: null, commandId: crypto.randomUUID(), projectId: importedProjectId,
    payload: { name: '合法长标题副本', base64: archive } }, owner);
  const source = mapping.read({ type: 'project', projectId: importedProjectId }, owner).cards.find(row => row.title === longTitle)!;
  const session = mapping.access.openExternal(owner, importedProjectId, { label: '长标题候选代理', lifetimeMinutes: 60 });
  mapping.access.manageExternal(owner, importedProjectId, session.session.id, { action: 'approve', scope: {
    objects: { kind: 'cards', cardIds: [source.id] }, actions: ['candidate.add', 'card.read'],
  } });
  const actor = mapping.access.authenticate(session.token);
  const proposal = mapping.externalCandidates.preview(importedProjectId, { commandId: crypto.randomUUID(), text: '这是一段合成文本',
    target: { x: 1450, y: 145, frame: null }, sources: [{ kind: 'card', reference: ref('card', source.id, importedProjectId),
      part: 'title', version: source.versionId }, { kind: 'card', reference: ref('card', source.id, importedProjectId),
      part: 'body', version: source.body.versionId }] }, actor);
  if ('receipt' in proposal) throw new Error('夹具候选尚未批准');
  const shown = mapping.externalCandidates.forProject(importedProjectId, owner).find(row => row.previewId === proposal.previewId)!;
  expect(shown.display.sources).toMatchObject([{ title: longTitle }, { bodyId: longBodyId }]);
  const { previewId, displayVersion } = shown;
  const selected = mapping.externalCandidates.decide(importedProjectId, { action: 'select', previewId, displayVersion }, owner);
  mapping.externalCandidates.decide(importedProjectId, { action: 'execute', previewId, displayVersion, selectionId: selected.selectionId! }, owner);
  expect(mapping.read({ type: 'version', projectId: importedProjectId, domain: 'externalCandidateTitle',
    id: source.id, versionId: source.versionId }, owner)).toMatchObject({ title: longTitle });
  const exported = mapping.fullPackage(importedProjectId, owner, '2026-12-10T08:00:00Z').toString('base64');
  expect(mapping.previewImport(exported, owner).failures).toEqual([]);
});

it('当前卡的正文没有真正保存同版本时只显示来源缺口', async () => {
  const { token } = session();
  const source = card('source');
  const live = new Database(join(directory, 'workspace.sqlite'), { fileMustExist: true });
  try {
    source.body.versionId = '未保存的版本';
    live.prepare('UPDATE mapping_cards SET value=? WHERE id=? AND project_id=?').run(JSON.stringify(source), source.id, projectId);
  } finally {
    live.close();
  }
  const candidate = await preview(proposal(source), token);
  expect(candidate.display).toMatchObject({ sources: [], gaps: [{ index: 1, reason: 'unverified' }] });
});

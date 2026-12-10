import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatCanvasReference, parseCardReference } from '../src/mapping/card-reference.js';
import type { ExternalAction } from '../src/mapping/external-access-contracts.js';
import type { ExternalCandidateRequest } from '../src/mapping/external-candidate-contracts.js';
import { captureSpatial } from '../src/mapping/frame-spatial.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { openMapping } from '../src/mapping/storage.js';
import { readZip, writeZip } from '../src/mapping/zip-store.js';

const projectId = 'candidate-project', origin = 'http://127.0.0.1:8987';
const agents = `/api/mapping/external-access/projects/${projectId}/candidate`;
const owners = `/api/mapping/projects/${projectId}/external-candidates`;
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
  expect(await http('/api/mapping/projects/' + projectId + versionPath, undefined, token)).toMatchObject({ code: 403 });
  const exported = mapping.fullPackage(projectId, owner, '2026-12-10T08:16:00Z').toString('base64');
  expect(mapping.previewImport(exported, owner).failures).toEqual([]);
  const restoredProject = 'restored-candidate';
  mapping.execute({ type: 'project.import', expected: null, commandId: crypto.randomUUID(), projectId: restoredProject,
    payload: { name: '候选恢复', base64: exported } }, owner);
  expect(mapping.read({ type: 'project', projectId: restoredProject }, owner).cards.find(row => row.title === '后来编辑候选标题')?.aiOrigin)
    .toEqual(created.aiOrigin);
  expect(await ok('/api/mapping/projects/' + restoredProject + versionPath)).toEqual(retained);
  expect(await ok(`/api/mapping/projects/${restoredProject}/versions/body/${source.body.id}/${source.body.versionId}`)).toEqual(source.body);
  const files = readZip(Buffer.from(exported, 'base64'));
  const manifest = JSON.parse(files.get('forkwise-project.json')!.toString('utf8'));
  const candidateIndex = manifest.mapping.cards.findIndex((row: { id: string }) => row.id === id);
  manifest.mapping.cards[candidateIndex].aiOrigin.external.sources[0].reference = '无效的原卡引用';
  manifest.mapping.stored.cards[candidateIndex].json = JSON.stringify(manifest.mapping.cards[candidateIndex]);
  files.set('forkwise-project.json', Buffer.from(JSON.stringify(manifest)));
  const malformed = writeZip([...files].map(([name, data]) => ({ name, data })));
  expect(mapping.previewImport(malformed.toString('base64'), owner).failures).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: `mapping.cards[${candidateIndex}].aiOrigin`, code: 'RECORD_FIELD' }),
  ]));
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

it('兼容正规长卡片引用，未展示的重叠分区改名可独立保存', async () => {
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
  const result = await ok(agents + '/execute', { commandId: request.commandId, previewId: choice.previewId }, token);
  expect(result.externalCandidate.target.frame).toBe(request.target.frame);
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

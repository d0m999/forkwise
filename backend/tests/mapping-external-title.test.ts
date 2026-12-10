import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hasPreviewText } from '../src/mapping/body-text.js';
import { formatCardReference, type CanvasObjectRef } from '../src/mapping/card-reference.js';
import type { ExternalTitleRequest, ExternalOwnerDecision } from '../src/mapping/external-operation-contracts.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { EXECUTE_FALLBACK_CODE } from '../src/mapping/recovery-contract.js';
import { openMapping } from '../src/mapping/storage.js';
import { checkWorkspaceRestore, writeWorkspaceSnapshot } from '../src/mapping/workspace-backup-snapshot.js';

const projectId = 'p';
const origin = 'http://127.0.0.1:8987';
const operationPath = '/api/mapping/projects/p/external-operations';
const titlePath = '/api/mapping/external-access/projects/p/card-title';
let directory: string;
let mapping: ReturnType<typeof openMapping>;
let ownerToken: string;
let owner: ReturnType<typeof mapping.access.authenticate>;
let app: ReturnType<typeof createWorkspaceApp>;
let fault: boolean;
let rolledBackPoseVersion: string | undefined;

function open() {
  mapping = openMapping(directory, { checkpoint: (phase, change) => {
    if (fault && phase === 'receipt' && change.externalTitle) {
      rolledBackPoseVersion = change.externalTitle.layout?.afterVersion;
      throw new Error('受控改标题写盘故障');
    }
  } });
  app = createWorkspaceApp(mapping, origin, () => new Response(''));
}

function change(type: string, expected: unknown, payload: object, project = projectId) {
  return mapping.execute({ commandId: crypto.randomUUID(), projectId: project, type, expected, payload }, owner);
}

function card(id = 'a') {
  const identity = mapping.read({ type: 'card.identity', projectId, id }, owner);
  if (identity.availability !== 'available') throw new Error('卡片夹具缺失');
  return identity.card;
}

function session({ read = true, id = 'a' } = {}) {
  const opened = mapping.access.openExternal(owner, projectId, { label: '测试 Agent', lifetimeMinutes: 60 });
  mapping.access.manageExternal(owner, projectId, opened.session.id, { action: 'approve',
    scope: { actions: read ? ['card.read', 'card.title'] : ['card.title'], objects: { kind: 'cards', cardIds: [id] } } });
  return opened;
}

function request(title: string, id = 'a'): ExternalTitleRequest {
  return { commandId: crypto.randomUUID(), reference: formatCardReference(projectId, id), expectedTitleVersion: card(id).versionId, title };
}

function measure(previewId: string, before = 60, after = before): ExternalOwnerDecision {
  const current = card();
  return { action: 'measure', previewId,
    measurement: { width: current.item.pose.width, poseVersion: current.item.versionId, cardTagsVersion: current.cardTags?.versionId ?? null,
      attachmentsVersion: current.attachments?.versionId ?? null, hasPreviewText: hasPreviewText(current.body), before, after } };
}

function history() { return mapping.read({ type: 'history', projectId }, owner); }

async function http(path: string, data?: unknown, token?: string, headers: Record<string, string> = {}) {
  const response = await app.request(origin + path, { method: data === undefined ? 'GET' : 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : { Cookie: `forkwise_workspace_8987=${ownerToken}`,
      'Sec-Fetch-Site': 'same-origin', 'X-Forkwise-Workspace-Approval': mapping.access.workspaceProof(owner) }),
      ...(data === undefined ? {} : { Origin: origin, 'Content-Type': 'application/json' }), ...headers },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  return { code: response.status, data: await response.json() };
}

async function ok(path: string, data?: unknown, token?: string) {
  const result = await http(path, data, token);
  expect(result.code, JSON.stringify(result.data)).toBe(200);
  return result.data;
}

beforeEach(() => {
  vi.setSystemTime(new Date('2026-12-10T09:00:00Z'));
  directory = mkdtempSync(join(tmpdir(), 'forkwise-external-title-'));
  fault = false;
  rolledBackPoseVersion = undefined;
  open();
  ownerToken = mapping.access.issue('human', ['*']);
  owner = mapping.access.authenticate(ownerToken);
  for (const id of [projectId, 'another-project']) change('project.create', null, { name: id }, id);
  change('thought.create', null, { id: 'a', title: '同名', text: 'A 正文', x: 0, y: 0 });
  change('thought.create', null, { id: 'b', title: '同名', text: 'B 正文', x: 400, y: 0 });
  const current = card();
  change('card.layout', { thought: current.versionId, body: current.body.versionId, pose: current.item.versionId,
    appearance: current.appearance?.versionId ?? null }, { id: 'a', necessaryHeight: 60 });
});

afterEach(() => {
  mapping.close();
  rmSync(directory, { recursive: true, force: true });
  vi.useRealTimers();
});

it('改标题复用实际卡面影响、独立版本与持久回执，CLI 和工作台竞交只写一步', async () => {
  const { token, session: agent } = session();
  const second = session();
  const old = card();
  const secondCard = card('b');
  const rename = request('换行\n的新标题');
  const originalHistory = history();
  const preview = await ok(`${titlePath}/preview`, rename, token);
  expect(preview).toMatchObject({ before: '同名', title: rename.title, confirmation: 'workspace_required', layout: 'measurement_required' });
  const submission = { ...rename, previewId: preview.previewId };
  expect(await http(`${titlePath}/execute`, submission, token)).toMatchObject({ code: 409, data: { code: 'APPROVAL_REQUIRED' } });
  expect(await http(operationPath, { action: 'cancel', previewId: preview.previewId }, token)).toMatchObject({ code: 403 });
  expect(await http(operationPath, undefined, ownerToken)).toMatchObject({ code: 403 });
  expect(await http(operationPath, undefined, undefined, { 'X-Forkwise-Workspace-Approval': 'peer' })).toMatchObject({ code: 403 });
  expect(history()).toEqual(originalHistory);
  const measured = await ok(operationPath, measure(preview.previewId, 60, 360));
  expect(measured.review.layout).toMatchObject({ beforeHeight: old.item.pose.height, afterHeight: 360, beforeVersion: old.item.versionId });
  expect(history()).toEqual(originalHistory);
  const confirmationId = measured.review.id;
  await ok(operationPath, { action: 'approve', confirmationId, previewId: preview.previewId });
  change('body.edit', old.body.versionId, { id: 'a', text: '独立更新的正文' });
  const updatedBody = card().body;
  const unaffected = change('thought.title', secondCard.versionId, { id: 'b', title: '另一张独立修改' });
  const [workspace, agentResult] = await Promise.all([
    ok(operationPath, { action: 'execute', confirmationId, previewId: preview.previewId }),
    ok(`${titlePath}/execute`, submission, token),
  ]);
  expect(workspace.receipt).toEqual(agentResult);
  expect(agentResult).toMatchObject({ commandId: rename.commandId, revision: unaffected.revision + 1,
    changedIds: ['a', old.item.id], approvedBy: owner.actor.id,
    externalTitle: { status: 'applied', actor: { id: agent.id, type: 'agent' }, reference: rename.reference,
      title: { before: old.title, after: rename.title, beforeVersion: old.versionId, afterVersion: card().versionId },
      layout: { afterVersion: card().item.versionId } } });
  expect(agentResult).not.toHaveProperty('bodyVersionId');
  expect(card().body).toEqual(updatedBody);
  expect(history().undo.at(-1)).toMatchObject({ label: 'thought.title', id: rename.commandId, actor: { id: agent.id }, approvedBy: owner.actor.id });
  expect(history().undo).toHaveLength(originalHistory.undo.length + 3);
  expect(await http(`${titlePath}/receipt?commandId=${rename.commandId}`, undefined, second.token)).toMatchObject({ code: 404 });
  expect(await http(`${titlePath}/execute`, { ...submission, title: '负载被替换' }, token)).toMatchObject({ code: 409, data: { code: 'IDEMPOTENCY_MISMATCH' } });
  change('thought.title', card().versionId, { id: 'a', title: '之后更改' });
  vi.setSystemTime(new Date('2026-12-10T09:16:00Z'));
  mapping.close();
  open();
  owner = mapping.access.authenticate(ownerToken);
  expect(await ok(`${titlePath}/receipt?commandId=${rename.commandId}`, undefined, token)).toEqual(agentResult);
  expect(await ok(`${titlePath}/execute`, submission, token)).toEqual(agentResult);
  expect(card().title).toBe('之后更改');
  mapping.access.manageExternal(owner, projectId, agent.id, { action: 'revoke' });
  expect(await http(`${titlePath}/receipt?commandId=${rename.commandId}`, undefined, token)).toMatchObject({ code: 403 });
  expect(await http(`${titlePath}/execute`, submission, token)).toMatchObject({ code: 403 });
  expect((await ok(operationPath))[0].receipt).toEqual(agentResult);
});

it('过期未提交的原命令需重新预览，取消和卡片版本冲突零写入，写盘故障整体回滚', async () => {
  const { token } = session();
  const originalHistory = history();
  const originalCard = card();
  const cancelled = await ok(`${titlePath}/preview`, request('取消'), token);
  expect(await ok(operationPath, { action: 'cancel', previewId: cancelled.previewId })).toMatchObject({ status: 'cancelled' });
  const rename = request('精确批准');
  const preview = await ok(`${titlePath}/preview`, rename, token);
  const measured = await ok(operationPath, measure(preview.previewId));
  const decision = { action: 'execute', previewId: preview.previewId, confirmationId: measured.review.id };
  vi.setSystemTime(new Date('2026-12-10T09:15:00Z'));
  expect(await http(operationPath, decision)).toMatchObject({ code: 409, data: { code: 'PREVIEW_EXPIRED' } });
  const fresh = await ok(`${titlePath}/preview`, rename, token);
  expect(fresh.previewId).not.toBe(preview.previewId);
  expect(await http(operationPath, decision)).toMatchObject({ code: 404 });
  expect(await http(`${titlePath}/execute`, { ...rename, previewId: preview.previewId }, token))
    .toMatchObject({ code: 409, data: { code: 'PREVIEW_CHANGED' } });
  const freshReview = await ok(operationPath, measure(fresh.previewId, 60, 360));
  fault = true;
  expect(await http(operationPath, { action: 'execute', previewId: fresh.previewId, confirmationId: freshReview.review.id }))
    .toMatchObject({ code: 503, data: { code: EXECUTE_FALLBACK_CODE } });
  fault = false;
  expect(card()).toEqual(originalCard);
  expect(rolledBackPoseVersion).toBeDefined();
  expect(await http(`/api/mapping/projects/p/versions/pose/${originalCard.item.id}/${rolledBackPoseVersion}`)).toMatchObject({ code: 404 });
  expect(history()).toEqual(originalHistory);
  expect((await ok(operationPath))[0]).toMatchObject({ status: 'pending', approval: null, receipt: null });
  expect(await http(`${titlePath}/receipt?commandId=${rename.commandId}`, undefined, token)).toMatchObject({ code: 404 });
  change('thought.title', card().versionId, { id: 'a', title: '抢先修改' });
  const newer = history();
  expect(await http(operationPath, { action: 'execute', previewId: fresh.previewId, confirmationId: freshReview.review.id }))
    .toMatchObject({ code: 409, data: { code: 'VERSION_CONFLICT' } });
  expect(history()).toEqual(newer);
  expect(card().title).toBe('抢先修改');
});

it('本人预先授权单项，新标题相同也落最小回执，写入许可不透露原标题和正文', async () => {
  const { token, session: agent } = session({ read: false });
  const rename = request('同名');
  const projected = await ok(`${titlePath}/preview`, request('猜一个标题'), token);
  expect(projected).not.toHaveProperty('before');
  expect(projected).not.toHaveProperty('layout');
  const exact = await ok(operationPath, { action: 'prepare', sessionId: agent.id, request: rename });
  const review = await ok(operationPath, measure(exact.previewId));
  await ok(operationPath, { action: 'approve', previewId: exact.previewId, confirmationId: review.review.id });
  expect(await http('/api/mapping/execute', { commandId: rename.commandId, projectId, type: 'thought.title', expected: rename.expectedTitleVersion,
    payload: { id: 'a', title: rename.title } }, token)).toMatchObject({ code: 403, data: { code: 'EXTERNAL_SCOPE_FORBIDDEN' } });
  const editGroup = crypto.randomUUID();
  const separateEdit = () => mapping.execute({ commandId: crypto.randomUUID(), projectId, editGroup,
    type: 'thought.title', expected: card('b').versionId, payload: { id: 'b', title: card('b').title + '字' } }, owner);
  separateEdit();
  const originalHistory = history();
  const originalCard = card();
  const result = await ok(`${titlePath}/execute`, rename, token);
  expect(result).toMatchObject({ revision: originalHistory.revision, externalTitle: { status: 'unchanged' } });
  expect(result).not.toHaveProperty('changedIds');
  expect(result.externalTitle).not.toHaveProperty('title');
  expect(result).not.toHaveProperty('bodyVersionId');
  expect(history()).toEqual(originalHistory);
  expect(card()).toEqual(originalCard);
  separateEdit();
  expect(history().undo).toHaveLength(originalHistory.undo.length);
  expect(await http(`${titlePath}/receipt?commandId=${rename.commandId}`, undefined, token)).toMatchObject({ code: 403 });
  expect(await http(`${titlePath}/execute`, { ...rename, previewId: exact.previewId }, token)).toMatchObject({ code: 403 });
  expect(await http(`${titlePath}/preview`, { ...rename, title: '同键改负载' }, token)).toMatchObject({
    code: 403, data: { code: 'EXTERNAL_SCOPE_FORBIDDEN' },
  });
  const ownerRecords = await ok(operationPath);
  expect(ownerRecords[0].receipt.externalTitle).toMatchObject({ status: 'unchanged', title: { before: '同名', after: '同名' } });
});

it('同一 Agent 复用正文补丁的命令编号不能读到不相干的回执', async () => {
  const opened = mapping.access.openExternal(owner, projectId, { label: '标题与正文 Agent', lifetimeMinutes: 60 });
  const body = card().body;
  const target = { cardId: 'a', blockId: body.blocks[0]!.id, bodyVersionId: body.versionId, range: { start: 0, end: 1 } };
  mapping.access.manageExternal(owner, projectId, opened.session.id, { action: 'approve', scope: {
    actions: ['card.read', 'card.title', 'body.patch'], objects: { kind: 'cards', cardIds: ['a'] }, body: [target],
  } });
  const original = request('用不同类型的同一个命令号');
  const preview = await ok(`${titlePath}/preview`, original, opened.token);
  const patched = await ok('/api/mapping/execute', { commandId: original.commandId, projectId, type: 'body.patch', expected: body.versionId,
    payload: { id: 'a', blockId: target.blockId, range: target.range, text: 'C' } }, opened.token);
  expect(patched).toMatchObject({ commandId: original.commandId, bodyVersionId: card().body.versionId });
  expect(await http(`${titlePath}/receipt?commandId=${original.commandId}`, undefined, opened.token)).toMatchObject({ code: 404 });
  for (const [path, payload] of [['preview', original], ['execute', { ...original, previewId: preview.previewId }]] as const) {
    const reply = await http(`${titlePath}/${path}`, payload, opened.token);
    expect(reply).toMatchObject({ code: 409, data: { code: 'IDEMPOTENCY_MISMATCH' } });
    expect(reply.data).not.toHaveProperty('bodyVersionId');
  }
  expect((await ok(operationPath))[0]).toMatchObject({ status: 'pending', receipt: null });
  expect(card().title).toBe('同名');
});

it('改标题核对直接和组合端点的实移，在授权内投影并精确校验相关几何', async () => {
  const original = card();
  const sibling = card('b');
  const opened = mapping.access.openExternal(owner, projectId, { label: '连线影响复核', lifetimeMinutes: 60 });
  const token = opened.token;
  mapping.access.manageExternal(owner, projectId, opened.session.id, { action: 'approve', scope: {
    actions: ['card.read', 'card.title', 'canvas.read'], objects: { kind: 'cards', cardIds: ['a', 'b'] },
  } });
  change('thought.create', null, { id: 'private-endpoint', title: '不得披露的对侧卡片', text: '越权正文', x: 800, y: 300 });
  change('group.create', { groups: { 'affected-group': null }, containment: { [original.item.id]: null, [sibling.item.id]: null } },
    { id: 'affected-group', itemIds: [original.item.id, sibling.item.id] });
  const state = () => mapping.read({ type: 'project', projectId }, owner);
  const group = state().groups![0]!;
  const farEnd = { kind: 'bound', itemId: card('private-endpoint').item.id, side: 'left' };
  for (const [id, start] of [
    ['moving-card-end', { kind: 'bound', itemId: original.item.id, side: 'bottom' }],
    ['moving-group-end', { kind: 'bound', targetKind: 'group', itemId: group.itemId, side: 'bottom' }],
    ['fixed-top-end', { kind: 'bound', itemId: original.item.id, side: 'top' }],
  ] as const) change('connector.create', null, { id, start, end: farEnd });
  const requestTitle = request('长标题\n移动端点');
  const attempt = await ok(`${titlePath}/preview`, requestTitle, token);
  const before = history();
  const blocked = await http(operationPath, measure(attempt.previewId, 60, 360));
  expect(blocked).toMatchObject({ code: 403, data: { code: 'DERIVED_SCOPE_REQUIRED' } });
  expect(JSON.stringify(blocked)).not.toContain('private-endpoint');
  expect(history()).toEqual(before);

  const affected: CanvasObjectRef[] = [{ kind: 'connector', id: 'moving-card-end' },
    { kind: 'connector', id: 'moving-group-end' }, { kind: 'group', id: group.id }];
  const shareAffectedObjects = (sessionId: string, targets = affected) => mapping.externalShares.select(projectId, {
    action: 'share', revision: before.revision, sessionId, includeAdjacentConnectors: false, requestKey: crypto.randomUUID(), targets,
  }, owner);
  shareAffectedObjects(opened.session.id, affected.slice(0, 2));
  shareAffectedObjects(opened.session.id, affected.slice(2));
  expect(await http(operationPath, measure(attempt.previewId, 60, 360))).toEqual(blocked);
  const partial = mapping.access.openExternal(owner, projectId, { label: '看不到组合内第二张卡', lifetimeMinutes: 60 });
  mapping.access.manageExternal(owner, projectId, partial.session.id, { action: 'approve', scope: {
    actions: ['card.read', 'card.title', 'canvas.read'], objects: { kind: 'cards', cardIds: ['a'] },
  } });
  shareAffectedObjects(partial.session.id);
  const partialPreview = await ok(`${titlePath}/preview`, request('改名不能暴露组内私有几何'), partial.token);
  expect(await http(operationPath, measure(partialPreview.previewId, 60, 360))).toEqual(blocked);
  expect(history()).toEqual(before);
  shareAffectedObjects(opened.session.id);
  const prepared = await ok(operationPath, measure(attempt.previewId, 60, 360));
  const endpoints = prepared.review.layout.connectors;
  expect(endpoints.map((end: { id: string }) => end.id)).toEqual(['moving-card-end', 'moving-group-end']);
  expect(prepared.review.layout.groups).toEqual([expect.objectContaining({ id: group.id, versionId: group.versionId,
    before: expect.objectContaining({ height: original.item.pose.height + 20 }), after: expect.objectContaining({ height: 380 }) })]);
  expect(endpoints).toMatchObject([
    { end: 'start', before: { y: original.item.pose.height }, after: { y: 360 } },
    { end: 'start', before: { y: original.item.pose.height + 10 }, after: { y: 370 } },
  ]);
  const disclosed = await ok(`${titlePath}/preview`, requestTitle, token);
  expect(disclosed.layout.connectors).toEqual(endpoints);
  expect(JSON.stringify(disclosed)).not.toContain('private-endpoint');
  const confirmationId = prepared.review.id;
  await ok(operationPath, { action: 'approve', previewId: attempt.previewId, confirmationId });
  const firstLine = state().connectors!.find(line => line.id === 'moving-card-end')!;
  change('connector.reconnect', firstLine.versionId, { id: firstLine.id, endpoint: 'start',
    value: { kind: 'bound', itemId: original.item.id, side: 'right' } });
  expect(await http(`${titlePath}/execute`, { ...requestTitle, previewId: attempt.previewId }, token))
    .toMatchObject({ code: 409, data: { code: 'VERSION_CONFLICT' } });
  expect(card().title).toBe(original.title);
  await ok(operationPath, { action: 'cancel', previewId: attempt.previewId });
  const retry = await ok(`${titlePath}/preview`, requestTitle, token);
  expect(retry.previewId).not.toBe(attempt.previewId);
  const refreshed = await ok(operationPath, measure(retry.previewId, 60, 360));
  const unrelated = state().connectors!.find(line => line.id === 'fixed-top-end')!;
  change('connector.style', unrelated.versionId, { id: unrelated.id, style: { color: '#ff0000' } });
  const lines = state().connectors;
  const result = await ok(operationPath, { action: 'execute', previewId: retry.previewId, confirmationId: refreshed.review.id });
  expect(result.receipt.externalTitle.layout.connectors).toEqual(refreshed.review.layout.connectors);
  expect(state().connectors).toEqual(lines);
  expect(state().groups![0]!.versionId).toBe(group.versionId);
  expect(JSON.stringify(result.receipt)).not.toContain('private-endpoint');
});

it('仅分享直绑连线或分开分享线与卡均不能读取关系或执行，需同一固定选区', async () => {
  const original = card();
  const opened = mapping.access.openExternal(owner, projectId, { label: '关联范围复核', lifetimeMinutes: 60 });
  const token = opened.token;
  mapping.access.manageExternal(owner, projectId, opened.session.id, { action: 'approve', scope: {
    actions: ['card.read', 'card.title', 'canvas.read'], objects: { kind: 'cards', cardIds: ['a'] },
  } });
  change('connector.create', null, { id: 'bound-line', start: { kind: 'bound', itemId: original.item.id, side: 'bottom' },
    end: { kind: 'free', point: { x: 800, y: 390 } } });
  const makeShare = (targets: CanvasObjectRef[]) => mapping.externalShares.select(projectId, { action: 'share', revision: history().revision,
    sessionId: opened.session.id, includeAdjacentConnectors: false, requestKey: crypto.randomUUID(), targets }, owner);
  const line = { kind: 'connector', id: 'bound-line' } as const;
  const target = { kind: 'card', id: original.id } as const;
  const rename = request('作用于绑线的长标题');
  const preview = await ok(`${titlePath}/preview`, rename, token);
  makeShare([line]);
  expect(await http(operationPath, measure(preview.previewId, 60, 360))).toMatchObject({ code: 403, data: { code: 'DERIVED_SCOPE_REQUIRED' } });
  makeShare([target]);
  expect(await http(operationPath, measure(preview.previewId, 60, 360))).toMatchObject({ code: 403, data: { code: 'DERIVED_SCOPE_REQUIRED' } });
  change('connector.create', null, { id: 'another-bound-line', start: { kind: 'bound', itemId: original.item.id, side: 'left' },
    end: { kind: 'free', point: { x: -280, y: 80 } } });
  makeShare([line, target]);
  makeShare([{ kind: 'connector', id: 'another-bound-line' }, target]);
  const checked = await ok(operationPath, measure(preview.previewId, 60, 360));
  expect(checked.review.layout.connectors.map(({ id }: CanvasObjectRef) => id)).toEqual(['bound-line', 'another-bound-line']);
  const result = await ok(operationPath, { action: 'execute', previewId: preview.previewId, confirmationId: checked.review.id });
  expect(result.receipt.externalTitle.layout.connectors).toEqual(checked.review.layout.connectors);
  expect(await ok(`${titlePath}/receipt?commandId=${rename.commandId}`, undefined, token)).toEqual(result.receipt);
});

it('实际受影响组合中间的成员移动即使轮廓数值未变，也会使原批准失效', async () => {
  const original = card();
  const opened = mapping.access.openExternal(owner, projectId, { label: '组合读依赖', lifetimeMinutes: 60 });
  const token = opened.token;
  mapping.access.manageExternal(owner, projectId, opened.session.id, { action: 'approve', scope: {
    actions: ['card.read', 'card.title', 'canvas.read'], objects: { kind: 'cards', cardIds: ['a'] },
  } });
  change('shape.create', null, { id: 'inner-member', content: { shapeType: 'rectangle', shortText: '位于轮廓内部' },
    pose: { x: 35, y: 30, width: 40, height: 40 } });
  const state = () => mapping.read({ type: 'project', projectId }, owner);
  const inner = state().shapes![0]!;
  change('group.create', { groups: { 'move-group': null }, containment: { [original.item.id]: null, [inner.item.id]: null } },
    { id: 'move-group', itemIds: [original.item.id, inner.item.id] });
  mapping.externalShares.select(projectId, { action: 'share', revision: history().revision, sessionId: opened.session.id,
    includeAdjacentConnectors: false, requestKey: crypto.randomUUID(), targets: [{ kind: 'group', id: 'move-group' }] }, owner);
  const rename = request('改标题受实际组合依赖约束');
  const preview = await ok(`${titlePath}/preview`, rename, token);
  const checked = await ok(operationPath, measure(preview.previewId, 60, 360));
  await ok(operationPath, { action: 'approve', previewId: preview.previewId, confirmationId: checked.review.id });
  const groupBefore = state().groups![0];
  change('shape.move', inner.item.versionId, { id: inner.id, x: 35, y: 40 });
  expect(state().groups![0]).toEqual(groupBefore);
  expect(state().shapes![0]!.item.versionId).not.toBe(inner.item.versionId);
  const historyBefore = history();
  expect(await http(`${titlePath}/execute`, { ...rename, previewId: preview.previewId }, token))
    .toMatchObject({ code: 409, data: { code: 'VERSION_CONFLICT' } });
  expect(history()).toEqual(historyBefore);
  expect(card().title).toBe(original.title);
});

it('批准后卡面宽度改变，先取消旧预览再重新承认卡面测量', async () => {
  const { token } = session();
  const rename = request('高度不会变化的另一标题');
  const preview = await ok(`${titlePath}/preview`, rename, token);
  const checked = await ok(operationPath, measure(preview.previewId));
  await ok(operationPath, { action: 'approve', previewId: preview.previewId, confirmationId: checked.review.id });
  const before = card();
  change('pose.batch', { a: before.item.versionId }, { poses: [{ id: 'a', ...before.item.pose, width: before.item.pose.width + 50 }] });
  const failure = await http(`${titlePath}/execute`, { ...rename, previewId: preview.previewId }, token);
  expect(failure).toMatchObject({ code: 409, data: { code: 'VERSION_CONFLICT' } });
  expect(failure.data.message).toContain('请在工作台取消原预览，再重新预览');
  expect(card().title).toBe(before.title);
  await ok(operationPath, { action: 'cancel', previewId: preview.previewId });
  const fresh = await ok(`${titlePath}/preview`, rename, token);
  expect(fresh.previewId).not.toBe(preview.previewId);
  const remeasured = await ok(operationPath, measure(fresh.previewId));
  const applied = await ok(operationPath, { action: 'execute', previewId: fresh.previewId, confirmationId: remeasured.review.id });
  expect(applied.receipt.externalTitle.title.after).toBe(rename.title);
  expect(card().item.pose.width).toBe(before.item.pose.width + 50);
});

it('隔离备份恢复保留本人已提交的改标题回执，原会话和未批准预览被清除', async () => {
  const { token } = session();
  const rename = request('保留历史回执');
  const preview = await ok(`${titlePath}/preview`, rename, token);
  const checked = await ok(operationPath, measure(preview.previewId));
  const result = await ok(operationPath, { action: 'execute', previewId: preview.previewId, confirmationId: checked.review.id });
  await ok(`${titlePath}/preview`, request('不恢复未批准请求'), token);
  const target = mkdtempSync(join(tmpdir(), 'forkwise-title-restore-'));
  const source = new Database(join(directory, 'workspace.sqlite'), { fileMustExist: true });
  try {
    const path = join(target, 'workspace.sqlite');
    await writeWorkspaceSnapshot(source, path);
    checkWorkspaceRestore(source, path);
    const restored = openMapping(target);
    try {
      expect(() => restored.access.authenticate(token)).toThrowError(expect.objectContaining({ code: 'UNAUTHORIZED' }));
      const restoredOwner = restored.access.authenticate(restored.access.issue('human', ['*']));
      expect(restored.externalOperations.forProject(projectId, restoredOwner)).toEqual([expect.objectContaining({
        status: 'committed', commandId: rename.commandId, receipt: result.receipt,
      })]);
    } finally { restored.close(); }
  } finally {
    source.close();
    rmSync(target, { recursive: true, force: true });
  }
});

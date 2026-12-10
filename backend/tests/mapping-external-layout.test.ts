import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatCanvasReference, parseCanvasReference, type CanvasObjectRef } from '../src/mapping/card-reference.js';
import type { ExternalLayoutIntent } from '../src/mapping/external-layout-contracts.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
import { captureSpatial } from '../src/mapping/frame-spatial.js';
import { openMapping } from '../src/mapping/storage.js';

const projectId = 'layout-project', origin = 'http://127.0.0.1:8987';
const agents = '/api/mapping/external-access/projects/' + projectId + '/canvas-layout';
const titles = '/api/mapping/external-access/projects/' + projectId + '/card-title';
const owners = '/api/mapping/projects/' + projectId + '/external-layout';
let directory: string;
let mapping: ReturnType<typeof openMapping>, app: ReturnType<typeof createWorkspaceApp>;
let ownerToken: string, owner: ReturnType<typeof mapping.access.authenticate>;
let fault = false;
let checkpoints: string[];

function open() {
  mapping = openMapping(directory, { checkpoint: (phase, change) => {
    if (change.externalLayout) checkpoints.push(phase);
    if (fault && phase === 'receipt' && change.externalLayout) throw new Error('受控写盘故障');
  } });
  app = createWorkspaceApp(mapping, origin, () => new Response(''));
}
function execute(type: string, expected: unknown, payload: object) {
  return mapping.execute({ commandId: crypto.randomUUID(), projectId, type, expected, payload }, owner);
}
const state = () => mapping.read({ type: 'project', projectId }, owner);
const card = (id: string) => state().cards.find(card => card.id === id)!;
const history = () => mapping.read({ type: 'history', projectId }, owner);
const object = (kind: CanvasObjectRef['kind'], id: string) => ({ kind, id });
const ref = (kind: CanvasObjectRef['kind'], id: string) => formatCanvasReference(projectId, object(kind, id));
const cardRefs = (ids: string[]) => ids.map(id => ref('card', id));
const cardObjects = (ids: string[]) => ids.map(id => object('card', id));
const travel = (direction: 'undo' | 'redo') => execute('history.' + direction, history().revision, {});
const parentOf = (id: string) => state().containment?.find(edge => edge.id === id)?.parent ?? null;

function session(cardIds?: string[]) {
  const invite = mapping.access.openExternal(owner, projectId, { label: '布局测试代理', lifetimeMinutes: 60 });
  mapping.access.manageExternal(owner, projectId, invite.session.id, { action: 'approve', scope: {
    objects: cardIds ? { kind: 'cards', cardIds } : { kind: 'project' }, actions: ['card.read', 'canvas.read', 'canvas.layout', 'card.title'],
  } });
  return invite;
}
function share(sessionId: string, targets: CanvasObjectRef[]) {
  const result = mapping.externalShares.select(projectId, { action: 'share', revision: history().revision,
    sessionId, requestKey: crypto.randomUUID(), targets, includeAdjacentConnectors: false }, owner);
  expect(result.body).toHaveProperty('shareId');
  return 'shareId' in result.body ? result.body.shareId : '';
}
const request = (shareId: string, intent: ExternalLayoutIntent) => ({ commandId: crypto.randomUUID(), shareId, intent });

async function http(path: string, data?: unknown, token?: string) {
  const response = await app.request(origin + path, { method: data === undefined ? 'GET' : 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : { Cookie: `forkwise_workspace_8987=${ownerToken}`,
      'Sec-Fetch-Site': 'same-origin', 'X-Forkwise-Workspace-Approval': mapping.access.workspaceProof(owner) }),
      ...(data === undefined ? {} : { Origin: origin, 'Content-Type': 'application/json' }) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  return { code: response.status, data: await response.json() };
}
async function ok(path: string, data?: unknown, token?: string) {
  const result = await http(path, data, token);
  expect(result.code, JSON.stringify(result.data)).toBe(200);
  return result.data;
}
const preview = (input: ReturnType<typeof request>, token: string) => ok(agents + '/preview', input, token);
const decide = (action: 'approve' | 'execute' | 'cancel', previewId: string) => ok(owners, { action, previewId });
async function apply(shareId: string, intent: ExternalLayoutIntent, token: string) {
  const requested = request(shareId, intent);
  const pending = await preview(requested, token);
  const result = await decide('execute', pending.previewId);
  expect(result.receipt.externalLayout.diff).toEqual(pending.diff);
  return { requested, pending, result };
}

beforeEach(() => {
  vi.setSystemTime(new Date('2026-12-10T09:00:00Z'));
  checkpoints = [];
  fault = false;
  directory = mkdtempSync(join(tmpdir(), 'forkwise-external-layout-'));
  open();
  ownerToken = mapping.access.issue('human', ['*']);
  owner = mapping.access.authenticate(ownerToken);
  execute('project.create', null, { name: '测试工作台' });
  for (const [id, x, y] of [['a', 30, 170], ['b', 530, 90], ['c', 960, 280], ['d', 670, 550],
    ['e', 450, 700], ['f', 980, 40], ['other', 3200, 1600]] as const)
    execute('thought.create', null, { id, title: id, text: id + ' 正文', x, y });
});
afterEach(() => {
  mapping.close();
  rmSync(directory, { recursive: true, force: true });
  vi.useRealTimers();
});

it('两列使用已保存布局、固定分享覆盖随动及连线，批准只落一步历史且原键可恢复', async () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  execute('shape.create', null, { id: 'note', content: { shapeType: 'rectangle', shortText: '合成批注' },
    pose: { x: 740, y: 100, width: 100, height: 70 } });
  const note = state().shapes![0]!;
  const host = card('b');
  execute('attachment.attach', { attachment: null, containment: null, target: { itemId: host.item.id, versionId: host.item.versionId } },
    { itemId: note.item.id, targetItemId: host.item.id });
  execute('connector.create', null, { id: 'takes-other-end', start: { kind: 'bound', itemId: host.item.id, side: 'right' },
    end: { kind: 'bound', itemId: card('other').item.id, side: 'left' } });
  const { token, session: agent } = session(ids);
  const separate = share(agent.id, cardObjects(ids));
  const trail = [object('connector', 'takes-other-end'), object('shape', 'note')];
  share(agent.id, trail);
  const partial = request(separate, { kind: 'two-columns', targets: cardRefs(ids), gap: 24 });
  const original = state(), originalHistory = history();
  const failure = await http(agents + '/preview', partial, token);
  expect(failure).toMatchObject({ code: 403, data: { code: 'DERIVED_SCOPE_REQUIRED' } });
  expect(failure.data.message).toContain('随动批注');
  expect(failure.data.message).toContain('普通连线');
  expect(failure.data.message).not.toMatch(/takes-other-end|other|note/);
  const input = { ...partial, shareId: share(agent.id, [...cardObjects(ids), ...trail]) };
  const pending = await preview(input, token);
  expect(checkpoints).toEqual([]);
  expect(pending.diff.basis).toMatchObject({ targets: ids.map(id => ({ reference: ref('card', id) })),
    columns: 2, gap: 24, origin: { x: 30, y: 40 } });
  expect(pending.diff.objects.find((value: { reference: string }) => value.reference === ref('shape', 'note')))
    .toMatchObject({ before: { attachedTo: ref('card', 'b') }, after: { attachedTo: ref('card', 'b') } });
  expect(pending.diff.connectors[0].after.start.reference).toBe(ref('card', 'b'));
  expect(pending.diff.connectors[0].after).not.toHaveProperty('end');
  expect(JSON.stringify(pending)).not.toContain('/other');
  expect(state()).toEqual(original);
  expect(history()).toEqual(originalHistory);
  const submission = { ...input, previewId: pending.previewId };
  expect(await http(agents + '/execute', submission, token)).toMatchObject({ code: 409, data: { code: 'APPROVAL_REQUIRED' } });
  expect(await http(owners, { action: 'approve', previewId: pending.previewId }, token)).toMatchObject({ code: 403 });
  await decide('approve', pending.previewId);
  // An independent saved edit should not invalidate these dependencies.
  execute('thought.title', card('other').versionId, { id: 'other', title: '无关的新标题' });
  const previousHistory = history();
  fault = true;
  expect(await http(agents + '/execute', submission, token)).toMatchObject({ code: 503 });
  fault = false;
  expect(history()).toEqual(previousHistory);
  expect(card('b').item).toEqual(host.item);
  expect(await http(agents + '/receipt?commandId=' + input.commandId, undefined, token)).toMatchObject({ code: 404 });
  checkpoints.length = 0;
  const [ownerResult, receipt] = await Promise.all([decide('execute', pending.previewId), ok(agents + '/execute', submission, token)]);
  expect(ownerResult.receipt).toEqual(receipt);
  expect(checkpoints).toEqual(['versions', 'history', 'receipt']);
  expect(history().undo).toHaveLength(previousHistory.undo.length + 1);
  expect(history().undo.at(-1)).toMatchObject({ approvedBy: owner.actor.id, actor: { id: agent.id }, label: 'canvas.move', id: input.commandId });
  const moved = state();
  const pose = (id: string) => moved.cards.find(card => card.id === id)!.item.pose;
  expect(pose('a').x).toBe(pose('c').x);
  expect(pose('a').x).toBe(pose('e').x);
  expect(pose('b').x).toBe(pose('d').x);
  expect(pose('b').x).toBe(pose('f').x);
  expect(pose('a').y).toBe(pose('b').y);
  expect(pose('c').y).toBe(pose('a').y + Math.max(pose('a').height, pose('b').height) + 24);
  expect(moved.shapes![0]!.item.pose.x - note.item.pose.x).toBe(pose('b').x - host.item.pose.x);
  expect(moved.attachments).toEqual(original.attachments);
  expect(moved.connectors).toEqual(original.connectors);
  expect(card('other').item).toEqual(original.cards.find(v => v.id === 'other')!.item);
  travel('undo');
  expect(state().cards.map(v => v.item.pose)).toEqual(original.cards.map(v => v.item.pose));
  expect(state().shapes![0]!.item.pose).toEqual(note.item.pose);
  travel('redo');
  expect(state().cards.map(v => v.item.pose)).toEqual(moved.cards.map(v => v.item.pose));
  expect(state().shapes![0]!.item.pose).toEqual(moved.shapes![0]!.item.pose);
  const peer = session();
  expect(await http(agents + '/receipt?commandId=' + input.commandId, undefined, peer.token)).toMatchObject({ code: 404 });
  vi.setSystemTime(new Date('2026-12-10T09:16:00Z'));
  mapping.close();
  open();
  owner = mapping.access.authenticate(ownerToken);
  expect(await ok(agents + '/execute', submission, token)).toEqual(receipt);
  expect(await ok(agents + '/receipt?commandId=' + input.commandId, undefined, token)).toEqual(receipt);
  mapping.access.manageExternal(owner, projectId, agent.id, { action: 'revoke' });
  expect(await http(agents + '/receipt?commandId=' + input.commandId, undefined, token)).toMatchObject({ code: 403 });
});

it('几何基准、异尺寸边缘等距、新依赖冲突、取消和旧命令号互斥', async () => {
  const a = card('a'), b = card('b');
  execute('pose.batch', { a: a.item.versionId, b: b.item.versionId }, { poses: [
    { id: 'a', ...a.item.pose, width: 130, height: 95 }, { id: 'b', ...b.item.pose, width: 190, height: 175 },
  ] });
  execute('shape.create', null, { id: 'wrong-target', content: { shapeType: 'rectangle', shortText: '' },
    pose: { x: 1800, y: 1000, width: 80, height: 45 } });
  const { token, session: agent } = session();
  const shareId = share(agent.id, [...cardObjects(['a', 'b', 'c']), object('shape', 'wrong-target')]);
  const targets = cardRefs(['a', 'b', 'c']);
  expect(await http(agents + '/preview', request(shareId, { kind: 'two-columns',
    targets: [targets[0]!, ref('shape', 'wrong-target')], gap: 12 }), token))
    .toMatchObject({ code: 400, data: { code: 'INVALID_LAYOUT_TARGETS' } });
  const spaced = await apply(shareId, { kind: 'distribute', targets: [...targets].reverse(), axis: 'horizontal' }, token);
  const firstGap = card('b').item.pose.x - card('a').item.pose.x - card('a').item.pose.width;
  expect(card('c').item.pose.x - card('b').item.pose.x - card('b').item.pose.width).toBeCloseTo(firstGap);
  expect(spaced.pending.diff.basis.gap).toBeCloseTo(firstGap);
  const vertical = await apply(shareId, { kind: 'distribute', targets, axis: 'vertical' }, token);
  const order = ['a', 'b', 'c'].map(card).sort((a, b) => a.item.pose.y - b.item.pose.y), y = (index: number) => order[index]!.item.pose;
  expect(y(2).y - y(1).y - y(1).height).toBeCloseTo(vertical.pending.diff.basis.gap);
  expect(y(1).y - y(0).y - y(0).height).toBeCloseTo(vertical.pending.diff.basis.gap);
  const aligned = await apply(shareId, { kind: 'align', targets, axis: 'vertical', edge: 'center' }, token);
  for (const id of ['a', 'b', 'c']) expect(card(id).item.pose.y + card(id).item.pose.height / 2).toBe(aligned.pending.diff.basis.anchor);
  const edged = await apply(shareId, { kind: 'align', targets, axis: 'horizontal', edge: 'end' }, token);
  for (const id of ['a', 'b', 'c']) expect(card(id).item.pose.x + card(id).item.pose.width).toBe(edged.pending.diff.basis.anchor);

  const input = request(shareId, { kind: 'move', targets, dx: 83, dy: 7 });
  const pending = await preview(input, token);
  const titleRequest = { commandId: input.commandId, reference: ref('card', 'a'), expectedTitleVersion: card('a').versionId, title: '重键' };
  expect(await http(titles + '/preview', titleRequest, token)).toMatchObject({ code: 409, data: { code: 'IDEMPOTENCY_MISMATCH' } });
  const titlePending = await ok(titles + '/preview', { ...titleRequest, commandId: crypto.randomUUID() }, token);
  expect(await http(agents + '/preview', { ...input, commandId: titlePending.commandId }, token))
    .toMatchObject({ code: 409, data: { code: 'IDEMPOTENCY_MISMATCH' } });
  const aAfter = card('a');
  expect(await http('/api/mapping/execute', { commandId: input.commandId, projectId, type: 'canvas.move',
    expected: { [aAfter.item.id]: aAfter.item.versionId }, payload: { targets: [{
      kind: 'card', id: aAfter.id, itemId: aAfter.item.id, x: 1, y: 2,
    }] } }, token)).toMatchObject({ code: 403, data: { code: 'EXTERNAL_SCOPE_FORBIDDEN' } });
  await decide('approve', pending.previewId);
  const bAfter = card('b');
  execute('pose.move', bAfter.item.versionId, { id: 'b', x: bAfter.item.pose.x + 55, y: bAfter.item.pose.y });
  const unchanged = history();
  const submit = { ...input, previewId: pending.previewId };
  expect(await http(agents + '/execute', submit, token)).toMatchObject({ code: 409, data: { code: 'VERSION_CONFLICT' } });
  expect(history()).toEqual(unchanged);
  await decide('cancel', pending.previewId);
  expect(await http(agents + '/execute', submit, token)).toMatchObject({ code: 409, data: { code: 'PREVIEW_CANCELLED' } });
  const fresh = await preview(input, token);
  expect(fresh.previewId).not.toBe(pending.previewId);
  execute('connector.create', null, { id: 'secret-new-line', start: { kind: 'bound', itemId: aAfter.item.id, side: 'top' },
    end: { kind: 'free', point: { x: -800, y: 20 } } });
  const before = history();
  const blocked = await http(owners, { action: 'execute', previewId: fresh.previewId });
  expect(blocked).toMatchObject({ code: 403, data: { code: 'DERIVED_SCOPE_REQUIRED' } });
  expect(JSON.stringify(blocked)).not.toContain('secret-new-line');
  expect(history()).toEqual(before);
});

it('组合与分区保留单父成员和刚体布局，解组把绑定点冻结为自由端且可一步撤销', async () => {
  const { token, session: agent } = session();
  const all = ['a', 'b', 'c', 'd'];
  let shareId = share(agent.id, cardObjects(all));
  const grouped = await apply(shareId, { kind: 'group-create', targets: cardRefs(['a', 'b']) }, token);
  const group = state().groups![0]!;
  const groupRef = ref('group', group.id);
  expect(grouped.pending.diff.objects.find((change: { reference: string }) => change.reference === groupRef))
    .toMatchObject({ before: null, after: { members: cardRefs(['a', 'b']) } });
  expect(await http(agents + '/preview', request(shareId, { kind: 'group-ungroup', group: groupRef }), token))
    .toMatchObject({ code: 403, data: { code: 'DERIVED_SCOPE_REQUIRED' } });

  shareId = share(agent.id, [...cardObjects(all), object('group', group.id)]);
  const beforeSingleGroup = history();
  expect(await http(agents + '/preview', request(shareId, { kind: 'group-create', targets: [groupRef] }), token))
    .toMatchObject({ code: 400, data: { code: 'INVALID_COMMAND' } });
  expect(history()).toEqual(beforeSingleGroup);
  await apply(shareId, { kind: 'group-add', group: groupRef, targets: cardRefs(['c']) }, token);
  expect(parentOf(card('c').item.id)).toEqual({ kind: 'group', id: group.itemId });
  await apply(shareId, { kind: 'group-remove', group: groupRef, target: ref('card', 'c') }, token);
  expect(parentOf(card('c').item.id)).toBeNull();
  const frameCreated = await apply(shareId, { kind: 'frame-create', targets: [groupRef], parent: null,
    rect: { x: -100, y: -100, width: 1400, height: 700 } }, token);
  const frame = state().frames![0]!;
  expect(frameCreated.pending.diff.objects.find((change: { kind: string }) => change.kind === 'frame'))
    .toMatchObject({ before: null, after: { members: [groupRef], rect: frame.pose } });
  expect(frame.memberItemIds).toEqual([group.itemId]);
  shareId = share(agent.id, [...cardObjects(all), object('group', group.id), object('frame', frame.id)]);
  const frameRef = ref('frame', frame.id);
  const cPose = card('c').item.pose;
  await apply(shareId, { kind: 'frame-membership', targets: refArray('c'), frame: frameRef }, token);
  expect(parentOf(card('c').item.id)).toEqual({ kind: 'frame', id: frame.id });
  expect(card('c').item.pose).toEqual(cPose);
  expect(history().undo.at(-1)).toMatchObject({ target: { id: 'c' }, approvedBy: owner.actor.id });
  travel('undo');
  expect(parentOf(card('c').item.id)).toBeNull();
  travel('redo');
  expect(parentOf(card('c').item.id)).toEqual({ kind: 'frame', id: frame.id });
  await apply(shareId, { kind: 'frame-membership', targets: refArray('c'), frame: null }, token);
  expect(parentOf(card('c').item.id)).toBeNull();

  const inner = await apply(shareId, { kind: 'frame-create', targets: [], parent: frameRef,
    rect: { x: 0, y: 400, width: 450, height: 150 } }, token);
  const innerId = idFromDiff(inner, 'frame');
  shareId = share(agent.id, [...cardObjects(all), object('frame', frame.id), object('frame', innerId), object('group', group.id)]);
  expect(await http(agents + '/preview', request(shareId, { kind: 'frame-membership', targets: [frameRef], frame: ref('frame', innerId) }), token))
    .toMatchObject({ code: 400, data: { code: 'INVALID_FRAME_MEMBER' } });
  expect(await http(agents + '/preview', request(shareId, { kind: 'frame-membership', targets: refArray('a'), frame: frameRef }), token))
    .toMatchObject({ code: 400, data: { code: 'INVALID_FRAME_MEMBER' } });
  const groupMoved = await apply(shareId, { kind: 'move', targets: [groupRef], dx: 20, dy: 15 }, token);
  expect(groupMoved.pending.diff.objects.find((change: { reference: string }) => change.reference === groupRef))
    .toMatchObject({ before: { members: cardRefs(['a', 'b']) }, after: { members: cardRefs(['a', 'b']) } });
  const preFrameMove = state();
  await apply(shareId, { kind: 'move', targets: [frameRef], dx: 1600, dy: 180 }, token);
  for (const id of ['a', 'b']) expect(card(id).item.pose.x).toBe(preFrameMove.cards.find(card => card.id === id)!.item.pose.x + 1600);
  expect(state().frames!.find(value => value.id === innerId)!.pose.x).toBe(1600);
  expect(card('c').item.pose).toEqual(cPose);
  travel('undo');
  expect(state().frames!.find(value => value.id === innerId)!.pose.x).toBe(0);
  travel('redo');
  expect(state().frames!.find(value => value.id === innerId)!.pose.x).toBe(1600);

  const connect = await apply(shareId, { kind: 'connector-create', start: { kind: 'bound', reference: groupRef, side: 'right' },
    end: { kind: 'bound', reference: ref('card', 'd'), side: 'left' } }, token);
  const line = state().connectors![0]!;
  const bound = connect.pending.diff.connectors[0].after.start.point;
  shareId = share(agent.id, [...cardObjects(all), object('frame', frame.id), object('frame', innerId), object('group', group.id), object('connector', line.id)]);
  const before = history();
  const dissolved = await apply(shareId, { kind: 'group-ungroup', group: groupRef }, token);
  expect(history().undo).toHaveLength(before.undo.length + 1);
  expect(state().groups).toEqual([]);
  expect(parentOf(card('a').item.id)).toBeNull();
  expect(parentOf(card('b').item.id)).toBeNull();
  expect(dissolved.pending.diff.connectors).toEqual([{
    reference: ref('connector', line.id), before: { start: { kind: 'bound', reference: groupRef, side: 'right', point: bound } },
    after: { start: { kind: 'free', point: bound } },
  }]);
  expect(state().connectors![0]).toMatchObject({ id: line.id, start: { kind: 'free', point: bound }, end: line.end });
  travel('undo');
  expect(state().groups![0]).toMatchObject({ id: group.id, itemId: group.itemId, memberItemIds: group.memberItemIds });
  expect(state().connectors![0]).toMatchObject({ start: line.start, end: line.end });
  travel('redo');
  expect(state().connectors![0]).toMatchObject({ start: { kind: 'free', point: bound }, end: line.end });

  function refArray(id: string) { return [ref('card', id)]; }
  function idFromDiff(value: typeof inner, kind: string) {
    const output = value.pending.diff.objects.find((change: { kind: string }) => change.kind === kind);
    return parseCanvasReference(output.reference).id;
  }
});

it('普通连线保留自由端、固定边和用户标签，支持几何闭环及一步撤销解除', async () => {
  const { token, session: agent } = session();
  const cards = cardObjects(['a', 'b', 'c']);
  const shareId = share(agent.id, cards);
  const end = (id: string, side: 'left' | 'right') => ({ kind: 'bound' as const, reference: ref('card', id), side });
  for (const [from, to] of [['a', 'b'], ['b', 'c'], ['c', 'a']] as const) {
    await apply(shareId, { kind: 'connector-create', start: end(from, 'right'), end: end(to, 'left') }, token);
  }
  const free = await apply(shareId, { kind: 'connector-create', start: { kind: 'free', point: { x: -80, y: -90 } }, end: end('b', 'left') }, token);
  const connector = parseCanvasReference(free.pending.diff.connectors[0].reference).id;
  const lineRef = ref('connector', connector);
  const readLine = () => state().connectors!.find(line => line.id === connector);
  const full = share(agent.id, [...cards, object('connector', connector)]);
  const label = await apply(full, { kind: 'connector-label', connector: lineRef, text: '自定义标签\n仍是普通连线' }, token);
  expect(label.pending.diff.connectors[0].after).toMatchObject({ label: '自定义标签\n仍是普通连线',
    start: { kind: 'free', point: { x: -80, y: -90 } }, end: { kind: 'bound', reference: ref('card', 'b'), side: 'left' } });
  expect(history().undo.at(-1)).toMatchObject({ approvedBy: owner.actor.id, label: 'connector.label' });
  const previous = readLine()!;
  await apply(full, { kind: 'connector-delete', connector: lineRef }, token);
  expect(readLine()).toBeUndefined();
  expect(state().connectors).toHaveLength(3);
  travel('undo');
  expect(readLine()).toEqual({ ...previous, versionId: expect.any(String) });
  travel('redo');
  expect(readLine()).toBeUndefined();
});

it('同串分区与普通项按各自类型分享，连线端点位置只能随真正获准的普通项返回', async () => {
  const hidden = card('other');
  const sharedId = hidden.item.id;
  execute('frame.create', { frame: null, groups: {}, containment: {}, poses: {} },
    { id: sharedId, parentId: null, itemIds: [], pose: { x: -5200, y: -4600, width: 250, height: 180 } });
  execute('connector.create', null, { id: 'typed-line', start: { kind: 'bound', itemId: sharedId, side: 'left' },
    end: { kind: 'free', point: { x: -50, y: -60 } } });
  const { token, session: agent } = session();
  const frame = object('frame', sharedId), line = object('connector', 'typed-line');
  const externalShares = '/api/mapping/external-access/projects/' + projectId + '/shares/';
  const invalidShare = share(agent.id, [frame, line]);
  const descriptor = await ok(externalShares + invalidShare + '/open', {}, token);
  const view = await ok(externalShares + invalidShare + '/read', { view: 'selection', snapshot: descriptor.snapshot }, token);
  expect(view.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'frame', id: sharedId }),
    expect.objectContaining({ kind: 'connector', id: line.id, endpoints: { start: { kind: 'restricted' }, end: { kind: 'free', point: { x: -50, y: -60 } } } }),
  ]));
  expect(view.items).not.toContainEqual(expect.objectContaining({ kind: 'card', id: hidden.id }));

  const layout = request(invalidShare, { kind: 'connector-label', connector: ref('connector', line.id), text: '只可见的文字' });
  const restricted = await http(agents + '/preview', layout, token);
  expect(restricted).toMatchObject({ code: 403, data: { code: 'DERIVED_SCOPE_REQUIRED' } });
  expect(JSON.stringify(restricted)).not.toContain(String(hidden.item.pose.x));
  expect(JSON.stringify(restricted)).not.toContain(ref('card', hidden.id));

  const legacy = new Database(join(directory, 'workspace.sqlite'));
  try {
    legacy.prepare('UPDATE workspace_external_shares SET roots=?, members=? WHERE id=?')
      .run(JSON.stringify([frame, frame, line]), JSON.stringify([frame, line, object('card', hidden.id)]), invalidShare);
  } finally { legacy.close(); }
  mapping.close();
  open();
  owner = mapping.access.authenticate(ownerToken);
  const recovered = await ok(externalShares + invalidShare + '/open', {}, token);
  expect(recovered.requiresReshare).toBe(true);
  const restrictedView = await ok(externalShares + invalidShare + '/read', { view: 'selection', snapshot: recovered.snapshot }, token);
  expect(restrictedView.items).not.toContainEqual(expect.objectContaining({ kind: 'card', id: hidden.id }));
  expect(await http(agents + '/preview', layout, token)).toEqual(restricted);

  const validShare = share(agent.id, [object('card', hidden.id), line]);
  const updated = await apply(validShare, layout.intent, token);
  expect(updated.pending.diff.connectors[0].before.start)
    .toMatchObject({ reference: ref('card', hidden.id), point: { x: hidden.item.pose.x } });
  expect(JSON.stringify(updated.result.receipt)).not.toContain(ref('frame', sharedId));
  const moved = await apply(validShare, { kind: 'move', targets: cardRefs([hidden.id]), dx: 50, dy: 10 }, token);
  expect(moved.pending.diff.objects.map((value: { reference: string }) => value.reference)).toEqual(cardRefs([hidden.id]));
  expect(moved.pending.diff.connectors[0].after.start.reference).toBe(ref('card', hidden.id));
  expect(state().frames![0]!.pose.x).toBe(-5200);
  execute('frame.delete', { frame: state().frames![0]!.versionId, containment: {} }, { id: sharedId });
  const reopened = await ok(externalShares + invalidShare + '/open', {}, token);
  expect(reopened.requiresReshare).toBe(true);
  const afterDelete = await ok(externalShares + invalidShare + '/read', { view: 'selection', snapshot: reopened.snapshot }, token);
  expect(afterDelete.items).not.toContainEqual(expect.objectContaining({ kind: 'card', id: hidden.id }));
  expect(await http(agents + '/preview', layout, token)).toEqual(restricted);
});

it.each(['horizontal', 'vertical'] as const)('重叠的异尺寸对象按原顺序无空隙展开 %s', async axis => {
  const coordinate = axis === 'horizontal' ? 'x' : 'y';
  const dimension = axis === 'horizontal' ? 'width' : 'height';
  const positions = [['a', 0, 500], ['b', 10, 120], ['c', 20, 120]] as const;
  execute('pose.batch', Object.fromEntries(positions.map(([id]) => [id, card(id).item.versionId])), {
    poses: positions.map(([id, start, size]) => ({ id, ...card(id).item.pose, [coordinate]: start, [dimension]: size })),
  });
  // The workbench retains card minimum size. Use its actual saved extent.
  const extent = positions.reduce((sum, [id]) => sum + card(id).item.pose[dimension], 0);
  const { token, session: agent } = session();
  const targets = cardRefs(positions.map(([id]) => id));
  const output = await apply(share(agent.id, cardObjects(positions.map(([id]) => id))), { kind: 'distribute', targets, axis }, token);
  expect(output.pending.diff.basis).toMatchObject({ gap: 0, span: [0, extent], targets: targets.map(reference => ({ reference })) });
  expect(card('a').item.pose[coordinate]).toBe(0);
  expect(card('b').item.pose[coordinate]).toBe(card('a').item.pose[dimension]);
  expect(card('c').item.pose[coordinate]).toBe(card('b').item.pose[coordinate] + card('b').item.pose[dimension]);
});

it('固定当前父分区及落点版本，远处分区变化仍可提交', async () => {
  const a = card('a');
  const frame = (id: string, x: number, itemIds: string[]) => execute('frame.create', {
    frame: null, groups: {}, poses: Object.fromEntries(itemIds.map(id => [id, a.item.versionId])),
    containment: Object.fromEntries(itemIds.map(id => [id, null])),
  }, { id, parentId: null, itemIds, pose: { x, y: -90, width: 1500, height: 1320 } });
  frame('here', -100, [a.item.id]);
  frame('far', 6000, []);
  const { token, session: agent } = session();
  const shared = share(agent.id, [object('frame', 'here')]);
  const input = request(shared, { kind: 'move', targets: cardRefs(['a']), dx: 50, dy: 0 });
  const stale = await preview(input, token);
  const resize = (id: string) => {
    const scene = state(), frame = scene.frames!.find(frame => frame.id === id)!;
    const pose = { ...frame.pose, width: frame.pose.width + 50 };
    return mapping.execute({ commandId: crypto.randomUUID(), projectId, type: 'frame.resize',
      expected: frame.versionId, placement: { expected: captureSpatial(scene, { rect: pose, frameId: id }) }, payload: { id, pose } }, owner);
  };
  resize('here');
  const before = history();
  expect(await http(owners, { action: 'execute', previewId: stale.previewId })).toMatchObject({ code: 409, data: { code: 'VERSION_CONFLICT' } });
  expect(history()).toEqual(before);
  await decide('cancel', stale.previewId);
  const fresh = await preview(input, token);
  resize('far');
  await decide('execute', fresh.previewId);
  expect(card('a').item.pose.x).toBe(a.item.pose.x + 50);
  expect(parentOf(a.item.id)).toEqual({ kind: 'frame', id: 'here' });
});

it('分区重挂会核对后代的间接归属，不连带要求目标框里其他未变成员', async () => {
  const create = (id: string, parentId: string | null, x: number, y: number) => execute('frame.create',
    { frame: null, groups: {}, containment: {}, poses: {} }, { id, parentId, itemIds: [], pose: { x, y, width: 740, height: 700 } });
  create('outer', null, -1750, -1750);
  create('inner', 'outer', -1500, -1500);
  create('destination', null, 4500, 4500);
  execute('thought.create', null, { id: 'descendant', title: '只放内层', text: '', x: -1380, y: -1360 });
  execute('thought.create', null, { id: 'unrelated-destination-child', title: '目标框原成员', text: '', x: 4600, y: 4600 });
  const targets = [object('frame', 'outer'), object('frame', 'destination')];
  const partial = session(['a']);
  const intent = { kind: 'frame-membership' as const, targets: [ref('frame', 'outer')], frame: ref('frame', 'destination') };
  const before = history();
  const denied = await http(agents + '/preview', request(share(partial.session.id, targets), intent), partial.token);
  expect(denied).toMatchObject({ code: 403, data: { code: 'DERIVED_SCOPE_REQUIRED' } });
  expect(JSON.stringify(denied)).not.toContain('descendant');
  expect(history()).toEqual(before);
  const offered = session(['descendant']);
  const completed = await apply(share(offered.session.id, targets), intent, offered.token);
  const descendant = completed.pending.diff.objects.find((value: { reference: string }) => value.reference === ref('card', 'descendant'));
  expect(descendant.before.ancestors).toEqual([ref('frame', 'inner'), ref('frame', 'outer')]);
  expect(descendant.after.ancestors).toEqual([...descendant.before.ancestors, ref('frame', 'destination')]);
  expect(JSON.stringify(completed.pending)).not.toContain('unrelated-destination-child');
  expect(parentOf('outer')).toEqual({ kind: 'frame', id: 'destination' });
  expect(parentOf(card('descendant').item.id)).toEqual({ kind: 'frame', id: 'inner' });
});

it('普通线保留视频固定边，摆放仍按现有不相容类型处理', async () => {
  execute('video.create', null, { id: 'video', url: 'https://youtu.be/dQw4w9WgXcQ',
    pose: { x: -400, y: 300, width: 272, height: 172 } });
  const { token, session: agent } = session();
  const target = ref('video', 'video');
  const shared = share(agent.id, [object('video', 'video')]);
  expect(await http(agents + '/preview', request(shared, { kind: 'move', targets: [target], dx: 5, dy: 5 }), token))
    .toMatchObject({ code: 400, data: { code: 'INVALID_LAYOUT_TARGETS' } });
  const linked = await apply(shared, { kind: 'connector-create', start: { kind: 'free', point: { x: 0, y: 0 } },
    end: { kind: 'bound', reference: target, side: 'right' } }, token);
  const video = state().videos![0]!;
  expect(linked.pending.diff.connectors[0].after.end).toMatchObject({ kind: 'bound', reference: target,
    side: 'right', point: { x: video.item.pose.x + video.item.pose.width } });
});

it('组合只接受卡片加入和实际普通成员移出，不能用同串分区引用改变卡片归属', async () => {
  const { token, session: agent } = session();
  const seeded = share(agent.id, cardObjects(['a', 'b', 'c']));
  await apply(seeded, { kind: 'group-create', targets: cardRefs(['a', 'b']) }, token);
  const group = state().groups![0]!, groupRef = ref('group', group.id);
  const [a, c] = [card('a'), card('c')];
  for (const [index, id] of [a.item.id, c.item.id].entries()) {
    execute('frame.create', { frame: null, groups: {}, containment: {}, poses: {} }, { id, parentId: null, itemIds: [],
      pose: { x: -8000 - index * 1500, y: -4400, width: 400, height: 280 } });
  }
  const shared = share(agent.id, [object('group', group.id), object('card', 'c'), object('frame', a.item.id), object('frame', c.item.id)]);
  const before = history();
  for (const intent of [
    { kind: 'group-add', group: groupRef, targets: [ref('frame', c.item.id)] },
    { kind: 'group-remove', group: groupRef, target: ref('frame', a.item.id) },
  ] as const) {
    expect(await http(agents + '/preview', { commandId: crypto.randomUUID(), shareId: shared, intent }, token))
      .toMatchObject({ code: 400, data: { code: 'INVALID_GROUP_MEMBER' } });
  }
  expect(history()).toEqual(before);
  await apply(shared, { kind: 'group-add', group: groupRef, targets: cardRefs(['c']) }, token);
  await apply(shared, { kind: 'group-remove', group: groupRef, target: ref('card', 'a') }, token);
  expect(parentOf(a.item.id)).toBeNull();
  expect(parentOf(c.item.id)).toEqual({ kind: 'group', id: group.itemId });
  expect(state().frames).toHaveLength(2);
});

it('普通卡移入嵌套分区和新建分区时核对祖先，只披露实际改变归属的成员', async () => {
  const addFrame = (id: string, parentId: string | null, rect: { x: number; y: number; width: number; height: number }) =>
    execute('frame.create', { frame: null, groups: {}, containment: {}, poses: {} },
      { id, parentId, itemIds: [], pose: rect });
  addFrame('outer', null, { x: 4000, y: 2000, width: 2000, height: 1700 });
  addFrame('inner', 'outer', { x: 4200, y: 2200, width: 1300, height: 1130 });
  execute('thought.create', null, { id: 'private-neighbor', title: '同层私有邻卡', text: '', x: 4980, y: 2680 });
  const hidden = card('private-neighbor');
  const a = card('a');
  const { token, session: agent } = session(['a']);
  const intent = { kind: 'move' as const, targets: cardRefs(['a']), dx: 4360, dy: 2140 };
  const withoutOuter = share(agent.id, [object('card', 'a'), object('frame', 'inner')]);
  const blocked = await http(agents + '/preview', request(withoutOuter, intent), token);
  expect(blocked).toMatchObject({ code: 403, data: { code: 'DERIVED_SCOPE_REQUIRED' } });
  expect(JSON.stringify(blocked)).not.toContain(ref('frame', 'outer'));
  const full = share(agent.id, [object('card', 'a'), object('frame', 'outer')]);
  const moved = await apply(full, intent, token);
  const outputs = moved.pending.diff.objects;
  expect(outputs.find((value: { reference: string }) => value.reference === ref('card', 'a'))).toMatchObject({
    before: { ancestors: [] }, after: { ancestors: [ref('frame', 'inner'), ref('frame', 'outer')] },
  });
  expect(outputs.find((value: { reference: string }) => value.reference === ref('frame', 'inner'))).toMatchObject({
    before: { affectedMembers: [] }, after: { affectedMembers: cardRefs(['a']) },
  });
  expect(JSON.stringify(outputs)).not.toContain('private-neighbor');
  expect(card('private-neighbor').item).toEqual(hidden.item);
  expect(parentOf(a.item.id)).toEqual({ kind: 'frame', id: 'inner' });

  const placed = card('a').item.pose;
  const created = await apply(full, { kind: 'frame-create', parent: ref('frame', 'inner'), targets: cardRefs(['a']),
    rect: { x: placed.x - 20, y: placed.y - 20, width: placed.width + 40, height: placed.height + 40 } }, token);
  const nested = created.pending.diff.objects.find((value: { before: unknown; kind: string }) => value.before === null && value.kind === 'frame');
  expect(nested.after).toMatchObject({ members: cardRefs(['a']), ancestors: [ref('frame', 'inner'), ref('frame', 'outer')] });
  expect(JSON.stringify(created.pending.diff)).not.toContain('private-neighbor');
  expect(card('private-neighbor').item).toEqual(hidden.item);
});

it('重叠分区以保存层级决定落点，不将同串普通成员当作另一个分区', async () => {
  const { token, session: agent } = session(['a']);
  const other = card('other'), a = card('a');
  const add = (id: string, x: number) => execute('frame.create', { frame: null, groups: {}, containment: {}, poses: {} },
    { id, parentId: null, itemIds: [], pose: { x, y: 5100, width: 1130, height: 900 } });
  add(other.item.id, 4900);
  add('foreground', 5100);
  execute('pose.move', other.item.versionId, { id: other.id, x: 5220, y: 5230 });
  expect(parentOf(other.item.id)).toEqual({ kind: 'frame', id: 'foreground' });
  const shared = share(agent.id, [object('card', 'a'), object('frame', 'foreground')]);
  const moved = await apply(shared, { kind: 'move', targets: cardRefs(['a']), dx: 5180, dy: 5080 }, token);
  expect(parentOf(a.item.id)).toEqual({ kind: 'frame', id: 'foreground' });
  expect(JSON.stringify(moved.pending.diff)).not.toContain(ref('frame', other.item.id));
  expect(JSON.stringify(moved.pending.diff)).not.toContain(ref('card', other.id));
});

it('组内摆放不动组合轮廓时不要求读取组内无关成员', async () => {
  const a = card('a');
  execute('pose.move', a.item.versionId, { id: a.id, x: 620, y: 175 });
  const { token, session: agent } = session();
  const ids = ['a', 'b', 'c'];
  await apply(share(agent.id, cardObjects(ids)), { kind: 'group-create', targets: cardRefs(ids) }, token);
  const group = state().groups![0]!;
  const limited = session(['a']);
  const shared = share(limited.session.id, cardObjects(['a']));
  const unchangedOutline = await apply(shared, { kind: 'move', targets: cardRefs(['a']), dx: 10, dy: 10 }, limited.token);
  expect(unchangedOutline.pending.diff.objects.map((value: { reference: string }) => value.reference)).toEqual(cardRefs(['a']));
  expect(state().groups![0]!.bounds).toEqual(group.bounds);
  const affected = await http(agents + '/preview', request(shared, { kind: 'move', targets: cardRefs(['a']), dx: -1500, dy: -100 }), limited.token);
  expect(affected).toMatchObject({ code: 403, data: { code: 'DERIVED_SCOPE_REQUIRED' } });
});

it('两张获准普通卡可以对齐，即使其中一张的摆放编号与另一张所在分区相同', async () => {
  const a = card('a'), b = card('b');
  execute('frame.create', { frame: null, groups: {}, containment: {}, poses: {} },
    { id: a.item.id, parentId: null, itemIds: [], pose: { x: 400, y: -80, width: 900, height: 480 } });
  execute('pose.move', b.item.versionId, { id: b.id, x: b.item.pose.x + 10, y: b.item.pose.y });
  expect(parentOf(b.item.id)).toEqual({ kind: 'frame', id: a.item.id });
  const { token, session: agent } = session();
  const shared = share(agent.id, [...cardObjects(['a', 'b']), object('frame', a.item.id)]);
  const aligned = await apply(shared, { kind: 'align', targets: cardRefs(['a', 'b']), axis: 'vertical', edge: 'start' }, token);
  expect(aligned.pending.diff.basis.targets).toEqual(cardRefs(['a', 'b']).map(reference => expect.objectContaining({ reference })));
  expect(card('a').item.pose.y).toBe(b.item.pose.y);
  expect(parentOf(b.item.id)).toEqual({ kind: 'frame', id: a.item.id });

  const members = share(agent.id, cardObjects(['d', 'e']));
  await apply(members, { kind: 'group-create', targets: cardRefs(['d', 'e']) }, token);
  const group = state().groups![0]!;
  const grouped = share(agent.id, [object('group', group.id)]);
  const before = history();
  const overlap = request(grouped, { kind: 'move', targets: [ref('group', group.id), ref('card', 'd')], dx: 15, dy: 20 });
  expect(await http(agents + '/preview', overlap, token)).toMatchObject({ code: 400, data: { code: 'INVALID_LAYOUT_TARGETS' } });
  expect(history()).toEqual(before);
});

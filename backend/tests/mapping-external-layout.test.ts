import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatCanvasReference, parseCanvasReference, type CanvasObjectRef } from '../src/mapping/card-reference.js';
import type { ExternalLayoutIntent } from '../src/mapping/external-layout-contracts.js';
import { createWorkspaceApp } from '../src/mapping/http.js';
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

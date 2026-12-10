import type Database from 'better-sqlite3';
import { canonical, digest } from '../domain/canonical.js';
import { requireThat } from '../domain/errors.js';
import { attachmentMotions, type Motion } from './attachment-motion.js';
import type { FollowerPose } from './attachment-contracts.js';
import { formatCanvasReference, parseCanvasReference, type CanvasObjectRef } from './card-reference.js';
import { planConnectorCreation, planConnectorLabel } from './connector.js';
import { endpointKey, endpointKind, type CanvasConnector, type ConnectorChange, type ConnectorEndpoint, type EndpointKind } from './connector-contracts.js';
import { planContainerConnectorRemoval } from './container-connector-lifecycle.js';
import { captureOptionalContainerEndpoints, endpointBounds, sidePoint } from './container-endpoints.js';
import type { Change, Command, ProjectState } from './contracts.js';
import { planLayoutGeometry } from './external-layout-geometry.js';
import type {
  ExternalLayoutDiff, ExternalLayoutOutcome, ExternalLayoutRequest, LayoutEndpointView, LayoutGeometry,
  LayoutLineView, LayoutObjectView,
} from './external-layout-contracts.js';
import { objectKey, sharedSubtree, shareObjects, spatialAncestors, spatialKey, spatialKind, spatialMember, targetKey,
  type SpatialObject } from './external-share-projection.js';
import { planFrameCreation } from './frame.js';
import { planExplicitFrameMembership, planFrameParents } from './frame-membership.js';
import { frameDescendants, spatialItems, type Rect, type SpatialState } from './frame-spatial.js';
import { planGroupAddition, planGroupCreation } from './group.js';
import { type CanvasGroup, type Containment, type ContainmentChange } from './group-contracts.js';
import { planGroupRelease } from './group-lifecycle.js';
import { emptiedGroupKeys } from './snapshot-tree.js';

type SpatialRef = CanvasObjectRef & { spatialId: string };
type LayoutCommand = Extract<Command, { type:
  'canvas.move' | 'canvas.move-selection' | 'frame.move' | 'frame.create' | 'frame.membership' |
  'group.create' | 'group.add-members' | 'group.remove-member' | 'group.ungroup' |
  'connector.create' | 'connector.label' | 'connector.delete'
}>;
type GroupPlan = ReturnType<typeof planGroupCreation> | ReturnType<typeof planGroupAddition> | ReturnType<typeof planGroupRelease>;
type FramePlan = ReturnType<typeof planFrameCreation>;
type ReadCategory = 'objects' | 'containers' | 'attachments' | 'connectors';

export type LayoutPlan = {
  command: LayoutCommand;
  diff: ExternalLayoutDiff;
  fingerprint: string;
  objectKeys: string[];
  beforeVersions: ExternalLayoutOutcome['beforeVersions'];
  required: Record<ReadCategory, CanvasObjectRef[]>;
  group?: GroupPlan;
  frame?: FramePlan;
  frameMembership?: ContainmentChange[];
};

type Plan = Pick<LayoutPlan, 'command' | 'group' | 'frame' | 'frameMembership'> & { line?: ConnectorChange | null };

function rectangle(pose: Rect): Rect {
  const { x, y, width, height } = pose;
  return { x, y, width, height };
}

function changed<T>(before: T, after: T) { return canonical(before) !== canonical(after); }
function transposed(rect: Rect, dx: number, dy: number) {
  const next = { ...rectangle(rect), x: rect.x + dx, y: rect.y + dy };
  requireThat(Number.isFinite(next.x) && Number.isFinite(next.y), 'INVALID_GEOMETRY', '目标位置超出有效坐标范围', 400);
  return next;
}

function spatialModel(state: ProjectState): SpatialState {
  return { cards: state.cards, texts: state.texts ?? [], shapes: state.shapes ?? [], strokes: state.strokes ?? [],
    images: state.images ?? [], containment: state.containment ?? [], frames: state.frames ?? [], groups: state.groups ?? [] };
}

function groupRect(rects: Rect[]): Rect {
  const x = Math.min(...rects.map(rect => rect.x)), y = Math.min(...rects.map(rect => rect.y));
  return { x, y, width: Math.max(...rects.map(rect => rect.x + rect.width)) - x,
    height: Math.max(...rects.map(rect => rect.y + rect.height)) - y };
}

export function layoutInputs(projectId: string, request: ExternalLayoutRequest) {
  const { intent } = request;
  const references = 'targets' in intent ? [...intent.targets] : [];
  if ('target' in intent) references.push(intent.target);
  if ('group' in intent) references.push(intent.group);
  if ('parent' in intent && intent.parent) references.push(intent.parent);
  if ('frame' in intent && intent.frame) references.push(intent.frame);
  if ('connector' in intent) references.push(intent.connector);
  if (intent.kind === 'connector-create') for (const end of [intent.start, intent.end]) {
    if (end.kind === 'bound') references.push(end.reference);
  }
  return [...new Set(references)].map(reference => {
    const { projectId: owner, kind, id } = parseCanvasReference(reference);
    requireThat(owner === projectId, 'PROJECT_FORBIDDEN', '画布对象引用不属于当前项目', 403);
    return { kind, id };
  });
}

export function planExternalLayout(db: Database.Database, state: ProjectState, request: ExternalLayoutRequest,
  created: { id: string; groupItemId: string }): LayoutPlan {
  const projectId = state.project.id;
  const envelope = { projectId, commandId: request.commandId };
  const index = shareObjects(state);
  const byKey = index.spatial;
  const spatial = spatialModel(state);
  const groups = state.groups ?? [], frames = state.frames ?? [], lines = state.connectors ?? [], edges = state.containment ?? [];
  const attachments = state.attachments ?? [];
  const indexByItem = new Map(spatialItems(spatial).map(value => [value.item.id, value.item]));
  const required: Record<ReadCategory, CanvasObjectRef[]> = { objects: [], containers: [], attachments: [], connectors: [] };
  const readVersions = new Map<string, unknown>();
  const nextRects = new Map<string, Rect>();
  const nextFrameRects = new Map<string, Rect>();
  const touched = new Set<string>();
  const followerIds = new Set<string>();
  const ancestryChanges = new Map<string, { before: string[]; after: string[] }>();
  let basis: LayoutGeometry | undefined;
  let memberships: ContainmentChange[] = [];

  const ref = (target: CanvasObjectRef) => formatCanvasReference(projectId, target);
  const bySpatial = (kind: EndpointKind, id: string) => byKey.get(spatialKey(kind, id));
  const edgeFor = (id: string) => edges.find(edge => edge.id === id) ?? null;
  const poseVersion = (id: string) => indexByItem.get(id)!.versionId;
  const checkedSpatial = (reference: string, allowVideo = false): SpatialObject => {
    const object = checked(reference);
    requireThat(object.spatialId && (allowVideo || object.kind !== 'video'),
      'INVALID_LAYOUT_TARGETS', '该对象类型不能参与此画布整理', 400);
    return { ...object, spatialId: object.spatialId };
  };
  function checked(reference: string) {
    const object = index.objects.get(objectKey(parseCanvasReference(reference)));
    requireThat(object, 'SHARED_OBJECT_UNAVAILABLE', '固定选区的对象已不可用，请重新预览', 404);
    return object;
  }
  function need(target: CanvasObjectRef | undefined, category: ReadCategory) {
    if (target && !required[category].some(value => objectKey(value) === objectKey(target))) {
      required[category].push({ kind: target.kind, id: target.id });
    }
  }
  function readTarget(target: SpatialObject | undefined, category: ReadCategory = 'objects', includePose = true) {
    requireThat(target, 'SHARED_OBJECT_UNAVAILABLE', '整理依赖的画布对象已不可用', 409);
    const key = targetKey(target);
    need(target, category);
    const membership = spatialMember(byKey, target.spatialId);
    readVersions.set('containment:' + key, membership && targetKey(membership) === key ? edgeFor(target.spatialId)?.versionId ?? null : null);
    if (includePose) readVersions.set('pose:' + key, target.poseVersion ?? target.versionId);
    return target;
  }
  const children = (kind: 'group' | 'frame', id: string, allEdges: Containment[]) =>
    allEdges.filter(edge => edge.parent?.kind === kind && edge.parent.id === id).map(edge => edge.id);
  function readContainer(kind: 'group' | 'frame', id: string, memberPoses: boolean) {
    const container = readTarget(bySpatial(kind, id), 'containers');
    const members = children(kind, id, edges);
    readVersions.set('members:' + targetKey(container), [...members].sort());
    for (const member of members) readTarget(spatialMember(byKey, member), 'containers', memberPoses);
    return container;
  }
  function savedRect(target: SpatialRef): Rect {
    const rect = target.kind === 'group' ? groups.find(group => group.id === target.id)!.bounds
      : target.kind === 'frame' ? frames.find(frame => frame.id === target.id)!.pose
      : indexByItem.get(target.spatialId)!.pose;
    requireThat(Object.values(rectangle(rect)).every(Number.isFinite), 'INVALID_GEOMETRY', '对象没有有效的画布边界', 400);
    return rectangle(rect);
  }
  function requireUnambiguousMember(target: SpatialObject) {
    requireThat([...byKey.values()].filter(object => object.spatialId === target.spatialId).length === 1,
      'INVALID_LAYOUT_TARGETS', '整理对象的旧归属身份有歧义，无法安全更改容器关系', 409);
  }
  function expect(id: string) { return edgeFor(id)?.versionId ?? null; }
  const expectedContainment = (ids: string[]) => Object.fromEntries(ids.map(id => [id, expect(id)]));
  const expectedPoses = (ids: string[]) => Object.fromEntries(ids.map(id => [id, poseVersion(id)]));
  function groupByRef(reference: string) {
    const referenceObject = checkedSpatial(reference);
    const group = groups.find(value => value.id === referenceObject.id && referenceObject.kind === 'group');
    requireThat(group, 'INVALID_GROUP_MEMBER', '请选择既有组合', 400);
    return group;
  }

  function makePlan(): Plan {
    const intent = request.intent;
    const targets = 'targets' in intent ? intent.targets.map(reference => checkedSpatial(reference)) : [];
    if (intent.kind === 'move' || intent.kind === 'align' || intent.kind === 'distribute' || intent.kind === 'two-columns') {
      const frameRoots = targets.filter(v => v.kind === 'frame'), groupRoots = targets.filter(v => v.kind === 'group');
      requireThat(frameRoots.length === 0 || intent.kind === 'move' && targets.length === 1,
        'INVALID_LAYOUT_TARGETS', '分区须单独整体移动', 400);
      requireThat(groupRoots.length === 0 || intent.kind === 'move',
        'INVALID_LAYOUT_TARGETS', '组合可整体移动。对齐、均匀分布和两列布局请选择普通画布对象', 400);
      requireThat(intent.kind !== 'two-columns' || targets.every(target => target.kind === 'card'),
        'INVALID_LAYOUT_TARGETS', '两列布局只整理卡片', 400);
      const selectedKeys = new Set(targets.map(targetKey));
      requireThat(targets.every(target =>
        spatialAncestors(byKey, edges, target)?.every(parent => !selectedKeys.has(targetKey(parent)))),
        'INVALID_LAYOUT_TARGETS', '容器与其成员不能在同次摆放中重复选中', 400);
      const geometry = planLayoutGeometry(intent, targets.map(target => ({ reference: ref(target), rect: savedRect(target) })));
      basis = geometry.basis;
      for (const target of [...frameRoots, ...groupRoots]) requireUnambiguousMember(target);
      const roots = frameRoots.length ? frameDescendants(spatial, frameRoots.map(target => target.spatialId)) : new Set<string>();
      const frameMembers = edges.filter(edge => edge.parent?.kind === 'frame' && roots.has(edge.parent.id)).map(edge => edge.id);
      if (roots.size) for (const id of frameMembers) requireUnambiguousMember(spatialMember(byKey, id)!);
      const allGroups = groups.filter(group => groupRoots.some(target => target.spatialId === group.itemId) || frameMembers.includes(group.itemId));
      const leafIds = [...new Set([
        ...targets.filter(target => target.kind !== 'group' && target.kind !== 'frame').map(target => target.spatialId),
        ...frameMembers.filter(id => indexByItem.has(id)),
        ...allGroups.flatMap(group => group.memberItemIds),
      ])];
      const savedTargets = new Map(targets.map((target, i) => [target.spatialId, geometry.positions[i]!]));
      const multi = roots.size > 0 || allGroups.length > 0;
      const motions: Motion[] = [];
      const moved = leafIds.map(itemId => {
        const target = readTarget(bySpatial('item', itemId));
        const rect = savedRect(target);
        const position = multi && intent.kind === 'move' ? transposed(rect, intent.dx, intent.dy) : savedTargets.get(itemId)!;
        requireThat(Number.isFinite(position.x) && Number.isFinite(position.y), 'INVALID_GEOMETRY', '目标位置超出有效坐标范围', 400);
        const dx = multi && intent.kind === 'move' ? intent.dx : position.x - rect.x;
        const dy = multi && intent.kind === 'move' ? intent.dy : position.y - rect.y;
        if (dx !== 0 || dy !== 0) {
          motions.push({ itemId, dx, dy });
          nextRects.set(itemId, { ...rect, x: position.x, y: position.y });
          touched.add(spatialKey('item', itemId));
        }
        return { kind: target.kind as 'card' | 'text' | 'shape' | 'image' | 'stroke', id: target.id, itemId, x: position.x, y: position.y };
      });
      if (intent.kind === 'move') for (const id of roots) {
        readContainer('frame', id, false);
        const rect = transposed(frames.find(frame => frame.id === id)!.pose, intent.dx, intent.dy);
        if (intent.dx !== 0 || intent.dy !== 0) {
          nextFrameRects.set(id, rect);
          touched.add(spatialKey('frame', id));
        }
      }
      for (const group of allGroups) readContainer('group', group.itemId, true);

      const selectedIds = new Set(leafIds);
      const selected = new Map(motions.map(motion => [motion.itemId, motion]));
      const induced = attachmentMotions(attachments, motions);
      const followers: FollowerPose[] = [];
      const followingIds: string[] = [];
      for (const attachment of attachments) {
        const targetId = attachment.target?.itemId;
        const ownMotion = selectedIds.has(attachment.id) ? selected.get(attachment.id) ?? { dx: 0, dy: 0 } : undefined;
        const parentMotion = targetId ? induced.get(targetId) : undefined;
        if (ownMotion || parentMotion) {
          if (targetId) readTarget(bySpatial('item', targetId), 'attachments');
          const annotation = readTarget(bySpatial('item', attachment.id), 'attachments');
          readVersions.set('attachment:' + attachment.id, attachment.versionId);
          followerIds.add(attachment.id);
          if (ownMotion && parentMotion) requireThat(ownMotion.dx === parentMotion.dx && ownMotion.dy === parentMotion.dy,
            'INVALID_LAYOUT_TARGETS', '同时选中批注与附着目标时，两者须以相同位移移动', 400);
          if (!ownMotion && parentMotion) {
            requireThat(annotation.kind === 'text' || annotation.kind === 'shape' || annotation.kind === 'image' || annotation.kind === 'stroke',
              'INVALID_LAYOUT_TARGETS', '随动批注类型不兼容', 400);
            const rect = transposed(savedRect(annotation), parentMotion.dx, parentMotion.dy);
            followers.push({ kind: annotation.kind, id: annotation.id, itemId: annotation.spatialId, x: rect.x, y: rect.y });
            followingIds.push(annotation.spatialId);
            nextRects.set(annotation.spatialId, rect);
            touched.add(targetKey(annotation));
          }
        }
      }
      const following = { followers, expectedFollowers: expectedPoses(followingIds) };
      if (motions.length || nextFrameRects.size) {
        const relocated = frameRoots.length ? frameRoots : targets;
        const positionTargets = relocated.flatMap<Parameters<typeof planFrameParents>[0][number]>(target => {
          if (target.kind === 'group') {
            const group = groups.find(value => value.itemId === target.spatialId)!;
            const rect = groupRect(group.memberItemIds.map(id => nextRects.get(id) ?? indexByItem.get(id)!.pose));
            return [{ id: target.spatialId, kind: 'group' as const, point: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } }];
          }
          const kind = target.kind === 'frame' ? 'frame' as const : 'item' as const;
          const rect = (kind === 'frame' ? nextFrameRects : nextRects).get(target.spatialId);
          return rect ? [{ id: target.spatialId, kind, point: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } }] : [];
        });
        const afterFrames = frames.map(frame => ({ ...frame, pose: nextFrameRects.get(frame.id) ?? frame.pose }));
        const parents = planFrameParents(positionTargets, { ...spatial, frames: afterFrames }, new Set(attachments.map(row => row.id)));
        memberships = parents.changes;
        for (const id of parents.frameIds) readTarget(bySpatial('frame', id), 'containers');
      }
      if (intent.kind === 'move' && frameRoots.length) {
        const frame = frames.find(value => value.id === frameRoots[0]!.id)!;
        const containment = expectedContainment([...frameMembers, ...allGroups.flatMap(group => group.memberItemIds)]) as Record<string, string>;
        return { command: { ...envelope, ...following, type: 'frame.move',
          expected: { frame: frame.versionId, groups: Object.fromEntries(allGroups.map(group => [group.id, group.versionId])),
            containment, poses: expectedPoses(leafIds) }, payload: { id: frame.id, dx: intent.dx, dy: intent.dy } } };
      }
      if (intent.kind === 'move' && groupRoots.length) {
        return { command: { ...envelope, ...following, type: 'canvas.move-selection',
          expected: { groups: Object.fromEntries(allGroups.map(group => [group.id, group.versionId])),
            containment: expectedContainment(leafIds), poses: expectedPoses(leafIds) },
          payload: { groupIds: groupRoots.map(target => target.id),
            directItemIds: targets.filter(target => target.kind !== 'group').map(target => target.spatialId), dx: intent.dx, dy: intent.dy } } };
      }
      return { command: { ...envelope, ...following, type: 'canvas.move',
        expected: expectedPoses(leafIds), payload: { targets: moved } } };
    }
    if (intent.kind === 'group-create') {
      for (const target of targets) requireUnambiguousMember(target);
      const itemIds = targets.map(target => target.spatialId);
      const selected = new Set(itemIds.flatMap(id => groups.find(group => group.itemId === id)?.memberItemIds ?? [id]));
      const affected = groups.filter(group => group.memberItemIds.some(id => selected.has(id)));
      const emptied = affected.filter(group => group.memberItemIds.every(id => selected.has(id)));
      const containment = expectedContainment([...selected, ...emptied.filter(group => edgeFor(group.itemId)).map(group => group.itemId)]);
      const command = { ...envelope, type: 'group.create' as const,
        expected: { groups: { ...Object.fromEntries(affected.map(group => [group.id, group.versionId])), [created.id]: null }, containment,
          endpoints: captureOptionalContainerEndpoints(state, emptiedGroupKeys(groups, selected)) },
        payload: { id: created.id, itemIds } };
      const group = planGroupCreation(db, command, created.groupItemId);
      return { command, group };
    }
    if (intent.kind === 'group-add' || intent.kind === 'group-remove' || intent.kind === 'group-ungroup') {
      const selected = groupByRef(intent.group);
      requireUnambiguousMember(bySpatial('group', selected.itemId)!);
      const common = { group: selected.versionId, parentContainment: expect(selected.itemId) };
      if (intent.kind === 'group-add') {
        requireThat(targets.every(target => target.kind === 'card'), 'INVALID_GROUP_MEMBER', '只能向既有组合加入普通卡片', 400);
        const itemIds = targets.map(target => target.spatialId);
        const command = { ...envelope, type: 'group.add-members' as const, expected: { ...common, containment: expectedContainment(itemIds) },
          payload: { id: selected.id, itemIds } };
        return { command, group: planGroupAddition(db, command) };
      }
      const removed = intent.kind === 'group-remove' ? checkedSpatial(intent.target) : null;
      requireThat(!removed || spatialKind(removed) === 'item' && selected.memberItemIds.includes(removed.spatialId),
        'INVALID_GROUP_MEMBER', '请选择这个组合中的普通成员', 400);
      const itemIds = removed ? [removed.spatialId] : selected.memberItemIds;
      const expected = { ...common, containment: expectedContainment(itemIds) as Record<string, string>,
        endpoints: captureOptionalContainerEndpoints(state, itemIds.length === selected.memberItemIds.length ? ['group:' + selected.itemId] : []) };
      const command = intent.kind === 'group-remove'
        ? { ...envelope, type: 'group.remove-member' as const, expected: { ...expected, containment: expected.containment[itemIds[0]!]! },
          payload: { id: selected.id, itemId: itemIds[0]! } }
        : { ...envelope, type: 'group.ungroup' as const, expected, payload: { id: selected.id } };
      return { command, group: planGroupRelease(db, projectId, selected.id, itemIds, expected) };
    }
    if (intent.kind === 'frame-create' || intent.kind === 'frame-membership') {
      const parentRef = intent.kind === 'frame-create' ? intent.parent : intent.frame;
      const parent = parentRef ? checkedSpatial(parentRef) : null;
      requireThat(parent === null || parent.kind === 'frame', 'INVALID_FRAME_MEMBER', '父容器须为分区', 400);
      for (const target of targets) requireUnambiguousMember(target);
      const itemIds = targets.map(target => target.spatialId);
      if (intent.kind === 'frame-membership') {
        const command = { ...envelope, type: 'frame.membership' as const, expected: { containment: expectedContainment(itemIds) },
          payload: { frameId: parent?.id ?? null, itemIds } };
        return { command, frameMembership: planExplicitFrameMembership(db, command) };
      }
      const groupTargets = groups.filter(group => itemIds.includes(group.itemId));
      const ordinary = [...new Set([...targets.filter(target => target.kind !== 'frame' && target.kind !== 'group').map(target => target.spatialId),
        ...groupTargets.flatMap(group => group.memberItemIds)])];
      const command = { ...envelope, type: 'frame.create' as const,
        expected: { frame: null, groups: Object.fromEntries(groupTargets.map(group => [group.id, group.versionId])),
          containment: expectedContainment(itemIds), poses: expectedPoses(ordinary) },
        payload: { id: created.id, parentId: parent?.id ?? null, itemIds, pose: intent.rect } };
      return { command, frame: planFrameCreation(db, command) };
    }
    if (intent.kind === 'connector-create') {
      const endpoint = (value: typeof intent.start): ConnectorEndpoint => {
        if (value.kind === 'free') return value;
        const target = checkedSpatial(value.reference, true);
        return { kind: 'bound', itemId: target.spatialId, side: value.side,
          ...(target.kind === 'frame' || target.kind === 'group' ? { targetKind: target.kind } : {}) };
      };
      const command = { ...envelope, type: 'connector.create' as const, expected: null,
        payload: { id: created.id, start: endpoint(intent.start), end: endpoint(intent.end), path: 'straight' as const } };
      return { command, line: { before: null, after: planConnectorCreation(db, command) } };
    }
    const connector = checked(intent.connector);
    const before = lines.find(line => line.id === connector.id && connector.kind === 'connector');
    requireThat(before, 'INVALID_LAYOUT_TARGETS', '请选择既有普通连线', 400);
    if (intent.kind === 'connector-delete') return { command: { ...envelope, type: 'connector.delete', expected: before.versionId,
      payload: { id: before.id } }, line: { before, after: null } };
    const label = intent.text.trim() ? { position: 0.5, fontSize: 16, color: '#626e81', bold: false,
      ...before.label, text: intent.text } : null;
    const command = { ...envelope, type: 'connector.label' as const, expected: before.versionId, payload: { id: before.id, label } };
    // Keep both bound ends as versioned reads even for an unchanged label.
    return { command, line: planConnectorLabel(db, command) ?? { before, after: before } };
  }

  const plan = makePlan();
  memberships = [...memberships, ...(plan.group?.containmentChanges ?? []), ...(plan.frame?.containmentChanges ?? []),
    ...(plan.frameMembership ?? [])];
  const replaced = new Map(memberships.map(change => [(change.after ?? change.before!).id, change.after]));
  const nextEdges = [...edges.filter(edge => !replaced.has(edge.id)), ...[...replaced.values()].filter(edge => edge !== null)];
  const nextIndex = new Map(byKey);
  for (const { before, after } of plan.group?.groupChanges ?? []) {
    const group = after ?? before!;
    const key = spatialKey('group', group.itemId);
    touched.add(key);
    if (before) readContainer('group', before.itemId, true);
    if (after && !before) nextIndex.set(key, { id: after.id, spatialId: after.itemId, kind: 'group', versionId: after.versionId,
      reference: ref({ kind: 'group', id: after.id }) });
  }
  if (plan.frame) {
    const frame = plan.frame.frame;
    const key = spatialKey('frame', frame.id);
    nextIndex.set(key, { id: frame.id, spatialId: frame.id, kind: 'frame', versionId: frame.versionId,
      reference: ref({ kind: 'frame', id: frame.id }) });
    nextFrameRects.set(frame.id, frame.pose);
    touched.add(key);
  }
  function readAncestors(member: SpatialObject, layoutEdges: Containment[]) {
    const ancestors = spatialAncestors(nextIndex, layoutEdges, member);
    requireThat(ancestors, 'INVALID_LAYOUT_TARGETS', '整理对象的容器归属无法核对', 409);
    for (const parent of ancestors) if (byKey.has(targetKey(parent))) readTarget(parent, 'containers');
    return ancestors.map(ref);
  }
  const ancestryRoots = memberships.flatMap(({ after }) => {
    const target = after && spatialMember(nextIndex, after.id);
    return target ? [target] : [];
  });
  for (const target of sharedSubtree(state, nextIndex, ancestryRoots)) {
    const key = targetKey(target);
    const before = byKey.has(key) ? readAncestors(target, edges) : [];
    const after = readAncestors(target, nextEdges);
    if (byKey.has(key)) readTarget(target, 'containers');
    if (!changed(before, after)) continue;
    ancestryChanges.set(targetKey(target), { before, after });
    touched.add(targetKey(target));
  }

  const affectedFrames = new Set<string>();
  for (const { before, after } of memberships) {
    const id = (after ?? before!).id;
    const member = spatialMember(byKey, id);
    if (member) {
      readTarget(member, 'containers');
      if (member.kind === 'group' || member.kind === 'frame') readContainer(member.kind, id, member.kind === 'group');
    }
    const updated = member ?? spatialMember(nextIndex, id);
    if (updated) touched.add(targetKey(updated));
    for (const relation of [before?.parent, after?.parent]) {
      if (relation && bySpatial(relation.kind, relation.id)) {
        if (relation.kind === 'frame') {
          readTarget(bySpatial('frame', relation.id), 'containers');
          affectedFrames.add(relation.id);
        } else readContainer('group', relation.id, true);
        touched.add(spatialKey(relation.kind, relation.id));
      }
    }
  }
  // Moving a member can change the group's outline and its bound line ends
  // without changing the group's own version or its membership.
  for (const group of groups) {
    if (!group.memberItemIds.some(id => nextRects.has(id))) continue;
    const bounds = groupRect(group.memberItemIds.map(id => nextRects.get(id) ?? indexByItem.get(id)!.pose));
    if (!changed(rectangle(group.bounds), bounds)) continue;
    readContainer('group', group.itemId, true);
    touched.add(spatialKey('group', group.itemId));
  }
  // Even a no-op binds the requested object's read version and existence.
  for (const target of layoutInputs(projectId, request)) {
    const object = index.objects.get(objectKey(target));
    if (!object?.spatialId) continue;
    readTarget({ ...object, spatialId: object.spatialId });
    if (target.kind === 'group') readContainer('group', object.spatialId, true);
  }
  const groupRecords = new Map(groups.map(group => [group.itemId, group]));
  for (const change of plan.group?.groupChanges ?? []) {
    if (change.after) {
      const group = change.after;
      const memberItemIds = children('group', group.itemId, nextEdges);
      const next = { ...group, kind: 'group', memberItemIds,
        bounds: groupRect(memberItemIds.map(id => nextRects.get(id) ?? indexByItem.get(id)!.pose)) } satisfies CanvasGroup;
      groupRecords.set(group.itemId, next);
    } else groupRecords.delete(change.before!.itemId);
  }
  for (const [id, group] of groupRecords) {
    if (group.memberItemIds.some(id => nextRects.has(id))) groupRecords.set(id, { ...group,
      bounds: groupRect(group.memberItemIds.map(id => nextRects.get(id) ?? indexByItem.get(id)!.pose)) });
  }
  const spatialRowsAfter = [...indexByItem.values()].map(item => ({ item: { ...item, pose: nextRects.get(item.id) ?? item.pose } }));
  const existingFramesAfter = frames.map(frame => ({ ...frame, pose: nextFrameRects.get(frame.id) ?? frame.pose }));
  const afterFrames = plan.frame ? [...existingFramesAfter, { ...plan.frame.frame, kind: 'frame' as const,
    memberItemIds: children('frame', plan.frame.frame.id, nextEdges) }] : existingFramesAfter;
  const endpointStateAfter = { cards: spatialRowsAfter, videos: state.videos ?? [], frames: afterFrames, groups: [...groupRecords.values()] };
  const deletedGroups = new Set(plan.group?.groupChanges.filter(change => !change.after).map(change => change.before!.itemId));
  const describe = (key: string, after: boolean): LayoutObjectView | null => {
    const current = after ? nextIndex : byKey;
    const object = current.get(key);
    if (!object) return null;
    const { kind, spatialId: id } = object;
    if (after && kind === 'group' && deletedGroups.has(id)) return null;
    const containment = after ? nextEdges : edges;
    const member = spatialMember(current, id);
    const membershipTouched = member && targetKey(member) === key && replaced.has(id);
    const relation = membershipTouched && containment.find(edge => edge.id === id)?.parent;
    const frame = kind === 'frame' ? frames.find(frame => frame.id === id) : undefined;
    const rect = kind === 'group' ? (after ? groupRecords.get(id)?.bounds : groups.find(group => group.itemId === id)?.bounds)
      : kind === 'frame' ? (after ? nextFrameRects.get(id) ?? frame?.pose : frame?.pose)
      : (after ? nextRects.get(id) : undefined) ?? indexByItem.get(id)?.pose;
    const parent = relation && nextIndex.get(spatialKey(relation.kind, relation.id));
    const target = spatialKind(object) === 'item' && followerIds.has(id) ? bySpatial('item', attachments.find(row => row.id === id)?.target?.itemId ?? '') : undefined;
    const ancestry = ancestryChanges.get(key);
    const partial = kind === 'frame' && affectedFrames.has(id);
    const members = kind === 'frame' || kind === 'group' ? children(kind, id, containment)
      .filter(member => !partial || replaced.has(member))
      .map(id => ref(spatialMember(nextIndex, id)!)).sort() : undefined;
    return { ...(rect && { rect: rectangle(rect) }), ...(membershipTouched && { parent: parent ? ref(parent) : null }),
      ...(members && (partial ? { affectedMembers: members } : { members })), ...(ancestry && { ancestors: after ? ancestry.after : ancestry.before }),
      ...(target && { attachedTo: ref(target) }), ...(frame?.name && { name: frame.name }) };
  };
  const objectKeys: string[] = [];
  const diff: ExternalLayoutDiff = { ...(basis && { basis }), objects: [], connectors: [] };
  for (const key of touched) {
    const target = nextIndex.get(key)!;
    const before = describe(key, false), after = describe(key, true);
    if (changed(before, after)) {
      objectKeys.push(key);
      diff.objects.push({ kind: target.kind as Exclude<CanvasObjectRef['kind'], 'connector'>, reference: ref(target), before, after });
    }
  }

  const detached = planContainerConnectorRemoval(db, plan.command);
  const rewritten = new Map(detached.map(change => [change.before!.id, change.after]));
  const resolveEndpoint = (end: ConnectorEndpoint, after: boolean): LayoutEndpointView => {
    if (end.kind === 'free') return end;
    const target = byKey.get(endpointKey(end));
    const bounds = endpointBounds(after ? endpointStateAfter : state, end);
    requireThat(target && bounds, 'VERSION_CONFLICT', '连线端点已不可用，请重新预览', 409);
    return { kind: 'bound', point: sidePoint(bounds, end.side), reference: ref(target), side: end.side };
  };
  const readEnd = (end: ConnectorEndpoint) => {
    if (end.kind === 'free') return;
    readTarget(byKey.get(endpointKey(end)), 'connectors');
    if (endpointKind(end) === 'group') readContainer('group', end.itemId, true);
  };
  function lineRef(line: CanvasConnector, persisted: boolean) {
    const target: CanvasObjectRef = { kind: 'connector', id: line.id };
    if (persisted) {
      need(target, 'connectors');
      readVersions.set('connector:' + line.id, line.versionId);
    }
    return ref(target);
  }
  if (plan.line) {
    const { before, after } = plan.line;
    const describeLine = (line: CanvasConnector | null, updated: boolean) => {
      if (!line) return null;
      readEnd(line.start);
      readEnd(line.end);
      return { start: resolveEndpoint(line.start, updated), end: resolveEndpoint(line.end, updated), label: line.label?.text ?? null };
    };
    const reference = lineRef((before ?? after)!, !!before);
    const old = describeLine(before, false), next = describeLine(after, true);
    if (changed(old, next)) diff.connectors.push({ reference, before: old, after: next });
  } else for (const line of lines) {
    const after = rewritten.get(line.id) ?? line;
    const beforeView: LayoutLineView = {}, afterView: LayoutLineView = {};
    for (const key of ['start', 'end'] as const) {
      const old = line[key];
      if (old.kind !== 'bound' || (!touched.has(endpointKey(old)) && !rewritten.has(line.id))) continue;
      const before = resolveEndpoint(old, false), next = resolveEndpoint(after[key], true);
      if (!changed(before, next)) continue;
      readEnd(old);
      beforeView[key] = before;
      afterView[key] = next;
    }
    if (Object.keys(beforeView).length) diff.connectors.push({
      reference: lineRef(line, true), before: beforeView, after: afterView,
    });
  }

  const fingerprint = digest({ command: plan.command, diff,
    versions: [...readVersions].sort(([a], [b]) => a.localeCompare(b)),
    required: Object.fromEntries(Object.entries(required).map(([category, targets]) => [category, targets.map(objectKey).sort()])),
  });
  return { ...plan, diff, required, fingerprint, objectKeys, beforeVersions: layoutVersions(state, diff) };
}

export function layoutVersions(state: ProjectState, diff: ExternalLayoutDiff): ExternalLayoutOutcome['versions'] {
  const references = [...diff.objects, ...diff.connectors].map(value => value.reference);
  const index = shareObjects(state);
  return Object.fromEntries(references.map(reference => {
    const object = index.objects.get(objectKey(parseCanvasReference(reference)));
    if (!object) return [reference, null];
    const id = object.spatialId;
    const member = id ? spatialMember(index.spatial, id) : undefined;
    const versions = {
      ...(object.poseVersion && { pose: object.poseVersion }),
      ...(object.kind === 'group' || object.kind === 'frame' || object.kind === 'connector' ? { object: object.versionId } : {}),
      ...(id && member && objectKey(member) === objectKey(object) && { containment: state.containment?.find(edge => edge.id === id)?.versionId ?? null }),
      ...(id && spatialKind(object) === 'item' && { attachment: state.attachments?.find(edge => edge.id === id)?.versionId ?? null }),
    };
    return [reference, versions];
  }));
}

export function verifyLayoutWrites(state: ProjectState, change: Change, plan: LayoutPlan) {
  const spatialRows = [
    ...(change.cardChanges ?? []), ...(change.textChanges ?? []), ...(change.shapeChanges ?? []),
    ...(change.imageChanges ?? []), ...(change.strokeChanges ?? []),
  ];
  const { spatial } = shareObjects(state);
  const removedGroups = new Set((change.groupChanges ?? []).filter(row => !row.after).map(row => row.before!.itemId));
  const removedFrames = new Set((change.frameChanges ?? []).filter(row => !row.after).map(row => row.before!.id));
  const keys = [...spatialRows.map(row => spatialKey('item', (row.after ?? row.before)!.item.id)),
    ...(change.groupChanges ?? []).map(row => spatialKey('group', (row.after ?? row.before)!.itemId)),
    ...(change.frameChanges ?? []).map(row => spatialKey('frame', (row.after ?? row.before)!.id)),
    ...(change.containmentChanges ?? []).map(row => {
      const id = (row.after ?? row.before)!.id;
      const current = spatialMember(spatial, id);
      return current ? targetKey(current)
        : removedGroups.has(id) ? spatialKey('group', id) : removedFrames.has(id) ? spatialKey('frame', id) : null;
    })];
  const lines = new Set(plan.diff.connectors.map(row => parseCanvasReference(row.reference).id));
  const objects = new Set(plan.objectKeys);
  requireThat(keys.every(key => key && objects.has(key)) &&
    (change.connectorChanges ?? []).every(row => lines.has((row.after ?? row.before)!.id)),
    'LAYOUT_RESULT_CHANGED', '实际整理影响超过已批准的预览，请重新预览', 409);
}

// Compare the actual, persisted geometry and relations before the transaction
// publishes its history step and receipt.
export function verifyLayoutResult(state: ProjectState, diff: ExternalLayoutDiff, status: ExternalLayoutOutcome['status']) {
  const index = shareObjects(state);
  const read = (reference: string) => index.objects.get(objectKey(parseCanvasReference(reference)));
  const referenceFor = (target: CanvasObjectRef | undefined) => target ? formatCanvasReference(state.project.id, target) : null;
  const assertMatch = (actual: unknown, expected: unknown) => requireThat(!changed(actual, expected),
    'LAYOUT_RESULT_CHANGED', '实际整理与批准的预览不一致，请重新预览', 409);
  if (status === 'unchanged') {
    assertMatch(diff.objects.length + diff.connectors.length, 0);
    return;
  }
  const items = new Map(spatialItems(spatialModel(state)).map(value => [value.item.id, value.item.pose]));
  for (const change of diff.objects) {
    const object = read(change.reference), target = change.after;
    if (!target) { assertMatch(!!object, false); continue; }
    requireThat(object?.spatialId, 'LAYOUT_RESULT_CHANGED', '整理目标未保存，请重新预览', 409);
    const id = object.spatialId;
    const current = { ...object, spatialId: id };
    if (target.rect) {
      const pose = object.kind === 'group' ? state.groups?.find(group => group.itemId === id)?.bounds
        : object.kind === 'frame' ? state.frames?.find(frame => frame.id === id)?.pose : items.get(id);
      assertMatch(pose && rectangle(pose), target.rect);
    }
    const containment = state.containment ?? [];
    if ('parent' in target || target.ancestors) {
      const chain = spatialAncestors(index.spatial, containment, current);
      if ('parent' in target) assertMatch(referenceFor(chain?.[0]), target.parent);
      if (target.ancestors) assertMatch(chain?.map(referenceFor), target.ancestors);
    }
    if (target.members || target.affectedMembers) {
      const members = containment.filter(edge => edge.parent?.kind === object.kind && edge.parent.id === id)
        .map(edge => referenceFor(spatialMember(index.spatial, edge.id))).sort();
      if (target.members) assertMatch(members, target.members);
      if (target.affectedMembers) {
        const affected = new Set([...(change.before?.affectedMembers ?? []), ...target.affectedMembers]);
        assertMatch(members.filter(value => value && affected.has(value)), target.affectedMembers);
      }
    }
    if (target.attachedTo) {
      const targetId = state.attachments?.find(edge => edge.id === id)?.target?.itemId;
      assertMatch(targetId ? referenceFor(index.spatial.get(spatialKey('item', targetId))) : null, target.attachedTo);
    }
  }
  for (const change of diff.connectors) {
    const object = read(change.reference);
    const line = object && state.connectors?.find(line => line.id === object.id);
    if (!change.after) { assertMatch(!!line, false); continue; }
    requireThat(line, 'LAYOUT_RESULT_CHANGED', '整理后的连线未保存，请重新预览', 409);
    for (const key of ['start', 'end'] as const) {
      const expected = change.after[key];
      if (!expected) continue;
      const end = line[key];
      const bounds = end.kind === 'bound' ? endpointBounds(state, end) : null;
      const actual = end.kind === 'bound' ? { kind: 'bound', reference: referenceFor(index.spatial.get(endpointKey(end))),
        side: end.side, point: bounds && sidePoint(bounds, end.side) } : end;
      assertMatch(actual, expected);
    }
    if ('label' in change.after) assertMatch(line.label?.text ?? null, change.after.label);
  }
}

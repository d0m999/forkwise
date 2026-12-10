import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { canonical } from '../domain/canonical.js';
import { requireThat } from '../domain/errors.js';
import { captureSpatial, frameCandidate, frameDescendants, normalizeFrameRoots, spatialItems, type SpatialState } from './frame-spatial.js';
import type { Command } from './contracts.js';
import type { FrameCommand } from './frame-contracts.js';
import type { Containment, ContainmentChange } from './group-contracts.js';
import { groupItems, readContainment, readGroups, writeContainment } from './group.js';
import { readFrames } from './frame.js';
import { readAttachments } from './attachment.js';

export function readSpatialScene(db: Database.Database, projectId: string): SpatialState {
  return { frames: readFrames(db, projectId), groups: readGroups(db, projectId), containment: readContainment(db, projectId),
    cards: groupItems(db, projectId).map(v => v.value) };
}
export function validateSpatial(db: Database.Database, command: Command, expected: ReturnType<typeof captureSpatial>) {
  const scene = readSpatialScene(db, command.projectId);
  if (command.type === 'frame.create' || command.type === 'frame.resize') {
    const scope = command.type === 'frame.resize' ? { rect: command.payload.pose, frameId: command.payload.id }
      : command.payload.parentId !== undefined ? { itemIds: command.payload.itemIds } : { rect: command.payload.pose };
    requireThat(canonical(expected) === canonical(captureSpatial(scene, scope)),
      'VERSION_CONFLICT', '分区收纳候选或对象范围已更新，请重新预览', 409);
    return;
  }
  const actual = captureSpatial(scene), frameIds = new Set([...Object.keys(expected.frames), ...Object.keys(actual.frames)]);
  requireThat(canonical(expected.frames) === canonical(actual.frames) && [...frameIds].every(id =>
    (expected.containment[id] ?? null) === (actual.containment[id] ?? null)),
    'VERSION_CONFLICT', '分区候选已更新，请重新预览', 409);
  let roots: string[] = [];
  if (command.type === 'frame.move') roots = [command.payload.id];
  else if (command.type === 'canvas.move') roots = command.payload.targets.map(v => v.itemId);
  else if (command.type === 'group.move' || command.type === 'canvas.move-selection') {
    const groupIds = command.type === 'group.move' ? [command.payload.id] : command.payload.groupIds;
    roots = [...(command.type === 'canvas.move-selection' ? command.payload.directItemIds : []),
      ...(scene.groups ?? []).filter(v => groupIds.includes(v.id)).map(v => v.itemId)];
  } else if (command.type === 'pose.batch') {
    const ids = new Set(command.payload.poses.map(v => v.id)); roots = groupItems(db, command.projectId).filter(v => v.kind === 'card' && ids.has(v.value.id)).map(v => v.value.item.id);
  } else if (['pose.move', 'shape.move', 'text.move', 'text.transform', 'image.transform'].includes(command.type) && 'id' in command.payload) {
    const id = command.payload.id;
    roots = groupItems(db, command.projectId).filter(v => v.value.id === id).map(v => v.value.item.id);
  }
  requireThat(roots.every(id => (expected.containment[id] ?? null) === (actual.containment[id] ?? null)),
    'VERSION_CONFLICT', '移动对象归属已更新，请重新预览', 409);
}

type FrameParentTarget = { id: string; kind?: 'item' | 'group' | 'frame'; point: { x: number; y: number } };

export function planFrameParents(targets: FrameParentTarget[], scene: SpatialState, attached: ReadonlySet<string>) {
  const changes: ContainmentChange[] = [];
  const frameIds = new Set<string>();
  for (const target of targets) {
    const isFrame = target.kind === 'frame' ||
      target.kind === undefined && (scene.frames ?? []).some(v => v.id === target.id);
    // A shared identity belongs to the ordinary item in containment rows.
    if (isFrame && spatialItems(scene).some(value => value.item.id === target.id)) continue;
    if (target.kind !== 'frame' && attached.has(target.id)) continue;
    const before = scene.containment?.find(v => v.id === target.id) ?? null;
    if (before?.parent?.kind === 'group') continue;
    const frame = frameCandidate(scene, target.point, isFrame ? [target.id] : []);
    if (before?.parent?.kind === 'frame') frameIds.add(before.parent.id);
    if (frame) frameIds.add(frame.id);
    if ((before?.parent?.id ?? null) === (frame?.id ?? null)) continue;
    const after: Containment = { id: target.id, versionId: randomUUID(), parent: frame ? { kind: 'frame', id: frame.id } : null };
    changes.push({ before, after });
  }
  return { changes, frameIds: [...frameIds] };
}

export function applyFrameParents(db: Database.Database, projectId: string, changes: ContainmentChange[]) {
  for (const { after } of changes) writeContainment(db, projectId, after!);
  return changes;
}

export function updateFrameParents(db: Database.Database, projectId: string,
  targets: FrameParentTarget[], scene = readSpatialScene(db, projectId)) {
  return applyFrameParents(db, projectId, planFrameParents(targets, scene,
    new Set(readAttachments(db, projectId).map(value => value.id))).changes);
}

export function planExplicitFrameMembership(db: Database.Database, command: Extract<FrameCommand, { type: 'frame.membership' }>) {
  const { projectId, payload, expected } = command;
  const scene = readSpatialScene(db, projectId);
  const attached = new Set(readAttachments(db, projectId).map(value => value.id));
  const parent = payload.frameId === null ? null : scene.frames!.find(frame => frame.id === payload.frameId);
  requireThat(payload.frameId === null || parent, 'INVALID_FRAME_MEMBER', '目标分区不存在于当前项目', 400);
  const roots = new Set([...scene.cards.map(value => value.item.id), ...scene.groups!.map(v => v.itemId), ...scene.frames!.map(v => v.id)]);
  requireThat(normalizeFrameRoots(scene, payload.itemIds).length === payload.itemIds.length,
    'INVALID_FRAME_MEMBER', '不能同时改变分区及其后代的归属', 400);
  requireThat(Object.keys(expected.containment).length === payload.itemIds.length &&
    payload.itemIds.every(id => Object.hasOwn(expected.containment, id)),
    'EXPECTED_DOMAINS', '须校验所有对象的原有归属', 400);
  return payload.itemIds.flatMap(id => {
    const before = scene.containment!.find(row => row.id === id) ?? null;
    requireThat(roots.has(id) && !attached.has(id) && before?.parent?.kind !== 'group',
      'INVALID_FRAME_MEMBER', '成员须为独立画布对象、完整组合或分区', 400);
    requireThat((before?.versionId ?? null) === expected.containment[id],
      'VERSION_CONFLICT', '成员归属已更新，请重新读取', 409);
    requireThat(parent === null || !frameDescendants(scene, [id]).has(parent!.id),
      'INVALID_FRAME_MEMBER', '分区不能归入自身或后代分区', 400);
    if ((before?.parent?.id ?? null) === payload.frameId) return [];
    const after: Containment = { id, versionId: randomUUID(), parent: parent ? { kind: 'frame', id: parent.id } : null };
    return [{ before, after }];
  });
}

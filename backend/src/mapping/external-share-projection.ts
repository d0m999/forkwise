import { canvasObjectKinds, canvasObjectRows, formatCanvasReference, type CanvasObjectRef } from './card-reference.js';
import { endpointKey, endpointKind, type ConnectorEndpoint, type EndpointKind } from './connector-contracts.js';
import type { ProjectState } from './contracts.js';
import type { Containment } from './group-contracts.js';
import { allowsExternalCard, type ExternalScope } from './external-access-contracts.js';

export const objectKey = ({ kind, id }: CanvasObjectRef) => kind + ':' + id;
export const spatialKey = (kind: EndpointKind, itemId: string) => `${kind}:${itemId}`;
export const spatialKind = (target: CanvasObjectRef): EndpointKind =>
  target.kind === 'frame' || target.kind === 'group' ? target.kind : 'item';
export const targetKey = (target: CanvasObjectRef & { spatialId: string }) => spatialKey(spatialKind(target), target.spatialId);

export function mayShare(scope: ExternalScope, ref: CanvasObjectRef) {
  return ref.kind === 'card'
    ? scope.actions.includes('card.read') && allowsExternalCard(scope, ref.id)
    : scope.actions.includes('canvas.read');
}

function displayText(value: string) {
  return [...value].slice(0, 128).join('');
}

type ShareObject = CanvasObjectRef & { versionId: string; reference: string; spatialId?: string;
  poseVersion?: string; label?: string; bodyVersion?: string; bodyId?: string };

export type SpatialObject = ShareObject & { spatialId: string };

export function typedSpatialIndex(objects: Map<string, ShareObject>) {
  const byKey = new Map<string, SpatialObject>();
  for (const object of objects.values()) {
    if (object.spatialId === undefined) continue;
    const target = { ...object, spatialId: object.spatialId };
    byKey.set(targetKey(target), target);
  }
  return byKey;
}

// A containment row has an untyped member ID. ADR 0032 gives
// ordinary items precedence; a parent or line end retains its type.
export function spatialMember(index: Map<string, SpatialObject>, id: string) {
  return index.get(spatialKey('item', id)) ?? index.get(spatialKey('group', id)) ?? index.get(spatialKey('frame', id));
}

export function sharedSubtree(state: ProjectState, spatial: Map<string, SpatialObject>, roots: SpatialObject[]) {
  const selected = new Map(roots.map(root => [targetKey(root), root]));
  for (const [key] of selected) {
    for (const edge of state.containment ?? []) {
      if (!edge.parent || spatialKey(edge.parent.kind, edge.parent.id) !== key) continue;
      const member = spatialMember(spatial, edge.id);
      if (member) selected.set(targetKey(member), member);
    }
  }
  return [...selected.values()];
}

export function spatialAncestors(index: Map<string, SpatialObject>, containment: Containment[], member: SpatialObject) {
  const ancestors: SpatialObject[] = [];
  const visited = new Set([targetKey(member)]);
  for (;;) {
    const identity = spatialMember(index, member.spatialId);
    const parent = identity && targetKey(identity) === targetKey(member)
      ? containment.find(edge => edge.id === member.spatialId)?.parent : null;
    if (!parent) return ancestors;
    const key = spatialKey(parent.kind, parent.id);
    const object = index.get(key);
    if (!object || visited.has(key)) return;
    visited.add(key);
    ancestors.push(object);
    member = object;
  }
}

export function shareObjects(state: ProjectState) {
  const objects = new Map(canvasObjectKinds.flatMap(kind => canvasObjectRows(state, kind).map(row => {
    const object: ShareObject = { kind, id: row.id, versionId: row.versionId,
      reference: formatCanvasReference(state.project.id, { kind, id: row.id }),
      ...('item' in row ? { spatialId: row.item.id, poseVersion: row.item.versionId } :
        row.kind === 'group' ? { spatialId: row.itemId } : row.kind === 'frame' ? { spatialId: row.id } : {}),
      ...('title' in row ? { label: row.title, bodyVersion: row.body.versionId, bodyId: row.body.id } :
        row.kind === 'frame' ? { label: row.name } :
        row.kind === 'text' ? { label: displayText(row.content.runs.map(run => run.text).join('')) } :
        row.kind === 'shape' && row.content.shortText ? { label: displayText(row.content.shortText) } :
        row.kind === 'video' && row.content.title ? { label: displayText(row.content.title) } :
        row.kind === 'connector' && row.label ? { label: displayText(row.label.text) } : {}),
    };
    return [objectKey(object), object] as const;
  })));
  return { objects, spatial: typedSpatialIndex(objects) };
}

type VisibleEndpoint = { kind: 'restricted' } | { kind: 'free'; point: { x: number; y: number } } |
  { kind: 'bound'; reference: string; target: CanvasObjectRef; itemId: string; side: string };

export type SharedObject = Omit<ShareObject, 'spatialId' | 'versionId'> & {
  versionId: string | null;
  availability: 'available' | 'deleted';
  endpoints?: { start: VisibleEndpoint; end: VisibleEndpoint };
  containment?: { parent: CanvasObjectRef; versionId: string };
  gap?: 'restricted';
};

export function selectionMembers(state: ProjectState, targets: CanvasObjectRef[],
  objects: ReturnType<typeof shareObjects>['objects'], scope: ExternalScope, includeAdjacentConnectors: boolean) {
  const selected = targets.map(ref => objects.get(objectKey(ref)));
  const roots = selected.flatMap(value => value && mayShare(scope, value) ? [{ kind: value.kind, id: value.id }] : []);
  const spatial = typedSpatialIndex(objects);
  const spatialRoots = roots.flatMap(ref => {
    const selected = objects.get(objectKey(ref));
    return selected?.spatialId === undefined ? [] : [{ ...selected, spatialId: selected.spatialId }];
  });
  const scoped = sharedSubtree(state, spatial, spatialRoots);
  const included = new Set([...roots, ...scoped].map(objectKey));
  const selectedCards = new Set(scoped.flatMap(value =>
    value.kind === 'card' && mayShare(scope, value) ? [value.spatialId] : []));
  const adjacent = new Set(includeAdjacentConnectors ? state.connectors?.filter(line =>
    [line.start, line.end].some(endpoint => endpoint.kind === 'bound' && endpointKind(endpoint) === 'item' &&
      selectedCards.has(endpoint.itemId)),
  ).map(line => line.id) : []);
  const candidates = [...objects.values()].filter(value => included.has(objectKey(value)) ||
    value.kind === 'connector' && adjacent.has(value.id));
  const members = candidates.filter(value => mayShare(scope, value)).map(({ kind, id }) => ({ kind, id }));
  return { roots, members, restricted: selected.length !== roots.length || candidates.length !== members.length };
}

export function projectSharedObjects(state: ProjectState, members: CanvasObjectRef[], index: ReturnType<typeof shareObjects>) {
  const keys = new Set(members.map(objectKey));
  const visible = new Map([...index.spatial].filter(([, row]) => keys.has(objectKey(row))));
  const hiddenChildren = new Set<string>();
  const parents = new Map<string, NonNullable<SharedObject['containment']>>();
  for (const edge of state.containment ?? []) {
    if (!edge.parent) continue;
    const parent = visible.get(spatialKey(edge.parent.kind, edge.parent.id));
    if (!parent) continue;
    const child = spatialMember(index.spatial, edge.id);
    if (child && keys.has(objectKey(child))) parents.set(objectKey(child), {
      parent: { kind: parent.kind, id: parent.id }, versionId: edge.versionId,
    });
    else hiddenChildren.add(objectKey(parent));
  }

  const neighbors = new Map<string, { lineKeys: string[]; restricted: boolean }>();
  const lines = new Map<string, NonNullable<SharedObject['endpoints']>>();
  function endpointView(endpoint: ConnectorEndpoint): VisibleEndpoint {
    if (endpoint.kind === 'free') return endpoint;
    const row = visible.get(endpointKey(endpoint));
    return row ? { kind: 'bound', reference: row.reference, target: { kind: row.kind, id: row.id },
      itemId: endpoint.itemId, side: endpoint.side } : { kind: 'restricted' };
  }
  for (const line of state.connectors ?? []) {
    const lineKey = objectKey(line);
    const allowed = keys.has(lineKey);
    if (allowed) lines.set(lineKey, { start: endpointView(line.start), end: endpointView(line.end) });
    for (const end of [line.start, line.end]) {
      if (end.kind !== 'bound') continue;
      const row = visible.get(endpointKey(end));
      if (row?.kind !== 'card') continue;
      const result = neighbors.get(row.id) ?? { lineKeys: [], restricted: false };
      if (!allowed) result.restricted = true;
      else if (!result.lineKeys.includes(lineKey)) result.lineKeys.push(lineKey);
      neighbors.set(row.id, result);
    }
  }

  const rows = new Map<string, SharedObject>(members.map(ref => {
    const key = objectKey(ref), row = index.objects.get(key);
    if (!row) return [key, { ...ref, versionId: null, availability: 'deleted', reference: formatCanvasReference(state.project.id, ref) }];
    const { spatialId, ...fields } = row;
    const containment = parents.get(key);
    const endpoints = lines.get(key);
    const gap = hiddenChildren.has(key) ||
      endpoints && (endpoints.start.kind === 'restricted' || endpoints.end.kind === 'restricted');
    return [key, { ...fields, availability: 'available', ...(containment && { containment }),
      ...(endpoints && { endpoints }), ...(gap && { gap: 'restricted' }) }];
  }));
  return { rows, neighbors };
}

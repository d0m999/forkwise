import { canvasObjectKinds, canvasObjectRows, formatCanvasReference, type CanvasObjectRef } from './card-reference.js';
import { endpointKey, endpointKind, type ConnectorEndpoint } from './connector-contracts.js';
import type { ProjectState } from './contracts.js';
import { snapshotScope } from './snapshot-tree.js';
import { allowsExternalCard, type ExternalScope } from './external-access-contracts.js';

export const objectKey = ({ kind, id }: CanvasObjectRef) => kind + ':' + id;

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
  const spatial = new Map([...objects.values()].flatMap(value => value.spatialId === undefined ? [] : [[value.spatialId, value] as const]));
  return { objects, spatial };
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
  const spatialRoots = roots.flatMap(ref => objects.get(objectKey(ref))?.spatialId ?? []);
  const descendants = snapshotScope(state, spatialRoots).ids;
  const rootKeys = new Set(roots.map(objectKey));
  const selectedCards = new Set([...objects.values()].flatMap(value =>
    value.kind === 'card' && value.spatialId && descendants.has(value.spatialId) && mayShare(scope, value) ? [value.spatialId] : []));
  const adjacent = new Set(includeAdjacentConnectors ? state.connectors?.filter(line =>
    [line.start, line.end].some(endpoint => endpoint.kind === 'bound' && endpointKind(endpoint) === 'item' &&
      selectedCards.has(endpoint.itemId)),
  ).map(line => line.id) : []);
  const candidates = [...objects.values()].filter(value => rootKeys.has(objectKey(value)) ||
    (value.spatialId ? descendants.has(value.spatialId) : value.kind === 'connector' && adjacent.has(value.id)));
  const members = candidates.filter(value => mayShare(scope, value)).map(({ kind, id }) => ({ kind, id }));
  return { roots, members, restricted: selected.length !== roots.length || candidates.length !== members.length };
}

export function projectSharedObjects(state: ProjectState, members: CanvasObjectRef[], index: ReturnType<typeof shareObjects>) {
  const keys = new Set(members.map(objectKey));
  const visible = new Map([...index.spatial].filter(([, row]) => keys.has(objectKey(row))));
  const spatialEndpoint = new Map([...visible].map(([id, row]) => [
    (row.kind === 'group' || row.kind === 'frame' ? row.kind : 'item') + ':' + id, row,
  ]));
  const children = new Map<string, string[]>();
  const parents = new Map<string, NonNullable<SharedObject['containment']>>();
  for (const edge of state.containment ?? []) {
    if (!edge.parent) continue;
    const parent = visible.get(edge.parent.id);
    if (!parent || (parent.kind !== 'frame' && parent.kind !== 'group')) continue;
    const ids = children.get(edge.parent.id) ?? [];
    ids.push(edge.id);
    children.set(edge.parent.id, ids);
    if (visible.has(edge.id)) parents.set(edge.id, { parent: { kind: parent.kind, id: parent.id }, versionId: edge.versionId });
  }

  const neighbors = new Map<string, { lineKeys: string[]; restricted: boolean }>();
  const lines = new Map<string, NonNullable<SharedObject['endpoints']>>();
  function endpointView(endpoint: ConnectorEndpoint): VisibleEndpoint {
    if (endpoint.kind === 'free') return endpoint;
    const row = spatialEndpoint.get(endpointKey(endpoint));
    return row ? { kind: 'bound', reference: row.reference, target: { kind: row.kind, id: row.id },
      itemId: endpoint.itemId, side: endpoint.side } : { kind: 'restricted' };
  }
  for (const line of state.connectors ?? []) {
    const lineKey = objectKey(line);
    const allowed = keys.has(lineKey);
    if (allowed) lines.set(lineKey, { start: endpointView(line.start), end: endpointView(line.end) });
    for (const end of [line.start, line.end]) {
      if (end.kind !== 'bound') continue;
      const row = spatialEndpoint.get(endpointKey(end));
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
    const containment = spatialId ? parents.get(spatialId) : undefined;
    const endpoints = lines.get(key);
    const gap = spatialId && children.get(spatialId)?.some(id => !visible.has(id)) ||
      endpoints && (endpoints.start.kind === 'restricted' || endpoints.end.kind === 'restricted');
    return [key, { ...fields, availability: 'available', ...(containment && { containment }),
      ...(endpoints && { endpoints }), ...(gap && { gap: 'restricted' }) }];
  }));
  return { rows, neighbors };
}

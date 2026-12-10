import type Database from 'better-sqlite3';
import { formatCanvasReference, type CanvasObjectRef } from './card-reference.js';
import { readConnectors } from './connector.js';
import { endpointKind } from './connector-contracts.js';
import { endpointBounds, sidePoint, type EndpointState } from './container-endpoints.js';
import type { Card } from './contracts.js';
import { groupItems, readContainment, readGroups } from './group.js';
import type { ExternalTitleGeometry } from './external-operation-contracts.js';

export function planExternalTitleGeometry(db: Database.Database, projectId: string, card: Card, height: number) {
  const parent = readContainment(db, projectId).find(edge => edge.id === card.item.id)?.parent;
  const group = parent?.kind === 'group' ? readGroups(db, projectId).find(row => row.itemId === parent.id) : undefined;
  const members = group ? groupItems(db, projectId).filter(row => group.memberItemIds.includes(row.value.item.id)) : [];
  const before: EndpointState = { cards: group ? members.map(row => row.value) : [card], groups: group ? [group] : [] };
  const after: EndpointState = { ...before, cards: before.cards.map(row => row.item.id !== card.item.id ? row :
    { item: { ...row.item, pose: { ...row.item.pose, height } } }) };
  const required: CanvasObjectRef[] = [];
  const geometry: ExternalTitleGeometry = { groups: [], connectors: [] };
  // Check actual bounds and actual moved endpoints, so a fixed top edge and
  // its connector version do not become dependencies of a bottom expansion.
  if (group) {
    const anchor = { kind: 'bound', targetKind: 'group', itemId: group.itemId, side: 'top' } as const;
    const old = endpointBounds(before, anchor)!;
    const next = endpointBounds(after, anchor)!;
    if (old.x !== next.x || old.y !== next.y || old.width !== next.width || old.height !== next.height) {
      const ref = { kind: 'group', id: group.id } as const;
      required.push(ref, ...members.map(row => ({ kind: row.kind, id: row.value.id })));
      geometry.groups.push({ id: group.id, versionId: group.versionId, reference: formatCanvasReference(projectId, ref), before: old, after: next });
    }
  }
  for (const line of readConnectors(db, projectId)) {
    const ref = { kind: 'connector', id: line.id } as const;
    for (const end of ['start', 'end'] as const) {
      const anchor = line[end];
      if (anchor.kind !== 'bound') continue;
      const kind = endpointKind(anchor);
      if (!((kind === 'item' && anchor.itemId === card.item.id) || (kind === 'group' && group?.itemId === anchor.itemId))) continue;
      const old = sidePoint(endpointBounds(before, anchor)!, anchor.side);
      const next = sidePoint(endpointBounds(after, anchor)!, anchor.side);
      if (old.x === next.x && old.y === next.y) continue;
      geometry.connectors.push({ id: line.id, versionId: line.versionId, reference: formatCanvasReference(projectId, ref),
        end, before: old, after: next });
    }
    if (geometry.connectors.at(-1)?.id === line.id) required.push(ref);
  }
  return { geometry, required };
}

import type { Attachment } from './attachment-contracts.js';

export type Motion = { itemId: string; dx: number; dy: number };

/** Explicit selections seed the traversal. Each placement inherits one parent's displacement. */
export function attachmentMotions(rows: readonly Attachment[], roots: readonly Motion[]) {
  const changed = new Map(roots.map(motion => [motion.itemId, motion]));
  const children = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.target) continue;
    const list = children.get(row.target.itemId) ?? [];
    list.push(row.id);
    children.set(row.target.itemId, list);
  }
  for (const [parent, motion] of changed) {
    for (const child of children.get(parent) ?? []) {
      if (!changed.has(child)) changed.set(child, { ...motion, itemId: child });
    }
  }
  return changed;
}

export function attachmentCycle(parents: ReadonlyMap<string, string>, child: string, parent: string) {
  const visited = new Set([child]);
  let id: string | undefined = parent;
  while (id !== undefined) {
    if (visited.has(id)) return true;
    visited.add(id);
    id = parents.get(id);
  }
  return false;
}

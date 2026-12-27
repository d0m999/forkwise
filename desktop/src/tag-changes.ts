import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Card, Change, Tag } from "../../backend/src/mapping/contracts";
import { TAG_COLORS } from "../../backend/src/mapping/tag-contracts";
import type { CardIndex, Command } from "./commands";

type TagCommand = Extract<Command, { type: "tag.create" | "tag.update" | "tag.delete" | "card.tags" }>;
export type TagChanges = Pick<Change, "tagChange" | "cardChanges">;

export function tagChanges(request: TagCommand | { original: Change; undo: boolean }, tags: Tag[],
  cards: ReadonlyMap<string, CardIndex>, load: (id: string) => Card | null): TagChanges {
  const changes: TagChanges = { cardChanges: [] };
  const active = (id: string) => tags.find(tag => tag.id === id && !tag.deleted);
  function assign(id: string, expected: string | null, tagIds: string[]) {
    const before = load(id);
    if (!before || (before.cardTags?.versionId ?? null) !== expected) throw new Error("TAG_SCOPE_CHANGED");
    if (isDeepStrictEqual(before.cardTags?.tagIds ?? [], tagIds)) return;
    const after = { ...before, cardTags: { id: before.cardTags?.id ?? "cardTags:" + id, versionId: randomUUID(), tagIds } };
    changes.cardChanges!.push({ before, after });
  }
  if ("original" in request) {
    const { original, undo } = request;
    if (original.tagChange) {
      const before = tags.find(tag => tag.id === original.tagChange!.after.id);
      if (!before) throw new Error("HISTORY_MISSING");
      const target = undo ? original.tagChange.before : original.tagChange.after;
      const after = { ...(target ?? before), deleted: target?.deleted ?? true, versionId: randomUUID() };
      changes.tagChange = { before, after };
    }
    for (const pair of original.cardChanges ?? []) {
      const card = undo ? pair.before : pair.after;
      assign(card.id, cards.get(card.id)?.cardTags?.versionId ?? null, card.cardTags?.tagIds ?? []);
    }
  } else if (request.type === "tag.create") {
    const { id, name, cardId } = request.payload;
    if (!!cardId !== !!request.expected) throw new Error("INVALID_COMMAND");
    const existing = tags.find(tag => !tag.deleted && tag.name.toLowerCase() === name.toLowerCase());
    if (!existing) changes.tagChange = { before: null, after: { id, name, color: TAG_COLORS[0], deleted: false, versionId: randomUUID() } };
    if (cardId) {
      const ids = new Set(cards.get(cardId)?.cardTags?.tagIds);
      ids.add(existing?.id ?? id);
      assign(cardId, request.expected!.cardTags, [...ids]);
    }
  } else if (request.type === "card.tags") {
    const { id, tagIds } = request.payload;
    if (new Set(tagIds).size !== tagIds.length || !tagIds.every(active)) throw new Error("INVALID_TAGS");
    assign(id, request.expected, tagIds);
  } else {
    const before = active(request.payload.id);
    if (!before) throw new Error("TAG_SCOPE_CHANGED");
    if (request.type === "tag.update") {
      if (request.expected !== before.versionId) throw new Error("TAG_SCOPE_CHANGED");
      const after = { ...before, name: request.payload.name ?? before.name, color: request.payload.color ?? before.color };
      if (!isDeepStrictEqual(before, after)) changes.tagChange = { before, after: { ...after, versionId: randomUUID() } };
    } else {
      const affected = [...cards.values()].filter(c => c.cardTags?.tagIds.includes(before.id));
      const range = Object.fromEntries(affected.map(c => [c.id, c.cardTags!.versionId]));
      if (request.expected.tag !== before.versionId || !isDeepStrictEqual(request.expected.cardTags, range)) {
        throw new Error("TAG_SCOPE_CHANGED");
      }
      changes.tagChange = { before, after: { ...before, deleted: true, versionId: randomUUID() } };
      for (const card of affected) assign(card.id, card.cardTags!.versionId, card.cardTags!.tagIds.filter(id => id !== before.id));
    }
  }
  const tag = changes.tagChange?.after;
  if (tag && !tag.deleted && tags.some(t => !t.deleted && t.id !== tag.id && t.name.toLowerCase() === tag.name.toLowerCase())) {
    throw new Error("TAG_NAME_CONFLICT");
  }
  if (!tag && !changes.cardChanges!.length) throw new Error("NO_CHANGE");
  return changes;
}

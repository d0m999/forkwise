import type { PoseChange } from "./actions";
import type Database from "better-sqlite3";
import type { Card, Project } from "../../backend/src/mapping/contracts";
import { hasPreviewText } from "../../backend/src/mapping/body-text";
import type { PreviewCache } from "./preview-cache";
import type { CardIndex } from "./commands";

export function hasPreview(card: Card) {
  return hasPreviewText(card.body) || card.body.blocks.some(b => ["image", "attachment", "divider", "table", "listItem"].includes(b.type));
}

export function versions(c: Card) {
  return { thought: c.versionId, body: c.body.versionId, pose: c.item.versionId,
    ...(c.attachments && { attachments: c.attachments.versionId }),
    ...(c.cardTags && { cardTags: c.cardTags.versionId }), ...(c.appearance && { appearance: c.appearance.versionId }) };
}

function projectCard(card: Card): CardIndex {
  const { id, title, versionId, item, body, appearance, cardTags } = card;
  return structuredClone({
    id, title, versionId, item, body: { id: body.id, versionId: body.versionId },
    versions: versions(card), empty: !hasPreview(card),
    ...(card.attachments && { attachments: { items: card.attachments.items.map(({ name }) => ({ name })) } }),
    ...(appearance && { appearance }), ...(cardTags && { cardTags }),
  });
}

// 只在原准入核验当前行时投影。Map 的插入次序沿用 rowid，删除再恢复才移到末尾。
export class CardDirectory {
  cache?: PreviewCache;
  readonly legacy = new Set<string>();
  private readonly offsets = new Map<string, number>();
  private readonly images = new Map<string, string[]>();
  private readonly projects = new Map<string, { revision: number; cards: Map<string, CardIndex> }>();
  constructor(db?: Database.Database) {
    if (db) for (const { id, revision } of db.prepare<[], Project>("SELECT id,revision FROM mapping_projects").iterate()) {
      this.projects.set(id, { revision, cards: new Map() });
    }
  }

  admit(project: string, card: Card, raw?: string) {
    // W3 写入使用 JSON.stringify。按顶层键序构造前缀，不能在正文中查找第一个同名 item。
    const fields = Object.entries(card);
    const preceding = fields.slice(0, fields.findIndex(([key]) => key === "item"));
    const prefix = JSON.stringify(Object.fromEntries(preceding)).slice(0, -1) + (preceding.length ? "," : "") + '"item":';
    const key = JSON.stringify([project, card.id]);
    // 准入使用原行核对。正常写入已在提交前逐字节核过整行，无需再次序列化整卡。
    if (raw === undefined || raw.startsWith(prefix + JSON.stringify(card.item))) this.offsets.set(key, Buffer.byteLength(prefix));
    else this.offsets.delete(key);
    this.projects.get(project)!.cards.set(card.id, projectCard(card));
    const ids: string[] = [];
    for (const block of card.body.blocks) {
      if (block.type === "image") ids.push(String(block.assetId));
      if (ids.length === 2) break;
    }
    this.images.set(key, ids);
  }

  offset(project: string, pose: PoseChange) {
    const card = this.projects.get(project)?.cards.get(pose.id);
    const offset = this.offsets.get(JSON.stringify([project, pose.id]));
    if (offset === undefined || !card || card.body.id !== pose.body.id || card.body.versionId !== pose.body.versionId ||
        card.item.versionId !== pose.before.versionId || card.item.id !== pose.before.id) throw new Error("CONFLICT");
    return offset;
  }

  permits(project: string, id: string, asset: string) {
    return this.images.get(JSON.stringify([project, id]))?.includes(asset);
  }

  document(project: string, doc: string) {
    const card = this.projects.get(project)?.cards.get(doc.slice(5));
    return card?.body.id === doc ? card : undefined;
  }

  read(project: Pick<Project, "id" | "revision">): ReadonlyMap<string, CardIndex> {
    const current = this.projects.get(project.id);
    if (current?.revision !== project.revision) {
      this.projects.delete(project.id);
      throw new Error("READMISSION_REQUIRED");
    }
    return current.cards;
  }

  committed({ id, revision }: Project, before: Card | null, after: Card | null, desktop: boolean, changed: { after: Card }[], pose?: PoseChange) {
    if (!desktop) this.legacy.add(id);
    if (revision === 1) this.projects.set(id, { revision: 0, cards: new Map() });
    const current = this.projects.get(id);
    if (!current || current.revision !== revision - 1) {
      this.projects.delete(id);
      return;
    }
    if (pose) {
      const card = current.cards.get(pose.id)!;
      current.cards.set(pose.id, { ...card, item: pose.after, versions: { ...card.versions, pose: pose.after.versionId } });
    }
    if (after) this.admit(id, after);
    else if (before) {
      current.cards.delete(before.id);
      this.images.delete(JSON.stringify([id, before.id]));
      this.offsets.delete(JSON.stringify([id, before.id]));
    }
    for (const pair of changed) this.admit(id, pair.after);
    current.revision = revision;
    if (before && before.body.versionId !== after?.body.versionId) this.cache?.evict(id, before.body.id, !after);
  }
}

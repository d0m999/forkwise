import { openDB } from "idb";
import type { Command, Upload } from "./commands";

export interface Draft {
  card: string;
  generation: number;
  group: string;
  expected: string;
  state: string;
  kind: "title" | "body";
  uploads: Upload[];
  height?: number;
}
export interface ImageImport {
  file: File;
  card: string;
  id: string;
  block: string;
  ticket: string;
}
export interface Pending {
  request: Command;
  draft?: Draft;
}
export interface SavedCopy {
  draft: Draft;
  saved: string;
  time: number;
}

// 独立于研究主库，保留原卡输入和发出的完整请求。只有事务提交才算保护成功。
const database = openDB("forkwise-recovery", 1, {
  upgrade(db) { db.createObjectStore("entries"); },
});
export class Recovery {
  constructor(readonly activation: string, readonly project: string) {}

  private key(slot: string) { return JSON.stringify([this.activation, this.project, slot]); }

  async get<T>(slot: string): Promise<T | undefined> {
    return (await database).get("entries", this.key(slot));
  }

  async entries() {
    const db = await database;
    const tx = db.transaction("entries", "readonly");
    const drafts: Draft[] = [];
    const copies: SavedCopy[] = [];
    const pending: Pending[] = [];
    const images: ImageImport[] = [];
    let cursor = await tx.store.openCursor();
    while (cursor) {
      const [activation, project, slot] = JSON.parse(String(cursor.key));
      if (activation === this.activation && project === this.project) {
        if (slot.startsWith("draft:")) drafts.push(cursor.value);
        if (slot.startsWith("copy:")) copies.push(cursor.value);
        if (slot.startsWith("pending:")) pending.push(cursor.value);
        if (slot.startsWith("image:")) images.push(cursor.value);
      }
      cursor = await cursor.continue();
    }
    return { drafts, copies, pending, images };
  }

  async put(slot: string, data: Pending | SavedCopy | Draft | ImageImport) {
    const tx = (await database).transaction("entries", "readwrite", { durability: "strict" });
    await tx.store.put(data, this.key(slot));
    await tx.done;
  }

  async remove(slot: string, draft?: Draft) {
    const tx = (await database).transaction("entries", "readwrite", { durability: "strict" });
    const key = this.key(slot);
    const current = draft ? await tx.store.get(key) as Draft | undefined : undefined;
    if (!draft || (current?.generation === draft.generation && current.group === draft.group)) {
      await tx.store.delete(key);
    }
    await tx.done;
  }
}
export const draftSlot = (draft: Draft) => "draft:" + draft.kind + ":" + draft.card;
export const pendingSlot = (command: Command) => "pending:" + command.commandId;

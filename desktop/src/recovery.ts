import { openDB, type IDBPObjectStore } from "idb";
import type * as Y from "yjs";
import type { CardIndex, Command, Operation, Upload } from "./commands";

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
export type TextSnapshot = Record<string, unknown> & {
  xywh: string; text: { delta: Array<{ insert: string; attributes?: Record<string, unknown> }> };
};
export type CaptionSnapshot = Record<string, unknown> & {
  id: string; type: "shape" | "connector"; text?: TextSnapshot["text"];
};
export type CaptionEnds = [[number, number], [number, number]];
export interface CaptionEdit {
  id: string;
  origin?: Y.ID;
  written?: Y.ID;
  base: TextSnapshot["text"]["delta"];
  ends?: CaptionEnds;
}
export interface Revisions { from: number; through: number }
// 已结束、尚未构造最终请求的画布操作。原生变化可能带有前一笔尚未确认的时钟。
export interface Gesture {
  commandId: string;
  caption?: CaptionEdit;
  textOrigin?: Y.ID;
  textBase?: TextSnapshot | null;
  generation: number;
  op: Extract<Operation, { type: "card.move" | "canvas.draw" }>;
  base: {
    revision: number; digest: string; pose: string | undefined;
    originalPoses?: Map<string, CardIndex["item"]["pose"]>;
    // 绘图保存前一帧可见的标签框。旧移卡日志用同字段保存预先计算的中间框。
    labels?: Map<string, number[]>;
  };
  predecessor: string | undefined;
  confirmed?: Revisions;
}
export interface Pending {
  request: Command;
  caption?: CaptionEdit;
  captionCopy?: true;
  // 仅存于本地恢复槽。原生文字被删又恢复时，画布编号相同，Y.Text 身份已不同。
  textOrigin?: Y.ID;
  // null 表示创建时没有原件，旧记录缺字段时不能从重开的权威画布猜基版。
  textBase?: TextSnapshot | null;
  // 服务已明确拒绝，须读取权威画布才能区分普通冲突、内容分歧与同编号重建。
  textConflict?: true;
  // 服务明确拒绝既有文字的修改，原请求仍用于比较和恢复，不能当未知结果重发。
  deletedText?: true;
  // 副本的命令本身保留完整文字。再次冲突时按原坐标重新比较，不能重复偏移。
  copyOf?: { id: string; xywh: string; clear?: true };
  draft?: Draft;
  revisions?: Revisions;
}
export type SavedCopy = {
  caption: CaptionSnapshot;
  unsent?: true;
  savedCaption?: CaptionSnapshot;
  ends?: CaptionEnds;
  savedEnds?: CaptionEnds;
  request: Command;
  time: number;
} | {
  text: TextSnapshot;
  savedText: TextSnapshot;
  request: Command;
  time: number;
} | {
  draft: Draft;
  saved: string;
  hasSaved?: boolean;
  request?: Command;
  originalDraft?: Draft;
  time: number;
};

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
    const gestures: Gesture[] = [];
    const images: ImageImport[] = [];
    let cursor = await tx.store.openCursor();
    while (cursor) {
      const [activation, project, slot] = JSON.parse(String(cursor.key));
      if (activation === this.activation && project === this.project) {
        if (slot.startsWith("draft:")) drafts.push(cursor.value);
        if (slot.startsWith("copy:")) copies.push(cursor.value);
        if (slot.startsWith("pending:")) pending.push(cursor.value);
        if (slot.startsWith("gesture:")) gestures.push(cursor.value);
        if (slot.startsWith("image:")) images.push(cursor.value);
      }
      cursor = await cursor.continue();
    }
    return { drafts, copies, pending, gestures, images };
  }

  async put(slot: string, data: Pending | SavedCopy | Draft | ImageImport | Gesture,
    settle?: { request?: Command; draft?: Draft; gesture?: string; gestures?: string[] }) {
    const tx = (await database).transaction("entries", "readwrite", { durability: "strict" });
    await tx.store.put(data, this.key(slot));
    // 留副本和结清原槽同成同败。期间产生的更新一代输入独立保留。
    if (settle?.request) await tx.store.delete(this.key(pendingSlot(settle.request)));
    if (settle?.gesture) await tx.store.delete(this.key(gestureSlot(settle.gesture)));
    for (const id of settle?.gestures ?? []) await tx.store.delete(this.key(gestureSlot(id)));
    if (settle?.draft) await this.removeDraft(tx.store, settle.draft);
    await tx.done;
  }

  private async removeDraft(store: IDBPObjectStore<unknown, ["entries"], "entries", "readwrite">, draft: Draft) {
    const key = this.key(draftSlot(draft));
    const current = await store.get(key) as Draft | undefined;
    if (current?.generation === draft.generation && current.group === draft.group) await store.delete(key);
  }

  async remove(slot: string, draft?: Draft, gestures?: string[]) {
    const tx = (await database).transaction("entries", "readwrite", { durability: "strict" });
    if (draft) await this.removeDraft(tx.store, draft);
    else await tx.store.delete(this.key(slot));
    for (const id of gestures ?? []) await tx.store.delete(this.key(gestureSlot(id)));
    await tx.done;
  }
}
export const draftSlot = (draft: Draft) => "draft:" + draft.kind + ":" + draft.card;
export const pendingSlot = (command: Command) => "pending:" + command.commandId;
export const gestureSlot = (commandId: string) => "gesture:" + commandId;

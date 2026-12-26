import * as Y from "yjs";
import { children, decodeBytes, encodeBytes, projectBody, tree } from "./blocks";
import { followerVersions, type BodyView, type Command, type Operation, type Research, type Upload } from "./commands";
import { draftSlot, pendingSlot, Recovery, type Draft, type Pending, type SavedCopy } from "./recovery";

export type SaveStatus = "saved" | "saving" | "failed" | "conflict" | "recover" | "denied";
export type SaveState = { status: SaveStatus; error: string; original?: string; draft?: string };
const cardKey = (card: string, kind: string) => kind + ":" + card;

export function errorCode(error: unknown) {
  return error instanceof Error ? error.message.split(" ").at(-1)! : "WRITE_FAILED";
}

export class SaveQueue {
  readonly journal: Recovery;
  readonly scope: { projectId: string; activation: string };
  private readonly drafts = new Map<string, Draft>();
  private readonly accepted = new Map<string, string>();
  private readonly protected = new Set<Promise<void>>();
  private tail = Promise.resolve();
  private stopped: { command?: Pending; draft?: Draft; error: string } | undefined;
  private timer = 0;
  private batchStart = 0;
  private editing: Draft | undefined;
  private generation = 0;
  private composing = false;
  // 一个编辑动作可跨多次自动保存。计时器只结束批次，离开输入动作才结束撤销组。
  private activeGroup: Pick<Draft, "card" | "kind" | "group"> | undefined;
  private lastInput = 0;
  private kind = "";
  private block = "";
  private outstanding = 0;
  private copies: SavedCopy[] = [];
  private conflict: { version: string; state: string } | undefined;
  private unrecovered: Awaited<ReturnType<Recovery["entries"]>> | undefined;

  constructor(activation: string, public scene: Research,
    readonly publish: (data: Research, command?: Command, settled?: Draft) => Promise<void>,
    readonly report: (state: SaveState) => void) {
    this.scope = { activation, projectId: scene.project.id };
    this.journal = new Recovery(activation, scene.project.id);
  }

  initialize(entries: Awaited<ReturnType<Recovery["entries"]>>) {
    this.copies = entries.copies.sort((a, b) => b.time - a.time);
    if (entries.drafts.length || entries.pending.length) {
      for (const draft of entries.drafts) {
        this.drafts.set(cardKey(draft.card, draft.kind), draft);
        this.generation = Math.max(this.generation, draft.generation);
      }
      this.unrecovered = entries;
      this.report({ status: "recover", error: "RECOVERY" });
    } else this.status();
    return entries.images;
  }

  get copyCount() { return this.copies.length; }
  copy(index: number) {
    const value = this.copies[index];
    if (!value) return;
    return { card: value.draft.card, kind: value.draft.kind, time: value.time, hasSaved: !!value.saved || value.draft.kind === "title", draft: this.excerpt(value.draft.state, value.draft.kind),
      original: value.saved ? this.excerpt(value.saved, value.draft.kind) : "" };
  }
  protectedBody(card: string) {
    return this.unrecovered ? undefined : this.drafts.get(cardKey(card, "body"));
  }
  async protectedImage(card: string, ticket: string) {
    await Promise.all(this.protected);
    const draft = await this.journal.get<Draft>("draft:body:" + card);
    return draft?.uploads.some(upload => upload.ticket === ticket);
  }
  get paused() { return !!this.stopped || !!this.unrecovered; }
  get canReloadCanvas() {
    const error = this.stopped?.error;
    const type = this.stopped?.command?.request.type;
    return (type === "canvas.draw" || type === "card.move") &&
      (error === "NATIVE_MISMATCH" || error === "CONFLICT" || error === "FOLLOWERS_CHANGED" || error === "NO_CHANGE");
  }

  async reloadCanvas() {
    const original = this.stopped?.command;
    if (!original || !this.canReloadCanvas) return;
    this.stopped = undefined;
    await this.enqueue(async () => {
      try {
        const { request } = original;
        await window.forkwise.readResearch({ ...this.scope, type: "receipt", request });
        await this.refresh();
        await this.journal.remove(pendingSlot(request));
      } catch (error) {
        this.stopped = { command: original, error: errorCode(error) };
        throw error;
      }
      for (const draft of [...this.drafts.values()]) await this.submitDraft(draft, true);
    });
  }
  get busy() { return !!this.outstanding || !!this.editing || this.composing || !!this.drafts.size; }
  private status() {
    if (!this.paused) this.report({ status: this.busy ? "saving" : "saved", error: "" });
  }

  private protect(draft: Draft) {
    const saved = this.journal.put(draftSlot(draft), draft)
      .catch(() => {
        this.stopped = { draft, error: "RECOVERY_FAILED" };
        this.report({ status: "failed", error: "RECOVERY_FAILED" });
      }).finally(() => this.protected.delete(saved));
    this.protected.add(saved);
  }

  startComposition() {
    this.boundary();
    this.composing = true;
    this.status();
  }
  endComposition() {
    this.composing = false;
    this.boundary();
    this.status();
  }
  inputType(kind: string, block: string) {
    const changed = this.kind !== kind || this.block !== block;
    if (!this.composing && (changed || !["insertText", "deleteContentBackward", "deleteContentForward"].includes(kind))) {
      this.boundary();
    }
    this.kind = kind;
    this.block = block;
  }

  type(card: string, kind: Draft["kind"], state: string, uploads: Upload[], group?: string, height?: number) {
    const index = this.scene.cards.find(c => c.id === card);
    if (!index) return;
    const now = performance.now();
    if (this.activeGroup && (this.activeGroup.card !== card || this.activeGroup.kind !== kind ||
        (!this.composing && kind === "body" && now - this.lastInput >= 1000))) {
      // beforeinput 已记录本次输入类型。这里仅结束前一组，不能清空新动作的类型和块。
      this.flush();
      this.activeGroup = undefined;
    }
    const key = cardKey(card, kind);
    const current = this.drafts.get(key);
    const draft: Draft = {
      kind, card, state, uploads, group: group ?? this.activeGroup?.group ?? crypto.randomUUID(),
      generation: ++this.generation, expected: current?.expected ?? (kind === "body" ? index.body.versionId : index.versionId),
    };
    if (height) draft.height = height;
    this.activeGroup = { card, kind, group: draft.group };
    this.editing = draft;
    this.drafts.set(key, draft);
    this.lastInput = now;
    this.protect(draft);
    this.status();
    clearTimeout(this.timer);
    this.batchStart ||= now;
    if (!this.composing) this.timer = window.setTimeout(() => this.flush(), Math.max(0, Math.min(400, this.batchStart + 2000 - now)));
  }

  private flush() {
    if (!this.editing || this.composing) return;
    clearTimeout(this.timer);
    const draft = this.editing;
    this.editing = undefined;
    this.batchStart = 0;
    void this.enqueue(() => this.submitDraft(draft));
  }
  boundary() {
    if (this.composing) return;
    this.flush();
    this.activeGroup = undefined;
    this.kind = "";
    this.block = "";
  }
  private enqueue(operation: () => Promise<void>) {
    this.outstanding++;
    const next = this.tail.then(async () => {
      if (this.paused) return;
      try { await operation(); }
      catch (error) {
        const code = errorCode(error);
        this.stopped ??= { error: code };
        const source = this.stopped.draft ?? this.stopped.command?.draft;
        if (source && (code === "CONFLICT" || code === "DELETED")) {
          const draft = this.drafts.get(cardKey(source.card, source.kind)) ?? source;
          try {
            if (code === "DELETED") {
              await this.refresh();
              if (this.scene.deleted.some(d => d.id === draft.card)) {
                await this.keepCopy(draft, "", this.stopped.command);
                await this.clearDraft(draft);
                this.stopped = undefined;
                return;
              }
            } else {
              this.conflict = await this.saved(draft);
              this.report({ status: "conflict", error: code, original: this.excerpt(this.conflict.state, draft.kind),
                draft: this.excerpt(draft.state, draft.kind) });
              return;
            }
          } catch { /* 失联时保留请求，待重新连接后查看 */ }
        }
        this.report({ status: code === "DENIED" ? "denied" : "failed", error: code });
      }
    }).finally(() => { this.outstanding--; this.status(); });
    this.tail = next;
    return next;
  }

  private excerpt(state: string, kind: Draft["kind"]) {
    if (kind === "title") return state;
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, decodeBytes(state));
      return projectBody(doc).map(b => b.text ?? b.caption ?? b.type).join("\n");
    } finally { doc.destroy(); }
  }
  private async saved(draft: Draft) {
    if (draft.kind === "body") {
      const { state, version } = await this.body(draft.card);
      return { state, version };
    }
    const scene = await this.read();
    const card = scene.cards.find(c => c.id === draft.card);
    if (!card) throw new Error("DELETED");
    return { state: card.title, version: card.versionId };
  }

  body(id: string): Promise<BodyView> {
    return window.forkwise.readResearch({ ...this.scope, type: "body", id });
  }
  read() { return window.forkwise.readResearch({ ...this.scope, type: "project" }); }
  async refresh(request?: Command, settled?: Draft, version?: string) {
    const state = await this.read();
    if (state.project.revision < this.scene.project.revision) throw new Error("STALE_READ");
    this.scene = state;
    // 其他写入可能比原回执先到。只有本次确认的正文仍是当前版才能沿用原编辑器。
    const stale = request?.type === "body.edit" && state.cards.find(c => c.id === request.id)?.body.versionId !== version;
    await this.publish(state, stale ? undefined : request, settled);
  }

  command(op: Operation) {
    this.boundary();
    const request: Command = { ...this.scope, commandId: crypto.randomUUID(), ...op };
    return this.enqueue(() => this.send({ request }));
  }

  private async submitDraft(draft: Draft, reload = false) {
    const id = draft.card;
    try {
      const card = this.scene.cards.find(c => c.id === id);
      if (!card) throw new Error("DELETED");
      const expected = this.accepted.get(draft.expected) ?? draft.expected;
      const group = draft.group;
      const followers = followerVersions(this.scene.drawings, card.item.id);
      const common = { id, expected, group, ...this.scope, commandId: crypto.randomUUID() };
      let request: Command;
      if (draft.kind === "title") {
        if (card.versionId !== expected) throw new Error("CONFLICT");
        if (card.title === draft.state) return this.clearDraft(draft);
        request = { ...common, type: "card.title", title: draft.state,
          ...(draft.height ? { layout: { height: draft.height, pose: card.item.versionId, followers } } : {}) };
      } else {
        const original = await this.body(id);
        if (original.version !== expected) throw new Error("CONFLICT");
        const doc = new Y.Doc();
        try {
          Y.applyUpdate(doc, decodeBytes(draft.state));
          const blocks = projectBody(doc);
          if (JSON.stringify(blocks) === JSON.stringify(original.blocks)) return this.clearDraft(draft);
          const vector = Y.encodeStateVectorFromUpdate(decodeBytes(original.state));
          const update = encodeBytes(Y.encodeStateAsUpdate(doc, vector));
          const uploads = draft.uploads.filter(a => blocks.some(b => b.id === a.block && b.assetId === a.id) &&
            !original.blocks.some(b => b.assetId === a.id));
          request = { ...common, type: "body.edit", previous: original.digest, update, blocks, followers, uploads };
        } finally { doc.destroy(); }
      }
      await this.send({ request, draft }, false, reload);
    } catch (error) {
      this.stopped ??= { error: errorCode(error), draft };
      throw error;
    }
  }

  private async clearDraft(draft: Draft) {
    const key = cardKey(draft.card, draft.kind);
    if (this.drafts.get(key)?.generation === draft.generation) this.drafts.delete(key);
    await this.journal.remove(draftSlot(draft), draft);
  }

  private async send(pending: Pending, retry = false, reload = retry) {
    const { request, draft } = pending;
    try {
      await this.journal.put(pendingSlot(request), pending);
      const prior = retry
        ? await window.forkwise.readResearch({ ...this.scope, type: "receipt", request }) : null;
      const receipt = prior ?? await window.forkwise.applyCommand(request);
      if (receipt.commandId !== request.commandId || receipt.projectId !== request.projectId) throw new Error("RECEIPT_MISMATCH");
      if (draft && receipt.versions) {
        const version = draft.kind === "body" ? receipt.versions.body : receipt.versions.thought;
        this.accepted.set(draft.expected, version);
        const newer = this.drafts.get(cardKey(draft.card, draft.kind));
        if (newer && newer.generation > draft.generation) {
          newer.expected = version;
          this.protect(newer);
        }
      }
      // 原地输入确认可保留编辑器与光标。恢复、重试与冲突替换来自独立文档，
      // 必须从已提交状态重新挂载，不能无条件给旧编辑器贴上新版本号。
      await this.refresh(reload ? undefined : request, draft, receipt.versions?.body);
      if (draft) await this.clearDraft(draft);
      await this.journal.remove(pendingSlot(request));
    } catch (error) {
      this.stopped = { command: pending, error: errorCode(error) };
      throw error;
    }
  }

  async drain() {
    this.boundary();
    await this.tail;
    await Promise.all(this.protected);
    return !this.paused && !this.composing && !this.editing && !this.drafts.size;
  }

  async retry() {
    const failure = this.stopped;
    const restore = this.unrecovered;
    this.stopped = undefined;
    this.unrecovered = undefined;
    return this.enqueue(async () => {
      const pending = restore?.pending ?? (failure?.command ? [failure.command] : []);
      for (const original of pending) await this.send(original, true);
      for (const draft of [...this.drafts.values()]) await this.submitDraft(draft, true);
      await this.refresh();
    });
  }

  private async keepCopy(draft: Draft, saved: string, pending?: Pending) {
    const copy = { draft, saved, time: Date.now(), request: pending?.request };
    await this.journal.put("copy:" + crypto.randomUUID(), copy);
    this.copies.unshift(copy);
    if (pending) await this.journal.remove(pendingSlot(pending.request));
  }

  // 从当前已提交版重新生成候选。失败手势的 Yjs 时钟和已移除的原件不沿用。
  private replaceBody(saved: string, state: string, removed: Upload[] = []) {
    const target = new Y.Doc(), local = new Y.Doc();
    try {
      Y.applyUpdate(target, decodeBytes(saved));
      Y.applyUpdate(local, decodeBytes(state));
      const blocks = target.getMap("blocks");
      const source = tree(local).blocks;
      for (const upload of removed) {
        if (source.get(upload.block)?.get("prop:sourceId") !== upload.id) continue;
        for (const parent of source.values()) {
          const list = children(parent);
          const index = list.toArray().indexOf(upload.block);
          if (index >= 0) list.delete(index);
        }
        source.delete(upload.block);
      }
      blocks.clear();
      for (const [id, block] of source) blocks.set(id, block.clone());
      return encodeBytes(Y.encodeStateAsUpdate(target));
    } finally { local.destroy(); target.destroy(); }
  }

  get rejectedImages() {
    const request = this.stopped?.command?.request;
    if (request?.type === "body.edit" && this.stopped?.error === "MEDIA_INVALID") return request.uploads;
    return [];
  }

  async removeRejectedImages() {
    const pending = this.stopped?.command;
    const removed = this.rejectedImages;
    if (!pending?.draft || !removed.length) return;
    const { request, draft } = pending;
    this.boundary();
    const prior = await window.forkwise.readResearch({ ...this.scope, type: "receipt", request });
    if (prior) { await this.retry(); return; }
    const current = await this.body(draft.card);
    const key = cardKey(draft.card, "body");
    const local = this.drafts.get(key) ?? draft;
    const replacement: Draft = { ...local, generation: ++this.generation, group: crypto.randomUUID(),
      uploads: local.uploads.filter(u => !removed.some(r => r.ticket === u.ticket)),
      state: this.replaceBody(current.state, local.state, removed) };
    await this.journal.put(draftSlot(replacement), replacement);
    this.drafts.set(key, replacement);
    await this.keepCopy(local, current.state, pending);
    this.stopped = { draft: replacement, error: "RECOVERY" };
    await this.retry();
    return { card: draft.card, removed };
  }

  async compareCopy(index: number, mine: boolean) {
    const copy = this.copies[index];
    if (!copy || !await this.drain()) return;
    const draft: Draft = { ...copy.draft, state: mine ? copy.draft.state : copy.saved,
      generation: ++this.generation, group: crypto.randomUUID(), uploads: [] };
    const current = await this.saved(draft);
    if (mine) for (const upload of copy.draft.uploads) {
      try { await window.forkwise.readResearch({ ...this.scope, type: "asset", id: upload.id }); }
      catch (error) {
        if (errorCode(error) !== "MEDIA_MISSING") throw error;
        draft.uploads.push(upload);
      }
    }
    // 查看旧版不会写入。选择保留草稿时 resolve 还会核对用户刚看到的对应版本。
    this.conflict = current;
    this.stopped = { draft, error: "CONFLICT" };
    this.report({ status: "conflict", error: "CONFLICT", original: this.excerpt(current.state, draft.kind),
      draft: this.excerpt(draft.state, draft.kind) });
  }

  async resolve(keepMine: boolean) {
    const pending = this.stopped?.command;
    const original = this.stopped?.draft ?? pending?.draft;
    const seen = this.conflict;
    if (!original || !seen || this.stopped?.error !== "CONFLICT") return;
    const draft = this.drafts.get(cardKey(original.card, original.kind)) ?? original;
    this.stopped = undefined;
    this.conflict = undefined;
    await this.enqueue(async () => {
      try {
        await this.refresh(undefined, draft);
        const card = this.scene.cards.find(c => c.id === draft.card);
        if (!card) throw new Error("DELETED");
        const version = draft.kind === "title" ? card.versionId : card.body.versionId;
        if (version !== seen.version) throw new Error("CONFLICT");
        await this.keepCopy(draft, seen.state, pending);
      } catch (error) {
        this.stopped = pending ? { command: pending, error: errorCode(error) } : { draft, error: errorCode(error) };
        throw error;
      }
      if (!keepMine) return this.clearDraft(draft);
      const replacement = { ...draft, expected: seen.version, group: crypto.randomUUID() };
      if (draft.kind === "body") replacement.state = this.replaceBody(seen.state, draft.state);
      this.drafts.set(cardKey(draft.card, draft.kind), replacement);
      await this.journal.put(draftSlot(replacement), replacement);
      await this.submitDraft(replacement, true);
    });
  }
}

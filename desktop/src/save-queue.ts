import * as Y from "yjs";
import isEqual from "lodash-es/isEqual";
import { MAX_COMMAND } from "./bridge";
import { bodyDetails, children, decodeBytes, editableTables, editorPage, elements, encodeBytes, nextIndex, projectBody, projectDrawing, textDeleted, tree } from "./blocks";
import { captionEnds, movedLabels, offsetDrawing, rebaseDrawingLabels } from "./connector-labels";
import { connectorVersions, Endpoint, followerVersions, type BodyView, type Command, type Operation, type Research, type Upload } from "./commands";
import { draftSlot, gestureSlot, pendingSlot, Recovery, type Draft, type Gesture, type Pending,
  type CaptionEdit, type CaptionEnds, type CaptionSnapshot, type Revisions, type SavedCopy, type TextSnapshot } from "./recovery";

export type SaveStatus = "saved" | "saving" | "failed" | "conflict" | "recover" | "denied";
export type BoardFrame = { cards: Map<string, string>; drawings: Map<string, Record<string, unknown>> };
export type SaveState = { status: SaveStatus; error: string; original?: string; draft?: string;
  originalReadOnly?: boolean; draftReadOnly?: boolean };
const cardKey = (card: string, kind: string) => kind + ":" + card;
export type { TextSnapshot } from "./recovery";

// 用户设定的宽度和分段属性属于文字意图，自动尺寸、位置和层级不参与比较。
export function sameText(a: Record<string, unknown>, b: Record<string, unknown>) {
  if (!!a.hasMaxWidth !== !!b.hasMaxWidth) return false;
  if (a.hasMaxWidth && JSON.parse(a.xywh as string)[2] !== JSON.parse(b.xywh as string)[2]) return false;
  return ["text", "fontSize", "fontFamily", "fontWeight", "fontStyle", "color", "textAlign"]
    .every(key => isEqual(a[key], b[key]));
}

function textCopy(scene: Research, value: TextSnapshot | CaptionSnapshot, remove?: string, ends?: CaptionEnds) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, decodeBytes(scene.canvas.state));
    const vector = Y.encodeStateVector(doc);
    const id = crypto.randomUUID();
    const fields: Record<string, unknown> = { ...value, id, index: nextIndex(doc) };
    if (ends) {
      fields.source = { position: ends[0] };
      fields.target = { position: ends[1] };
    }
    offsetDrawing(fields, 24, 24);
    const text = value.text && new Y.Text();
    if (text) fields.text = text;
    const model = new Y.Map<unknown>(Object.entries(fields));
    const shapes = elements(tree(doc).surface);
    shapes.set(id, model);
    if (text && value.text) text.applyDelta(value.text.delta);
    if (remove) shapes.delete(remove);
    return { type: "canvas.draw" as const, previous: scene.canvas.digest,
      update: encodeBytes(Y.encodeStateAsUpdate(doc, vector)),
      drawings: [{ id, value: projectDrawing(id, model) }, ...(remove ? [{ id: remove, value: null }] : [])] };
  } finally { doc.destroy(); }
}

export function errorCode(error: unknown) {
  return error instanceof Error ? error.message.split(" ").at(-1)! : "WRITE_FAILED";
}

// 同一 Y.Text 内把甲改成丙再改回甲，文字和容器都相同，但字符已经换过。
// 仅在可见基版相同时试合一次，不能让试合产生的新文字进入编辑器或恢复副本。
function changesLocalText(state: string, local: Y.Doc | string, expected: ReadonlyMap<string, unknown>, origins?: Y.ID[]) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, decodeBytes(state));
    if (origins?.length) {
      const deleted = Y.createDeleteSetFromStructStore(doc.store);
      if (origins.some(origin => Y.isDeleted(deleted, origin))) return true;
    }
    Y.applyUpdate(doc, typeof local === "string" ? decodeBytes(local) : Y.encodeStateAsUpdate(local, Y.encodeStateVector(doc)));
    const drawings = elements(tree(doc).surface);
    for (const [id, delta] of expected) {
      const text = drawings.get(id)?.get("text");
      if (!isEqual(text instanceof Y.Text ? text.toDelta() : [], delta)) return true;
    }
    return false;
  } finally { doc.destroy(); }
}

export class SaveQueue {
  readonly journal: Recovery;
  readonly scope: { projectId: string; activation: string };
  private readonly drafts = new Map<string, Draft>();
  // 标题高度只适用于输入时的卡片和内宽，显示用的测量上下文不写入恢复槽。
  private readonly titleFrames = new WeakMap<Draft, { item: string; width: number }>();
  private readonly gestures = new Map<string, Gesture>();
  private sending: Command | undefined;
  private readonly queued = new Set<Draft>();
  private remaining: Pending[] = [];
  private readonly accepted = new Map<string, string>();
  private readonly recoverySlots = new Set<string>();
  private continuousFrom: number;
  private readonly protected = new Set<Promise<void>>();
  private tail = Promise.resolve();
  private stopped: { command?: Pending; draft?: Draft; gesture?: Gesture; error: string; unsent?: boolean; legacy?: boolean;
    textReviewed?: boolean; captionReview?: { copy?: Extract<SavedCopy, { caption: CaptionSnapshot }>;
      digest: string; gestures: string[] } } | undefined;
  private settlingDeletion = false;
  private timer = 0;
  private batchStart: number | undefined;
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
  private restoringTextCopy = false;
  private conflict: { version: string; state: string; readOnly: boolean; fromCopy?: boolean } | undefined;
  private unrecovered = false;
  private revoked = false;

  constructor(activation: string, public scene: Research,
    readonly publish: (data: Research, command?: Command, settled?: Draft, confirmed?: string) => Promise<void>,
    readonly report: (state: SaveState) => void,
    readonly beforeFailure?: () => Promise<void>,
    readonly selectCopy?: (id: string) => void,
    private readonly measureTitle?: (value: string, width: number) => number) {
    this.continuousFrom = scene.project.revision;
    this.scope = { activation, projectId: scene.project.id };
    this.journal = new Recovery(activation, scene.project.id);
  }

  initialize(entries: Awaited<ReturnType<Recovery["entries"]>>) {
    this.copies = entries.copies.sort((a, b) => b.time - a.time);
    if (entries.drafts.length || entries.pending.length || entries.gestures?.length) {
      for (const { request } of entries.pending) {
        if (request.type === "card.title" || request.type === "body.edit") {
          this.recoverySlots.add(cardKey(request.id, request.type === "card.title" ? "title" : "body"));
        }
      }
      for (const draft of entries.drafts) {
        this.recoverySlots.add(cardKey(draft.card, draft.kind));
        this.drafts.set(cardKey(draft.card, draft.kind), draft);
        this.generation = Math.max(this.generation, draft.generation);
      }
      for (const gesture of (entries.gestures ?? []).sort((a, b) => a.generation - b.generation)) {
        this.gestures.set(gesture.commandId, gesture);
        this.generation = Math.max(this.generation, gesture.generation);
      }
      // IndexedDB 按槽名遍历，随机命令号不是输入顺序。中途失败时还要逐个查完未处理的原请求。
      this.remaining = [...entries.pending].sort((a, b) => (a.draft?.generation ?? Infinity) - (b.draft?.generation ?? Infinity));
      const rejected = this.remaining.findIndex(p => p.deletedText);
      if (rejected >= 0) this.stopped = { command: this.remaining.splice(rejected, 1)[0]!, error: "TEXT_DELETED", textReviewed: true };
      this.unrecovered = true;
      this.report({ status: "recover", error: "RECOVERY" });
    } else this.status();
    return entries.images;
  }

  get copyCount() { return this.copies.length; }
  copy(index: number) {
    const value = this.copies[index];
    if (!value) return;
    if ("caption" in value) {
      const describe = (entry?: CaptionSnapshot) => entry?.text?.delta.map(run => run.insert).join("") ?? "";
      return { card: value.caption.id, kind: "caption" as const, time: value.time, hasSaved: !!value.savedCaption,
        draft: describe(value.caption), original: describe(value.savedCaption), caption: value.caption, savedCaption: value.savedCaption,
        draftReadOnly: false, originalReadOnly: false };
    }
    if ("text" in value) {
      const describe = (entry: TextSnapshot) => entry.text.delta.map(run => run.insert).join("");
      return { card: value.text.id as string, kind: "text" as const, time: value.time, hasSaved: true,
        draft: describe(value.text), original: describe(value.savedText), text: value.text, savedText: value.savedText,
        draftReadOnly: false, originalReadOnly: false };
    }
    return { card: value.draft.card, kind: value.draft.kind, time: value.time,
      hasSaved: value.hasSaved ?? !!value.saved, ...this.comparison(value.saved, value.draft, true) };
  }
  recovering(card: string, kind: Draft["kind"]) {
    return this.recoverySlots.has(cardKey(card, kind));
  }
  protectedBody(card: string) {
    return this.recovering(card, "body") ? undefined : this.drafts.get(cardKey(card, "body"));
  }
  protectedTitle(card: string) {
    return this.protectedTitleDraft(card)?.state;
  }
  protectedTitleDraft(card: string, item?: string) {
    if (this.recovering(card, "title")) return;
    const draft = this.drafts.get(cardKey(card, "title"));
    if (!draft) return;
    const frame = this.titleFrames.get(draft);
    if (frame && item && frame.item !== item) return;
    return { state: draft.state, height: draft.height, width: frame?.width };
  }
  hasQueuedTextEdit(id: string, origin: Y.ID) {
    // 正在确认的命令已从 gestures 移出。只看同一原生文字尚未发送的改写。
    for (const { op, textOrigin, textBase } of this.gestures.values()) {
      if (!textBase || !textOrigin || !Y.compareIDs(textOrigin, origin) || op.type !== "canvas.draw") continue;
      const item = op.drawings.find(row => row.id === id);
      if (item?.value?.type === "text" && !sameText(textBase, item.value)) return true;
    }
    return false;
  }
  conflictsWithQueuedText(previous: Research, next: Research, active: ReadonlySet<string>, board: Y.Doc, editing?: string) {
    // 只比较当前画布已经显示的每个目标的第一笔文字基版。续写的基版包含本地前笔。
    const seen = new Set<string>();
    const origins: Y.ID[] = [];
    for (const { commandId, op, caption, textBase, textOrigin } of this.gestures.values()) {
      if (!active.has(commandId) || op.type !== "canvas.draw") continue;
      const entry = op.drawings.find(row => row.id === (caption?.id ?? textBase?.id));
      if (!entry) continue;
      if (!caption && (!textBase || !textOrigin || entry.value && sameText(textBase, entry.value))) continue;
      const id = entry.id;
      if (seen.has(id)) continue;
      seen.add(id);
      const origin = caption?.origin ?? textOrigin;
      if (origin) origins.push(origin);
      const current = next.drawings.find(row => row.id === id);
      if (!current) {
        // 新建形状和随后的写字可以一起排在本次回执之后。
        if (previous.drawings.some(row => row.id === id)) return true;
        continue;
      }
      if (caption ? !isEqual((current.native as CaptionSnapshot).text?.delta ?? [], caption.base)
        : !sameText(current.native, textBase!)) return true;
    }
    if (editing && next.drawings.some(row => row.id === editing)) seen.add(editing);
    if (!seen.size) return false;
    const drawings = elements(tree(board).surface);
    const expected = new Map<string, unknown>();
    for (const id of seen) {
      const text = drawings.get(id)?.get("text");
      expected.set(id, text instanceof Y.Text ? text.toDelta() : []);
    }
    return changesLocalText(next.canvas.state, board, expected, origins);
  }
  async protectedImage(card: string, ticket: string) {
    await Promise.all(this.protected);
    const draft = await this.journal.get<Draft>("draft:body:" + card);
    return draft?.uploads.some(upload => upload.ticket === ticket);
  }
  revoke() {
    this.revoked = true;
    clearTimeout(this.timer);
  }
  get paused() { return this.revoked || !!this.stopped || !!this.unrecovered; }
  get pendingDrawingIndex() {
    // 重挂的画布尚未显示排队中的笔迹。新对象需要为这些已分配的层级留出位置。
    let highest: string | undefined;
    const include = (op?: Operation) => {
      if (op?.type !== "canvas.draw") return;
      for (const { value } of op.drawings) {
        const index = value?.index;
        if (typeof index === "string" && (!highest || index > highest)) highest = index;
      }
    };
    include(this.sending);
    include(this.stopped?.command?.request);
    for (const pending of this.remaining) include(pending.request);
    for (const gesture of this.gestures.values()) include(gesture.op);
    return highest;
  }
  get hiddenWrite() { return this.stopped?.error === "DENIED_HIDDEN"; }
  get canKeepDraft() {
    const failure = this.stopped;
    return !!(failure?.unsent && (failure.command?.draft || failure.draft) &&
      (failure.error === "INVALID_SIZE" || failure.error === "NATIVE_MISMATCH"));
  }
  get canCancelCommand() {
    const failure = this.stopped;
    if (this.captionCopyRejected) return true;
    if (failure?.gesture?.caption || failure?.command?.caption && failure.command.textConflict) {
      return !!failure.captionReview && !failure.captionReview.copy;
    }
    if (failure?.gesture) return true;
    if (this.settlingDeletion || !failure?.command || failure.command.deletedText || failure.textReviewed !== undefined ||
        failure.command.draft && failure.error === "CONFLICT") return false;
    return (failure.unsent === true && !failure.command.draft ||
      failure.command.request.type === "card.move" && failure.error === "INVALID_SIZE" ||
      ["NATIVE_MISMATCH", "CONFLICT", "FOLLOWERS_CHANGED", "HISTORY_CHANGED", "NO_CHANGE", "DELETED", "IDENTITY_USED",
        "TAG_SCOPE_CHANGED", "TAG_NAME_CONFLICT", "INVALID_TAGS"].includes(failure.error));
  }
  get captionCopyRejected() { return !!(this.stopped?.command?.captionCopy && this.stopped.command.textConflict); }
  get canRetry() { return !this.deletedText && !this.captionConflict && !this.captionCopyRejected && !this.settlingDeletion &&
    (!this.stopped?.unsent || !!(this.stopped.command?.draft || this.stopped.draft || this.stopped.gesture?.caption)); }
  get deletedText() {
    if (!this.stopped?.textReviewed) return;
    const intent = this.textIntent();
    if (!intent) return;
    const saved = this.scene.drawings.find(row => row.id === intent.source);
    if (intent.value || saved) return { ...intent, saved, diverged: !!saved && !!this.stopped.command?.textConflict, savedText: saved?.native as TextSnapshot | undefined,
      linked: !!connectorVersions(this.scene.drawings, intent.source).length };
  }

  get captionConflict() { return this.stopped?.captionReview?.copy; }

  private async reviewCaption(request: Command, edit: CaptionEdit, unsent: boolean) {
    if (request.type !== "canvas.draw") return;
    await this.refresh();
    if (this.revoked) throw new Error("DENIED");
    const saved = this.scene.drawings.find(row => row.id === edit.id);
    let caption = request.drawings.find(row => row.id === edit.id)!.value as CaptionSnapshot;
    let ends = edit.ends;
    const gestures: string[] = unsent ? [request.commandId] : [];
    let previous = request.commandId, written = edit.written;
    // 形状增高可同时改变连线标签框。只取编辑目标本身及同一原生文字的连续续写。
    for (const { commandId, predecessor, op, caption: next } of this.gestures.values()) {
      if (commandId === request.commandId) continue;
      if (op.type !== "canvas.draw" || next?.id !== edit.id || predecessor !== previous ||
          !isEqual(next.base, caption.text?.delta ?? [])) break;
      if (written ? !next.origin || !Y.compareIDs(next.origin, written) : next.origin || caption.text) break;
      caption = op.drawings.find(row => row.id === edit.id)!.value as CaptionSnapshot;
      ends = next.ends;
      previous = commandId;
      written = next.written;
      gestures.push(commandId);
    }
    const savedCaption = saved?.native as CaptionSnapshot | undefined;
    const delta = caption.text?.delta ?? [];
    if (isEqual(delta, edit.base) || savedCaption && isEqual(delta, savedCaption.text?.delta ?? []) &&
        !(edit.origin && textDeleted(this.scene.canvas.state, edit.origin))) {
      this.stopped!.captionReview = { digest: this.scene.canvas.digest, gestures };
      return;
    }
    const savedEnds = saved?.kind === "connector" && (saved.native.source.id || saved.native.target.id)
      ? captionEnds(this.scene, saved) : undefined;
    this.stopped!.captionReview = { digest: this.scene.canvas.digest, gestures,
      copy: { caption, ...(savedCaption && { savedCaption }), ...(ends && { ends }), ...(savedEnds && { savedEnds }),
        request, ...(unsent && { unsent: true }), time: Date.now() } };
  }

  async resolveCaption() {
    const failure = this.stopped, review = failure?.captionReview;
    if (!review || !failure) return;
    await this.enqueue(async () => {
      const { copy, digest, gestures } = review;
      try {
        await this.refresh();
        if (this.revoked) throw new Error("DENIED");
        if (this.scene.canvas.digest !== digest) throw new Error("CONFLICT");
        if (copy) {
          await this.journal.put("copy:" + crypto.randomUUID(), copy, { ...(!copy.unsent && { request: copy.request }), gestures });
          this.copies.unshift(copy);
        } else {
          const slot = failure.gesture ? gestureSlot(failure.gesture.commandId) : pendingSlot(failure.command!.request);
          await this.journal.remove(slot, undefined, gestures);
        }
        for (const id of gestures) this.gestures.delete(id);
      } catch (error) {
        delete failure.captionReview;
        this.stopped = { ...failure, error: errorCode(error) };
        throw error;
      }
      await this.resumeDrafts();
    }, { recovering: true });
  }

  private textIntent() {
    const pending = this.stopped?.command;
    if (!(pending?.deletedText || pending?.textConflict) || pending.request.type !== "canvas.draw") return;
    const item = pending.request.drawings.find(row => row.id === pending.textBase?.id) ?? pending.request.drawings[0]!;
    let update = pending.request.update;
    const source = pending.copyOf?.id ?? item.id;
    let value = pending.copyOf?.clear ? null : pending.copyOf ? { ...item.value, id: source, xywh: pending.copyOf.xywh } : item.value;
    const gestures: string[] = [];
    // 只接管同一目标的连续完整快照。其他手势保留自己的原始依赖。
    for (const { commandId, op, textBase } of this.gestures.values()) {
      if (op.type !== "canvas.draw") break;
      const item = op.drawings.length === 1 ? op.drawings[0] : op.drawings.find(row => row.id === textBase?.id);
      if (!item || item.id !== source || item.value && item.value.type !== "text") break;
      gestures.push(commandId);
      value = item.value;
      update = op.update;
    }
    return { source, value: value as TextSnapshot | null, request: pending.request, gestures, update };
  }

  private async retireText(intent: { request: Command; gestures: string[] }) {
    await this.journal.remove(pendingSlot(intent.request), undefined, intent.gestures);
    for (const id of intent.gestures) this.gestures.delete(id);
  }

  private async reviewText() {
    const failure = this.stopped!;
    // 复核中及读回中断时，只能重试，不能通过普通放弃清槽。
    failure.textReviewed = false;
    await this.refresh();
    const intent = this.textIntent()!;
    if (!intent.value && !this.scene.drawings.some(row => row.id === intent.source)) {
      // 本人已清空且远端已删除，原稿和后续删除在一个事务内结清，不再产生副本。
      await this.retireText(intent);
      this.stopped = undefined;
      return;
    }
    failure.textReviewed = true;
    this.report({ status: "failed", error: failure.error });
  }

  async resolveText(choice: "copy" | "keep" | "clear") {
    const deleted = this.deletedText, failure = this.stopped;
    if (!deleted || !failure) return;
    if (choice === "copy" && !deleted.value) return;
    if (choice === "keep" && (!deleted.saved || deleted.value && !deleted.diverged)) return;
    if (choice === "clear" && (deleted.value || !deleted.saved || deleted.linked)) return;
    await this.enqueue(async () => {
      try {
        // 重新出现的原件可能又被编辑或接上了连线。先核对用户比较过的版本及姿态。
        const seen = deleted.saved;
        failure.textReviewed = false;
        await this.refresh();
        const current = this.scene.drawings.find(row => row.id === deleted.source);
        if (current?.versionId !== seen?.versionId || current?.item?.versionId !== seen?.item?.versionId ||
            choice === "clear" && connectorVersions(this.scene.drawings, deleted.source).length) throw new Error("CONFLICT");
        failure.textReviewed = true;
        if (choice === "keep" && deleted.value) {
          // 放弃本次写入，仍可在恢复副本中取回两侧原稿。保留和清槽必须同成同败。
          const copy = { text: deleted.value, savedText: deleted.savedText!, request: deleted.request, time: Date.now() };
          await this.journal.put("copy:" + crypto.randomUUID(), copy, deleted);
          for (const id of deleted.gestures) this.gestures.delete(id);
          this.copies.unshift(copy);
        } else if (choice === "keep") await this.retireText(deleted);
        else {
          // 确认清空时以当前权威原件制作副本。新建和删除属于同一命令、同一撤销步。
          const value = deleted.value ?? current!.native as TextSnapshot;
          const remove = choice === "clear" ? deleted.source : undefined;
          const request = { ...this.scope, commandId: crypto.randomUUID(), ...textCopy(this.scene, value, remove) };
          const copyOf = { id: deleted.source, xywh: value.xywh, ...(remove && { clear: true as const }) };
          await this.send({ request, copyOf }, false, false, deleted);
        }
      } catch (error) {
        this.stopped ??= failure;
        throw error;
      }
      await this.resumeDrafts();
    }, { recovering: true });
  }
  get canReloadCanvas() {
    if (this.stopped?.gesture) return true;
    const type = this.stopped?.command?.request.type;
    return this.canCancelCommand && (type === "canvas.draw" || type === "card.move");
  }

  async cancelCommand() {
    const failure = this.stopped;
    const original = failure?.command;
    const unsent = this.canKeepDraft && (failure?.draft ?? original?.draft);
    if (!failure || !unsent && !this.canCancelCommand) return;
    if (failure.captionReview) { await this.resolveCaption(); return; }
    let resetBody: string | undefined;
    this.boundary();
    await this.enqueue(async () => {
      try {
        // 已明确拒绝的文字与未发出的草稿无需回查原号。
        const receipt = original && !failure.unsent && !original.textConflict && await window.forkwise.readResearch(this.lookup(original.request));
        if (receipt && original) await this.send(original, true);
        else {
          await this.refresh();
          const draft = unsent || (failure.error === "NATIVE_MISMATCH" && original?.draft);
          if (draft) {
            const local = this.drafts.get(cardKey(draft.card, draft.kind)) ?? draft;
            const saved = this.scene.cards.some(c => c.id === draft.card) ? (await this.saved(draft)).state : undefined;
            await this.keepCopy(local, saved, failure.unsent && !failure.legacy ? undefined : original, true);
            if (local.kind === "body") resetBody = local.card;
          } else if (failure.gesture) {
            await this.journal.remove(gestureSlot(failure.gesture.commandId));
            this.gestures.delete(failure.gesture.commandId);
          } else if (original) await this.journal.remove(pendingSlot(original.request));
        }
      } catch (error) {
        this.stopped = failure.unsent ? failure : { ...failure, error: errorCode(error) };
        throw error;
      }
      await this.resumeDrafts();
    }, { recovering: true });
    return resetBody;
  }
  get busy() { return !!this.outstanding || !!this.editing || this.composing || !!this.drafts.size || !!this.gestures.size; }
  private status() {
    if (!this.paused) this.report({ status: this.busy ? "saving" : "saved", error: "" });
  }

  private protect(input: Draft | Gesture) {
    const gesture = "commandId" in input;
    const saved = this.journal.put(gesture ? gestureSlot(input.commandId) : draftSlot(input), input)
      .catch(() => {
        this.stopped ??= gesture ? { error: "RECOVERY_FAILED" } : { draft: input, error: "RECOVERY_FAILED" };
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

  type(card: string, kind: Draft["kind"], state: string, uploads: Upload[], group?: string, height?: number, width?: number) {
    const index = this.scene.cards.find(c => c.id === card);
    if (!index || this.recovering(card, kind)) return;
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
    if (height) {
      draft.height = height;
      this.titleFrames.set(draft, { item: index.item.id, width: width ?? index.item.pose.width });
    }
    this.activeGroup = { card, kind, group: draft.group };
    this.editing = draft;
    this.drafts.set(key, draft);
    this.lastInput = now;
    this.protect(draft);
    this.status();
    clearTimeout(this.timer);
    this.batchStart ??= now;
    if (!this.composing) this.timer = window.setTimeout(() => this.flush(), Math.max(0, Math.min(400, this.batchStart + 2000 - now)));
  }

  private flush() {
    if (!this.editing || this.composing) return;
    clearTimeout(this.timer);
    const draft = this.editing;
    this.editing = undefined;
    this.batchStart = undefined;
    void this.enqueue(async () => {
      // 同卡的最新稿已因删除而留存副本时，不再处理它之前的排队输入。
      if (this.drafts.has(cardKey(draft.card, draft.kind))) await this.submitDraft(draft);
    }, { batch: draft });
  }
  boundary() {
    if (this.composing) return;
    this.flush();
    this.activeGroup = undefined;
    this.kind = "";
    this.block = "";
  }
  private async reportFailure(state: SaveState) {
    const pending = this.stopped?.command;
    let savedText: Record<string, unknown> | undefined;
    let sameBaseState: string | undefined;
    if (state.error === "CONFLICT" && pending?.textConflict && pending.textOrigin && pending.request.type === "canvas.draw") {
      try {
        const id = pending.textBase?.id ?? pending.request.drawings[0]!.id;
        const latest = await this.read();
        const target = latest.drawings.find(row => row.id === id);
        if ((!target || target.native.type === "text") && textDeleted(latest.canvas.state, pending.textOrigin)) {
          pending.deletedText = true;
          delete pending.textConflict;
          await this.journal.put(pendingSlot(pending.request), pending);
        } else if (target?.native.type === "text" && pending.textBase !== null) {
          // 旧确拒记录没有基版，只比较能证明的两侧，不能直接放弃仍有差异的本地稿。
          savedText = target.native;
          if (pending.textBase && sameText(pending.textBase, target.native)) sameBaseState = latest.canvas.state;
        }
      } catch (error) {
        const code = errorCode(error);
        this.stopped!.error = code;
        state = { status: code === "DENIED" || code === "ACTIVATION_CHANGED" ? "denied" : "failed", error: code };
      }
    }
    // 在原命令退出前收起最后的画布手势，不能等同一条 tail 上的下一笔提交。失权立即撤下内容。
    if (state.status !== "denied" && this.beforeFailure) {
      await this.beforeFailure();
      await Promise.all(this.protected);
    }
    // 收口后用最新连续输入比较，避免把同值、仅位置变化或初建当成双方改写。
    const gesture = this.stopped?.gesture;
    if (state.status !== "denied") {
      try {
        if (gesture?.caption) {
          const request = { ...this.scope, commandId: gesture.commandId, ...gesture.op };
          await this.reviewCaption(request, gesture.caption, true);
        } else if (state.error === "CONFLICT" && pending?.textConflict && pending.caption) {
          await this.reviewCaption(pending.request, pending.caption, false);
        }
      } catch (error) {
        const code = errorCode(error);
        this.stopped!.error = code;
        state = { status: code === "DENIED" || code === "ACTIVATION_CHANGED" ? "denied" : "failed", error: code };
      }
    }
    const intent = savedText && this.textIntent();
    try {
      let diverged = false;
      if (savedText && intent) {
        if (!intent.value) diverged = !sameBaseState;
        else if ((!pending?.textBase || !sameText(intent.value, pending.textBase)) && !sameText(intent.value, savedText)) {
          diverged = !sameBaseState || changesLocalText(sameBaseState, intent.update, new Map([[intent.source, intent.value.text.delta]]));
        }
      }
      if (diverged || this.stopped?.command?.deletedText && (state.error === "TEXT_DELETED" || state.error === "CONFLICT")) {
        await this.reviewText();
        return;
      }
    } catch (error) {
      const code = errorCode(error);
      this.stopped!.error = code;
      state = { status: code === "DENIED" || code === "ACTIVATION_CHANGED" ? "denied" : "failed", error: code };
    }
    this.report(state);
  }

  private enqueue(operation: () => Promise<void>,
    { batch, gesture, recovering }: { batch?: Draft; gesture?: boolean; recovering?: boolean } = {}) {
    // 自动核实删卡时，输入批次和手势仍须按结束顺序排队。其他命令和稳定失败仍暂停。
    if (this.paused && !recovering && !((batch || gesture) && this.settlingDeletion)) return Promise.resolve();
    const failure = this.stopped;
    if (batch) this.queued.add(batch);
    this.outstanding++;
    this.status();
    const next = this.tail.then(async () => {
      if (recovering) {
        // 等旧尾在暂停状态下退出，避免重试前已有的批次越过原号回查。
        if (!this.paused || this.stopped !== failure) return;
        this.stopped = undefined;
        this.unrecovered = false;
        this.status();
      }
      while (!this.paused) {
        try { await operation(); return; }
        catch (error) {
          let code = errorCode(error);
          this.stopped ??= { error: code };
          const source = this.stopped.draft ?? this.stopped.command?.draft;
          if (source && (code === "CONFLICT" || code === "DELETED")) {
            const draft = this.drafts.get(cardKey(source.card, source.kind)) ?? source;
            try {
              if (code === "DELETED") {
                this.settlingDeletion = true;
                await this.refresh();
                // 撤销建卡、删除超出 40 步都没有可撤销的删除项，以当前研究的卡片为准。
                if (!this.scene.cards.some(c => c.id === draft.card)) {
                  const local = this.drafts.get(cardKey(draft.card, draft.kind)) ?? draft;
                  await this.keepCopy(local, undefined, this.stopped.command, true);
                  this.stopped = undefined;
                  // 普通在途删除只结清本卡。其他输入已在 tail 中，不能越过早一代先发最新稿。
                  if (!recovering) return;
                  operation = () => this.resumeDrafts();
                  continue;
                }
              } else {
                const current = await this.saved(draft);
                const comparison = this.comparison(current.state, draft);
                this.conflict = { ...current, readOnly: comparison.originalReadOnly || comparison.draftReadOnly };
                await this.reportFailure({ status: "conflict", error: code, ...comparison });
                return;
              }
            } catch (failure) {
              // 复核失联时保留原错误和请求。明确失权则立即撤下当前研究，不等手势结束。
              if (["DENIED", "ACTIVATION_CHANGED"].includes(errorCode(failure))) code = errorCode(failure);
            } finally { this.settlingDeletion = false; }
          }
          await this.reportFailure({ status: code === "DENIED" || code === "ACTIVATION_CHANGED" ? "denied" : "failed", error: code });
          if (recovering && !this.paused) {
            operation = () => this.resumeDrafts();
            continue;
          }
          return;
        }
      }
    }).finally(() => {
      if (batch) this.queued.delete(batch);
      this.outstanding--;
      this.status();
    });
    this.tail = next;
    return next;
  }

  private comparison(saved: string, draft: Draft, copy = false) {
    if (draft.kind === "title") return { original: saved, draft: draft.state, draftReadOnly: false, originalReadOnly: false };
    const describe = (state: string) => {
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, decodeBytes(state));
        const blocks = projectBody(doc);
        const readOnly = !editableTables(doc);
        return { text: readOnly ? JSON.stringify(blocks, null, 2) : bodyDetails(doc, blocks), blocks, readOnly };
      } catch (error) {
        if (!copy) throw error;
        return undefined;
      } finally { doc.destroy(); }
    };
    const local = describe(draft.state);
    const original = saved ? describe(saved) : undefined;
    if (local && original && local.text === original.text) {
      // 自定义属性也可能是唯一差异。只在可读说明相同时补上原始属性，避免用相同内容询问取舍。
      const mine = JSON.stringify(local.blocks, null, 2);
      const theirs = JSON.stringify(original.blocks, null, 2);
      if (mine !== theirs) {
        local.text += "\n" + mine;
        original.text += "\n" + theirs;
      }
    }
    return { draftReadOnly: !!local?.readOnly, originalReadOnly: !!original?.readOnly,
      ...(local && { draft: local.text }), ...(original ? { original: original.text } : !saved ? { original: "" } : {}) };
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
  async bodyReadOnly(id: string) {
    const body = await this.body(id);
    return editorPage(decodeBytes(body.state), body.blocks).readOnly;
  }
  read() { return window.forkwise.readResearch({ ...this.scope, type: "project" }); }
  async refresh(request?: Command, settled?: Draft, version?: string, revision?: number, revisions?: Revisions) {
    const state = await this.read();
    if (state.project.revision < this.scene.project.revision) throw new Error("STALE_READ");
    // 只跨本队列连续确认的修订重建手势。外部修订或独立重载会切断这条连续性。
    // 重开后 scene 可能已包含待查命令，仍按原发送位置和真实回执验证，不能拿新 scene 猜前序。
    const previous = revisions?.through ?? this.scene.project.revision;
    this.continuousFrom = revision === previous + 1 && state.project.revision === revision
      ? revisions?.from ?? this.continuousFrom : state.project.revision;
    this.scene = state;
    // 其他写入可能比原回执先到。只有本次确认的正文仍是当前版才能沿用原编辑器。
    const stale = request?.type === "body.edit" && state.cards.find(c => c.id === request.id)?.body.versionId !== version;
    // 独立重挂时不复用旧编辑器的正文版本，但仍须按真实回执结清画布上的对应手势。
    await this.publish(state, stale ? undefined : request, settled, this.sending?.commandId);
  }

  command(op: Operation, base = this.scene, commandId: string = crypto.randomUUID(), prior?: BoardFrame, textOrigin?: Y.ID,
    caption?: CaptionEdit) {
    this.boundary();
    if (op.type !== "canvas.draw" && op.type !== "card.move") {
      return this.enqueue(() => this.send({ request: { ...this.scope, commandId, ...op } }));
    }
    const gesture: Gesture = {
      op, commandId, generation: ++this.generation,
      predecessor: [...this.gestures.keys()].at(-1) ?? this.sending?.commandId ??
        this.stopped?.command?.request.commandId ?? this.remaining.at(-1)?.request.commandId,
      base: { revision: base.project.revision, digest: base.canvas.digest,
        pose: op.type === "card.move" ? base.cards.find(c => c.id === op.id)?.item.versionId : undefined },
    };
    if (caption && op.type === "canvas.draw" && op.drawings.some(d => d.id === caption.id && d.value)) gesture.caption = caption;
    if (textOrigin && op.type === "canvas.draw") {
      const owner = op.drawings.length === 1 ? op.drawings[0] : op.drawings.find(row => row.value?.type === "text");
      const before = (id: string) => prior ? prior.drawings.get(id) : base.drawings.find(row => row.id === id)?.native;
      // 文字框增高会连带移动标签。只接管绑定在它上面且仅标签框变化的连线。
      if (owner && op.drawings.every(({ id, value }) => {
        if (id === owner.id) return true;
        const old = before(id);
        return value?.type === "connector" && old?.type === "connector" &&
          [old.source, old.target].some(endpoint => (endpoint as { id?: string }).id === owner.id) &&
          isEqual(old, { ...value, labelXYWH: old.labelXYWH });
      })) {
        const original = before(owner.id);
        gesture.textOrigin = textOrigin;
        gesture.textBase = original?.type === "text" ? original as TextSnapshot : null;
      }
    }
    // 按下时的卡片尺寸与另一端位置可能在回执到达后改变。只保存几何，绑定、文字及偏移要等前笔确认。
    if (this.outstanding || this.paused || op.type === "card.move" && op.followers.length) {
      const item = op.type === "card.move" ? base.cards.find(c => c.id === op.id)?.item : undefined;
      const changed = new Set(op.type === "canvas.draw" ? op.drawings.filter(d => d.value?.labelXYWH).map(d => d.id) : []);
      const endpoints = new Set<string>();
      if (op.type === "canvas.draw") for (const { id, value } of op.drawings) {
        if (!value || !changed.has(id)) continue;
        // 新端点只用来选取要保留的对象。姿势仍来自前一帧，不能采用这笔增量里的坐标。
        for (const raw of [value.source, value.target]) {
          const endpoint = Endpoint.safeParse(raw);
          if (endpoint.success && endpoint.data.id) endpoints.add(endpoint.data.id);
        }
      }
      // 改绑也可能在途。用画面上已结束的前笔找端点，当前手势的增量不参与取样。
      const links = prior ? [...prior.drawings].flatMap(([id, value]) => value.type === "connector"
        ? [{ id, source: Endpoint.parse(value.source), target: Endpoint.parse(value.target) }] : [])
        : base.drawings.flatMap(row => row.kind === "connector"
          ? [{ id: row.id, source: row.native.source, target: row.native.target }] : []);
      for (const { id, source, target } of links) {
        if (!changed.has(id) && !(item && (source.id === item.id || target.id === item.id))) continue;
        if (source.id) endpoints.add(source.id);
        if (target.id) endpoints.add(target.id);
      }
      if (endpoints.size) {
        // 前笔手动移过的卡片或批注已经显示在本地画布上，自动随动却要等服务确认。两者以按下前的帧为准。
        const poses: NonNullable<Gesture["base"]["originalPoses"]> = new Map();
        function remember(id: string, pose: Research["cards"][number]["item"]["pose"], xywh: unknown) {
          if (!endpoints.has(id)) return;
          if (typeof xywh !== "string") return poses.set(id, pose);
          const [x, y, width, height] = JSON.parse(xywh);
          poses.set(id, { x, y, width, height });
        }
        for (const c of base.cards) remember(c.item.id, c.item.pose, prior?.cards.get(c.id));
        for (const d of base.drawings) if (d.item) remember(d.id, d.item.pose, prior?.drawings.get(d.id)?.xywh);
        gesture.base.originalPoses = poses;
        if (op.type === "canvas.draw") {
          const labels = new Map<string, number[]>();
          for (const id of changed) {
            const old = prior ? prior.drawings.get(id) : base.drawings.find(d => d.id === id)?.native;
            if (Array.isArray(old?.labelXYWH)) labels.set(id, old.labelXYWH);
          }
          if (labels.size) gesture.base.labels = labels;
        }
      }
    }
    this.gestures.set(commandId, gesture);
    // 队首会直接登记 pending。其余手势必须在等前一笔时就落盘，不能等 tail 放行。
    if (this.outstanding || this.paused) this.protect(gesture);
    return this.enqueue(() => this.submitGesture(gesture), { gesture: true });
  }

  private async submitGesture(gesture: Gesture) {
    const { commandId, base } = gesture;
    if (!this.gestures.has(commandId)) return;
    if (gesture.predecessor && !gesture.confirmed) {
      // 前一笔被放弃或缺失，累积更新不再能拆分。保留这一笔，等用户单独决定。
      this.stopped = { gesture, error: "CONFLICT", unsent: true };
      throw new Error("CONFLICT");
    }
    let { op } = gesture;
    // 重开或重试末尾的独立刷新可能重新读取同一版。仅在已核实的末版仍相等时沿用这段确认。
    if (gesture.confirmed?.through === this.scene.project.revision) this.continuousFrom = gesture.confirmed.from;
    const continuous = base.revision >= this.continuousFrom;
    if (continuous && op.type === "canvas.draw" && op.previous === base.digest && op.previous !== this.scene.canvas.digest) {
      // 只剔除前序本地命令已确认的 Yjs 时钟。外部修订仍沿用原摘要，由服务检查冲突。
      const vector = Y.encodeStateVectorFromUpdate(decodeBytes(this.scene.canvas.state));
      op = { ...op, previous: this.scene.canvas.digest, update: encodeBytes(Y.diffUpdate(decodeBytes(op.update), vector)) };
      if (base.originalPoses) op = rebaseDrawingLabels(this.scene, op, base.originalPoses, vector, base.labels);
    }
    if (continuous && op.type === "card.move" && op.native && op.native.previous === base.digest) {
      const id = op.id;
      const card = this.scene.cards.find(c => c.id === id);
      if (card && base.pose === op.expected &&
          (card.item.versionId !== op.expected || op.native.previous !== this.scene.canvas.digest || base.originalPoses || base.labels?.size)) {
        // 把原拖动和已确认的高度合到同一原生更新中，保留编辑器已经使用的 Yjs 时钟。
        const doc = new Y.Doc();
        try {
          Y.applyUpdate(doc, decodeBytes(this.scene.canvas.state));
          const vector = Y.encodeStateVector(doc);
          let labels = base.labels;
          const original = base.originalPoses?.get(card.item.id);
          if (original) {
            const poses = new Map(base.originalPoses);
            poses.set(card.item.id, { x: op.x, y: op.y, width: op.size?.width ?? original.width, height: op.size?.height ?? original.height });
            // 只从已确认的连线和拖动时的几何重算。此时尚未应用待验的增量。
            labels = movedLabels(doc, this.scene.cards, new Map(this.scene.drawings.map(d => [d.id, d])), new Set([card.item.id]), poses);
          }
          Y.applyUpdate(doc, decodeBytes(op.native.update));
          const pose = op.size ?? card.item.pose;
          const { blocks, surface } = tree(doc);
          blocks.get(card.item.id)!.set("prop:xywh", JSON.stringify([op.x, op.y, pose.width, pose.height]));
          // 仅还原经独立计算确认的中间框。其余差异原样交给服务按整图校验，最终框与随动一起写入。
          for (const [id, expected] of labels ?? []) {
            const line = elements(surface).get(id);
            const actual = line?.get("labelXYWH");
            const confirmed = this.scene.drawings.find(d => d.id === id)?.native.labelXYWH;
            if (line && confirmed && Array.isArray(actual) && actual.length === expected.length &&
                expected.every((n, i) => Object.is(n, actual[i]))) line.set("labelXYWH", confirmed);
          }
          op = { ...op, expected: card.item.versionId, followers: followerVersions(this.scene.drawings, card.item.id),
            native: { previous: this.scene.canvas.digest, update: encodeBytes(Y.encodeStateAsUpdate(doc, vector)) } };
        } finally { doc.destroy(); }
      }
    }
    const request: Command = { ...this.scope, commandId, ...op };
    await this.send({ request, ...(continuous && { revisions: this.revisions() }),
      ...(gesture.caption && { caption: gesture.caption }),
      ...(gesture.textOrigin && { textOrigin: gesture.textOrigin }), ...(gesture.textBase !== undefined && { textBase: gesture.textBase }) });
  }

  private revisions(): Revisions {
    return { from: this.continuousFrom, through: this.scene.project.revision };
  }

  private async resumeDrafts(selectRecoveredCopy = false) {
    while (this.remaining.length) {
      const pending = this.remaining.shift()!;
      await this.send(pending, true);
      // 仅用户点击恢复时接续选区。自动回放和取消时的回查都不主动选择。
      if (selectRecoveredCopy) this.selectSavedCopy(pending);
    }
    const inputs = [...this.drafts.values(), ...this.gestures.values()].sort((a, b) => a.generation - b.generation);
    for (const input of inputs) {
      if ("commandId" in input) await this.submitGesture(input);
      else if (this.drafts.get(cardKey(input.card, input.kind)) === input && input !== this.editing && !this.queued.has(input)) {
        await this.submitDraft(input, true);
      }
    }
  }

  private async submitDraft(draft: Draft, reload = false) {
    const id = draft.card;
    try {
      const card = this.scene.cards.find(c => c.id === id);
      if (!card) throw new Error("DELETED");
      let expected = draft.expected;
      while (this.accepted.has(expected)) expected = this.accepted.get(expected)!;
      const group = draft.group;
      const followers = followerVersions(this.scene.drawings, card.item.id);
      const common = { id, expected, group, ...this.scope, commandId: crypto.randomUUID() };
      let request: Command;
      if (draft.kind === "title") {
        if (card.versionId !== expected) throw new Error("CONFLICT");
        if (card.title === draft.state) return this.clearDraft(draft);
        // 只在首次组装请求时按最终确认的宽度复量。已登记的原号重试仍使用原请求。
        const frame = this.titleFrames.get(draft);
        const height = frame?.item === card.item.id && frame.width === card.item.pose.width
          ? draft.height : this.measureTitle?.(draft.state, card.item.pose.width);
        request = { ...common, type: "card.title", title: draft.state,
          ...(height ? { layout: { height, pose: card.item.versionId, followers } } : {}) };
      } else {
        const original = await this.body(id);
        const doc = new Y.Doc();
        try {
          let blocks;
          try {
            Y.applyUpdate(doc, decodeBytes(draft.state));
            blocks = projectBody(doc);
            if (!editableTables(doc)) throw new Error("NATIVE_MISMATCH");
          }
          catch { throw new Error("NATIVE_MISMATCH"); }
          if (original.version !== expected) throw new Error("CONFLICT");
          const projected = JSON.stringify(blocks);
          if (projected === JSON.stringify(original.blocks)) return this.clearDraft(draft);
          const bytes = decodeBytes(original.state);
          // 旧表格的显示适配只用于比较。首笔真正的编辑仍基于持久原稿的时钟生成增量。
          const base = editorPage(bytes, original.blocks);
          if (base.readOnly) throw new Error("NATIVE_MISMATCH");
          if (base.bytes !== bytes && projected === JSON.stringify(base.blocks)) return this.clearDraft(draft);
          const vector = Y.encodeStateVectorFromUpdate(bytes);
          const update = encodeBytes(Y.encodeStateAsUpdate(doc, vector));
          const uploads = draft.uploads.filter(a => blocks.some(b => b.id === a.block && b.assetId === a.id) &&
            !original.blocks.some(b => b.assetId === a.id));
          request = { ...common, type: "body.edit", previous: original.digest, update, blocks, followers, uploads };
        } finally { doc.destroy(); }
      }
      await this.send({ request, draft, revisions: this.revisions() }, false, reload);
    } catch (error) {
      this.stopped ??= { error: errorCode(error), draft, unsent: true };
      throw error;
    }
  }

  private async clearDraft(draft: Draft) {
    await this.journal.remove(draftSlot(draft), draft);
    this.forgetDraft(draft);
  }

  private forgetDraft(draft: Draft) {
    const key = cardKey(draft.card, draft.kind);
    const current = this.drafts.get(key);
    if (current?.generation === draft.generation && current.group === draft.group) this.drafts.delete(key);
    if (!this.drafts.has(key)) this.recoverySlots.delete(key);
  }

  private lookup(request: Command) {
    const query = { ...this.scope, type: "receipt" as const, request };
    return new Blob([JSON.stringify(query)]).size > MAX_COMMAND ? { ...query, legacyReceipt: true } : query;
  }

  private async send(pending: Pending, retry = false, reload = retry,
    replace?: { request: Command; gestures: string[] }) {
    const { request, draft } = pending;
    const gesture = this.gestures.get(request.commandId);
    const lookup = this.lookup(request);
    // 新请求须能在普通信封内回查。旧 pending 只有原命令本身也超限，才可确定从未发出。
    if ("legacyReceipt" in lookup && (!retry || new Blob([JSON.stringify(request)]).size > MAX_COMMAND)) {
      if (replace) throw new Error("INVALID_SIZE");
      this.stopped = gesture ? { gesture, error: "INVALID_SIZE", unsent: true }
        : { command: pending, error: "INVALID_SIZE", unsent: true, legacy: retry };
      throw new Error("INVALID_SIZE");
    }
    this.sending = request;
    let registered = false;
    try {
      // 原号已明确被拒绝。重试和重开只重新分类，不按未知回执查询或重发。
      if (pending.textConflict) {
        // 上次登记拒绝标记时本机存储也可能失败。先把确拒写稳，再允许对照和处置。
        if (pending.caption) await this.journal.put(pendingSlot(request), pending);
        throw new Error("CONFLICT");
      }
      await this.journal.put(pendingSlot(request), pending, replace ?? (gesture ? { gesture: gesture.commandId } : undefined));
      registered = true;
      for (const id of replace?.gestures ?? []) this.gestures.delete(id);
      this.gestures.delete(request.commandId);
      const prior = retry ? await window.forkwise.readResearch(lookup) : null;
      // 登记原号或回查期间也可能撤权。已在途的请求仍按原回执结清。
      if (!prior && this.revoked) throw new Error("DENIED");
      const receipt = prior ?? await window.forkwise.applyCommand(request).catch(async error => {
        const code = errorCode(error);
        if (request.type === "canvas.draw") {
          if (code === "TEXT_DELETED" || pending.copyOf && code === "CONFLICT") pending.deletedText = true;
          else if (code === "CONFLICT" && (pending.textOrigin || pending.caption || pending.captionCopy)) pending.textConflict = true;
          else throw error;
          await this.journal.put(pendingSlot(request), pending);
        }
        throw error;
      });
      if (receipt.commandId !== request.commandId || receipt.projectId !== request.projectId) throw new Error("RECEIPT_MISMATCH");
      if (draft && receipt.versions && (request.type === "body.edit" || request.type === "card.title")) {
        const version = draft.kind === "body" ? receipt.versions.body : receipt.versions.thought;
        this.accepted.set(request.expected, version);
        const newer = this.drafts.get(cardKey(draft.card, draft.kind));
        if (newer && newer.generation > draft.generation) {
          newer.expected = version;
          this.protect(newer);
        }
      }
      // 原地输入确认可保留编辑器与光标。恢复、重试与冲突替换来自独立文档，
      // 必须从已提交状态重新挂载，不能无条件给旧编辑器贴上新版本号。
      // 撤销和重做即使经原号重试，也要让编辑器在首次回灌时清理已失效的选区。
      const history = request.type === "history.undo" || request.type === "history.redo";
      await this.refresh(reload && !history ? undefined : request, draft, receipt.versions?.body, receipt.revision, pending.revisions);
      if (draft) await this.clearDraft(draft);
      this.sending = undefined;
      const next = this.gestures.values().next().value;
      if (next && (!next.predecessor || next.confirmed || next.predecessor === request.commandId)) {
        // 前序原号与后继的确认区间在同一个事务里交接。此处重启也不会留下没有依据的手势。
        const confirmed = this.revisions();
        await this.journal.put(gestureSlot(next.commandId), { ...next, confirmed }, { request });
        next.confirmed = confirmed;
      } else await this.journal.remove(pendingSlot(request));
      if (!retry) this.selectSavedCopy(pending);
      if (!draft && (request.type === "body.edit" || request.type === "card.title")) {
        const key = cardKey(request.id, request.type === "body.edit" ? "body" : "title");
        if (!this.drafts.has(key)) this.recoverySlots.delete(key);
      }
    } catch (error) {
      this.sending = undefined;
      if (replace && !registered) throw error;
      this.stopped = { command: pending, error: errorCode(error) };
      throw error;
    }
  }

  async drain() {
    this.boundary();
    for (;;) {
      const tail = this.tail;
      await tail;
      await Promise.all(this.protected);
      if (tail === this.tail) break;
    }
    return !this.paused && !this.composing && !this.editing && !this.drafts.size && !this.gestures.size;
  }

  private selectSavedCopy({ request, copyOf, captionCopy }: Pending) {
    // 清空时第二项是删除原件，只选第一项中的新副本。
    if ((copyOf || captionCopy) && request.type === "canvas.draw") this.selectCopy?.(request.drawings[0]!.id);
  }

  async retry({ selectRecoveredCopy = false } = {}) {
    if (!this.paused || !this.canRetry) return;
    this.boundary();
    const failure = this.stopped;
    return this.enqueue(async () => {
      if (failure?.command?.deletedText) {
        this.stopped = failure;
        await this.reviewText();
        if (this.paused) return;
      } else if (failure?.command && (!failure.unsent || failure.legacy)) {
        await this.send(failure.command, true, failure.error !== "DENIED_HIDDEN");
        this.selectSavedCopy(failure.command);
      }
      await this.resumeDrafts(selectRecoveredCopy);
      await this.refresh();
    }, { recovering: true });
  }

  private async keepCopy(draft: Draft, saved: string | undefined, pending?: Pending, clear = false) {
    // 只有登记过 pending 的旧请求才随副本存原号原参。其原稿与最新输入不同时两代都保留。
    const copy: SavedCopy = { draft, saved: saved ?? "", hasSaved: saved !== undefined, time: Date.now() };
    if (pending) {
      copy.request = pending.request;
      if (pending.draft && (pending.draft.generation !== draft.generation || pending.draft.group !== draft.group)) {
        copy.originalDraft = pending.draft;
      }
    }
    await this.journal.put("copy:" + crypto.randomUUID(), copy, {
      ...(pending ? { request: pending.request } : {}), ...(clear ? { draft } : {}),
    });
    this.copies.unshift(copy);
    if (clear) this.forgetDraft(draft);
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
    if (request?.type === "body.edit" && (this.stopped?.error === "MEDIA_INVALID" || this.stopped?.unsent)) return request.uploads;
    return [];
  }

  async removeRejectedImages() {
    const pending = this.stopped?.command;
    const removed = this.rejectedImages;
    if (!pending?.draft || !removed.length) return;
    const { request, draft } = pending;
    this.boundary();
    const prior = !this.stopped?.unsent && await window.forkwise.readResearch(this.lookup(request));
    if (prior) { await this.retry(); return; }
    const current = await this.body(draft.card);
    const key = cardKey(draft.card, "body");
    const local = this.drafts.get(key) ?? draft;
    const replacement: Draft = { ...local, generation: ++this.generation, group: crypto.randomUUID(),
      uploads: local.uploads.filter(u => !removed.some(r => r.ticket === u.ticket)),
      state: this.replaceBody(current.state, local.state, removed) };
    await this.journal.put(draftSlot(replacement), replacement);
    this.drafts.set(key, replacement);
    await this.keepCopy(local, current.state, this.stopped?.unsent && !this.stopped.legacy ? undefined : pending);
    this.stopped = { draft: replacement, error: "RECOVERY" };
    await this.retry();
    return { card: draft.card, removed };
  }

  async compareCopy(index: number, mine: boolean) {
    const copy = this.copies[index];
    if (!copy) return;
    if ("text" in copy || "caption" in copy) {
      // 在第一次等待之前接收本次恢复，连点不能排入第二个新对象。
      if (this.restoringTextCopy) return;
      this.restoringTextCopy = true;
      try {
        if (!await this.drain()) return;
        await this.enqueue(async () => {
          await this.refresh();
          if ("caption" in copy) {
            const value = mine ? copy.caption : copy.savedCaption;
            if (!value) return;
            const op = textCopy(this.scene, value, undefined, mine ? copy.ends : copy.savedEnds);
            await this.send({ request: { ...this.scope, commandId: crypto.randomUUID(), ...op }, captionCopy: true });
            return;
          }
          const value = mine ? copy.text : copy.savedText;
          const request = { ...this.scope, commandId: crypto.randomUUID(), ...textCopy(this.scene, value) };
          await this.send({ request, copyOf: { id: value.id as string, xywh: value.xywh } });
        });
      } finally { this.restoringTextCopy = false; }
      return;
    }
    if (!mine && !(copy.hasSaved ?? !!copy.saved) || !await this.drain()) return;
    const draft: Draft = { ...copy.draft, state: mine ? copy.draft.state : copy.saved, uploads: [] };
    return this.compareRecovery(draft, mine ? copy.draft.uploads : []);
  }

  private async compareRecovery(draft: Draft, uploads: Upload[] = []) {
    const current = await this.saved(draft);
    const comparison = this.comparison(current.state, draft);
    // 副本中的已保存版不代表当前正文。只读的一侧仍可查看，不登记新草稿或暂停保存队列。
    if (comparison.originalReadOnly || comparison.draftReadOnly) return "readOnly";
    draft.generation = ++this.generation;
    draft.group = crypto.randomUUID();
    for (const upload of uploads) {
      try { await window.forkwise.readResearch({ ...this.scope, type: "asset", id: upload.id }); }
      catch (error) {
        if (errorCode(error) !== "MEDIA_MISSING") throw error;
        draft.uploads.push(upload);
      }
    }
    // 查看旧版不会写入。选择保留草稿时 resolve 还会核对用户刚看到的对应版本。
    this.conflict = { ...current, readOnly: false, fromCopy: true };
    this.stopped = { draft, error: "CONFLICT" };
    this.report({ status: "conflict", error: "CONFLICT", ...comparison });
  }

  async resolve(keepMine: boolean) {
    const pending = this.stopped?.command;
    const original = this.stopped?.draft ?? pending?.draft;
    const seen = this.conflict;
    if (!original || !seen || this.stopped?.error !== "CONFLICT" || keepMine && seen.readOnly) return;
    const draft = this.drafts.get(cardKey(original.card, original.kind)) ?? original;
    let blocked = false;
    this.boundary();
    await this.enqueue(async () => {
      this.conflict = undefined;
      try {
        await this.refresh(undefined, draft);
        const card = this.scene.cards.find(c => c.id === draft.card);
        if (!card) throw new Error("DELETED");
        const version = draft.kind === "title" ? card.versionId : card.body.versionId;
        // 旧副本已持久保存。确认前正文换版时重新核对，变只读则无须再留一份或阻塞队列。
        if (version !== seen.version && seen.fromCopy && draft.kind === "body") {
          blocked = await this.compareRecovery(draft) === "readOnly";
          return;
        }
        if (version !== seen.version) throw new Error("CONFLICT");
        await this.keepCopy(draft, seen.state, pending, !keepMine);
      } catch (error) {
        this.stopped = pending ? { command: pending, error: errorCode(error) } : { draft, error: errorCode(error) };
        throw error;
      }
      if (keepMine) {
        const replacement = { ...draft, expected: seen.version, group: crypto.randomUUID() };
        if (draft.kind === "body") replacement.state = this.replaceBody(seen.state, draft.state);
        this.drafts.set(cardKey(draft.card, draft.kind), replacement);
        await this.journal.put(draftSlot(replacement), replacement);
        await this.submitDraft(replacement, true);
      }
      await this.resumeDrafts();
    }, { recovering: true });
    if (blocked) return "readOnly";
  }
}

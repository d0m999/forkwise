import { canvasTools, guardToolPlacement } from "./canvas-tools";
import { ViewExtensionManager } from "@blocksuite/affine/ext-loader";
import { getInternalViewExtensions } from "@blocksuite/affine/extensions/view";
import { EmbedDocViewExtension } from "@blocksuite/affine-block-embed-doc/view";
import { SlashMenuViewExtension } from "@blocksuite/affine-widget-slash-menu/view";
import { LinkedDocViewExtension } from "@blocksuite/affine-widget-linked-doc/view";
import { LinkViewExtension } from "@blocksuite/affine-gfx-link/view";
import { TemplateViewExtension } from "@blocksuite/affine-gfx-template/view";
import { ParagraphViewExtension } from "@blocksuite/affine-block-paragraph/view";
import { BlockViewExtension, EventScopeSourceType, EventSourceState, GfxBlockComponent, UIEventState, UIEventStateContext } from "@blocksuite/std";
import { type DragEndContext, generateKeyBetween, GfxControllerIdentifier, type SurfaceMiddleware,
  SurfaceMiddlewareBuilder } from "@blocksuite/std/gfx";
import { Text, type ExtensionType, type Store } from "@blocksuite/store";
import type { EmbedLinkedDocModel } from "@blocksuite/affine-model";
import { html } from "lit";
import { literal } from "lit/static-html.js";
import { BehaviorSubject } from "rxjs";
import * as Y from "yjs";
import { EdgelessEditor } from "../.upstream/affine/packages/frontend/core/src/blocksuite/editors/edgeless-editor";
import { PageEditor } from "../.upstream/affine/packages/frontend/core/src/blocksuite/editors/page-editor";
import { isSingleMindMapNode } from "@blocksuite/affine-gfx-mindmap";
import { PanTool } from "@blocksuite/affine-gfx-pointer";
import { FeatureFlagService, ThemeExtensionIdentifier } from "@blocksuite/affine-shared/services";
import { effect } from "@preact/signals-core";
import { DefaultTool, OverlayIdentifier } from "@blocksuite/affine-block-surface";
import type { SnapOverlay } from "../.upstream/affine/blocksuite/affine/gfx/pointer/src/snap/snap-overlay";
import { cardExcerpt, decodeBytes, editorPage, encodeBytes, projectBody, projectDrawings, tree } from "./blocks";
import { followerVersions, type BodyView, type CardIndex, type Command, type Operation, type Research, type Upload } from "./commands";
import { errorCode, type SaveQueue } from "./save-queue";
import type { Draft, ImageImport } from "./recovery";
import type { Travel } from "./bridge";
import { editorScheme } from "./preferences";
import { WorkspaceImpl } from "../.upstream/affine/packages/frontend/core/src/modules/workspace/impls/workspace";

customElements.define("page-editor", PageEditor);
customElements.define("edgeless-editor", EdgelessEditor);
const views = new ViewExtensionManager(getInternalViewExtensions().filter(
  view => view !== EmbedDocViewExtension && view !== SlashMenuViewExtension && view !== LinkedDocViewExtension &&
    view !== LinkViewExtension && view !== TemplateViewExtension,
));

const english = () => document.documentElement.lang === "en";
// data-theme 是见岔的配色名。BlockSuite 的工具栏和画布分别读取应用、画布明暗信号。
const editorTheme: ExtensionType = {
  setup: di => di.addImpl(ThemeExtensionIdentifier, {
    getAppTheme: () => editorScheme,
    getEdgelessTheme: () => editorScheme,
  }),
};
views.configure(ParagraphViewExtension, { getPlaceholder: () => english() ? "Start writing…" : "在这里写正文…" });
interface CardView { title: string; excerpt: string }
interface Pan { id: number; x: number; y: number }
const cardViews = new WeakMap<Store, Map<string, CardView>>();

class ReferenceCard extends GfxBlockComponent<EmbedLinkedDocModel> {
  private moved = false;

  constructor() {
    super();
    const move = this.onDragMove;
    this.onDragMove = context => {
      this.moved = true;
      move(context);
    };
  }

  override onDragStart() {
    this.moved = false;
    super.onDragStart();
  }

  override onDragEnd(context?: DragEndContext) {
    // 首次跨过拖动阈值时，上游刚注册移动监听。仅这一帧就松手时仍需提交终点。
    if (!this.moved && context?.elements.length === 1 && (context.dx || context.dy)) {
      const { dx, dy } = context;
      let bound = context.currentBound;
      if (this.gfx.keyboard.shiftKey$.peek()) {
        bound = Math.abs(dx) > Math.abs(dy) ? bound.moveDelta(0, -dy) : bound.moveDelta(-dx, 0);
      }
      const overlay = this.std.getOptional(OverlayIdentifier("snap-manager")) as SnapOverlay | undefined;
      const snap = overlay?.align(bound);
      this.model.xywh = (snap ? bound.moveDelta(snap.dx, snap.dy) : bound).serialize();
    }
    super.onDragEnd();
  }

  override renderGfxBlock() {
    const id = this.model.props.pageId;
    const data = cardViews.get(this.store)?.get(id);
    if (!data) return null;
    return html`<article class="reference-card" data-card=${id.slice(5)} tabindex="-1">
      <strong>${data.title || (english() ? "Untitled card" : "未命名卡片")}</strong>
      <p>${data.excerpt}</p>
    </article>`;
  }
}
customElements.define("fw-reference-card", ReferenceCard);

type Gesture = Extract<Operation, { type: "card.move" | "canvas.draw" }>;
export type OriginalBody = Pick<BodyView, "id" | "blocks">;
type EditHost = {
  original(value?: OriginalBody): void;
  select(id: string | null): void;
  open(id: string): void;
  title(id: string): void;
  create(x: number, y: number): void;
  remove(id: string): void;
  travel(direction: Travel): void;
  command(command: Gesture, base: Research, commandId: string): void;
  fault(error: string): void;
  unavailableTool(): void;
  cancelPlacement(): void;
  restoreCanvas(): void;
  placement(): boolean;
};
const inventory = (scene: Research | undefined, omit = "") => ({
  ready: true, cacheToken: scene?.project.revision ?? 0, clocks: {},
  docs: ["canvas", ...(scene?.cards.map(c => c.body.id) ?? [])].filter(id => id !== omit)
    .map(docId => ({ docId, timestamp: 0, lifecycle: null, lifecycleChangedAt: null })),
});
const remote = Symbol("committed");

function contains(element: Element | null, event: MouseEvent) {
  const rect = element?.getBoundingClientRect();
  return !!rect && rect.left <= event.clientX && event.clientX < rect.right && rect.top <= event.clientY && event.clientY < rect.bottom;
}
function toolHit(event: MouseEvent) {
  return event.composedPath().some(e => e instanceof Element &&
    e.matches("button,input,textarea,[contenteditable=true],.handle,.resize,.rotate,edgeless-auto-complete,edgeless-toolbar-widget,affine-toolbar-widget"));
}
function externalControl(target: EventTarget | null) {
  return target instanceof Element && !target.closest("editor-host") &&
    target.closest("button,input,textarea,select,[contenteditable=true],.affine-page-viewport,.original-body");
}

export class Editors {
  private readonly root = new Y.Doc();
  private readonly docs = new BehaviorSubject(inventory(undefined));
  private readonly titles = new BehaviorSubject<Record<string, string>>({});
  private readonly workspace: WorkspaceImpl;
  private readonly board: Store;
  private readonly editor = document.createElement("edgeless-editor");
  private readonly views = new Map<string, CardView>();
  private readonly uploads = new Map<string, Upload>();
  private readonly abort = new AbortController();
  private readonly gfx;
  private readonly stores = new Map<string, Store>();
  private readonly versions = new Map<string, string>();
  private readonly recent: string[] = [];
  private scene: Research | undefined;
  private page: Store | undefined;
  private originalId: string | undefined;
  private reading = 0;
  private boardTimer = 0;
  private previewTimer = 0;
  private held = false;
  private blockedPointer: number | undefined;
  private changed = false;
  private readonly pendingGestures = new Map<string, Gesture>();
  private resumeUpdate: (() => void) | undefined;
  private restoring = false;
  private recentHit = "";
  private doubleTarget = "";
  private pressedSelection: string | undefined;
  private hiddenCenter: [number, number] | undefined;
  private pan: Pan | undefined;
  private lastDrag: { x: number; y: number } | undefined;
  private discardClick = false;

  constructor(private canvas: HTMLElement, private paper: HTMLElement, private events: EditHost, private queue?: SaveQueue) {
    this.scene = queue?.scene;
    const unavailable = () => { throw new Error("请使用见岔的研究命令"); };
    this.workspace = new WorkspaceImpl({
      id: this.scene?.project.id ?? "welcome", rootDoc: this.root,
      projectedTitles$: this.titles, inventory$: this.docs,
      blobSource: {
        name: "workspace", readonly: true, list: async () => [],
        set: async () => unavailable(), delete: async () => unavailable(),
        get: async id => {
          const pending = this.uploads.get(id);
          const queue = this.queue;
          if (!queue) return null;
          try {
            const value = pending ?? await window.forkwise.readResearch({ type: "asset", ...queue.scope, id });
            return new Blob([decodeBytes(value.base64)], { type: value.mime });
          } catch (failure) {
            // 上游只显示取图失败。失权须同时通知所属研究，由工作台判断该队列是否仍在使用。
            if (errorCode(failure) === "DENIED") queue.report({ status: "denied", error: "DENIED" });
            throw failure;
          }
        },
      },
    });
    this.workspace.createDoc = this.workspace.removeDoc = unavailable;
    this.workspace.meta.addDocMeta = this.workspace.meta.removeDocMeta = unavailable;
    this.workspace.meta.setDocMeta = () => {};
    this.board = this.workspace.getDoc("canvas")!.getStore({ id: "canvas" });
    // 单击导入会直接调起系统文件选择器，绕过投放检查。只关闭当前画布的导入入口。
    this.board.get(FeatureFlagService).setFlag("enable_mind_map_import", false);
    cardViews.set(this.board, this.views);
    if (this.scene) {
      this.directory(this.scene);
      Y.applyUpdate(this.board.spaceDoc, decodeBytes(this.scene.canvas.state), remote);
      this.board.load();
    } else {
      this.board.load(() => {
        const page = this.board.addBlock("affine:page", { title: new Text() });
        this.board.addBlock("affine:surface", {}, page);
      });
      this.board.readonly = true;
    }
    this.routeHistory(this.board);
    this.editor.doc = this.board;
    class PendingLayer extends SurfaceMiddlewareBuilder {
      static override key = "forkwisePendingLayer";
      middleware: SurfaceMiddleware = ({ payload }) => {
        if (!["shape", "brush", "highlighter"].includes(payload.type)) return;
        const reserved = queue?.pendingDrawingIndex;
        if (!reserved) return;
        // 只接续本画布默认新增的顶层。上游可能已先把默认 index 填进 props。
        const next = this.gfx.layer.generateIndex();
        if (next <= reserved && (payload.props.index === undefined || payload.props.index === next)) {
          payload.props.index = generateKeyBetween(reserved, null);
        }
      };
    }
    this.editor.specs = [...canvasTools(views.get("edgeless")), PendingLayer, editorTheme,
      BlockViewExtension("affine:embed-linked-doc", literal`fw-reference-card`)];
    canvas.replaceChildren(this.editor);
    this.gfx = this.editor.std.get(GfxControllerIdentifier);
    // 工具预览仍需收到悬停事件。只略过会让选区绑定把外部焦点拉回画布的协作光标更新。
    const { selection, tool } = this.gfx;
    const setCursor = selection.setCursor.bind(selection);
    selection.setCursor = cursor => {
      if (this.scene && tool.currentToolName$.value !== "default" && !this.held && !tool.dragging$.value &&
          !selection.editing && !selection.selectedSet.size && externalControl(document.activeElement)) return;
      setCursor(cursor);
    };
    // 上游会合并连续的尺寸变化，用首帧左上角和末帧尺寸重新算中心。
    // 在本次通知结束后按实时中心结清，只有从 0×0 恢复时才沿用隐藏前的中心。
    const viewport = this.gfx.viewport;
    const resize = viewport.resizeStarted.subscribe(({ width, height }) => {
      if (!width || !height || this.canvas.hidden) {
        this.hiddenCenter ??= [viewport.centerX, viewport.centerY];
        return;
      }
      queueMicrotask(() => {
        if (this.abort.signal.aborted || this.canvas.hidden || !viewport.width || !viewport.height) return;
        const [x, y] = this.hiddenCenter ?? [viewport.centerX, viewport.centerY];
        this.hiddenCenter = undefined;
        viewport.setCenter(x, y, true, false);
      });
    });
    this.abort.signal.addEventListener("abort", () => resize.unsubscribe());
    this.gfx.selection.slots.updated.subscribe(() => {
      this.pressedSelection = undefined;
      const selected = this.gfx.selection.selectedIds;
      const current = selected.length === 1 && this.scene?.cards.find(c => c.item.id === selected[0]);
      this.events.select(current ? current.id : null);
    });
    if (this.scene) {
      guardToolPlacement(canvas, this.gfx, this.abort.signal, this.events.unavailableTool);
      // 显式换工具取消待放置的卡片。空格和中键只是临时平移，松开后仍可放置。
      const stop = effect(() => {
        const { toolType, options } = tool.currentToolOption$.value;
        if (!toolType || toolType === DefaultTool || !this.events.placement()) return;
        if (toolType === PanTool && (this.gfx.keyboard.spaceKey$.peek() || options?.panning)) return;
        this.events.cancelPlacement();
      });
      this.abort.signal.addEventListener("abort", stop);
    }
    const options = { capture: true, signal: this.abort.signal };
    canvas.addEventListener("pointerdown", this.pointerDown, options);
    // 外部按钮上的按键会停用上游事件。鼠标还在画布里时，下一次移动或直接移出都没有 pointerenter。
    const resumePreview = (event: PointerEvent) => {
      const host = this.editor.host;
      if (!this.scene || !host || tool.currentToolName$.value === "default" || event.buttons || this.held ||
          tool.dragging$.value || selection.editing || selection.selectedSet.size ||
          !(externalControl(document.activeElement) instanceof HTMLButtonElement) || toolHit(event)) return;
      if (event.type === "pointerout" && event.relatedTarget instanceof Node && host.contains(event.relatedTarget)) return;
      this.editor.std.event.active = true;
    };
    canvas.addEventListener("pointermove", resumePreview, options);
    canvas.addEventListener("pointerout", resumePreview, options);
    canvas.addEventListener("pointermove", this.pointerMove, options);
    // 窗口改宽或关掉面板也会触发 pointerenter，不能让悬停的画布接管外部控件的焦点。
    canvas.addEventListener("pointerenter", event => {
      if (event.target === this.editor.host && this.keepControlOnHover(event)) event.stopPropagation();
    }, options);
    window.addEventListener("pointerup", this.pointerUp, options);
    window.addEventListener("pointercancel", this.pointerUp, options);
    canvas.addEventListener("click", this.click, options);
    canvas.addEventListener("dblclick", this.doubleClick, options);
    canvas.addEventListener("keydown", this.guard, options);
    canvas.addEventListener("cut", this.guard, options);
    // 工具栏先处理自身的 Tab，再阻止 document 上的画布快捷键吞掉浏览器焦点移动。
    canvas.addEventListener("keydown", event => {
      if (event.key !== "Tab" || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey ||
          event.altKey || this.gfx.selection.editing) return;
      if (event.target === this.editor.host) {
        if (isSingleMindMapNode(this.gfx.selection.selectedElements)) return;
      } else if (!(event.target instanceof Element && event.target.matches("edgeless-toolbar-widget,affine-edgeless-zoom-toolbar-widget"))) return;
      event.stopPropagation();
    }, { signal: this.abort.signal });
    // 上游在 document 处理键盘和剪贴板。悬停激活的编辑器不能接管外部控件的输入。
    const keepControlFocus = (event: Event) => {
      if (!externalControl(event.target)) return;
      this.editor.std.event.active = false;
      const page = this.paper.querySelector("page-editor");
      if (page) page.std.event.active = false;
    };
    for (const type of ["focusin", "keydown", "keypress", "keyup", "copy", "cut", "paste"]) {
      document.addEventListener(type, keepControlFocus, options);
    }
    canvas.addEventListener("wheel", event => {
      const { host, std } = this.editor;
      if (std.event.active || event.defaultPrevented || toolHit(event) || !host?.matches(":hover") ||
          !event.composedPath().includes(host) || document.activeElement?.closest("input,textarea,[contenteditable=true],editor-host") ||
          this.paper.querySelector("page-editor")?.std.event.active) return;
      // 列表关掉后鼠标可能已在画布内，没有再次进入。只把本次真实滚轮交给上游。
      std.event.active = true;
      try {
        std.event.run("wheel", UIEventStateContext.from(new UIEventState(event),
          new EventSourceState({ event, sourceType: EventScopeSourceType.Selection })));
      } finally {
        std.event.active = false;
      }
    }, { signal: this.abort.signal });
    this.board.spaceDoc.on("update", this.onBoard);
    paper.addEventListener("beforeinput", event => {
      const id = (event.target as Element).closest("[data-block-id]")?.getAttribute("data-block-id") ?? "";
      // 鼠标、菜单或快捷键建立的选区都会把接下来的替换变成独立动作。
      if (!event.isComposing && document.getSelection()?.isCollapsed === false) this.queue?.boundary();
      this.queue?.inputType(event.inputType, id);
    }, options);
    paper.addEventListener("compositionstart", () => this.queue?.startComposition(), options);
    paper.addEventListener("compositionend", () => queueMicrotask(() => this.queue?.endComposition()), options);
    paper.addEventListener("pointerdown", () => this.queue?.boundary(), options);
    paper.addEventListener("focusout", () => this.queue?.boundary(), options);
    paper.addEventListener("keydown", event => {
      if (/^(Arrow|Home|End|Page|Tab|Enter)/.test(event.key) || (event.metaKey || event.ctrlKey) && /^[biuvx]$/i.test(event.key)) {
        this.queue?.boundary();
      }
    }, options);
    // 先让输入法和编辑器浮层处理 Esc。正文退出编辑时保留当前页面和阅读位置。
    paper.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229 || event.defaultPrevented ||
          !(event.target instanceof Element && event.target.closest("affine-page-root"))) return;
      event.preventDefault();
      event.stopPropagation();
      // 先交还阅读焦点。若仍在编辑器内清除选区，上游会在更新后让阅读容器失焦。
      paper.focus({ preventScroll: true });
      paper.querySelector("page-editor")?.std.selection.clear();
      document.getSelection()?.removeAllRanges();
    }, { signal: this.abort.signal });
  }

  private routeHistory(store: Store) {
    const manager = store.history.undoManager;
    manager.clear();
    manager.trackedOrigins.delete(store.spaceDoc.clientID);
    manager.undo = () => { this.events.travel("undo"); return null; };
    manager.redo = () => { this.events.travel("redo"); return null; };
    store.undo = () => this.events.travel("undo");
    store.redo = () => this.events.travel("redo");
  }

  private directory(scene: Research, settled?: Draft) {
    this.docs.next(inventory(scene));
    this.titles.next(Object.fromEntries(scene.cards.map(c => [c.body.id, c.title])));
    for (const card of scene.cards) {
      const id = card.body.id;
      const old = this.views.get(id);
      const draft = this.queue?.protectedBody(card.id);
      this.views.set(id, { title: card.title, excerpt: old && draft && draft !== settled ? old.excerpt : card.excerpt });
    }
    for (const id of this.views.keys()) if (!this.workspace.getDoc(id)) this.views.delete(id);
  }

  private onBoard = (_: Uint8Array, origin: unknown) => {
    if (origin === remote || !this.scene) return;
    this.changed = true;
    if (!this.held) this.finishGesture();
  };

  private finishGesture() {
    // pointerup 捕获之后，上游才会把末尾的点和尺寸写回。无变化的点击也要唤醒在等的回执。
    if (!this.changed && !this.resumeUpdate) return;
    clearTimeout(this.boardTimer);
    this.boardTimer = window.setTimeout(() => this.flushGesture(), 45);
  }

  private async settleGesture() {
    // 按住时沿用按下前的版本和原生画布，等上游写完终点。下一笔只入队，不等它在本次回执后提交。
    while (this.held && !this.abort.signal.aborted) {
      await new Promise<void>(resume => { this.resumeUpdate = resume; });
    }
    return !this.abort.signal.aborted && this.flushGesture();
  }

  async restoreFailedGesture() {
    if (!this.held && !this.changed && !this.pendingGestures.size) return;
    this.restoring = true;
    if (await this.settleGesture() && !this.abort.signal.aborted) this.events.restoreCanvas();
  }

  flushGesture() {
    if (this.held) return false;
    clearTimeout(this.boardTimer);
    this.resumeUpdate?.();
    this.resumeUpdate = undefined;
    if (!this.changed || !this.scene) return true;
    this.changed = false;
    try {
      const gesture = this.captureBoard(this.scene);
      if (!gesture) return true;
      const commandId = crypto.randomUUID();
      this.pendingGestures.set(commandId, gesture);
      this.events.command(gesture, this.scene, commandId);
      return true;
    } catch {
      this.events.restoreCanvas();
      this.events.fault("NATIVE_MISMATCH");
      return false;
    }
  }

  private captureBoard(scene: Research): Gesture | undefined {
    const doc = this.board.spaceDoc;
    const { blocks } = tree(doc);
    const previous = scene.canvas.digest;
    const update = encodeBytes(Y.encodeStateAsUpdate(doc, Y.encodeStateVectorFromUpdate(decodeBytes(scene.canvas.state))));
    // 已经交给队列的手势还显示在画布上。只声明这次手势在它们之上新增的变化。
    const moves = new Map<string, { x: number; y: number }>();
    for (const pending of this.pendingGestures.values()) if (pending.type === "card.move") moves.set(pending.id, pending);
    const moved = scene.cards.filter(c => {
      const p = c.item.pose;
      const { x, y } = moves.get(c.id) ?? p;
      return blocks.get(c.item.id)?.get("prop:xywh") !== JSON.stringify([x, y, p.width, p.height]);
    });
    if (moved.length === 1) {
      const card = moved[0]!;
      const block = blocks.get(card.item.id);
      if (!block) throw new Error("NATIVE_MISMATCH");
      const [x, y] = JSON.parse(String(block.get("prop:xywh")));
      return { type: "card.move", id: card.id, x, y, expected: card.item.versionId,
        followers: followerVersions(scene.drawings, card.item.id), native: { update, previous } };
    }
    const drawn = projectDrawings(doc);
    const saved = new Map(scene.drawings.map(row => [row.id, row.native]));
    for (const pending of this.pendingGestures.values()) {
      if (pending.type !== "canvas.draw") continue;
      for (const { id, value } of pending.drawings) {
        if (value) saved.set(id, value);
        else saved.delete(id);
      }
    }
    const drawings = [...new Set([...drawn.keys(), ...saved.keys()])].filter(id =>
      JSON.stringify(drawn.get(id)) !== JSON.stringify(saved.get(id))).map(id => ({ id, value: drawn.get(id) ?? null }));
    if (drawings.length && !moved.length) return { type: "canvas.draw", drawings, previous, update };
    if (moved.length || blocks.size !== scene.cards.length + 2) throw new Error("NATIVE_MISMATCH");
  }

  private hit(event: MouseEvent) {
    if (toolHit(event) || this.gfx.tool.currentToolName$.value !== "default") return "";
    if (!event.composedPath().some(e => e instanceof Element && e.matches("fw-reference-card,edgeless-selected-rect"))) return "";
    const [x, y] = this.gfx.viewport.toModelCoordFromClientCoord([event.clientX, event.clientY]);
    const model = this.gfx.getElementByPoint(x, y);
    const view = model && this.gfx.view.get(model);
    if (!(view instanceof ReferenceCard)) return "";
    const slot = contains(view.querySelector("strong"), event) ? "title" :
      contains(view.querySelector("p"), event) ? "body" : "";
    return slot ? slot + ":" + view.model.props.pageId.slice(5) : "";
  }

  private pointerDown = (event: PointerEvent) => {
    // 两次按下可能相隔不足 45 ms。让上一笔只包含自己的终点，不能在下一笔中途截取它。
    if (!this.held) this.flushGesture();
    if (this.restoring) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    this.pressedSelection = undefined;
    const tool = this.gfx.tool.currentToolName$.value;
    const arrow = event.composedPath().some(e => e instanceof Element && e.matches(".edgeless-auto-complete-arrow"));
    const control = toolHit(event);
    // 上游箭头和合成单击也接收右键。中键点在普通画布上时仍交给临时平移。
    if (this.scene && (arrow || (!control && event.button !== 1 && ["connector", "affine:note", "frame", "text"].includes(tool)))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.blockedPointer = event.pointerId;
      if (event.button === 0) this.events.unavailableTool();
      return;
    }
    if (control) return;
    // 上游先分发 pointerDown 再激活宿主。外部按钮持焦时，第一次中键按下就要能开始平移。
    if (this.scene && event.button === 1) this.editor.std.event.active = true;
    if (event.button !== 0) return;
    this.held = true;
    const hit = this.hit(event);
    this.doubleTarget = hit === this.recentHit ? hit : "";
    this.recentHit = hit;
    this.lastDrag = { x: event.clientX, y: event.clientY };
    this.discardClick = false;
    const viewport = this.gfx.viewport;
    const [x, y] = viewport.toModelCoordFromClientCoord([event.clientX, event.clientY]);
    const model = this.gfx.getElementByPoint(x, y);
    const blank = !model;
    if (model && !event.shiftKey && this.gfx.selection.selectedSet.size === 1 && this.gfx.selection.has(model.id)) {
      this.pressedSelection = model.id;
    }
    if (tool === "default" && this.events.placement() && blank) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (blank && event.clientY < 78 && tool === "default") {
      this.pan = { id: event.pointerId, x: event.clientX, y: event.clientY };
      this.canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };
  private panTo(pan: Pan, event: PointerEvent) {
    const dx = event.clientX - pan.x, dy = event.clientY - pan.y;
    if (!dx && !dy) return;
    pan.x = event.clientX;
    pan.y = event.clientY;
    const port = this.gfx.viewport;
    port.setCenter(port.centerX - dx / port.zoom, port.centerY - dy / port.zoom);
  }
  private keepControlOnHover(event: PointerEvent) {
    return (!this.scene || this.gfx.tool.currentToolName$.value === "default") &&
      !event.buttons && !this.held && !this.gfx.selection.selectedSet.size && externalControl(document.activeElement);
  }
  private pointerMove = (event: PointerEvent) => {
    if (this.keepControlOnHover(event)) {
      event.stopPropagation();
      return;
    }
    if (this.lastDrag && Math.hypot(event.clientX - this.lastDrag.x, event.clientY - this.lastDrag.y) > 4) {
      this.recentHit = this.doubleTarget = "";
      this.discardClick = true;
    }
    const pan = this.pan;
    if (!pan || pan.id !== event.pointerId) return;
    this.panTo(pan, event);
    event.stopImmediatePropagation();
  };
  private pointerUp = (event: PointerEvent) => {
    if (this.blockedPointer === event.pointerId) {
      // 上游在 pointerup 合成 click，不能把这次抬手配到上一次按下。
      this.blockedPointer = undefined;
      event.stopImmediatePropagation();
      return;
    }
    const pan = this.pan;
    if (pan && pan.id !== event.pointerId) return;
    if (pan && event.type === "pointerup" && event.button === 0) this.panTo(pan, event);
    if (event.type === "pointercancel" || this.gfx.tool.dragging$.value) this.pressedSelection = undefined;
    this.held = false;
    this.pan = this.lastDrag = undefined;
    this.finishGesture();
  };
  private click = (event: MouseEvent) => {
    const pressed = this.pressedSelection;
    this.pressedSelection = undefined;
    if (this.scene && event.composedPath().some(e => e instanceof Element && e.matches('[data-testid="draw-connector"]'))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.events.unavailableTool();
      return;
    }
    if (this.discardClick || toolHit(event) || this.gfx.tool.currentToolName$.value !== "default") return;
    const placement = this.events.placement();
    if (!placement && (!pressed || event.detail !== 1 || event.shiftKey)) return;
    const [x, y] = this.gfx.viewport.toModelCoordFromClientCoord([event.clientX, event.clientY]);
    const model = this.gfx.getElementByPoint(x, y);
    if (!placement) {
      // 写字板换卡保留画布选区。再次单击原单选卡时，上游不会再发选区变化。
      const card = model?.id === pressed && this.scene?.cards.find(c => c.item.id === pressed);
      if (card) this.events.select(card.id);
      return;
    }
    if (model) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.events.create(x, y);
  };
  private doubleClick = (event: MouseEvent) => {
    if (this.scene && !this.discardClick && !this.events.placement() && !toolHit(event) &&
        this.gfx.tool.currentToolName$.value === "default") {
      const [x, y] = this.gfx.viewport.toModelCoordFromClientCoord([event.clientX, event.clientY]);
      if (!this.gfx.getElementByPoint(x, y)) {
        this.events.unavailableTool();
        return;
      }
    }
    const hit = this.hit(event);
    if (!hit || hit !== this.doubleTarget || this.discardClick) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const [slot, id] = hit.split(":");
    this.choose(id!);
    if (slot === "title") this.events.title(id!);
    else this.events.open(id!);
    this.recentHit = this.doubleTarget = "";
  };

  private guard = (event: KeyboardEvent | ClipboardEvent) => {
    if (this.gfx.selection.editing) return;
    if (event instanceof KeyboardEvent && event.key.toLowerCase() === "e" &&
        !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.stopImmediatePropagation();
      return;
    }
    const card = this.scene?.cards.find(c => this.gfx.selection.has(c.item.id));
    if (!card) return;
    if (event instanceof KeyboardEvent && !["Backspace", "Delete"].includes(event.key) &&
        !((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "x")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event instanceof KeyboardEvent && ["Backspace", "Delete"].includes(event.key) &&
        this.gfx.selection.selectedIds.length === 1) this.events.remove(card.id);
  };

  choose(id: string) {
    const card = this.scene?.cards.find(c => c.id === id);
    if (card) this.gfx.selection.set({ elements: [card.item.id], editing: false });
  }
  resetTool() { this.gfx.tool.setTool(DefaultTool); }
  rect(id: string) {
    const card = this.scene?.cards.find(c => c.id === id);
    const view = card && this.gfx.view.get(card.item.id);
    return view instanceof ReferenceCard ? view.querySelector("strong")?.getBoundingClientRect() : undefined;
  }
  locate(card: CardIndex) {
    const p = card.item.pose;
    // 从写字板搜索时，定位可能先于画布恢复尺寸，旧视野不再适用。
    this.hiddenCenter = undefined;
    this.gfx.viewport.setCenter(p.x + p.width / 2, p.y + p.height / 2);
    this.choose(card.id);
    // 上游在下一帧恢复离屏卡片的可见性，恢复前无法聚焦。
    requestAnimationFrame(() => {
      if (this.abort.signal.aborted || !this.gfx.selection.has(card.item.id)) return;
      const view = this.gfx.view.get(card.item.id);
      if (view instanceof ReferenceCard) view.querySelector("article")?.focus({ preventScroll: true });
    });
  }

  redraw() {
    for (const card of this.canvas.querySelectorAll<ReferenceCard>("fw-reference-card")) card.requestUpdate();
  }
  private onBody = (_update: Uint8Array, origin: unknown, doc: Y.Doc) => {
    if (origin === remote || doc !== this.page?.spaceDoc || this.page.readonly || !this.queue) return;
    const card = doc.guid.slice(5);
    const uploads = [...this.uploads.values()].filter(a => doc.getMap("blocks").has(a.block));
    this.queue.type(card, "body", encodeBytes(Y.encodeStateAsUpdate(doc)), uploads);
    if (!this.previewTimer) this.previewTimer = window.setTimeout(() => {
      this.previewTimer = 0;
      if (doc !== this.page?.spaceDoc) return;
      try {
        this.views.get(doc.guid)!.excerpt = cardExcerpt(projectBody(doc));
        this.redraw();
      }
      catch { this.events.fault("NATIVE_MISMATCH"); }
    }, 100);
  };

  private release(id: string) {
    const store = this.stores.get(id);
    if (!store || !this.scene) return;
    store.spaceDoc.off("update", this.onBody);
    store.dispose();
    this.stores.delete(id);
    this.versions.delete(id);
    this.docs.next(inventory(this.scene, id));
    this.docs.next(inventory(this.scene));
  }
  private get pageId() { return this.page?.id ?? this.originalId; }
  isReadOnlyOriginal(card: string) { return this.originalId === "body:" + card; }
  async reloadBody(card: string, removed: Upload[]) {
    for (const upload of removed) this.uploads.delete(upload.id);
    const id = "body:" + card;
    const active = this.pageId === id;
    if (active) this.closePage();
    this.release(id);
    if (active) await this.show(card);
  }
  closePage() {
    this.reading++;
    this.queue?.boundary();
    this.paper.replaceChildren();
    this.page = undefined;
    if (this.originalId) {
      this.versions.delete(this.originalId);
      this.originalId = undefined;
      this.events.original();
    }
  }
  syncReadOnly() {
    for (const [id, store] of this.stores) store.readonly = !!this.queue?.recovering(id.slice(5), "body");
  }
  async show(id: string, settled?: Draft) {
    if (!this.queue || !this.scene) return;
    const card = this.scene.cards.find(c => c.id === id);
    if (!card) return;
    if (this.pageId === card.body.id && this.versions.get(card.body.id) === card.body.versionId) return;
    this.closePage();
    const reading = this.reading;
    let store = this.stores.get(card.body.id);
    if (store && this.versions.get(card.body.id) !== card.body.versionId) {
      this.release(card.body.id);
      store = undefined;
    }
    if (!store) {
      const body = await this.queue.body(id);
      if (reading !== this.reading || this.abort.signal.aborted || this.scene.cards.find(c => c.id === id)?.body.versionId !== body.version) return;
      const draft = this.queue.protectedBody(id);
      const local = draft && draft !== settled ? draft : undefined;
      const saved = editorPage(decodeBytes(body.state), body.blocks);
      const page = local && !saved.readOnly ? editorPage(decodeBytes(local.state)) : saved;
      // 不能无损表达的原件只走只读视图。不要先交给上游构建可写 Store。
      if (page.readOnly) {
        this.originalId = card.body.id;
        this.versions.set(card.body.id, body.version);
        this.events.original({ id, blocks: page.blocks });
        return;
      }
      const doc = this.workspace.getDoc(card.body.id)!;
      store = doc.getStore({ id: card.body.id });
      if (local) for (const image of local.uploads) this.uploads.set(image.id, image);
      Y.applyUpdate(store.spaceDoc, page.bytes, remote);
      store.load();
      this.routeHistory(store);
      this.stores.set(card.body.id, store);
      // 本地稿仍基于原版本。外部已提交新版时，选择保留它必须重新挂载真实正文。
      this.versions.set(card.body.id, local?.expected ?? body.version);
      this.views.get(card.body.id)!.excerpt = cardExcerpt(page.blocks);
      this.redraw();
      store.spaceDoc.on("update", this.onBody);
    }
    const old = this.recent.indexOf(card.body.id);
    if (old >= 0) this.recent.splice(old, 1);
    this.recent.push(card.body.id);
    while (this.recent.length > 3) this.release(this.recent.shift()!);
    store.readonly = this.queue.recovering(id, "body");
    this.page = store;
    const page = document.createElement("page-editor");
    page.doc = store;
    page.specs = [...views.get("page"), editorTheme];
    this.paper.replaceChildren(page);
    this.paper.scrollTop = 0;
    await page.updateComplete;
  }

  async image({ file, card, id, block, ticket }: ImageImport) {
    const store = this.page;
    if (!store || !this.queue || store.readonly || store.id !== "body:" + card) throw new Error("MEDIA_CANCELLED");
    if (!store.getBlock(block)) {
      const type = file.type;
      if (type !== "image/png" && type !== "image/jpeg" && type !== "image/gif" && type !== "image/webp") throw new Error("MEDIA_INVALID");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const decoded = await createImageBitmap(file);
      const { width, height } = decoded;
      decoded.close();
      if (this.page !== store || !this.scene?.cards.some(c => c.body.id === store.id)) throw new Error("MEDIA_CANCELLED");
      this.uploads.set(id, { id, block, name: file.name, mime: type, ticket, base64: encodeBytes(bytes) });
      this.queue.boundary();
      const note = store.getModelsByFlavour("affine:note")[0]!;
      store.addBlock("affine:image", { id: block, sourceId: id, caption: "", width, height, size: bytes.length }, note.id);
      if (!store.getBlock(block)) throw new Error("MEDIA_INVALID");
      this.queue.boundary();
    }
    // 重试时内存中的块可能还未落盘。核对持久草稿或已确认的正文后，才能清除原件。
    if (!await this.queue.protectedImage(card, ticket) &&
        !(await this.queue.body(card)).blocks.some(item => item.id === block && item.assetId === id)) {
      throw new Error("RECOVERY_FAILED");
    }
  }

  async update(scene: Research, command?: Command, settled?: Draft, confirmed?: string) {
    const old = this.scene!;
    if (old.canvas.digest !== scene.canvas.digest && !await this.settleGesture()) return;
    // 暂停时入队会立即返回，画布上的动作要留到确切的确认到达，才能从下一笔的比较基准移除。
    if (confirmed) this.pendingGestures.delete(confirmed);
    this.scene = scene;
    for (const card of old.cards) {
      if (scene.cards.some(c => c.id === card.id)) continue;
      if (this.pageId === card.body.id) this.closePage();
      this.release(card.body.id);
    }
    this.directory(scene, settled);
    if (scene.canvas.digest !== old.canvas.digest) Y.applyUpdate(this.board.spaceDoc, decodeBytes(scene.canvas.state), remote);
    if (command?.type === "body.edit") {
      for (const upload of command.uploads) this.uploads.delete(upload.id);
    }
    for (const item of scene.cards) {
      if (command?.type === "body.edit" && command.id === item.id && item.body.id !== this.originalId) {
        this.versions.set(item.body.id, item.body.versionId);
      } else if (this.pageId === item.body.id && this.versions.get(item.body.id) !== item.body.versionId) {
        await this.show(item.id, settled);
      }
    }
    this.redraw();
  }
  dispose() {
    this.abort.abort();
    if (this.originalId) this.events.original();
    this.resumeUpdate?.();
    clearTimeout(this.boardTimer);
    clearTimeout(this.previewTimer);
    this.board.spaceDoc.off("update", this.onBoard);
    this.paper.replaceChildren();
    this.editor.remove();
    for (const store of this.stores.values()) {
      store.spaceDoc.off("update", this.onBody);
      store.dispose();
    }
    this.board.dispose();
    this.workspace.dispose();
    this.root.destroy();
  }
}

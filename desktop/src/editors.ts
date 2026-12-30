import { CanvasPreviews } from "./canvas-previews";
import { exportPreview, StaticPreview } from "./static-preview";
import { ref } from "lit/directives/ref.js";
import { connectTools } from "./connector-tools";
import { absoluteEnds } from "./connector-labels";
import { canvasTools, guardToolPlacement } from "./canvas-tools";
import { fitOverlay, projections } from "./canvas-overlays";
import { CanvasCommands, type CanvasClipboard } from "./canvas-commands";
import { ViewExtensionManager } from "@blocksuite/affine/ext-loader";
import { getInternalViewExtensions } from "@blocksuite/affine/extensions/view";
import { EmbedDocViewExtension } from "@blocksuite/affine-block-embed-doc/view";
import { SlashMenuViewExtension } from "@blocksuite/affine-widget-slash-menu/view";
import { LinkedDocViewExtension } from "@blocksuite/affine-widget-linked-doc/view";
import { LinkViewExtension } from "@blocksuite/affine-gfx-link/view";
import { TemplateViewExtension } from "@blocksuite/affine-gfx-template/view";
import { ParagraphViewExtension } from "@blocksuite/affine-block-paragraph/view";
import { BlockViewExtension, EventScopeSourceType, EventSourceState, GfxBlockComponent, SurfaceSelection, UIEventState, UIEventStateContext } from "@blocksuite/std";
import { type DragEndContext, generateKeyBetween, GfxControllerIdentifier, type SurfaceMiddleware,
  GfxViewInteractionExtension, SurfaceMiddlewareBuilder } from "@blocksuite/std/gfx";
import { Text, type ExtensionType, type Store } from "@blocksuite/store";
import { ConnectorElementModel, ShapeElementModel, TextElementModel, TextResizing, type EmbedLinkedDocModel } from "@blocksuite/affine-model";
import { html } from "lit";
import { literal } from "lit/static-html.js";
import { BehaviorSubject } from "rxjs";
import isEqual from "lodash-es/isEqual";
import * as Y from "yjs";
import { EdgelessEditor } from "../.upstream/affine/packages/frontend/core/src/blocksuite/editors/edgeless-editor";
import { PageEditor } from "../.upstream/affine/packages/frontend/core/src/blocksuite/editors/page-editor";
import { isSingleMindMapNode } from "@blocksuite/affine-gfx-mindmap";
import { PanTool } from "@blocksuite/affine-gfx-pointer";
import { TextTool } from "@blocksuite/affine-gfx-text";
import { FeatureFlagService, ThemeExtensionIdentifier, ThemeProvider } from "@blocksuite/affine-shared/services";
import { effect } from "@preact/signals-core";
import { DefaultTool, OverlayIdentifier } from "@blocksuite/affine-block-surface";
import type { SnapOverlay } from "../.upstream/affine/blocksuite/affine/gfx/pointer/src/snap/snap-overlay";
import { decodeBytes, editorPage, encodeBytes, projectDrawing, projectDrawings, textDeleted, tree } from "./blocks";
import { followerVersions, type BodyView, type CardIndex, type Command, type Operation, type Research, type Upload } from "./commands";
import { errorCode, sameText, type BoardFrame, type SaveQueue } from "./save-queue";
import type { CaptionEdit, Draft, ImageImport } from "./recovery";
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
interface Pan { id: number; x: number; y: number }
const measure = document.createElement("canvas").getContext("2d")!;
measure.font = "12px system-ui";
const cardViews = new WeakMap<Store, CanvasPreviews>();

class ReferenceCard extends GfxBlockComponent<EmbedLinkedDocModel> {
  private moved = false;
  private stopObserving?: () => void;
  private observe = (element?: Element) => {
    const previews = cardViews.get(this.store);
    this.stopObserving?.();
    if (previews && element instanceof HTMLElement) {
      // Edgeless 休眠卡保留在 DOM 的旧坐标。先等上游激活，再检查是否真的进入视口。
      this.stopObserving = effect(() => {
        if (this.transformState$.value === "idle") return;
        previews.observe(element, true);
        return () => previews.observe(element, false);
      });
    } else delete this.stopObserving;
  };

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

  measureTitle(text: string, width: number) {
    // 回执等待中，卡面可能暂显旧标题。按待测全文排版，不改 Lit 管理的文字节点。
    const title = this.querySelector<HTMLElement>(".reference-card > strong");
    if (!title) return Infinity;
    const value = text || (english() ? "Untitled card" : "未命名卡片");
    const ruler = title.textContent === value ? title : document.createElement("strong");
    ruler.style.width = width - 2 + "px";
    if (ruler !== title) {
      ruler.textContent = value;
      title.after(ruler);
    }
    const height = ruler.offsetHeight + 2;
    if (ruler !== title) ruler.remove();
    else ruler.style.removeProperty("width");
    return height;
  }

  override renderGfxBlock() {
    const id = this.model.props.pageId;
    const previews = cardViews.get(this.store);
    const data = previews?.views.get(id);
    if (!previews || !data) return null;
    const tags = (data.card.cardTags?.tagIds ?? []).map(tagId => previews.tags.find(tag => tag.id === tagId)!);
    const bound = this.model.elementBound;
    let space = bound.w - 28;
    const shown = [];
    for (const tag of tags) {
      const width = Math.min(128, Math.ceil(measure.measureText(tag.name).width) + 16) + 4;
      if (space < width + (shown.length + 1 < tags.length ? 44 : 0)) break;
      shown.push(tag);
      space -= width;
    }
    return html`<article class="reference-card" data-card=${id.slice(5)} data-preview=${data.status} tabindex="-1" ${ref(this.observe)}>
      <strong>${previews.title(data, bound, text => this.measureTitle(text, bound.w)) || (english() ? "Untitled card" : "未命名卡片")}</strong>
      ${tags.length ? html`<section class="card-tags">
        ${shown.map(tag => html`<span class="tag-pill" style=${"background-color:" + tag.color} title=${tag.name}>${tag.name}</span>`)}
        ${shown.length < tags.length ? html`<button class="more-tags"
          aria-label=${english() ? "Show all tags" : "查看全部标签"}>+${tags.length - shown.length}</button>` : null}
      </section>` : null}
      ${data.card.attachments?.items.length ? html`<div class="card-attachments"
        title=${data.card.attachments.items.map(file => file.name).join("\n")}>
        📎 ${data.card.attachments.items[0]!.name}${data.card.attachments.items.length > 1 ? " +" + (data.card.attachments.items.length - 1) : ""}
      </div>` : null}
      ${data.body ?? (data.status === "waiting" || data.status === "failed" ? html`<section class="card-preview">
        ${data.status === "failed" ? (english() ? "Preview unavailable" : "预览暂不可用") : "…"}</section>` : null)}
    </article>`;
  }
}
customElements.define("fw-reference-card", ReferenceCard);

type Gesture = Extract<Operation, { type: "card.move" | "canvas.draw" }>;
// 锚定在首字符之前，取到的是文字对象本身的身份，即使已清空也不变。
const textIdentity = (text: Y.Text) => Y.createRelativePositionFromTypeIndex(text, 0, -1).type ?? undefined;
export type OriginalBody = Pick<BodyView, "id" | "blocks">;
type EditHost = {
  original(value?: OriginalBody): void;
  select(id: string | null, line?: boolean, drawing?: string, multiple?: boolean): void;
  open(id: string): void;
  title(id: string): void;
  create(x: number, y: number): void;
  remove(id: string): void;
  travel(direction: Travel): void;
  command(command: Gesture, base: Research, commandId: string, prior?: BoardFrame, textOrigin?: Y.ID, caption?: CaptionEdit): void;
  fault(error: string): void;
  unavailableTool(): void;
  cancelPlacement(): void;
  restoreCanvas(): void;
  placement(): boolean;
  toolLocked(): boolean;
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
const toolControls = "button,input,textarea,[contenteditable=true],.handle,.resize,.rotate,edgeless-auto-complete," +
  "edgeless-toolbar-widget,affine-edgeless-zoom-toolbar-widget,fw-connector-toolbar,affine-toolbar-widget";
function toolHit(event: MouseEvent) {
  return event.composedPath().some(e => e instanceof Element && e.matches(toolControls));
}
function externalControl(target: EventTarget | null) {
  return target instanceof Element && !target.closest("editor-host") &&
    target.closest("button,input,textarea,select,[role=separator],[contenteditable=true],.affine-page-viewport,.original-body");
}

export class Editors {
  private readonly root = new Y.Doc();
  private readonly docs = new BehaviorSubject(inventory(undefined));
  private readonly titles = new BehaviorSubject<Record<string, string>>({});
  private readonly workspace: WorkspaceImpl;
  private readonly board: Store;
  private readonly editor = document.createElement("edgeless-editor");
  private readonly previews?: CanvasPreviews;
  private composing = false;
  private readonly uploads = new Map<string, Upload>();
  private readonly abort = new AbortController();
  private readonly gfx;
  readonly connectorTools;
  readonly commands;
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
  private draftLine: string | undefined;
  private readonly quick: { id: string | undefined } = { id: undefined };
  private blockedPointer: number | undefined;
  private changed = false;
  private readonly textSessions = new WeakMap<HTMLElement, Record<string, unknown>>();
  private caption: { model: ShapeElementModel | ConnectorElementModel; source: Y.Text | undefined;
    original: string; delta: ReturnType<Y.Text["toDelta"]>; draft?: Y.Text } | undefined;
  private editedText: { id: string; origin: Y.ID | undefined } | undefined;
  private editedCaption: CaptionEdit | undefined;
  private resize?: { item: string; width: number; layout: { titleHeight: number; widthOnly: boolean } };
  private readonly pendingGestures = new Set<string>();
  private pendingFrame: BoardFrame | undefined;
  private resumeUpdate: (() => void) | undefined;
  private restoring = false;
  private recentHit = "";
  private doubleTarget = "";
  private pressedSelection: string | undefined;
  private hiddenCenter: [number, number] | undefined;
  private pan: Pan | undefined;
  private lastDrag: { x: number; y: number; selection?: { pointerId: number; id: string | undefined } } | undefined;
  private readonly missedReleases = new WeakSet<PointerEvent>();
  private handlePointer: number | undefined;
  private discardClick = false;
  private placementPoint: { x: number; y: number; pointerId: number } | undefined;

  constructor(private canvas: HTMLElement, private paper: HTMLElement, private events: EditHost,
    clipboard: CanvasClipboard, private queue?: SaveQueue) {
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
    // 独立文字是 Surface 上的 Y.Text，不能把它创建成含有段落的正文块。
    this.board.get(FeatureFlagService).setFlag("enable_edgeless_text", false);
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
        if (!["shape", "brush", "highlighter", "connector", "text"].includes(payload.type)) return;
        const reserved = queue?.pendingDrawingIndex;
        if (!reserved) return;
        // 只接续本画布默认新增的顶层。上游可能已先把默认 index 填进 props。
        const next = this.gfx.layer.generateIndex();
        if (next <= reserved && (payload.props.index === undefined || payload.props.index === next)) {
          payload.props.index = generateKeyBetween(reserved, null);
        }
      };
    }
    const cardInteraction = GfxViewInteractionExtension<ReferenceCard>("affine:embed-linked-doc", {
      handleResize: ({ view }) => ({
        beforeResize: context => {
          const card = this.scene?.cards.find(c => c.item.id === view.model.id);
          context.set({ minHeight: card?.item.heightPolicy?.necessaryHeight ?? 52 });
        },
        onResizeMove: context => {
          const card = this.scene?.cards.find(c => c.item.id === view.model.id);
          if (!card) return context.default(context);
          const { newBound, handle, constraint } = context;
          const width = Math.max(constraint.minWidth, Math.min(newBound.w, constraint.maxWidth));
          // 按实际标题样式在新宽度排版。只计两侧边框和一行标签，不测量正文预览。
          const text = this.queue?.protectedTitleDraft(card.id, card.item.id)?.state ?? card.title;
          const titleHeight = view.measureTitle(text, width);
          if (!Number.isFinite(titleHeight)) return context.default(context);
          const minHeight = titleHeight + (card.cardTags?.tagIds.length ? 26 : 0);
          const widthOnly = !context.lockRatio && (handle === "left" || handle === "right");
          if (widthOnly) {
            const policy = card.item.heightPolicy;
            newBound.h = policy?.manualHeight ?? policy?.previewFloor ?? context.originalBound.h;
          }
          this.resize = { item: card.item.id, width, layout: { titleHeight, widthOnly } };
          context.default({ ...context, constraint: { ...constraint, minHeight } });
        },
      }),
    });
    const doubleHit = (event: PointerEvent) => !this.discardClick && !events.placement() &&
      this.doubleTarget.startsWith("drawing:") && this.hit(event) === this.doubleTarget;
    this.editor.specs = [...canvasTools(views.get("edgeless"), events.toolLocked, this.quick, doubleHit,
      event => this.missedReleases.has(event)), PendingLayer, editorTheme, cardInteraction,
      BlockViewExtension("affine:embed-linked-doc", literal`fw-reference-card`)];
    canvas.replaceChildren(this.editor);
    this.gfx = this.editor.std.get(GfxControllerIdentifier);
    this.connectorTools = connectTools(this.gfx, this.editCaption);
    this.commands = new CanvasCommands(this.gfx, canvas, this.abort.signal, clipboard);
    if (queue) {
      const renderer = new StaticPreview(this.board, this.editor.std.get(ThemeProvider));
      this.previews = new CanvasPreviews(queue, renderer, () => this.redraw(), data => this.previewBody(data));
      cardViews.set(this.board, this.previews);
      this.previews.update(queue.scene.cards);
    }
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
    let projectionFrame: number | undefined;
    const refresh = viewport.viewportUpdated.subscribe(() => {
      if (projectionFrame !== undefined || this.canvas.hidden) return;
      projectionFrame = requestAnimationFrame(() => {
        projectionFrame = undefined;
        this.canvas.dispatchEvent(new Event("fw-project-overlays"));
      });
    });
    this.abort.signal.addEventListener("abort", () => {
      resize.unsubscribe();
      refresh.unsubscribe();
      if (projectionFrame !== undefined) cancelAnimationFrame(projectionFrame);
    });
    this.gfx.selection.slots.updated.subscribe(() => {
      this.pressedSelection = undefined;
      if (this.caption && !this.captionEditor) this.endCaption();
      const model = selection.editing && selection.firstElement;
      if (!this.caption && (model instanceof ConnectorElementModel || model instanceof ShapeElementModel && !model.group)) {
        this.beginCaption(model);
      }
      // 上游先挂载再切入编辑，随后每次 renderComplete 都会按 DOM 尺寸写回。
      // 已有文字尚未改写时保留原生几何，首次实际输入或改格式后交还原测量函数。
      const editing = selection.editing && canvas.querySelector("edgeless-text-editor");
      if (editing && !this.textSessions.has(editing)) {
        const { id, yMap, text } = editing.element;
        this.textSessions.set(editing, projectDrawing(id, yMap));
        if (text.length) {
          const measure = editing["_updateRect"];
          Object.assign(editing, { _updateRect: () => {
            if (!editing.isConnected || sameText(this.textSessions.get(editing)!, projectDrawing(id, yMap))) return;
            Object.assign(editing, { _updateRect: measure });
            measure();
          } });
        }
      }
      const selected = this.gfx.selection.selectedIds;
      const current = selected.length === 1 && this.scene?.cards.find(c => c.item.id === selected[0]);
      this.events.select(current ? current.id : null,
        selected.length === 1 && this.gfx.getElementById(selected[0]!) instanceof ConnectorElementModel,
        !current && selected.length === 1 ? selected[0] : undefined, selected.length > 1);
      // Lit 复用相同方向的把手。保留外层方向标识供原生布局和指针拖动使用。
      requestAnimationFrame(() => {
        if (this.abort.signal.aborted) return;
        const rect = canvas.querySelector("edgeless-selected-rect");
        const handle = rect?.shadowRoot?.querySelector<HTMLElement>('.handle[aria-label="right"] .resize');
        if (!handle) return;
        if (!selection.editing && selection.selectedElements.length === 1 && selection.selectedElements[0] instanceof TextElementModel) {
          handle.role = "button";
          handle.tabIndex = 0;
          handle.ariaLabel = english() ? "Resize text: right" : "调整文字尺寸：右";
        } else {
          handle.removeAttribute("role");
          handle.removeAttribute("tabindex");
          handle.removeAttribute("aria-label");
        }
      });
    });
    if (this.scene) {
      // 让 Chromium 把实际背景也视为触控候选，避免把栏外点按吸到相邻工具。事件仍沿原路径分发。
      void this.editor.updateComplete.then(() => {
        this.editor.querySelector("affine-edgeless-root > .edgeless-background")
          ?.addEventListener("click", () => {}, { passive: true, signal: this.abort.signal });
      });
      guardToolPlacement(canvas, this.gfx, this.abort.signal, this.events.unavailableTool,
        active => !this.composing && paper.contains(active));
      const added = this.gfx.surface?.elementAdded.subscribe(({ id, local }) => {
        if (local && this.held && tool.currentToolName$.peek() === "connector") this.draftLine = id;
      });
      this.abort.signal.addEventListener("abort", () => added?.unsubscribe());
      // 同时覆盖正常拖动和只收到末帧的卡片移动。按住 Alt 只暂停这一次拖动的吸附。
      const snap = this.editor.std.getOptional(OverlayIdentifier("snap-manager")) as SnapOverlay | undefined;
      if (snap) {
        const align = snap.align.bind(snap);
        const render = snap.render.bind(snap);
        let paused = false, guides = false;
        const update = (event: KeyboardEvent | PointerEvent) => {
          paused = event.altKey;
          if (paused && guides) {
            guides = false;
            snap.refresh();
          }
        };
        const options = { capture: true, signal: this.abort.signal };
        window.addEventListener("pointermove", update, options);
        window.addEventListener("pointerdown", update, options);
        window.addEventListener("keydown", update, options);
        window.addEventListener("keyup", update, options);
        // 暂停期间不画旧辅助线，也不 clear 上游排除集合。下次 align 重算后才恢复。
        snap.align = bound => {
          guides = canvas.dataset.snap !== "false" && !paused;
          return guides ? align(bound) : { dx: 0, dy: 0 };
        };
        snap.render = context => { if (guides || !this.held || this.resize) render(context); };
      }
      // 显式换工具取消待放置的卡片。空格和中键只是临时平移，松开后仍可放置。
      const stop = effect(() => {
        const { toolType, options } = tool.currentToolOption$.value;
        if (!toolType || toolType.toolName === DefaultTool.toolName) return;
        if (toolType === PanTool && (this.gfx.keyboard.spaceKey$.peek() || options?.panning)) return;
        this.events.cancelPlacement();
      });
      this.abort.signal.addEventListener("abort", stop);
    }
    const options = { capture: true, signal: this.abort.signal };
    canvas.addEventListener("pointerdown", this.pointerDown, options);
    canvas.addEventListener("blur", event => {
      if (this.caption && event.target instanceof Element && this.captionEditor?.contains(event.target)) {
        const captionEditor = this.captionEditor;
        if (Reflect.get(captionEditor, "_keeping")) return;
        if (event.target === captionEditor.inlineEditorContainer) this.measureFinalCaption(captionEditor);
        // 标签框由上游在 blur 内 pop。局部撤销回到原文时，丢弃中途输入的测量值。
        this.restoreLabelBounds();
        // 工具栏可以保留编辑，只有原生 blur 真正卸载后才收尾。
        queueMicrotask(() => {
          if (!this.abort.signal.aborted && this.caption && !this.captionEditor) this.endCaption();
        });
        return;
      }
      const editor = event.target instanceof Element && event.target.closest("edgeless-text-editor");
      if (!editor) return;
      // 原生 blur 会同步删除零长度文字，届时手势只剩编号。先留住原生身份，工具栏保留编辑时不提前结束。
      this.editedText = { id: editor.element.id, origin: textIdentity(editor.element.text) };
      queueMicrotask(() => {
        if (this.abort.signal.aborted || editor.isConnected) return;
        this.removeBlankText(editor.element);
        this.finishGesture();
      });
    }, options);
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
    window.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229 || canvas.hidden ||
          document.querySelector("dialog:modal") || event.target !== document.body &&
            (!(event.target instanceof Node) || !canvas.contains(event.target))) return;
      if (!this.quick.id && !(event.target === document.body && tool.currentToolName$.peek() === "frame")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.resetTool();
    }, options);
    // 工具栏先处理自身的 Tab，再阻止 document 上的画布快捷键吞掉浏览器焦点移动。
    canvas.addEventListener("keydown", event => {
      if (event.key !== "Tab" || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey ||
          event.altKey || this.gfx.selection.editing) return;
      if (event.target === this.editor.host) {
        if (isSingleMindMapNode(this.gfx.selection.selectedElements)) return;
      } else if (!(event.target instanceof Element && event.target.matches("edgeless-toolbar-widget,affine-edgeless-zoom-toolbar-widget,fw-connector-toolbar"))) return;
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
    paper.addEventListener("compositionstart", () => {
      this.composing = true;
      this.queue?.startComposition();
    }, options);
    paper.addEventListener("compositionend", () => queueMicrotask(() => {
      this.composing = false;
      this.flushPreview();
      this.queue?.endComposition();
    }), options);
    paper.addEventListener("input", event => {
      if (event instanceof InputEvent && !event.isComposing && event.inputType !== "insertText") queueMicrotask(() => this.flushPreview());
    }, options);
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

  private directory(scene: Research, settled?: Draft, confirmedBody?: string) {
    this.docs.next(inventory(scene));
    this.titles.next(Object.fromEntries(scene.cards.map(c => [c.body.id, c.title])));
    this.previews?.update(scene.cards, settled, confirmedBody);
  }

  resetPreviews(retry: boolean) {
    this.previews?.reset(retry);
  }

  private previewBody(data: BodyView) {
    const id = "body:" + data.id;
    const loaded = this.stores.get(id);
    if (loaded && this.versions.get(id) === data.version && !this.queue?.protectedBody(data.id)) return exportPreview(loaded);
    if (loaded) throw new Error("PREVIEW_EXPIRED");
    const page = editorPage(decodeBytes(data.state), data.blocks);
    if (page.readOnly) throw new Error("PREVIEW_UNAVAILABLE");
    const store = this.workspace.getDoc(id)!.getStore({ id });
    try {
      Y.applyUpdate(store.spaceDoc, page.bytes, remote);
      store.load();
      return exportPreview(store);
    } finally {
      store.dispose();
      this.docs.next(inventory(this.scene, id));
      this.docs.next(inventory(this.scene));
    }
  }

  private get captionEditor() {
    return this.canvas.querySelector("edgeless-shape-text-editor") ??
      this.canvas.querySelector("edgeless-connector-label-editor");
  }

  private beginCaption(model: ShapeElementModel | ConnectorElementModel) {
    // 两种原生编辑器都先切换选区，再创建空文字。已有文字继续使用原来的 Y.Text。
    const source = model.text;
    this.caption = { model, source, original: source?.toString() ?? "", delta: source?.toDelta() ?? [] };
    if (model instanceof ShapeElementModel) model.stash("xywh");
    // 退出时上游会直接删掉空白或换成无格式的文字。先暂存替换，仍在原对象上编辑实字。
    model.stash("text");
    if (source?.length) return;
    // stash 只暂存字段，写入原 Y.Text 仍会改画布。旧版撤销恢复的空文字也在临时文档中编辑。
    this.caption.draft = new Y.Doc().getText();
    if (source) {
      model.text = this.caption.draft;
      return;
    }
    if (model instanceof ConnectorElementModel) {
      model.stash("labelXYWH");
      model.stash("labelOffset");
      // 双击时上游会原地改 distance，不能污染原值或其他线共用的默认偏移。
      model.labelOffset = { ...model.labelOffset };
    }
  }

  private restoreLabelBounds() {
    const { model, delta, draft } = this.caption!;
    if (!draft && model instanceof ConnectorElementModel && isEqual(model.text?.toDelta(), delta) &&
        model.labelXYWH !== model.yMap.get("labelXYWH")) {
      Object.assign(model, { labelXYWH: model.yMap.get("labelXYWH") });
    }
  }

  // 原生 trim 会另造未绑定的纯文本。只在原对象裁去边缘空白，保留内部格式。
  private trimCaption(input: Y.Text, value: string) {
    const end = value.trimEnd().length;
    input.delete(end, value.length - end);
    input.delete(0, value.length - value.trimStart().length);
  }

  private measureFinalCaption(editor: NonNullable<Editors["captionEditor"]>) {
    const { model, original, delta, draft, source } = this.caption!;
    const input = draft ?? source!;
    const value = input.toString();
    if (value !== original) {
      const trimmed = value.trim();
      if (!trimmed) return;
      if (trimmed.length < value.length) input.doc!.transact(() => this.trimCaption(input, value));
    }
    if (isEqual(input.toDelta(), delta)) return;

    // 输入后立即退出可能赶在 ResizeObserver 之前。趁原生 blur 尚未卸载编辑器逐层完成排版。
    // 图形从原框重新量，避免把临时长文撑高的 minHeight 当成手调高度。
    if (model instanceof ShapeElementModel) Object.assign(model, { xywh: model.yMap.get("xywh") });
    editor.requestUpdate();
    editor["performUpdate"]();
    for (const tag of ["v-line", "v-element", "v-text"] as const) {
      for (const node of editor.inlineEditorContainer!.querySelectorAll(tag)) node["performUpdate"]();
    }
    if ("connector" in editor) {
      editor["_updateLabelRect"]();
    } else {
      editor.richText.style.minHeight = editor.element.textResizing === TextResizing.AUTO_HEIGHT ? `${editor.element.h}px` : "1em";
      // build-ui 给原测量增加退出参数，避免读取或重置下一对象的选区。
      const measure: (finishing: boolean) => void = editor["_updateElementWH"];
      measure.call(editor, true);
    }
  }

  private editCaption = (id: string, changes: Record<string, unknown>) => {
    if (this.caption?.model.id !== id) return false;
    const { model, original, draft, source, delta } = this.caption;
    if (!draft && source && model instanceof ConnectorElementModel && "text" in changes) {
      // 原字符串未变时保留原有空白及当前分段属性。确需裁边时，上游紧接着就会 pop 框。
      const value = source.toString();
      if (value === original) return true;
      if (changes.text instanceof Y.Text) {
        this.board.transact(() => this.trimCaption(source, value));
        this.restoreLabelBounds();
        return true;
      }
    }
    if (draft && changes.text instanceof Y.Text && !model.text) {
      // rich-text 要求文字已绑定文档。暂存字段只给编辑器看，不进入画布状态向量。
      Object.assign(model, changes, { text: draft });
      return true;
    }
    if (draft && model instanceof ConnectorElementModel && "text" in changes && !changes.text) {
      // 空标签退出时上游会立即 pop 框，先还原真实字段（含缺少的键）。
      model.text = undefined;
      Object.assign(model, { labelXYWH: model.yMap.get("labelXYWH") });
      if (!source) Object.assign(model, { labelOffset: model.yMap.get("labelOffset") });
      return true;
    }
    // 仅打开编辑器产生的排版测量不应改写手调尺寸。
    return Object.keys(changes).length === 1 && ("xywh" in changes || "labelXYWH" in changes) &&
      isEqual(model.text?.toDelta(), delta);
  };

  private endCaption() {
    const { model, draft, original, source, delta } = this.caption!;
    const origin = source && textIdentity(source);
    this.caption = undefined;
    this.board.transact(() => {
      const input = draft ?? source!;
      const value = input.toString();
      if (model.text && model.text !== input && value !== original) this.trimCaption(input, value);
      if (draft) {
        if (source && model.text) source.applyDelta(input.toDelta());
        model.text = source ?? (model.text ? input.clone() : undefined);
      } else if (model.text !== source && (model.text || value === original)) model.text = source;
      model.pop("text");
      if (draft && !source && model instanceof ConnectorElementModel) model.pop("labelOffset");
      if (model instanceof ShapeElementModel) {
        if (isEqual(model.text?.toDelta() ?? [], delta) && model.xywh !== model.yMap.get("xywh")) {
          Object.assign(model, { xywh: model.yMap.get("xywh") });
        }
        model.pop("xywh");
      }
    });
    if (!isEqual(model.text?.toDelta() ?? [], delta)) {
      const written = model.text && textIdentity(model.text);
      this.editedCaption = { id: model.id, base: delta, ...(origin && { origin }), ...(written && { written }) };
      if (model instanceof ConnectorElementModel && (model.source?.id || model.target?.id)) {
        this.editedCaption.ends = absoluteEnds(model);
      }
    }
    draft?.doc?.destroy();
    this.finishGesture();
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
    this.boardTimer = window.setTimeout(() => {
      if (!this.quick.id && !this.caption && !this.canvas.querySelector("edgeless-text-editor")) this.flushGesture();
      else {
        this.resumeUpdate?.();
        this.resumeUpdate = undefined;
      }
    }, 45);
  }

  private async settleGesture(next?: Research, confirmed?: Command) {
    // 按住时沿用按下前的版本和原生画布，等上游写完终点。下一笔只入队，不等它在本次回执后提交。
    while (this.held && !this.abort.signal.aborted) {
      await new Promise<void>(resume => { this.resumeUpdate = resume; });
    }
    if (this.abort.signal.aborted) return false;
    if (this.quick.id) {
      if (next) return true;
      this.resetTool();
    }
    if (next && this.caption) {
      const { model, draft, source } = this.caption;
      const id = model.id;
      const previous = this.scene?.drawings.find(row => row.id === id);
      const accepted = confirmed?.type === "canvas.draw" ? confirmed.drawings.find(row => row.id === id)?.value : undefined;
      const current = next.drawings.find(row => row.id === id);
      if (!current && !previous && !accepted) return true;
      if (current && (current.versionId === previous?.versionId || isEqual(accepted, current.native))) {
        // 外部清空再撤销会重建同文的 Y.Text，不能把续写留在已经删除的旧对象上。
        const origin = source && textIdentity(source);
        if (!origin || !textDeleted(next.canvas.state, origin)) return true;
      }
      // 前笔回执可能已经包含别处对同一对象的改写。先按旧摘要退出，避免把两稿合并，
      // 或让空稿退出时的 pop 清掉刚收到的文字。
      const dirty = this.changed || draft && model.text?.toString().trim();
      if (!this.flushGesture()) return false;
      if (!dirty) return true;
      this.events.restoreCanvas();
      return false;
    }
    const editor = this.canvas.querySelector("edgeless-text-editor");
    if (editor) {
      const id = editor.element.id;
      // 在编对象在回执期间被外部删除时，必须趁旧 Y.Text 仍在，按旧摘要交出完整意图。
      // 新建或仍存在的文字继续编辑，前一笔回执不能提前结束本笔。
      if (next) {
        const previous = this.scene?.drawings.find(row => row.id === id);
        const accepted = confirmed?.type === "canvas.draw" ? confirmed.drawings.find(row => row.id === id)?.value : undefined;
        const baseline = accepted?.type === "text" ? accepted : previous?.native;
        if (!baseline) return true;
        const current = next.drawings.find(row => row.id === id);
        if (current) {
          if (current.versionId === previous?.versionId) return true;
          const origin = textIdentity(editor.element.text);
          if (!origin || !textDeleted(next.canvas.state, origin)) {
            if (sameText(baseline, current.native)) return true;
            // 建卡工具会先把文字入队，原节点仍可继续输入。保留它和原画布基版，
            // 让后继按原摘要提交，若被拒绝再由 beforeFailure 连同续写一起收口。
            if (origin && this.queue?.hasQueuedTextEdit(id, origin)) return false;
            if (!this.changed) return true;
            // 先按原摘要交出完整本地稿。把两份同源增量合到脏文档会产生用户没写过的第三稿。
            this.finishText(editor, false);
            this.events.restoreCanvas();
            return false;
          }
        }
      }
      this.finishText(editor, false);
      return true;
    }
    return this.flushGesture();
  }

  async restoreFailedGesture() {
    if (!this.held && !this.changed && !this.pendingGestures.size) return;
    this.restoring = true;
    if (await this.settleGesture() && !this.abort.signal.aborted) this.events.restoreCanvas();
  }

  flushGesture() {
    if (this.held) return false;
    if (this.caption) {
      const editor = this.captionEditor;
      editor?.inlineEditorContainer?.blur();
      if (editor?.isConnected) return false;
      if (this.caption) this.endCaption();
    }
    // 切换研究和关闭窗口要排空已完成的手势，尚未点选目标的快连只撤下预览。
    if (this.quick.id) this.resetTool();
    clearTimeout(this.boardTimer);
    this.resumeUpdate?.();
    this.resumeUpdate = undefined;
    const edited = this.editedText;
    this.editedText = undefined;
    const caption = this.editedCaption;
    this.editedCaption = undefined;
    if (!this.changed || !this.scene) return true;
    this.changed = false;
    try {
      const frame = this.boardFrame(this.scene);
      const gesture = this.captureBoard(this.scene, frame);
      if (!gesture) return true;
      const commandId = crypto.randomUUID();
      this.pendingGestures.add(commandId);
      const prior = this.pendingFrame;
      this.pendingFrame = frame;
      const entry = gesture.type === "canvas.draw" && (gesture.drawings.length === 1
        ? gesture.drawings[0] : gesture.drawings.find(row => row.value?.type === "text"));
      let textOrigin: Y.ID | undefined;
      if (entry && edited?.id === entry.id) textOrigin = edited.origin;
      else if (entry && entry.value?.type === "text") {
        const model = this.gfx.surface?.getElementById(entry.id);
        if (model instanceof TextElementModel) textOrigin = textIdentity(model.text);
      }
      this.events.command(gesture, this.scene, commandId, prior, textOrigin, caption);
      return true;
    } catch {
      this.events.restoreCanvas();
      this.events.fault("NATIVE_MISMATCH");
      return false;
    }
  }

  private boardFrame(scene: Research): BoardFrame {
    const doc = this.board.spaceDoc;
    const { blocks } = tree(doc);
    return {
      cards: new Map(scene.cards.map(c => [c.id, String(blocks.get(c.item.id)?.get("prop:xywh"))])),
      drawings: projectDrawings(doc),
    };
  }

  private captureBoard(scene: Research, frame: BoardFrame): Gesture | undefined {
    const doc = this.board.spaceDoc;
    const resize = this.resize;
    delete this.resize;
    const { blocks } = tree(doc);
    const previous = scene.canvas.digest;
    const update = encodeBytes(Y.encodeStateAsUpdate(doc, Y.encodeStateVectorFromUpdate(decodeBytes(scene.canvas.state))));
    // 已经交给队列的手势还显示在画布上。只声明这次手势在它们之上新增的变化。
    const prior = this.pendingFrame;
    const moved = scene.cards.filter(c => {
      const p = c.item.pose;
      return frame.cards.get(c.id) !== (prior?.cards.get(c.id) ?? JSON.stringify([p.x, p.y, p.width, p.height]));
    });
    if (moved.length === 1) {
      const card = moved[0]!;
      const block = blocks.get(card.item.id);
      if (!block) throw new Error("NATIVE_MISMATCH");
      const [x, y, width, height] = JSON.parse(String(block.get("prop:xywh")));
      const previousPose = prior?.cards.get(card.id);
      const [oldWidth, oldHeight] = previousPose ? JSON.parse(previousPose).slice(2) : [card.item.pose.width, card.item.pose.height];
      const resized = width !== oldWidth || height !== oldHeight;
      const layout = resize?.item === card.item.id && resize.width === width ? resize.layout : undefined;
      return { type: "card.move", id: card.id, x, y, expected: card.item.versionId,
        ...(resized && { size: { width, height, layout } }), followers: followerVersions(scene.drawings, card.item.id),
        native: { update, previous } };
    }
    const drawn = frame.drawings;
    const saved = prior?.drawings ?? new Map(scene.drawings.map(row => [row.id, row.native]));
    const drawings = [...new Set([...drawn.keys(), ...saved.keys()])].filter(id =>
      JSON.stringify(drawn.get(id)) !== JSON.stringify(saved.get(id))).map(id => ({ id, value: drawn.get(id) ?? null }));
    if (drawings.length && !moved.length) return { type: "canvas.draw", drawings, previous, update };
    if (moved.length || blocks.size !== scene.cards.length + 2) throw new Error("NATIVE_MISMATCH");
  }

  private hit(event: MouseEvent) {
    if (toolHit(event) || this.gfx.tool.currentToolName$.value !== "default") return "";
    const [x, y] = this.gfx.viewport.toModelCoordFromClientCoord([event.clientX, event.clientY]);
    const model = this.gfx.getElementByPoint(x, y);
    const view = model && this.gfx.view.get(model);
    if (!(view instanceof ReferenceCard)) return model ? "drawing:" + model.id : "";
    if (!event.composedPath().some(e => e instanceof Element && e.matches("fw-reference-card,edgeless-selected-rect"))) return "";
    const slot = contains(view.querySelector("strong"), event) ? "title" :
      contains(view.querySelector(".card-preview"), event) ? "body" : "";
    return slot ? slot + ":" + view.model.props.pageId.slice(5) : "";
  }

  private pointerDown = (event: PointerEvent) => {
    const previousHit = this.recentHit;
    this.recentHit = this.doubleTarget = "";
    this.placementPoint = undefined;
    const editing = this.canvas.querySelector("edgeless-text-editor");
    const path = event.composedPath();
    const widget = path.find((e): e is HTMLElementTagNameMap["affine-drag-handle-widget"] =>
      e instanceof Element && e.matches("affine-drag-handle-widget"));
    // 六点柄及其可点容器与块柄、加块按钮共用宿主。只在按下时判断，抬手前柄可能已隐藏。
    const grabber = this.scene && widget && widget.store === this.board && widget.isGfxDragHandleVisible &&
      path.includes(widget.dragHandleContainer);
    const control = grabber || toolHit(event);
    if (this.caption && this.captionEditor?.contains(event.target as Node)) return;
    if (editing && event.button === 0 && !control) {
      const point = this.gfx.viewport.toModelCoordFromClientCoord([event.clientX, event.clientY]);
      const blank = !this.gfx.getElementByPoint(...point);
      const finishOnly = blank && !this.events.placement();
      this.finishText(editing, finishOnly && this.events.toolLocked());
      if (finishOnly) {
        this.blockedPointer = event.pointerId;
        this.discardClick = true;
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
    }
    // 两次按下可能相隔不足 45 ms。让上一笔只包含自己的终点，不能在下一笔中途截取它。
    if (!this.held && !editing?.isConnected && !this.quick.id && !(this.caption && control)) this.flushGesture();
    if (this.restoring) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    this.pressedSelection = undefined;
    const tool = this.gfx.tool.currentToolName$.value;
    const arrow = path.some(e => e instanceof Element && e.matches(".edgeless-auto-complete-arrow"));
    // 上游 ClickController 按 isPrimary 合成 click，主指针右键也会进入确认分支。
    if (this.quick.id && event.button === 2) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.blockedPointer = event.pointerId;
      return;
    }
    // 上游箭头和合成单击也接收右键。中键点在普通画布上时仍交给临时平移。
    if (this.scene && (arrow || (!control && event.button !== 1 && ["affine:note", "frame"].includes(tool)))) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.blockedPointer = event.pointerId;
      if (event.button === 0) this.events.unavailableTool();
      return;
    }
    if (control) {
      // 原生拖放仍由上游处理。按住时推迟回灌，只跳过本次抬手合成的下层选择。
      if (grabber && event.isPrimary && tool === "default") {
        if (event.button === 0) this.held = true;
        this.handlePointer = event.pointerId;
      }
      // 选框手柄只拦截按下。上游会用残留的上一次按下和这次抬手合成单击。
      if (path.some(e => e instanceof Element && e.matches("edgeless-selected-rect")) &&
          path.some(e => e instanceof Element && e.matches(".handle"))) this.handlePointer = event.pointerId;
      return;
    }
    // 上游先分发 pointerDown 再激活宿主。外部按钮持焦时，第一次中键按下就要能开始平移。
    if (this.scene && event.button === 1) this.editor.std.event.active = true;
    if (event.button !== 0) return;
    this.held = true;
    const hit = event.isPrimary ? this.hit(event) : "";
    this.doubleTarget = hit === previousHit ? hit : "";
    this.recentHit = hit;
    this.lastDrag = { x: event.clientX, y: event.clientY };
    this.discardClick = false;
    const viewport = this.gfx.viewport;
    const [x, y] = viewport.toModelCoordFromClientCoord([event.clientX, event.clientY]);
    const model = this.gfx.getElementByPoint(x, y);
    const blank = !model;
    if (event.isPrimary && tool === "default") {
      this.lastDrag.selection = { pointerId: event.pointerId, id: model?.id };
    }
    if (model && !event.shiftKey && this.gfx.selection.selectedSet.size === 1 && this.gfx.selection.has(model.id)) {
      this.pressedSelection = model.id;
    }
    if (tool === "default" && this.events.placement() && blank) {
      // D540 锁定时，结束标题编辑的这一击不同时放置下一张卡。Enter 已结束编辑则直接放置。
      const title = document.activeElement;
      if (this.events.toolLocked() && title instanceof HTMLTextAreaElement && title.matches(".card-title-editor")) {
        this.discardClick = true;
        title.blur();
        this.gfx.selection.clear();
      } else this.placementPoint = { x, y, pointerId: event.pointerId };
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const row = projections.get(this.canvas)?.navigationRow;
    if (blank && tool === "default" &&
        (event.clientY < 78 || row && event.clientY >= row.top && event.clientY < row.bottom)) {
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
    if (this.handlePointer === event.pointerId) {
      this.handlePointer = undefined;
      this.missedReleases.add(event);
      this.discardClick = true;
      this.pressedSelection = undefined;
      this.recentHit = this.doubleTarget = "";
    }
    if (event.type === "pointercancel" || this.lastDrag &&
        Math.hypot(event.clientX - this.lastDrag.x, event.clientY - this.lastDrag.y) > 4) {
      this.discardClick = true;
      this.recentHit = this.doubleTarget = "";
      this.placementPoint = undefined;
    }
    // 上游按两次按下计数。两次抬手都须命中原对象，触控捕获下还要排除重排后的遮挡。
    const press = this.lastDrag?.selection;
    if (press && press.pointerId === event.pointerId) {
      const target = document.elementFromPoint(event.clientX, event.clientY);
      const point = this.gfx.viewport.toModelCoordFromClientCoord([event.clientX, event.clientY]);
      if (!this.canvas.contains(target) || target?.closest(toolControls) || this.gfx.tool.dragging$.value ||
          this.discardClick || this.gfx.getElementByPoint(...point)?.id !== press.id) {
        this.missedReleases.add(event);
        this.discardClick = true;
        this.pressedSelection = undefined;
        this.recentHit = this.doubleTarget = "";
      } else if (this.recentHit && this.hit(event) !== this.recentHit) this.recentHit = this.doubleTarget = "";
    }
    // 触控会把抬手事件送回按下节点。重排后必须按屏幕实际命中复核，不能命中卡片还补建。
    if (this.placementPoint?.pointerId === event.pointerId) {
      const { clientX, clientY } = event;
      const target = document.elementFromPoint(clientX, clientY);
      if (!this.canvas.contains(target) || target?.closest(toolControls) ||
          this.gfx.getElementByPoint(...this.gfx.viewport.toModelCoordFromClientCoord([clientX, clientY]))) {
        this.placementPoint = undefined;
        this.discardClick = true;
        event.stopImmediatePropagation();
      }
    }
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
    if (event.type === "pointercancel" && (this.draftLine || this.quick.id)) this.cancelLine();
    this.draftLine = undefined;
    this.held = false;
    this.pan = this.lastDrag = undefined;
    this.finishGesture();
  };
  private click = (event: MouseEvent) => {
    const point = this.placementPoint;
    this.placementPoint = undefined;
    const pressed = this.pressedSelection;
    this.pressedSelection = undefined;
    if (this.gfx.tool.currentToolName$.value !== "default") return;
    const placement = this.events.placement();
    const direct = event.composedPath().find(el => el instanceof Element && el.matches(".more-tags"));
    if (!direct && (this.discardClick || toolHit(event))) return;
    if (placement) {
      if (!point || !event.detail) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.events.create(point.x, point.y);
      return;
    }
    const [x, y] = this.gfx.viewport.toModelCoordFromClientCoord([event.clientX, event.clientY]);
    const model = this.gfx.getElementByPoint(x, y);
    const view = model && this.gfx.view.get(model);
    if (!event.shiftKey && event.detail <= 1) {
      // 上游选框可能覆盖按钮，鼠标按实际按钮范围命中，键盘按所在卡片命中。
      const more = direct instanceof Element ? direct : view instanceof ReferenceCard &&
        contains(view.querySelector(".more-tags"), event) ? view.querySelector(".more-tags") : null;
      const id = more?.closest<HTMLElement>("[data-card]")?.dataset.card;
      if (id) {
        event.stopImmediatePropagation();
        this.choose(id);
        this.events.open(id);
        return;
      }
    }
    if (!pressed || event.detail !== 1 || event.shiftKey) return;
    // 写字板换卡保留画布选区。再次单击原单选卡时，上游不会再发选区变化。
    const card = model?.id === pressed && this.scene?.cards.find(c => c.item.id === pressed);
    if (card) this.events.select(card.id);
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
    if (!hit || hit.startsWith("drawing:") || hit !== this.doubleTarget || this.discardClick) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const [slot, id] = hit.split(":");
    this.choose(id!);
    if (slot === "title") this.events.title(id!);
    else this.events.open(id!);
    this.recentHit = this.doubleTarget = "";
  };

  private cancelLine() {
    // 原生拖线在 dragStart 就创建了临时模型。回到选择工具后，在手势入队前丢弃这条草稿。
    this.resetTool();
    if (this.draftLine) this.gfx.surface?.deleteElement(this.draftLine);
    this.draftLine = undefined;
  }

  private guard = (event: KeyboardEvent | ClipboardEvent) => {
    if (event instanceof KeyboardEvent && event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
      const editor = this.canvas.querySelector("edgeless-text-editor");
      if (editor) {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.finishText(editor, this.events.toolLocked());
        return;
      }
    }
    if (this.gfx.selection.editing) return;
    if (event instanceof KeyboardEvent && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey &&
        (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
        event.composedPath().some(node => node instanceof Element && node.matches('.handle[aria-label="right"] .resize'))) {
      const [model] = this.gfx.selection.selectedElements;
      if (model instanceof TextElementModel && this.gfx.selection.selectedElements.length === 1) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const step = (event.shiftKey ? 10 : 1) * (event.key === "ArrowRight" ? 1 : -1);
        const { x, y, w, h } = model.elementBound;
        const width = Math.max(20 * model.fontSize / 18, w + step);
        this.gfx.updateElement(model.id, { hasMaxWidth: true, xywh: JSON.stringify([x, y, width, h]) });
        this.flushGesture();
        return;
      }
    }
    if (event instanceof KeyboardEvent && event.key === "Escape" && !event.isComposing &&
        this.held && this.gfx.tool.currentToolName$.peek() === "connector") {
      this.cancelLine();
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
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
  chooseDrawing(id: string) {
    if (this.gfx.surface?.getElementById(id)) this.gfx.selection.set({ elements: [id], editing: false });
  }
  resetTool() { this.gfx.tool.setTool(DefaultTool); }
  textHistory(direction: Travel) {
    const editor = this.captionEditor ?? this.canvas.querySelector("edgeless-text-editor");
    if (!editor?.contains(document.activeElement)) return false;
    editor.richText.undoManager[direction]();
    return true;
  }
  private removeBlankText(model: HTMLElementTagNameMap["edgeless-text-editor"]["element"]) {
    if (this.gfx.surface?.getElementById(model.id) === model && !model.text.toString().trim()) {
      this.gfx.surface.deleteElement(model.id);
    }
  }
  private finishText(editor: HTMLElementTagNameMap["edgeless-text-editor"], repeat: boolean) {
    const { id, text } = editor.element;
    this.editedText = { id, origin: textIdentity(text) };
    // blur 已经会同步卸载原生编辑器。直接 remove 聚焦节点会在 blur 中重复移除。
    editor.inlineEditorContainer?.blur();
    if (editor.isConnected) editor.remove();
    this.removeBlankText(editor.element);
    this.flushGesture();
    if (repeat) this.gfx.tool.setTool(TextTool);
  }
  placeCard() {
    const editor = this.canvas.querySelector("edgeless-text-editor");
    if (editor) {
      // 先让文字保存入队，等画布按下再交出输入焦点。清空已有文字必须先提交删除。
      if (editor.element.text.toString().trim()) this.flushGesture();
      else this.finishText(editor, false);
      return;
    }
    this.resetTool();
  }
  cardWidth(item: string) {
    return this.gfx.getElementById<EmbedLinkedDocModel>(item)?.elementBound.w;
  }
  locate(card: CardIndex) {
    const p = card.item.pose;
    // 从写字板搜索时，定位可能先于画布恢复尺寸，旧视野不再适用。
    this.hiddenCenter = undefined;
    const viewport = this.gfx.viewport;
    const zoom = viewport.zoom, frame = projections.get(this.canvas);
    const center: [number, number] = [p.x + p.width / 2, p.y + p.height / 2];
    if (frame) {
      const { bounds } = frame;
      const fixed = frame.fixed.slice();
      if (frame.header) fixed.push(frame.header);
      const w = p.width * zoom, h = p.height * zoom;
      const row = frame.navigationRow;
      if (row) {
        // 导航实框仍避开整卡。行内空白只需避开标题文字，给长标题底行留出空间。
        const view = this.gfx.view.get(card.item.id);
        const title = view instanceof ReferenceCard && view.querySelector(".reference-card > strong");
        let inset = 0;
        if (title) {
          const rect = title.parentElement!.getBoundingClientRect();
          const text = new Range();
          text.selectNodeContents(title);
          const line = text.getBoundingClientRect();
          // 离屏卡片可能保留旧缩放，按本次高度换算。没有可测文字时避开整行。
          if (rect.height && line.height) inset = Math.floor((line.top - rect.top) * h / rect.height);
        }
        fixed.push(new DOMRect(row.left, row.top - inset, row.width, row.height));
      }
      const wanted = new DOMRect(bounds.left + (bounds.width - w) / 2, bounds.top + (bounds.height - h) / 2, w, h);
      const whole = fitOverlay(bounds, fixed, wanted);
      // 整卡放不下时让标题留在可读区域，卡片尺寸和缩放保持不变，仍可平移阅读下半部。
      if (!whole.box) {
        wanted.x = bounds.left + Math.max(0, (bounds.width - w) / 2);
        wanted.y = bounds.top;
        wanted.width = Math.min(bounds.width, w);
        wanted.height = Math.min(h, fitOverlay(bounds, fixed, wanted).room);
      }
      const slot = whole.box ?? fitOverlay(bounds, fixed, wanted).box;
      if (slot) {
        // 原生视口要等 ResizeObserver 才丢弃隐藏时的尺寸，宿主已是当前整列宽度。
        const canvas = this.canvas.getBoundingClientRect();
        center[0] += (canvas.width / 2 - (slot.left - bounds.left + w / 2)) / zoom;
        center[1] += (canvas.height / 2 - (slot.top - bounds.top + h / 2)) / zoom;
      }
    }
    viewport.setViewport(zoom, center, !matchMedia("(prefers-reduced-motion: reduce)").matches);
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
    if (!this.previewTimer) this.previewTimer = window.setTimeout(() => this.flushPreview(), 100);
  };

  private flushPreview() {
    clearTimeout(this.previewTimer);
    this.previewTimer = 0;
    if (this.composing || !this.page) return;
    const id = this.page.id.slice(5);
    const draft = this.queue?.protectedBody(id);
    if (!draft) return;
    try { this.previews?.draft(id, draft.generation, exportPreview(this.page)); }
    catch { /* 提取失败不改变正文保存状态，提交后按版本重新生成。 */ }
  }

  private trim() {
    const idle = this.recent.filter(id => id !== this.pageId && !this.queue?.protectedBody(id.slice(5)));
    for (const id of idle.slice(0, -2)) this.release(id);
  }

  private release(id: string) {
    const store = this.stores.get(id);
    if (!store || !this.scene) return;
    store.spaceDoc.off("update", this.onBody);
    store.dispose();
    this.stores.delete(id);
    const index = this.recent.indexOf(id);
    if (index >= 0) this.recent.splice(index, 1);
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
  hideInactive(canvas: boolean, board: boolean) {
    if (!canvas) {
      if (this.quick.id) this.resetTool();
      this.editor.std.event.active = false;
    }
    const page = this.paper.querySelector("page-editor");
    if (page && !board) page.std.event.active = false;
  }
  closePage(flush = true) {
    if (flush) this.flushPreview();
    this.reading++;
    this.queue?.boundary();
    this.paper.replaceChildren();
    this.page = undefined;
    this.trim();
    if (this.originalId) {
      this.versions.delete(this.originalId);
      this.originalId = undefined;
      this.events.original();
    }
  }
  syncReadOnly() {
    this.trim();
    if (this.scene) this.previews?.forgetSettled(this.scene.cards);
    for (const [id, store] of this.stores) store.readonly = !!this.queue?.recovering(id.slice(5), "body");
  }
  async show(id: string, settled?: Draft) {
    if (!this.queue || !this.scene) return;
    const card = this.scene.cards.find(c => c.id === id);
    if (!card) return;
    if (this.pageId === card.body.id && this.versions.get(card.body.id) === card.body.versionId) return;
    this.closePage(settled?.card !== id);
    const reading = this.reading;
    let store = this.stores.get(card.body.id);
    if (store && this.versions.get(card.body.id) !== card.body.versionId) {
      this.release(card.body.id);
      store = undefined;
    }
    if (store) {
      await window.forkwise.readResearch({ ...this.queue.scope, type: "body.access", id, version: card.body.versionId });
      if (reading !== this.reading || this.abort.signal.aborted || this.stores.get(card.body.id) !== store) return;
    } else {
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
      if (local) this.previews?.draft(id, local.generation, exportPreview(store));
      store.spaceDoc.on("update", this.onBody);
    }
    const old = this.recent.indexOf(card.body.id);
    if (old >= 0) this.recent.splice(old, 1);
    this.recent.push(card.body.id);
    store.readonly = this.queue.recovering(id, "body");
    this.page = store;
    this.trim();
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
    const apply = old.canvas.digest === scene.canvas.digest || await this.settleGesture(scene, command);
    // 暂停时入队会立即返回，画布上的动作要留到确切的确认到达，才能从下一笔的比较基准移除。
    if (confirmed) this.pendingGestures.delete(confirmed);
    if (!apply) return;
    // 退出编辑后文字仍可能在队列中，甚至刚由 settleGesture 收口。保留旧画布和摘要，
    // 避免把另一端的改写合进本地稿，再把混合结果作为下一次续写的起点。
    const editor = this.canvas.querySelector("edgeless-text-editor");
    const editing = editor?.element.id ?? this.caption?.model.id;
    if (scene.canvas.digest !== old.canvas.digest && (this.pendingGestures.size || this.changed && editing) &&
        this.queue?.conflictsWithQueuedText(old, scene, this.pendingGestures, this.board.spaceDoc, this.changed ? editing : undefined)) return;
    this.scene = scene;
    for (const card of old.cards) {
      if (scene.cards.some(c => c.id === card.id)) continue;
      if (this.pageId === card.body.id) this.closePage();
      this.release(card.body.id);
    }
    for (const item of scene.cards) {
      const id = item.body.id;
      if (this.pageId === id || !this.stores.has(id) || this.versions.get(id) === item.body.versionId ||
          command?.type === "body.edit" && command.id === item.id) continue;
      const draft = this.queue?.protectedBody(item.id);
      if (!draft || draft === settled) this.release(id);
    }
    // 快速保存可能早于合并刷新。只从仍对应本次回执的编辑页提取，不能借用下一稿。
    if (this.previewTimer && command?.type === "body.edit" && this.page?.id === "body:" + command.id &&
        settled && this.queue?.protectedBody(command.id) === settled) this.flushPreview();
    this.directory(scene, settled, command?.type === "body.edit" ? command.id : undefined);
    if (scene.canvas.digest !== old.canvas.digest) {
      // 同源外部改写也会触发 renderComplete。以实际回灌的版本为准，不能当成本地输入。
      if (editor && this.textSessions.has(editor)) {
        const saved = scene.drawings.find(row => row.id === editing);
        if (saved) this.textSessions.set(editor, saved.native);
      }
      Y.applyUpdate(this.board.spaceDoc, decodeBytes(scene.canvas.state), remote);
      if (command?.type === "history.undo" || command?.type === "history.redo") {
        // 撤销后残留的 ID 会让上游把重做后的再次点选当作同一选区。
        const selection = this.gfx.selection;
        if (selection.selectedIds.some(id => !this.gfx.getElementById(id))) {
          selection.set(selection.surfaceSelections.flatMap(group => {
            const ids = group.elements.filter(id => this.gfx.getElementById(id));
            if (ids.length === group.elements.length) return [group];
            return ids.length ? [new SurfaceSelection(group.blockId, ids, group.editing, group.inoperable)] : [];
          }));
        }
      }
      // 标题增高与在途拖动合并时，原生时钟决定暂时显示哪一组姿势和标签。
      // 下一笔从实际合并帧比较；已受保护的原始手势与确认版本均不改写。
      const frame = this.pendingGestures.size ? this.boardFrame(scene) : undefined;
      if (this.quick.id) frame?.drawings.delete(this.quick.id);
      if (frame && editing) {
        // 前一笔回执不提交正在编辑的文字，也不能把中间输入并入下一笔比较基准。
        const prior = this.pendingFrame?.drawings.get(editing) ?? scene.drawings.find(d => d.id === editing)?.native;
        if (prior) frame.drawings.set(editing, prior);
        else frame.drawings.delete(editing);
      }
      this.pendingFrame = frame;
    } else if (!this.pendingGestures.size) this.pendingFrame = undefined;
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
    this.trim();
    this.redraw();
  }
  dispose() {
    this.previews?.dispose();
    this.caption?.draft?.doc?.destroy();
    this.caption = undefined;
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

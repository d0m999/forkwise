import { canvasTools } from "./canvas-tools";
import { ViewExtensionManager } from "@blocksuite/affine/ext-loader";
import { getInternalViewExtensions } from "@blocksuite/affine/extensions/view";
import { EmbedDocViewExtension } from "@blocksuite/affine-block-embed-doc/view";
import { SlashMenuViewExtension } from "@blocksuite/affine-widget-slash-menu/view";
import { LinkedDocViewExtension } from "@blocksuite/affine-widget-linked-doc/view";
import { LinkViewExtension } from "@blocksuite/affine-gfx-link/view";
import { TemplateViewExtension } from "@blocksuite/affine-gfx-template/view";
import { ParagraphViewExtension } from "@blocksuite/affine-block-paragraph/view";
import { BlockViewExtension, GfxBlockComponent } from "@blocksuite/std";
import { GfxControllerIdentifier } from "@blocksuite/std/gfx";
import { Text } from "@blocksuite/store";
import type { EmbedLinkedDocModel, ParagraphBlockModel } from "@blocksuite/affine-model";
import { html } from "lit";
import { literal } from "lit/static-html.js";
import { of } from "rxjs";
import * as Y from "yjs";
import { EdgelessEditor } from "../.upstream/affine/packages/frontend/core/src/blocksuite/editors/edgeless-editor";
import { PageEditor } from "../.upstream/affine/packages/frontend/core/src/blocksuite/editors/page-editor";
import { initDocFromProps } from "../.upstream/affine/packages/frontend/core/src/blocksuite/initialization";
import { WorkspaceImpl } from "../.upstream/affine/packages/frontend/core/src/modules/workspace/impls/workspace";

customElements.define("page-editor", PageEditor);
customElements.define("edgeless-editor", EdgelessEditor);
const views = new ViewExtensionManager(getInternalViewExtensions().filter(
  view => view !== EmbedDocViewExtension && view !== SlashMenuViewExtension && view !== LinkedDocViewExtension &&
    view !== LinkViewExtension && view !== TemplateViewExtension,
));

views.configure(ParagraphViewExtension, { getPlaceholder: () => "在这里写正文…" });

// 保留原生引用模型和拖动行为，仅显示当前正文的只读摘录。
class ReferenceCard extends GfxBlockComponent<EmbedLinkedDocModel> {
  override renderGfxBlock() {
    const id = this.model.props.pageId;
    const body = this.store.workspace.getDoc(id)?.getStore({ id });
    if (!body) return null;
    const first = body.root?.children.find(block => block.flavour === "affine:note")?.children[0];
    const text = first?.flavour === "affine:paragraph" ? (first as ParagraphBlockModel).props.text : null;
    const prefix = text?.sliceToDelta(0, 80).map(part => part.insert).join("") ?? "";
    const excerpt = text && text.length > 80
      ? prefix.replace(/[+−-]?[0-9.,]+$|[\uD800-\uDBFF]$/u, "") + "…"
      : prefix;
    return html`<article class="reference-card">
      <strong>未命名卡片</strong>
      <p>${excerpt || "双击卡片，开始写正文"}</p>
    </article>`;
  }
}
customElements.define("fw-reference-card", ReferenceCard);

export function mountEditors(canvas: HTMLElement, paper: HTMLElement) {
  const rootDoc = new Y.Doc({ guid: "workspace" });
  const workspace = new WorkspaceImpl({
    id: "temporary", rootDoc, projectedTitles$: of({}),
    inventory$: of({
      ready: true, cacheToken: 1, clocks: {},
      docs: ["canvas", "body:1"].map(docId => ({ docId, timestamp: Date.now(), lifecycle: null, lifecycleChangedAt: null })),
    }),
  });
  const unavailable = () => { throw new Error("当前工作台仅支持一张临时卡片"); };
  workspace.createDoc = workspace.removeDoc = unavailable;
  workspace.meta.addDocMeta = workspace.meta.removeDocMeta = unavailable;
  workspace.meta.setDocMeta = () => {};
  const board = workspace.getDoc("canvas")!.getStore({ id: "canvas" });
  const body = workspace.getDoc("body:1")!.getStore({ id: "body:1" });
  initDocFromProps(body);
  let cardId: string;
  board.load(() => {
    const root = board.addBlock("affine:page", { title: new Text() });
    const surface = board.addBlock("affine:surface", {}, root);
    cardId = board.addBlock("affine:embed-linked-doc", {
      pageId: body.id, style: "horizontal", xywh: "[-150,-84,300,168]",
    }, surface);
    board.history.undoManager.clear();
  });
  // 仅保护这张尚无重建入口的临时卡，其他图形仍由 Edgeless 正常编辑。
  const remove = board.deleteBlock.bind(board);
  board.deleteBlock = (model, options) => {
    if ((typeof model === "string" ? model : model.id) !== cardId) remove(model, options);
  };
  const editor = document.createElement("edgeless-editor");
  editor.doc = board;
  editor.specs = [...canvasTools(views.get("edgeless")), BlockViewExtension("affine:embed-linked-doc", literal`fw-reference-card`)];
  canvas.replaceChildren(editor);
  const selection = editor.std.get(GfxControllerIdentifier).selection;
  const guardCanvas = (event: KeyboardEvent | ClipboardEvent) => {
    if (selection.editing) return;
    if (event instanceof KeyboardEvent && event.key.toLowerCase() === "e" &&
        !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.stopImmediatePropagation();
      return;
    }
    if (!selection.has(cardId)) return;
    if (event instanceof KeyboardEvent && event.key !== "Backspace" && event.key !== "Delete" &&
        !((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "x")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  canvas.addEventListener("keydown", guardCanvas, true);
  canvas.addEventListener("cut", guardCanvas, true);
  const page = document.createElement("page-editor");
  page.doc = body;
  page.specs = views.get("page");
  paper.replaceChildren(page);
  const changes = body.slots.blockUpdated.subscribe(() => canvas.querySelector<ReferenceCard>("fw-reference-card")?.requestUpdate());
  return () => {
    canvas.removeEventListener("keydown", guardCanvas, true);
    canvas.removeEventListener("cut", guardCanvas, true);
    changes.unsubscribe();
    editor.remove();
    page.remove();
    workspace.dispose();
    rootDoc.destroy();
  };
}

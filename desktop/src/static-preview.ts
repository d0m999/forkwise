import { HtmlAdapter } from "@blocksuite/affine-shared/adapters";
import { ThemeProvider, type ThemeService } from "@blocksuite/affine-shared/services";
import { AssetsManager, MemoryBlobCRUD, Slice, type Store } from "@blocksuite/store";
import DOMPurify from "dompurify";
import { decodeBytes } from "./blocks";
import { imageIds, limitPreview, quantity, type Preview } from "./preview-slice";

export function exportPreview(store: Store) {
  const note = store.getModelsByFlavour("affine:note")[0];
  if (!note) throw new Error("PREVIEW_MISSING");
  const transformer = store.getTransformer();
  try {
    const slice = Slice.fromModels(store, note.children.slice(0, 17));
    const source = transformer.sliceToSnapshot(slice);
    if (!source) throw new Error("PREVIEW_MISSING");
    return limitPreview(source);
  } finally { transformer[Symbol.dispose](); }
}

// 从后往前提取连续文本区间，保留其中的加粗等行内格式。不能把百分号单独换到下一行。
function protectNumbers(fragment: DocumentFragment) {
  for (const paragraph of fragment.querySelectorAll("p,h1,h2,h3,h4,h5,h6,pre,figcaption,li,td")) {
    const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
    const nodes: { node: Node; start: number; end: number }[] = [];
    let text = "";
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest("p,h1,h2,h3,h4,h5,h6,pre,figcaption,li,td") !== paragraph) continue;
      const start = text.length;
      text += node.textContent;
      nodes.push({ node, start, end: text.length });
    }
    for (const match of [...text.matchAll(quantity)].reverse()) {
      const end = match.index + match[0].length;
      const a = nodes.find(n => n.end > match.index)!, b = nodes.find(n => n.end >= end)!;
      const range = document.createRange();
      range.setStart(a.node, match.index - a.start);
      range.setEnd(b.node, end - b.start);
      const amount = document.createElement("span");
      amount.className = "preview-quantity";
      amount.append(range.extractContents());
      range.insertNode(amount);
    }
  }
}

export class StaticPreview {
  private readonly transformer;
  private readonly adapter;

  constructor(board: Store, theme: ThemeService) {
    this.transformer = board.getTransformer();
    const services = board.provider.container.clone();
    services.addImpl(ThemeProvider, theme);
    this.adapter = new HtmlAdapter(this.transformer, services.provider());
  }

  async render({ snapshot, truncated }: Preview, thumbnails: Record<string, string>) {
    const blob = new MemoryBlobCRUD();
    for (const id of imageIds(snapshot)) {
      // 即使缺图也让上游导出图注。空 Blob 仅用于确定占位位置，永远不作为图片展示。
      const bytes = thumbnails[id] ? decodeBytes(thumbnails[id]) : new Uint8Array();
      await blob.set(id, new Blob([bytes], { type: "image/png" }));
    }
    const assets = new AssetsManager({ blob });
    // 只在送给 HTML 转换器的副本中替换附件。卡面不打开或下载原件。
    const content = structuredClone(snapshot.content);
    const pending = [...content];
    while (pending.length) {
      const block = pending.pop()!;
      pending.push(...block.children);
      if (block.flavour === "affine:attachment") {
        const name = String(block.props.name || "");
        block.flavour = "affine:paragraph";
        block.props = { type: "text", text: { "$blocksuite:internal:text$": true, delta: [{ insert: "📎 " + name }] } };
      }
    }
    const note = { type: "block" as const, id: "preview", flavour: "affine:note", props: {}, children: content };
    const { file } = await this.adapter.fromSliceSnapshot({ snapshot: { ...snapshot, content: [note] }, assets });
    const fragment = DOMPurify.sanitize(file, {
      RETURN_DOM_FRAGMENT: true, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
      ALLOWED_TAGS: ["p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "div", "span", "ul", "ol", "li",
        "a", "input", "figure", "img", "mark", "strong", "b", "em", "i", "pre", "code", "u", "del", "s", "blockquote",
        "table", "tbody", "tr", "td"],
      ALLOWED_ATTR: ["src", "title", "start", "alt", "checked"],
    });
    if (!fragment) throw new Error("PREVIEW_UNAVAILABLE");
    for (const box of fragment.querySelectorAll("input")) box.replaceWith(box.hasAttribute("checked") ? "☑ " : "☐ ");
    for (const image of fragment.querySelectorAll("img")) {
      if (image.title) {
        const caption = document.createElement("figcaption");
        caption.textContent = image.title;
        image.after(caption);
      }
      const id = image.getAttribute("src")?.match(/^assets\/([a-zA-Z0-9_-]+)\.png$/)?.[1];
      if (id && Object.hasOwn(thumbnails, id)) image.src = "data:image/png;base64," + thumbnails[id];
      else image.replaceWith("▧");
    }
    protectNumbers(fragment);
    const body = document.createElement("section");
    body.className = "card-preview";
    body.dataset.truncated = String(truncated);
    body.append(fragment);
    return body;
  }

  dispose() { this.transformer[Symbol.dispose](); }
}

export function fitPreview(body: HTMLElement) {
  const rect = body.getBoundingClientRect();
  let cut = false;
  for (const span of body.querySelectorAll<HTMLElement>(".preview-quantity")) {
    const limit = span.closest("td")?.getBoundingClientRect() ?? rect;
    const box = span.getBoundingClientRect();
    const omit = box.bottom > rect.bottom + 0.5 || box.right > limit.right + 0.5 || span.scrollWidth > span.clientWidth;
    span.toggleAttribute("data-omit", omit);
    cut ||= omit;
  }
  body.toggleAttribute("data-clipped", cut || body.scrollHeight > body.clientHeight);
}

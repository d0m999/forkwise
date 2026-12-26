import * as Y from "yjs";
import type { Block } from "../../backend/src/mapping/contracts";
import { blockPlainText } from "../../backend/src/mapping/body-text";

// BlockSuite 0.27.5 的原生块使用 sys:* 表达身份与父子顺序，prop:* 表达内容。
// 富文本保留完整 Delta，避免把格式变化误当成一次没有变化的纯文本保存。
export type NativeBlock = Y.Map<unknown>;
export type Blocks = Y.Map<NativeBlock>;
export function requireNative(ok: unknown): asserts ok {
  if (!ok) throw new Error("NATIVE_MISMATCH");
}
export function children(block: NativeBlock) {
  const list = block.get("sys:children");
  requireNative(list instanceof Y.Array);
  return list as Y.Array<string>;
}
export function elements(surface: NativeBlock) {
  const box = surface.get("prop:elements");
  requireNative(box instanceof Y.Map && box.get("type") === "$blocksuite:internal:native$");
  const values = box.get("value");
  requireNative(values instanceof Y.Map);
  return values as Y.Map<NativeBlock>;
}

export function tree(doc: Y.Doc) {
  const blocks = doc.getMap<NativeBlock>("blocks");
  requireNative(doc.share.size === 1 && !doc.store.pendingDs && !doc.store.pendingStructs);
  const roots = Array.from(blocks.values()).filter(b => b.get("sys:flavour") === "affine:page");
  const root = roots[0];
  requireNative(roots.length === 1 && root);
  const title = root.get("prop:title");
  requireNative(title instanceof Y.Text && title.length === 0);
  const [surfaceId, noteId] = children(root).toArray();
  const surface = blocks.get(surfaceId!);
  requireNative(surface?.get("sys:flavour") === "affine:surface");
  for (const [key, value] of blocks) {
    requireNative(typeof key === "string" && key.length > 0 && key.length <= 160 &&
      value instanceof Y.Map && value.get("sys:id") === key);
  }
  return { blocks, root, surface, note: noteId && blocks.get(noteId) };
}

export function plain(value: unknown): unknown {
  if (value instanceof Y.Text) {
    const delta = value.toDelta();
    for (const run of delta) {
      requireNative(typeof run.insert === "string" && !run.attributes?.reference);
      if (run.attributes?.link) requireNative(/^https?:\/\//i.test(run.attributes.link));
    }
    return { delta };
  }
  if (value instanceof Y.Map) return Object.fromEntries([...value].map(([key, field]) => [key, plain(field)]));
  if (value instanceof Y.Array) return value.toArray().map(plain);
  requireNative(!(value instanceof Y.AbstractType) && !(value instanceof Y.Doc));
  return value;
}

export function projectBody(doc: Y.Doc) {
  const { blocks, root, note, surface } = tree(doc);
  requireNative(note && note.get("sys:flavour") === "affine:note" && children(root).length === 2 &&
    children(surface).length === 0 && elements(surface).size === 0);
  const visited = new Set([root, note, surface]);
  const result: Block[] = [];
  function walk(parent: NativeBlock, parentId?: string) {
    for (const id of children(parent)) {
      const block = blocks.get(id);
      requireNative(block && !visited.has(block));
      visited.add(block);
      const flavour = block.get("sys:flavour");
      requireNative(typeof flavour === "string" && /^affine:(paragraph|list|code|divider|table|image)$/.test(flavour));
      const props = Object.fromEntries([...block].filter(([key]) => key.startsWith("prop:"))
        .map(([key, value]) => [key.slice(5), plain(value)]));
      const text = block.get("prop:text");
      const type = flavour === "affine:paragraph" ? (props.type === "text" ? "text" : String(props.type))
        : flavour === "affine:list" ? "listItem" : flavour.slice(7);
      const mapped: Block = { id, type, ...(parentId ? { parentId } : {}), native: { flavour, props } };
      if (["affine:paragraph", "affine:list", "affine:code"].includes(flavour)) {
        requireNative(text instanceof Y.Text);
        mapped.text = text.toString();
        mapped.inlineId = id;
      }
      if (flavour === "affine:image") {
        requireNative(typeof props.sourceId === "string" && props.sourceId && typeof props.caption === "string");
        mapped.assetId = props.sourceId;
        mapped.caption = props.caption;
      }
      if (flavour === "affine:table") {
        const cells = block.get("prop:cells");
        requireNative(cells instanceof Y.Map);
        const ordered = (what: string) => {
          const entries = block.get("prop:" + what);
          requireNative(entries instanceof Y.Map);
          return Array.from(entries.keys()).sort((a, b) =>
            String(entries.get(a).get("order")).localeCompare(String(entries.get(b).get("order"))));
        };
        const cols = ordered("columns");
        mapped.rows = ordered("rows").map(row => cols.map(col => ({ text: cells.get(row + ":" + col)?.get("text")?.toString() ?? "" })));
      }
      result.push(mapped);
      walk(block, id);
    }
  }
  walk(note);
  requireNative(result.length && visited.size === blocks.size);
  return result;
}

// S04 卡面只展示轻量文字摘录。完整正文和媒体仍按正文身份读取。
export function cardExcerpt(blocks: Block[]) {
  let text = "";
  for (const block of blocks) {
    const piece = blockPlainText(block).trim();
    if (!piece) continue;
    text += (text ? " " : "") + piece.slice(0, 250);
    if (text.length > 240) break;
  }
  const points = Array.from(text);
  if (points.length <= 120) return text;
  return points.slice(0, 120).join("").replace(/[+−-]?[0-9.,]+$/u, "") + "…";
}

export function projectDrawing(id: string, shape: NativeBlock) {
  const data = plain(shape) as Record<string, unknown>;
  requireNative(shape instanceof Y.Map && data.id === id &&
    (data.type === "shape" || data.type === "brush" || data.type === "highlighter"));
  // 新图形的这三个可选属性在原生图中可能为 undefined，命令经过 JSON 时会省略它们。
  if (data.type === "shape") {
    for (const key of ["text", "textHorizontalAlign", "textVerticalAlign"]) {
      if (data[key] === undefined) delete data[key];
    }
  }
  return data;
}

export function projectDrawings(doc: Y.Doc) {
  const values = elements(tree(doc).surface);
  return new Map([...values].map(([id, shape]) => [id, projectDrawing(id, shape)]));
}

export function decodeBytes(encoded: string) {
  return Uint8Array.from(atob(encoded), letter => letter.charCodeAt(0));
}
export function encodeBytes(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 16384) text += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(text);
}

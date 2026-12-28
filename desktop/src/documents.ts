import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { generateKeyBetween } from "fractional-indexing";
import * as Y from "yjs";
import type { Card } from "../../backend/src/mapping/contracts";
import { children, editableTables, elements, plain, projectBody, projectDrawing, projectDrawings, requireNative, tree, type NativeBlock } from "./blocks";
import type { Drawing } from "./commands";
import type { NativeInput } from "./native-chain";

type Tip = { state: Uint8Array; digest: string; seq: number };
export const xywh = (p: Card["item"]["pose"]) => JSON.stringify([p.x, p.y, p.width, p.height]);

// 在服务端只使用 Yjs，不加载依赖浏览器的视图。结构对应 AFFiNE 376e3df4
// 的 initDocFromProps、ImageBlockSchema 和 EmbedLinkedDocBlockSchema。
function add(doc: Y.Doc, parent: NativeBlock | null, id: string, flavour: string, version: number, props: Record<string, unknown>) {
  const block = new Y.Map<unknown>();
  doc.getMap("blocks").set(id, block);
  block.set("sys:id", id);
  block.set("sys:flavour", "affine:" + flavour);
  block.set("sys:version", version);
  block.set("sys:children", new Y.Array<string>());
  for (const [key, value] of Object.entries(props)) block.set("prop:" + key, value);
  if (parent) children(parent).push([id]);
  return block;
}

const noteStyle = {
  borderRadius: 8, borderSize: 4, borderStyle: "none", shadowType: "--affine-note-shadow-box",
};
function seed(doc: Y.Doc, page: boolean) {
  const root = add(doc, null, randomUUID(), "page", 2, { title: new Y.Text() });
  const box = new Y.Map<unknown>();
  box.set("type", "$blocksuite:internal:native$");
  box.set("value", new Y.Map());
  add(doc, root, randomUUID(), "surface", 5, { elements: box });
  if (page) {
    const note = add(doc, root, randomUUID(), "note", 1, {
      xywh: "[0,0,498,92]", index: "a0", hidden: false, displayMode: "both", lockedBySelf: false,
      edgeless: new Y.Map([["style", new Y.Map<unknown>(Object.entries(noteStyle))]]),
      background: new Y.Map([["light", "#ffffff"], ["dark", "#252525"]]),
    });
    add(doc, note, randomUUID(), "paragraph", 1, { type: "text", text: new Y.Text(), collapsed: false });
  }
}

function fromBase64(data: string) {
  const bytes = Buffer.from(data, "base64");
  requireNative(bytes.length && bytes.toString("base64") === data);
  return bytes;
}

export function pageUpdate(card: Card, base: Tip | undefined, input?: { update: string; blocks: Record<string, unknown>[] } | Tip) {
  const doc = new Y.Doc();
  try {
    if (base) Y.applyUpdate(doc, base.state);
    const vector = Y.encodeStateVector(doc);
    let bytes: Uint8Array | undefined;
    if (!input) seed(doc, true);
    else if ("state" in input) {
      // 恢复保留原块身份与富文本，向当前链追加一次变化，不倒拨版本或复用被删除的 Yjs 结构。
      const source = new Y.Doc();
      try {
        Y.applyUpdate(source, input.state);
        const target = doc.getMap<NativeBlock>("blocks");
        target.clear();
        for (const [id, block] of tree(source).blocks) target.set(id, block.clone());
      } finally { source.destroy(); }
    } else {
      const shell = () => {
        const { root, surface, note } = tree(doc);
        const fixed = (note as NativeBlock).toJSON();
        delete fixed["sys:children"];
        return [root.toJSON(), surface.toJSON(), fixed];
      };
      const previous = shell();
      requireNative(editableTables(doc));
      bytes = fromBase64(input.update);
      Y.applyUpdate(doc, bytes);
      requireNative(editableTables(doc));
      const next = shell();
      // 已有正文若尚无样式，BlockSuite 首次挂载会严格补齐 NoteBlockSchema 默认值。
      if (!("prop:edgeless" in previous[2]!) && isDeepStrictEqual(next[2]!["prop:edgeless"], { style: noteStyle })) {
        previous[2]!["prop:edgeless"] = { style: noteStyle };
      }
      requireNative(isDeepStrictEqual(previous, next));
    }
    const blocks = projectBody(doc);
    if (input && "blocks" in input) requireNative(isDeepStrictEqual(blocks, input.blocks));
    return { blocks, native: { doc: card.body.id, bytes: bytes ?? Y.encodeStateAsUpdate(doc, vector), previous: base?.digest ?? "" } };
  } finally { doc.destroy(); }
}

function nextIndex(doc: Y.Doc) {
  const { surface, blocks } = tree(doc);
  const keys = [...children(surface)].map(id => blocks.get(id)?.get("prop:index") as string);
  for (const value of elements(surface).values()) keys.push(value.get("index") as string);
  return generateKeyBetween(keys.sort().at(-1) ?? null, null);
}

export function newAnnotation(doc: Y.Doc, item: string, pose: Card["item"]["pose"]) {
  const fields = {
    id: item, type: "shape", index: nextIndex(doc), xywh: xywh(pose), seed: 1, rotate: 0, shapeType: "rect",
    shapeStyle: "General", fillColor: "#ffe6a0", filled: true, strokeColor: "#ce9028", strokeWidth: 2,
    strokeStyle: "solid", radius: 0.12, roughness: 1.4, fontSize: 16, fontFamily: "blocksuite:surface:Inter",
    fontWeight: "400", fontStyle: "normal", textAlign: "center", color: "#533e1d", textResizing: 1,
    maxWidth: false, shadow: null, padding: [8, 12],
  };
  elements(tree(doc).surface).set(item, new Y.Map<unknown>(Object.entries(fields)));
}

export function verifyBoard(doc: Y.Doc, cards: Iterable<Pick<Card, "item"> & { body: { id: string } }>,
  drawings: ReadonlyMap<string, Drawing>, changed?: ReadonlySet<string>) {
  const { root, surface, blocks } = tree(doc);
  const refs = new Set(children(surface));
  const cardIds = new Set(refs);
  requireNative(children(root).length === 1 && refs.size === children(surface).length && blocks.size === refs.size + 2);
  for (const card of cards) {
    const ref = blocks.get(card.item.id);
    requireNative(ref && refs.delete(card.item.id) && ref.get("sys:flavour") === "affine:embed-linked-doc" &&
      ref.get("prop:pageId") === card.body.id && ref.get("prop:xywh") === xywh(card.item.pose) &&
      ref.get("prop:style") === "horizontal" && children(ref).length === 0);
  }
  requireNative(refs.size === 0);
  const native = elements(surface);
  requireNative(native.size === drawings.size);
  for (const id of changed ?? drawings.keys()) {
    const shape = native.get(id);
    const drawing = drawings.get(id);
    if (!drawing && !shape) continue;
    requireNative(!blocks.has(id) && drawing && shape && isDeepStrictEqual(projectDrawing(id, shape), drawing.native));
    if (drawing.kind !== "connector") requireNative(drawing.native.xywh === xywh(drawing.item.pose));
  }
  // 端点对象可能单独被删，即使线的原生字段没变，也必须按当时的画布核对绑定。
  for (const drawing of drawings.values()) {
    if (drawing.kind !== "connector") continue;
    const { source, target } = drawing.native;
    for (const end of [source, target]) {
      if (!end.id) continue;
      if (cardIds.has(end.id)) requireNative(end.position?.some(n => n === 0 || n === 1));
      else requireNative(drawings.get(end.id)?.kind === "shape");
    }
  }
  return native;
}

// 保留已挂载的根和 surface。只回放当次改变的引用和图形，否则 Edgeless
// 持有的根会失效，虽有已恢复的块，用户却看不到卡片。
export function restoreBoard(doc: Y.Doc, state: Uint8Array) {
  const original = new Y.Doc();
  try {
    Y.applyUpdate(original, state);
    const src = tree(original);
    const dst = tree(doc);
    const oldRefs = children(dst.surface);
    const refs = children(src.surface).toArray();
    const wanted = new Set(refs);
    doc.transact(() => {
      for (const id of oldRefs.toArray()) if (!wanted.has(id)) dst.blocks.delete(id);
      for (const id of refs) {
        const block = src.blocks.get(id)!;
        const target = dst.blocks.get(id);
        if (!target) dst.blocks.set(id, block.clone());
        else if (target.get("prop:xywh") !== block.get("prop:xywh")) target.set("prop:xywh", block.get("prop:xywh"));
      }
      if (!isDeepStrictEqual(oldRefs.toArray(), refs)) {
        oldRefs.delete(0, oldRefs.length);
        oldRefs.insert(0, refs);
      }
      const from = elements(src.surface);
      const to = elements(dst.surface);
      for (const id of to.keys()) if (!from.has(id)) to.delete(id);
      for (const [id, shape] of from) {
        const current = to.get(id);
        if (!current) { to.set(id, shape.clone()); continue; }
        for (const key of current.keys()) if (!shape.has(key)) current.delete(key);
        for (const [key, value] of shape) {
          if (isDeepStrictEqual(plain(value), plain(current.get(key)))) continue;
          current.set(key, value instanceof Y.AbstractType ? value.clone() : value);
        }
      }
    });
  } finally { original.destroy(); }
}

type CanvasRef = Pick<Card, "item"> & { body: { id: string } };
export function changeRef(doc: Y.Doc, before: CanvasRef | null, after: CanvasRef | null) {
  const { blocks, surface } = tree(doc);
  if (!before && after) {
    add(doc, surface, after.item.id, "embed-linked-doc", 1, {
      index: nextIndex(doc), xywh: xywh(after.item.pose), pageId: after.body.id,
      style: "horizontal", rotate: 0, lockedBySelf: false, caption: null, footnoteIdentifier: null,
    });
  } else if (before && !after) {
    const list = children(surface);
    list.delete(list.toArray().indexOf(before.item.id), 1);
    blocks.delete(before.item.id);
  } else if (after) {
    blocks.get(after.item.id)!.set("prop:xywh", xywh(after.item.pose));
  }
}

// 原生工具产生的候选只允许改变声明的几何或绘图，其余字段逐一核对。
export function applyDrawing(doc: Y.Doc, update: string, move?: Pick<Card, "item"> & { labels: ReadonlyMap<string, number[]> }) {
  const shell = () => {
    const { blocks, surface } = tree(doc);
    const snapshot = blocks.toJSON();
    delete snapshot[surface.get("sys:id") as string]["prop:elements"];
    if (move) snapshot[move.item.id]["prop:xywh"] = xywh(move.item.pose);
    return snapshot;
  };
  const before = shell();
  const original = projectDrawings(doc);
  Y.applyUpdate(doc, fromBase64(update));
  requireNative(isDeepStrictEqual(before, shell()));
  if (move) {
    const actual = projectDrawings(doc);
    // 原生监听可能已更新标签，也可能尚未执行。只接受原框或由原绑定独立重算出的新框。
    for (const [id, expected] of move.labels) {
      if (isDeepStrictEqual(actual.get(id)?.labelXYWH, expected)) original.get(id)!.labelXYWH = expected;
    }
    requireNative(isDeepStrictEqual(original, actual));
  }
}

export function canvasUpdate(base: Tip | undefined, edit: (doc: Y.Doc) => void, work?: Y.Doc): NativeInput {
  const doc = work ?? new Y.Doc();
  try {
    if (base && !work) Y.applyUpdate(doc, base.state);
    const updates: Uint8Array[] = [];
    doc.on("update", data => updates.push(data));
    if (!base) seed(doc, false);
    edit(doc);
    requireNative(updates.length);
    return { doc: "canvas", bytes: Y.mergeUpdates(updates), previous: base?.digest ?? "" };
  } finally { doc.destroy(); }
}

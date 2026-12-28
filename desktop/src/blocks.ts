import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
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

// 旧投影的字段、次序和空值处理参与不可变历史哈希。只在显示时转换，不追改旧版本。
function nestedTable(block: NativeBlock) {
  if (!["rows", "columns", "cells"].some(group => block.has("prop:" + group))) return;
  const cells = block.get("prop:cells");
  requireNative(cells instanceof Y.Map);
  const ordered = (what: string) => {
    const entries = block.get("prop:" + what);
    requireNative(entries instanceof Y.Map);
    return Array.from(entries.keys()).sort((a, b) =>
      String(entries.get(a).get("order")).localeCompare(String(entries.get(b).get("order"))));
  };
  return { rows: ordered("rows"), columns: ordered("columns"), cells };
}

// 旧表可能缺轴。显示或对比时先找回仍有内容的格子，只给完全空的轴补一个位置。
function visibleNestedTable(block: NativeBlock) {
  const table = nestedTable(block);
  if (!table) return;
  const { rows, columns, cells } = table;
  for (const key of cells.keys()) {
    const [row, column] = key.split(":");
    if (!rows.includes(row!)) rows.push(row!);
    if (!columns.includes(column!)) columns.push(column!);
  }
  if (!rows.length) rows.push("empty");
  if (!columns.length) columns.push("empty");
  return table;
}

// 旧版按三个嵌套 Map 投影，额外属性仍是原件的一部分。历史读取与撤重做沿用该投影。
// 新编辑只能接收能无损交给当前 Page 的表格，提交时基版和结果都须满足。
export function editableTables(doc: Y.Doc) {
  for (const block of doc.getMap<NativeBlock>("blocks").values()) {
    if (block.get("sys:flavour") !== "affine:table" || !block.has("prop:cells")) continue;
    for (const [key, value] of block) {
      if (!key.startsWith("prop:") || ["prop:rows", "prop:columns", "prop:cells"].includes(key)) continue;
      if (/^prop:(rows|columns|cells)\./.test(key) || value instanceof Y.Map) return false;
    }
    for (const [group, identity] of [["rows", "rowId"], ["columns", "columnId"]]) {
      const entries = block.get("prop:" + group);
      if (!(entries instanceof Y.Map)) return false;
      for (const [id, item] of entries) {
        if (!id || /[.:]/.test(id) || !(item instanceof Y.Map)) return false;
        for (const [key, value] of item) {
          if (key === identity && value === id || key === "order" && typeof value === "string") continue;
          if (key === "backgroundColor" && typeof value === "string") continue;
          if (group === "columns" && key === "width" && Number.isFinite(value)) continue;
          return false;
        }
      }
    }
    const cells = block.get("prop:cells");
    if (!(cells instanceof Y.Map)) return false;
    for (const [key, item] of cells) {
      if (!/^[^.:]+:[^.:]+$/.test(key) || !(item instanceof Y.Map)) return false;
      for (const [field, value] of item) {
        if (field !== "text" || !(value instanceof Y.Text || typeof value === "string")) return false;
      }
    }
  }
  return true;
}

// TableBlockSchema.isFlatData 将每个叶子存成 prop:rows.<id>.order 等独立键。
function flatTable(block: NativeBlock) {
  const rows = new Map<string, string>(), columns = new Map<string, string>();
  const cells = new Map<string, Y.Text>();
  for (const [key, value] of block) {
    if (!key.startsWith("prop:")) continue;
    requireNative(!(value instanceof Y.Map));
    const parts = key.slice(5).split(".");
    const [group, id, field] = parts;
    if (group === "rows" || group === "columns") {
      requireNative(parts.length === 3 && id && !id.includes(":") && field);
      const prefix = "prop:" + group + "." + id + ".";
      const identity = group === "rows" ? "rowId" : "columnId";
      const order = block.get(prefix + "order");
      requireNative(block.get(prefix + identity) === id && typeof order === "string" && order);
      if (field === "backgroundColor") requireNative(value === undefined || typeof value === "string");
      else if (group === "columns" && field === "width") requireNative(value === undefined || Number.isFinite(value));
      else requireNative(field === identity || field === "order");
      (group === "rows" ? rows : columns).set(id, order);
    } else if (group === "cells") {
      requireNative(parts.length === 3 && id && field === "text" && value instanceof Y.Text);
      cells.set(id, value);
    }
  }
  requireNative(rows.size && columns.size);
  for (const key of cells.keys()) {
    const [row, column, extra] = key.split(":");
    requireNative(row && column && extra === undefined && rows.has(row) && columns.has(column));
  }
  const ordered = (axis: Map<string, string>) => [...axis].sort(([, a], [, b]) => a === b ? 0 : a > b ? 1 : -1);
  return { rows: ordered(rows).map(([id]) => id), columns: ordered(columns).map(([id]) => id), cells };
}

export function editorPage(bytes: Uint8Array, blocks?: Block[]) {
  if (blocks && !blocks.some(b => b.type === "table" && Object.hasOwn((b.native as { props: object }).props, "rows"))) {
    return { bytes, blocks, readOnly: false as const };
  }
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, bytes);
    if (!editableTables(doc)) return { bytes, blocks: blocks ?? projectBody(doc), readOnly: true as const };
    let changed = false;
    for (const block of tree(doc).blocks.values()) {
      if (block.get("sys:flavour") !== "affine:table") continue;
      const table = visibleNestedTable(block);
      if (!table) continue;
      const { rows, columns, cells } = table;
      for (const [group, axis, identity] of [["rows", rows, "rowId"], ["columns", columns, "columnId"]] as const) {
        const entries = block.get("prop:" + group) as Y.Map<NativeBlock>;
        // 旧键允许缺失、重复，且 localeCompare 与上游顺序不同。按旧显示顺序确定性重排。
        const keys = generateNKeysBetween(null, null, axis.length);
        axis.forEach((id, i) => {
          const prefix = "prop:" + group + "." + id + ".";
          block.set(prefix + identity, id);
          block.set(prefix + "order", keys[i]);
          for (const [field, value] of entries.get(id) ?? []) {
            if (field !== identity && field !== "order") block.set(prefix + field, value);
          }
        });
        block.delete("prop:" + group);
      }
      for (const row of rows) for (const column of columns) {
        const id = row + ":" + column;
        const text = cells.get(id)?.get("text");
        block.set("prop:cells." + id + ".text", text instanceof Y.Text ? text.clone() : new Y.Text(text?.toString() ?? ""));
      }
      block.delete("prop:cells");
      changed = true;
    }
    return { bytes: changed ? Y.encodeStateAsUpdate(doc) : bytes, blocks: projectBody(doc), readOnly: false as const };
  } finally { doc.destroy(); }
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
      const nested = flavour === "affine:table" ? nestedTable(block) : undefined;
      let entries = [...block].filter(([key]) => key.startsWith("prop:"));
      if (flavour === "affine:table" && !nested) {
        // 可选样式清空后为 undefined，JSON 命令也会略去这个键。固定键序便于比较同一内容。
        entries = entries.filter(([, value]) => value !== undefined).sort(([a], [b]) => a === b ? 0 : a > b ? 1 : -1);
      }
      const props = Object.fromEntries(entries.map(([key, value]) => [key.slice(5), plain(value)]));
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
        const table = nested ?? flatTable(block);
        mapped.rows = table.rows.map(row => table.columns.map(col => {
          const cell = table.cells.get(row + ":" + col);
          return { text: (nested ? cell?.get("text") : cell)?.toString() ?? "" };
        }));
      }
      result.push(mapped);
      walk(block, id);
    }
  }
  walk(note);
  requireNative(result.length && visited.size === blocks.size);
  return result;
}

// 版本对比保留每格位置和文字格式，不能沿用画布上的纯文字摘录。
export function bodyDetails(doc: Y.Doc, projected: Block[]) {
  const blocks = tree(doc).blocks;
  const richText = (text: unknown) => {
    if (!(text instanceof Y.Text)) return text?.toString() ?? "";
    return text.toDelta().map((run: { insert: string; attributes?: Record<string, unknown> }) => {
      const flags = Object.entries(run.attributes ?? {}).map(([key, value]) => value === true ? key
        : key + "=" + (typeof value === "object" ? JSON.stringify(value) : value));
      return flags.length ? "〔" + flags.join(", ") + "〕" + run.insert + "〔/〕" : run.insert;
    }).join("");
  };
  const describe = (block: Block) => {
    const native = blocks.get(block.id)!;
    if (block.type === "image") {
      const size = ["width", "height"].filter(key => native.has("prop:" + key))
        .map(key => key + "=" + native.get("prop:" + key));
      return "🖼 " + block.assetId + (block.caption ? " · " + block.caption : "") + (size.length ? " 〔" + size.join(", ") + "〕" : "");
    }
    if (block.type === "table") {
      const nested = visibleNestedTable(native);
      const { rows, columns, cells } = nested ?? flatTable(native);
      const style = (group: string, id: string, field: string) => nested
        ? (native.get("prop:" + group) as Y.Map<NativeBlock>).get(id)?.get(field)
        : native.get("prop:" + group + "." + id + "." + field);
      return "[table]\n" + rows.map((row, r) => columns.map((col, c) => {
        const cell = cells.get(row + ":" + col);
        const details = ["R" + (r + 1) + "C" + (c + 1)];
        const rowColor = style("rows", row, "backgroundColor");
        const colColor = style("columns", col, "backgroundColor");
        const width = style("columns", col, "width");
        if (rowColor !== undefined) details.push("row.backgroundColor=" + rowColor);
        if (colColor !== undefined) details.push("column.backgroundColor=" + colColor);
        if (width !== undefined) details.push("width=" + width);
        return "〔" + details.join(", ") + "〕" + richText(nested ? cell?.get("text") : cell);
      }).join("\n")).join("\n");
    }
    const text = native.get("prop:text");
    if (!(text instanceof Y.Text)) return block.type;
    let label = block.type;
    if (block.type === "listItem") {
      label = String(native.get("prop:type"));
      if (label === "todo") label += ", checked=" + native.get("prop:checked");
    } else if (block.type === "code") {
      for (const field of ["language", "wrap", "caption"]) {
        if (native.has("prop:" + field)) label += ", " + field + "=" + native.get("prop:" + field);
      }
    }
    return (label === "text" ? "" : "[" + label + "] ") + richText(text);
  };
  // projectBody 按父块在先的顺序遍历。缩进也属于内容，不能把嵌套列表看成平级列表。
  const levels = new Map<string, number>();
  return projected.map(block => {
    const level = typeof block.parentId === "string" ? levels.get(block.parentId)! + 1 : 0;
    levels.set(block.id, level);
    const indent = "  ".repeat(level);
    const text = describe(block);
    return indent ? indent + text.replaceAll("\n", "\n" + indent) : text;
  }).join("\n");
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

export function nextIndex(doc: Y.Doc) {
  const { surface, blocks } = tree(doc);
  const keys = [...children(surface)].map(id => blocks.get(id)?.get("prop:index") as string);
  for (const value of elements(surface).values()) keys.push(value.get("index") as string);
  return generateKeyBetween(keys.sort().at(-1) ?? null, null);
}

export function projectDrawing(id: string, shape: NativeBlock) {
  const data = plain(shape) as Record<string, unknown>;
  requireNative(shape instanceof Y.Map && data.id === id &&
    (data.type === "shape" || data.type === "brush" || data.type === "highlighter" || data.type === "connector" || data.type === "text"));
  if (data.type === "text") requireNative(shape.get("text") instanceof Y.Text);
  if (data.type === "connector") {
    for (const key of ["text", "labelXYWH", "rough", "labelConstraints", "labelDisplay", "labelOffset"]) {
      if (data[key] === undefined) delete data[key];
    }
  }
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

// 删除后撤销会重建同编号的文字。Y.Text 自身的身份不随字符的增删或格式变化而改变。
export function textDeleted(state: string, origin: Y.ID) {
  return Y.isDeleted(Y.decodeUpdate(decodeBytes(state)).ds, origin);
}

export function decodeBytes(encoded: string) {
  return Uint8Array.from(atob(encoded), letter => letter.charCodeAt(0));
}
export function encodeBytes(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 16384) text += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(text);
}

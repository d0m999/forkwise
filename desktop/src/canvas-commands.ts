import { ConnectorElementModel, FontWeight, TextElementModel } from "@blocksuite/affine-model";
import { generateKeyBetween, type GfxController } from "@blocksuite/std/gfx";
import * as Y from "yjs";
import { nextLayerOrder, type LayerOperation } from "../../backend/src/mapping/layer-algorithm";
import { elements, tree } from "./blocks";
import type { Research } from "./commands";
import type { Translate } from "./preferences";
import { projections } from "./canvas-overlays";

interface Clip {
  fields: Record<string, unknown>;
  text?: ReturnType<Y.Text["toDelta"]>;
  center: [number, number];
  last?: { id: string; x: number; y: number; zoom: number; cx: number; cy: number; count: number };
}

// 在同一研究内重建编辑器时延续剪贴板。切换研究、失权时由工作台清空。
export interface CanvasClipboard { value?: Clip }

export class CanvasCommands {
  private pointer?: [number, number];
  constructor(private gfx: GfxController, private canvas: HTMLElement, signal: AbortSignal,
    private clipboard: CanvasClipboard) {
    window.addEventListener("pointermove", e => {
      this.pointer = [e.clientX, e.clientY];
    }, { capture: true, signal });
  }

  private snapshot(id: string): Clip {
    const model = this.gfx.surface!.getElementById(id)!;
    const fields = structuredClone(model.yMap.toJSON());
    const { x, y, w, h } = model.elementBound;
    const clip: Clip = { fields, center: [x + w / 2, y + h / 2] };
    const text = model.yMap.get("text");
    if (text instanceof Y.Text) clip.text = text.toDelta();
    if (model instanceof ConnectorElementModel) {
      // D330 单独复制连线时脱开原端点，在复制当时把相对锚点换为世界坐标。
      fields.source = { position: [...model.absolutePath[0]!] };
      fields.target = { position: [...model.absolutePath.at(-1)!] };
    }
    return clip;
  }

  private insert(clip: Clip, duplicate: boolean) {
    const { viewport, doc } = this.gfx;
    const values = elements(tree(doc.spaceDoc).surface);
    // 剪切已作为删除保存，旧身份仅供撤销使用。粘贴恢复绘图内容并分配新的存储身份。
    const id = crypto.randomUUID();
    const fields = structuredClone(clip.fields);
    let dx = 24, dy = 24;
    if (!duplicate) {
      const box = projections.get(this.canvas)!.bounds;
      const p = this.pointer;
      const point: [number, number] = p && p[0] >= box.left && p[0] < box.right && p[1] >= box.top && p[1] < box.bottom
        ? p : [box.left + box.width / 2, box.top + box.height / 2];
      const [x, y] = viewport.toModelCoordFromClientCoord(point);
      const { zoom, centerX: cx, centerY: cy } = viewport, last = clip.last;
      const count = last && values.has(last.id) && last.x === x && last.y === y && last.zoom === zoom && last.cx === cx && last.cy === cy
        ? last.count + 1 : 0;
      clip.last = { id, x, y, zoom, cx, cy, count };
      dx = x - clip.center[0] + count * 24;
      dy = y - clip.center[1] + count * 24;
    }
    if (fields.type === "connector") {
      for (const key of ["source", "target"]) {
        const { position } = fields[key] as { position: [number, number] };
        fields[key] = { position: [position[0] + dx, position[1] + dy] };
      }
      const label = fields.labelXYWH;
      if (Array.isArray(label)) fields.labelXYWH = [label[0] + dx, label[1] + dy, label[2], label[3]];
    } else {
      const [x, y, w, h] = JSON.parse(String(fields.xywh));
      fields.xywh = JSON.stringify([x + dx, y + dy, w, h]);
    }
    if (clip.text) {
      const text = new Y.Text();
      text.applyDelta(clip.text);
      fields.text = text;
    }
    fields.id = id;
    fields.index = this.gfx.layer.generateIndex();
    doc.transact(() => values.set(id, new Y.Map(Object.entries(fields))));
    this.gfx.selection.set({ elements: [id], editing: false });
  }

  items(scene: Research, t: Translate, notice: (message: string) => void) {
    const selected = this.gfx.selection.selectedIds;
    const source = selected.length === 1 ? scene.drawings.find(row => row.id === selected[0]) : undefined;
    const shape = source?.kind === "shape" && !source.attachment;
    const copy = [];
    if (source && (shape || source.kind === "connector")) {
      const id = source.id;
      const connected = shape && scene.drawings.some(row => row.kind === "connector" &&
        (row.native.source.id === id || row.native.target.id === id));
      copy.push({ key: "x", label: t("剪切到剪贴板", "Cut to clipboard"), disabled: connected, run: () => {
        this.clipboard.value = this.snapshot(id);
        this.gfx.selection.clear();
        this.gfx.surface!.deleteElement(id);
      } }, { key: "c", label: t("复制到剪贴板", "Copy to clipboard"), run: () => { this.clipboard.value = this.snapshot(id); } },
      { key: "d", label: t("复制副本", "Duplicate"), run: () => this.insert(this.snapshot(id), true) });
    }
    copy.push({ key: "v", label: t("粘贴", "Paste"), run: () => {
      if (this.clipboard.value) this.insert(this.clipboard.value, false);
      else notice(t("当前研究没有可粘贴的内容。", "Nothing to paste in this project."));
    } });
    const layer = [];
    if (source && shape) {
      const nodes = [...scene.cards.map(c => c.item), ...scene.drawings.flatMap(row => row.kind === "shape" ? [row.item] : [])]
        .flatMap(item => {
          const model = this.gfx.getElementById(item.id);
          return model && "index" in model ? [{ id: item.id, pose: item.pose, index: model.index }] : [];
        })
        .sort((a, b) => a.index < b.index ? -1 : a.index === b.index ? 0 : 1);
      const keys = new Map(nodes.map(node => [node.id, node.index]));
      const operations: [LayerOperation, string][] = [
        ["front", t("置顶", "Bring to front")], ["forward", t("前移一层", "Bring forward")],
        ["backward", t("后移一层", "Send backward")], ["back", t("置底", "Send to back")],
      ];
      for (const [operation, label] of operations) {
        const order = nextLayerOrder(nodes, new Set(selected), operation);
        const at = order.indexOf(source.id);
        layer.push({ label, disabled: nodes[at]?.id === source.id, run: () => {
          const index = generateKeyBetween(keys.get(order[at - 1]!) ?? null, keys.get(order[at + 1]!) ?? null);
          this.gfx.updateElement(source.id, { index });
        } });
      }
    }
    const model = source && !this.gfx.selection.editing && this.gfx.getElementById(source.id);
    const text = model instanceof TextElementModel ? {
      bold: model.fontWeight === FontWeight.Bold,
      toggle: () => this.gfx.updateElement(model.id, {
        fontWeight: model.fontWeight === FontWeight.Bold ? FontWeight.Regular : FontWeight.Bold,
      }),
    } : undefined;
    return { copy, layer, text };
  }
}

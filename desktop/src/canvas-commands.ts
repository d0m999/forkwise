import { ConnectorElementModel } from "@blocksuite/affine-model";
import { generateKeyBetween, type GfxController } from "@blocksuite/std/gfx";
import * as Y from "yjs";
import { nextLayerOrder, type LayerOperation } from "../../backend/src/mapping/layer-algorithm";
import { elements, tree } from "./blocks";
import type { Research } from "./commands";
import type { Translate } from "./preferences";
import { projections } from "./canvas-overlays";

interface Clip {
  id: string;
  fields: Record<string, unknown>;
  text?: ReturnType<Y.Text["toDelta"]>;
  center: [number, number];
  cut: boolean;
  last?: { x: number; y: number; zoom: number; cx: number; cy: number; count: number };
}

// 只在本次打开的研究内保留原生绘图。离开研究、失权或重建编辑器时随宿主一起释放。
export class CanvasCommands {
  private clip?: Clip;
  private pointer?: [number, number];
  constructor(private gfx: GfxController, private canvas: HTMLElement, signal: AbortSignal) {
    window.addEventListener("pointermove", e => {
      this.pointer = [e.clientX, e.clientY];
    }, { signal });
  }

  private snapshot(id: string, cut: boolean): Clip {
    const model = this.gfx.surface!.getElementById(id)!;
    const fields = structuredClone(model.yMap.toJSON());
    const { x, y, w, h } = model.elementBound;
    const clip: Clip = { id, fields, center: [x + w / 2, y + h / 2], cut };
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
    const id = clip.cut && !values.has(clip.id) ? clip.id : crypto.randomUUID();
    const fields = structuredClone(clip.fields);
    let dx = 24, dy = 24;
    if (!duplicate) {
      const box = projections.get(this.canvas)!.bounds;
      const p = this.pointer;
      const point: [number, number] = p && p[0] >= box.left && p[0] < box.right && p[1] >= box.top && p[1] < box.bottom
        ? p : [box.left + box.width / 2, box.top + box.height / 2];
      const [x, y] = viewport.toModelCoordFromClientCoord(point);
      const { zoom, centerX: cx, centerY: cy } = viewport, last = clip.last;
      const count = last && last.x === x && last.y === y && last.zoom === zoom && last.cx === cx && last.cy === cy
        ? last.count + 1 : 0;
      clip.last = { x, y, zoom, cx, cy, count };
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
      copy.push({ label: t("剪切到剪贴板", "Cut to clipboard"), disabled: connected, run: () => {
        this.clip = this.snapshot(id, true);
        this.gfx.selection.clear();
        this.gfx.surface!.deleteElement(id);
      } }, { label: t("复制到剪贴板", "Copy to clipboard"), run: () => { this.clip = this.snapshot(id, false); } },
      { label: t("复制副本", "Duplicate"), run: () => this.insert(this.snapshot(id, false), true) });
    }
    copy.push({ label: t("粘贴", "Paste"), run: () => {
      if (this.clip) this.insert(this.clip, false);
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
    return { copy, layer };
  }
}

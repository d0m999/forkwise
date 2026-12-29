import { ConnectorElementModel, ConnectorMode, ShapeElementModel, ShapeType } from "@blocksuite/affine-model";
import { Bound, getBoundFromPoints, PointLocation, rotatePoints } from "@blocksuite/global/gfx";
import { SurfaceBlockModel } from "@blocksuite/std/gfx";
import * as Y from "yjs";
import type { Card } from "../../backend/src/mapping/contracts";
import { ConnectorPathGenerator, PathGenerator } from "../.upstream/affine/blocksuite/affine/gfx/connector/src/connector-manager";
import { decodeBytes, elements, encodeBytes, requireNative, tree } from "./blocks";
import { Endpoint, type Drawing, type Operation, type Research } from "./commands";
import type { CaptionEnds } from "./recovery";

export function offsetDrawing(fields: Record<string, unknown>, dx: number, dy: number) {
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
}

function connectorPath(cards: Iterable<Pick<Card, "item">>, drawings: ReadonlyMap<string, Drawing>,
  originalPoses?: ReadonlyMap<string, Card["item"]["pose"]>) {
  const poses = new Map(Array.from(cards, c => [c.item.id, c.item.pose]));
  let surface: SurfaceBlockModel | undefined;
  const options = (id: string) => ({ id, yMap: new Y.Map<unknown>(), model: surface ??= new SurfaceBlockModel(), stashedStore: new Map(), onChange() {} });
  function endpoint(id: string) {
    const shape = drawings.get(id);
    const pose = originalPoses?.get(id) ?? poses.get(id) ?? shape?.item?.pose;
    requireNative(pose && (!shape || shape.kind === "shape"));
    const model = new ShapeElementModel(options(id));
    model.xywh = new Bound(pose.x, pose.y, pose.width, pose.height).serialize();
    if (shape) {
      const type = Object.values(ShapeType).find(type => type === (shape.native.shapeType ?? ShapeType.Rect));
      const rotation = shape.native.rotate ?? 0;
      requireNative(type && typeof rotation === "number" && Number.isFinite(rotation));
      model.shapeType = type;
      model.rotate = rotation;
    }
    return model;
  }
  function bounds(model: ShapeElementModel | null) {
    if (!model) return null;
    const box = Bound.deserialize(model.xywh);
    return model.rotate ? getBoundFromPoints(rotatePoints(box.points, box.center, model.rotate)) : box;
  }
  return (row: Extract<Drawing, { kind: "connector" }>, nativePath = false) => {
    const { source, target, mode } = row.native;
    requireNative(mode === ConnectorMode.Straight || mode === ConnectorMode.Orthogonal || mode === ConnectorMode.Curve);
    const line = new ConnectorElementModel(options(row.id));
    const start = source.id ? endpoint(source.id) : null;
    const end = target.id ? endpoint(target.id) : null;
    const connection = ({ id, position }: typeof source) => ({ ...(id ? { id } : {}), ...(position ? { position } : {}) });
    line.source = connection(source);
    line.target = connection(target);
    // 折线的上游入口通过 DOMRect 取外框。在 Node 用相同的锚点、旋转外框和原生折线路由。
    const offlineOrthogonal = !nativePath && mode === ConnectorMode.Orthogonal;
    line.mode = offlineOrthogonal ? ConnectorMode.Straight : mode;
    ConnectorPathGenerator.updatePath(line, null, id => id === source.id ? start : end);
    requireNative(line.absolutePath.length >= 2);
    if (offlineOrthogonal) {
      const points = new PathGenerator().generateOrthogonalConnectorPath({
        startPoint: line.absolutePath[0]!, endPoint: line.absolutePath[1]!, startBound: bounds(start), endBound: bounds(end),
      });
      line.mode = mode;
      ConnectorPathGenerator.updatePath(line, points.map(p => new PointLocation(p)));
    }
    return line;
  };
}

export function absoluteEnds(line: ConnectorElementModel): CaptionEnds {
  const path = line.absolutePath, start = path[0]!, end = path.at(-1)!;
  return [[start[0]!, start[1]!], [end[0]!, end[1]!]];
}

export function captionEnds(scene: Research, row: Extract<Drawing, { kind: "connector" }>) {
  // 浏览器直接走原生路径，未指定锚点的折线由上游选择两侧最近的一对。
  return absoluteEnds(connectorPath(scene.cards, new Map(scene.drawings.map(d => [d.id, d])))(row, true));
}

// 用未挂入任何文档的原生几何模型重放路径，不让待验的 Yjs 增量决定标签位置。
export function movedLabels(doc: Y.Doc, cards: Iterable<Pick<Card, "item">>, drawings: ReadonlyMap<string, Drawing>,
  moved: ReadonlySet<string>, originalPoses?: ReadonlyMap<string, Card["item"]["pose"]>) {
  const labels = new Map<string, number[]>();
  if (!moved.size) return labels;
  const shapes = elements(tree(doc).surface);
  const path = connectorPath(cards, drawings, originalPoses);
  for (const row of drawings.values()) {
    if (row.kind !== "connector") continue;
    const { source, target, labelDisplay, labelOffset, labelXYWH } = row.native;
    if (!(source.id && moved.has(source.id) || target.id && moved.has(target.id))) continue;
    const text = shapes.get(row.id)?.get("text");
    if (!(text instanceof Y.Text && text.length) || labelDisplay === false || !labelXYWH) continue;
    const distance = labelOffset && typeof labelOffset === "object" && "distance" in labelOffset ? labelOffset.distance : 0.5;
    // 旧折线的越界偏移也会随原生切换路径留在直线或曲线上。移动按终点重算，保留历史偏移。
    requireNative(typeof distance === "number" && Number.isFinite(distance) && distance >= 0 &&
      Array.isArray(labelXYWH) && labelXYWH.length === 4 && labelXYWH.every(Number.isFinite));
    const line = path(row);
    const [cx, cy] = line.getPointByOffsetDistance(Math.min(distance, 1));
    const [, , width, height] = labelXYWH;
    const next = [cx - width / 2, cy - height / 2, width, height];
    requireNative(next.every(Number.isFinite));
    if (!next.every((n, i) => Object.is(n, labelXYWH[i]))) labels.set(row.id, next);
  }
  return labels;
}

// 前笔确认时，服务可能额外移动了批注或增高了卡。后笔只改样式时沿用已确认框；
// 后笔拖标签、切路径或改绑时，按用户选择和最终姿势投影。其余字段仍由服务逐项核对。
export function rebaseDrawingLabels(scene: Research, op: Extract<Operation, { type: "canvas.draw" }>,
  poses: ReadonlyMap<string, Card["item"]["pose"]>, vector: Uint8Array, previous?: ReadonlyMap<string, number[]>) {
  const rows = new Map(scene.drawings.map(d => [d.id, d]));
  const moved = new Set<string>();
  for (const [id, before] of poses) {
    const after = rows.get(id)?.item?.pose ?? scene.cards.find(c => c.item.id === id)?.item.pose;
    if (after && (before.x !== after.x || before.y !== after.y || before.width !== after.width || before.height !== after.height)) moved.add(id);
  }
  if (!moved.size) return op;
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, decodeBytes(scene.canvas.state));
    const intermediate = previous ?? movedLabels(doc, scene.cards, rows, moved, poses);
    Y.applyUpdate(doc, decodeBytes(op.update));
    const shapes = elements(tree(doc).surface);
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const drawings = op.drawings.map(change => {
      const { id, value } = change;
      const row = rows.get(id), line = shapes.get(id);
      if (!value || !line || row?.kind !== "connector") return change;
      const { source, target, mode, labelXYWH, labelOffset } = row.native;
      if (!same(line.get("source"), value.source) || !same(line.get("target"), value.target) || line.get("mode") !== value.mode ||
          !Array.isArray(labelXYWH) || !Array.isArray(value.labelXYWH) ||
          !same(value.labelXYWH.slice(2), labelXYWH.slice(2)) || !same(line.get("labelOffset"), value.labelOffset)) return change;
      const start = Endpoint.safeParse(value.source), end = Endpoint.safeParse(value.target);
      if (!start.success || !end.success) return change;
      if (!(start.data.id && moved.has(start.data.id) || end.data.id && moved.has(end.data.id))) return change;
      let box = labelXYWH;
      const actual = line.get("labelXYWH");
      if (same(value.source, source) && same(value.target, target) && value.mode === mode && same(value.labelOffset, labelOffset)) {
        // 上游拖标用最近点，按偏移反算会丢末位。只比较前一帧原值和已确认框，不放宽相等判定。
        if (!same(value.labelXYWH, intermediate.get(id)) || !same(actual, labelXYWH)) return change;
      } else {
        if (!same(actual, value.labelXYWH) && !same(actual, labelXYWH)) return change;
        rows.set(id, { ...row, native: { ...row.native, mode: value.mode, labelOffset: value.labelOffset,
          source: start.data, target: end.data } });
        box = movedLabels(doc, scene.cards, rows, moved).get(id) ?? labelXYWH;
        if (!same(actual, box)) line.set("labelXYWH", box);
      }
      return { id, value: { ...value, labelXYWH: box } };
    });
    return { ...op, drawings, update: encodeBytes(Y.encodeStateAsUpdate(doc, vector)) };
  } finally { doc.destroy(); }
}

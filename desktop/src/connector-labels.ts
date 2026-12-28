import { ConnectorElementModel, ConnectorMode, ShapeElementModel, ShapeType } from "@blocksuite/affine-model";
import { Bound, getBoundFromPoints, PointLocation, rotatePoints } from "@blocksuite/global/gfx";
import { SurfaceBlockModel } from "@blocksuite/std/gfx";
import * as Y from "yjs";
import type { Card } from "../../backend/src/mapping/contracts";
import { ConnectorPathGenerator, PathGenerator } from "../.upstream/affine/blocksuite/affine/gfx/connector/src/connector-manager";
import { elements, requireNative, tree } from "./blocks";
import type { Drawing } from "./commands";

// 用未挂入任何文档的原生几何模型重放路径，不让待验的 Yjs 增量决定标签位置。
export function movedLabels(doc: Y.Doc, cards: Iterable<Pick<Card, "item">>, drawings: ReadonlyMap<string, Drawing>,
  moved: ReadonlySet<string>) {
  const labels = new Map<string, number[]>();
  if (!moved.size) return labels;
  const shapes = elements(tree(doc).surface);
  const poses = new Map(Array.from(cards, c => [c.item.id, c.item.pose]));
  let surface: SurfaceBlockModel | undefined;
  const options = (id: string) => ({ id, yMap: new Y.Map<unknown>(), model: surface ??= new SurfaceBlockModel(), stashedStore: new Map(), onChange() {} });
  function endpoint(id: string) {
    const shape = drawings.get(id);
    const pose = poses.get(id) ?? shape?.item?.pose;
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
  for (const row of drawings.values()) {
    if (row.kind !== "connector") continue;
    const { source, target, mode, labelDisplay, labelOffset, labelXYWH } = row.native;
    if (!(source.id && moved.has(source.id) || target.id && moved.has(target.id))) continue;
    const text = shapes.get(row.id)?.get("text");
    if (!(text instanceof Y.Text && text.length) || labelDisplay === false || !labelXYWH) continue;
    const distance = labelOffset && typeof labelOffset === "object" && "distance" in labelOffset ? labelOffset.distance : 0.5;
    // 旧折线可能把拐点数量也计入路径长度。沿用原生 pointAt 对越过终点的处理，不改旧偏移。
    requireNative(typeof distance === "number" && Number.isFinite(distance) && distance >= 0 &&
      (distance <= 1 || mode === ConnectorMode.Orthogonal) &&
      Array.isArray(labelXYWH) && labelXYWH.length === 4 && labelXYWH.every(Number.isFinite) &&
      (mode === ConnectorMode.Straight || mode === ConnectorMode.Orthogonal || mode === ConnectorMode.Curve));
    const line = new ConnectorElementModel(options(row.id));
    const start = source.id ? endpoint(source.id) : null;
    const end = target.id ? endpoint(target.id) : null;
    const connection = ({ id, position }: typeof source) => ({ ...(id ? { id } : {}), ...(position ? { position } : {}) });
    line.source = connection(source);
    line.target = connection(target);
    // 折线的上游入口通过 DOMRect 取外框。在 Node 用相同的锚点、旋转外框和原生折线路由。
    line.mode = mode === ConnectorMode.Orthogonal ? ConnectorMode.Straight : mode;
    ConnectorPathGenerator.updatePath(line, null, id => id === source.id ? start : end);
    requireNative(line.absolutePath.length >= 2);
    if (mode === ConnectorMode.Orthogonal) {
      const points = new PathGenerator().generateOrthogonalConnectorPath({
        startPoint: line.absolutePath[0]!, endPoint: line.absolutePath[1]!, startBound: bounds(start), endBound: bounds(end),
      });
      line.mode = mode;
      ConnectorPathGenerator.updatePath(line, points.map(p => new PointLocation(p)));
    }
    const [cx, cy] = line.getPointByOffsetDistance(distance);
    const [, , width, height] = labelXYWH;
    const next = [cx - width / 2, cy - height / 2, width, height];
    requireNative(next.every(Number.isFinite));
    if (!next.every((n, i) => Object.is(n, labelXYWH[i]))) labels.set(row.id, next);
  }
  return labels;
}

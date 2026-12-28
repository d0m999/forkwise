import { StoreExtensionManager } from "@blocksuite/affine/ext-loader";
import { getInternalStoreExtensions } from "@blocksuite/affine/extensions/store";
import { surfaceMiddlewareExtension } from "@blocksuite/affine-block-surface";
import { ConnectorElementModel, ConnectorMode } from "@blocksuite/affine-model";
import { Vec } from "@blocksuite/global/gfx";
import { connectorWatcher, connectorWatcherExtension } from "../.upstream/affine/blocksuite/affine/gfx/connector/src/connector-watcher";

const watchCanvas = surfaceMiddlewareExtension("connector-watcher", surface => {
  if (surface.store.id !== "canvas") return connectorWatcher(surface);
  const local = new Set<ConnectorElementModel>();
  function bind(line: ConnectorElementModel) {
    // updatePath 对 xywh 和 path 使用本地字段，但 labelXYWH 会写入文档。
    // 初始挂载和已确认版本回放只重算路径，不能在撤销后另起一次绘图覆盖原框。
    const hasLabel = line.hasLabel.bind(line);
    line.hasLabel = () => (!line.updatingPath || local.has(line)) && hasLabel();
    // 旧折线切换成其他路径后可能仍保存大于 1 的距离。只按终点求坐标，不回写历史。
    const position = line.getPointByOffsetDistance.bind(line);
    line.getPointByOffsetDistance = (distance = 0.5, bounds) => position(Math.min(distance, 1), bounds);
    const offset = line.getOffsetDistanceByPoint.bind(line);
    line.getOffsetDistanceByPoint = (point, bounds) => {
      const path = line.absolutePath;
      if (line.mode !== ConnectorMode.Orthogonal || path.length < 2) return offset(point, bounds);
      // 上游 Polyline.lenAtPoint 从点数开始累计。按实际最近线段从零累计，末端恰为 1。
      let total = 0, best = Infinity, distance = 0;
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1]!, b = path[i]!;
        const length = Vec.dist(a, b);
        if (!length) continue;
        const projection = Vec.nearestPointOnLineSegment(a, b, point, true);
        const gap = Vec.dist(point, projection);
        if (gap < best) {
          best = gap;
          distance = total + Vec.dist(a, projection);
        }
        total += length;
      }
      return total ? distance / total : 0.5;
    };
  }
  surface.getElementsByType("connector").forEach(bind);
  const stop = connectorWatcher(surface);
  // 在上游订阅之后登记，保证清理排在同轮路径计算微任务之后。
  const mark = (line: ConnectorElementModel) => {
    if (!local.size) queueMicrotask(() => local.clear());
    local.add(line);
  };
  const added = surface.elementAdded.subscribe(({ id, local }) => {
    const model = surface.getElementById(id);
    if (model instanceof ConnectorElementModel) {
      bind(model);
      if (local) mark(model);
    } else if (local) surface.getConnectors(id).forEach(mark);
  });
  const changed = surface.elementUpdated.subscribe(({ id, props, local }) => {
    if (!local) return;
    if (props.xywh || props.rotate) surface.getConnectors(id).forEach(mark);
    const model = surface.getElementById(id);
    if (model instanceof ConnectorElementModel && (props.mode !== undefined || props.target || props.source)) mark(model);
  });
  const blocks = surface.store.slots.blockUpdated.subscribe(event => {
    if (event.type === "update" && event.isLocal && event.props.key === "xywh") surface.getConnectors(event.id).forEach(mark);
  });
  return () => { stop(); added.unsubscribe(); changed.unsubscribe(); blocks.unsubscribe(); };
});

class DesktopStores extends StoreExtensionManager {
  override get(scope: "store") {
    return super.get(scope).map(ext => ext === connectorWatcherExtension ? watchCanvas : ext);
  }
}

// DocImpl 只依赖此配置链。未接入 AFFiNE 的应用级服务和远程 feature flag。
const value = new DesktopStores(getInternalStoreExtensions());
const config = { init: () => config, featureFlag: () => config, value };
export const getStoreManager = () => ({ config, value });

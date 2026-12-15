import { createHash } from 'node:crypto';
import { createCanvas, loadImage, Path2D } from '@napi-rs/canvas';
import { z } from 'zod';
import { gifFrameCount } from '../workers/raster-integrity.mjs';
import { endpointBounds, sidePoint } from '../mapping/container-endpoints.js';
import type { ConnectorEndpoint } from '../mapping/connector-contracts.js';
import { requireThat } from '../domain/errors.js';
import type { MediaAsset, ProjectState } from '../mapping/contracts.js';
import type { ChatModel } from './codex.js';

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const imageGrant = z.strictObject({
  images: z
    .array(z.strictObject({ itemId: z.string(), version: z.string(), poseVersion: z.string() }))
    .min(1),
  annotations: z.array(z.strictObject({itemId:z.string(),targetItemId:z.string(),version:z.string(),poseVersion:z.string(),attachmentVersion:z.string()})).optional(),
  width: z.int().positive(),
  height: z.int().positive(),
  sha256: z.hash('sha256'),
  pixelSha256: z.hash('sha256'),
});
export type ImageGrant = z.infer<typeof imageGrant>;
export type ImagePermission = (
  sample: ImageGrant & { projectId: string; model: ChatModel },
) => boolean;
export function checkImagePermission(
  allow: ImagePermission | undefined,
  projectId: string,
  model: ChatModel,
  grant: ImageGrant,
) {
  requireThat(
    allow?.({ ...grant, projectId, model }),
    'CODEX_IMAGE_CONTEXT_BLOCKED',
    '本轮模型尚未获准读取这份画布图片。',
    403,
  );
}

export const imageLayout = z.strictObject({
  revision: z.int().nonnegative(),
  lines: z.array(z.strictObject({id:z.string(),run:z.int().nonnegative(),start:z.int().nonnegative(),end:z.int().positive(),
    x:z.number().finite(),y:z.number().finite(),width:z.number().positive(),height:z.number().positive(),fontSize:z.number().positive()})).optional(),
  bounds: z.array(
    z.strictObject({
      kind: z.enum(['item', 'label']),
      id: z.string().min(1).max(160),
      x: z.number().finite(),
      y: z.number().finite(),
      width: z.number().positive().finite(),
      height: z.number().positive().finite(),
    }),
  ),
});
export type ImageLayout = z.infer<typeof imageLayout>;

type Point = { x: number; y: number };
// A connector label uses a fraction of SVG path length. Straight lines and
// elbows are exact. Sample the same cubic control points as freeLineGeometry,
// retaining a segment-sized margin for the browser's curve-length approximation.
function labelAnchor(a: Point, b: Point, path: 'straight' | 'elbow' | 'curve', fraction: number) {
  const middle = (a.x + b.x) / 2;
  const points =
    path === 'straight'
      ? [a, b]
      : path === 'elbow'
        ? [a, { x: middle, y: a.y }, { x: middle, y: b.y }, b]
        : Array.from({ length: 65 }, (_, i) => {
            const t = i / 64,
              u = 1 - t;
            return {
              x: u ** 3 * a.x + 3 * u * t * middle + t ** 3 * b.x,
              y: u * u * (u + 3 * t) * a.y + t * t * (t + 3 * u) * b.y,
            };
          });
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y));
  const margin = path === 'curve' ? 2 * Math.max(...lengths) : 0;
  let remaining = fraction * lengths.reduce((sum, n) => sum + n, 0);
  for (let i = 0; i < lengths.length; i++) {
    const length = lengths[i]!,
      p = points[i]!,
      q = points[i + 1]!;
    if (length && remaining <= length)
      return {
        x: p.x + ((q.x - p.x) * remaining) / length,
        y: p.y + ((q.y - p.y) * remaining) / length,
        margin,
      };
    remaining -= length;
  }
  return { ...b, margin };
}
export async function renderImageContext(
  state: ProjectState,
  ids: Set<string>,
  asset: (id: string) => MediaAsset,
  raisedCards: ReadonlySet<string> = new Set(),
  layout?: ImageLayout,
) {
  const allImages = state.images ?? [];
  const placements = new Set(allImages.map(row => row.item.id));
  const parents = new Map((state.attachments ?? []).flatMap(row =>
    row.target && placements.has(row.target.itemId) ? [[row.id, row.target.itemId] as const] : []));
  const whole = new Set([...ids].filter(id => placements.has(id) && !parents.has(id)));
  const base = new Set([...whole, ...[...ids].flatMap(id => parents.has(id) ? [parents.get(id)!] : [])]);
  const marks = new Set([...parents].filter(([id,parent]) => whole.has(parent) || ids.has(id)).map(([id]) => id));
  const images = allImages
    .filter((row) => base.has(row.item.id))
    .sort((a, b) => a.item.createdOrder - b.item.createdOrder);
  if (!images.length) return;
  requireThat(
    !layout || state.project.revision === layout.revision,
    'CANVAS_IMAGE_CHANGED',
    '画布布局已更新，请重新发送。',
    409,
  );
  const bounds = new Map(layout?.bounds.map((rect) => [rect.kind + ':' + rect.id, rect]));
  const left = Math.min(...images.map((i) => i.item.pose.x)),
    top = Math.min(...images.map((i) => i.item.pose.y));
  const right = Math.max(...images.map((i) => i.item.pose.x + i.item.pose.width));
  const bottom = Math.max(...images.map((i) => i.item.pose.y + i.item.pose.height));
  const scale = Math.min(1, 1536 / Math.max(right - left, bottom - top));
  const width = Math.ceil((right - left) * scale),
    height = Math.ceil((bottom - top) * scale);
  requireThat(
    width > 0 &&
      height > 0 &&
      images.every((i) => Math.min(i.item.pose.width, i.item.pose.height) * scale >= 1),
    'CANVAS_IMAGE_RANGE_UNAVAILABLE',
    '图片跨度过大，无法在一张图中保留可读的构图。',
    422,
  );
  const surface = createCanvas(width, height),
    ctx = surface.getContext('2d');
  ctx.scale(scale, scale);
  ctx.translate(-left, -top);
  const layers = [
    ...state.cards.map((card) => ({ kind: 'card' as const, item: card.item })),
    ...(state.texts ?? []),
    ...(state.shapes ?? []),
    ...(state.images ?? []),
    ...(state.strokes ?? []),
  ].sort(
    (a, b) =>
      Number(a.kind === 'card' && raisedCards.has(a.item.id)) -
        Number(b.kind === 'card' && raisedCards.has(b.item.id)) ||
      (a.item.createdOrder ?? 0) - (b.item.createdOrder ?? 0),
  );
  const first = layers.findIndex(row => base.has(row.item.id) || marks.has(row.item.id));
  const annotations: NonNullable<ImageGrant['annotations']> = [];
  for (const row of layers) {
    if (!marks.has(row.item.id) || row.kind === 'card') continue;
    const link = state.attachments!.find(a => a.id === row.item.id)!;
    annotations.push({itemId:row.item.id,targetItemId:parents.get(row.item.id)!,version:row.versionId,
      poseVersion:row.item.versionId,attachmentVersion:link.versionId});
  }
  const drawn = new Set<(typeof images)[number]>();
  for (const row of layers.slice(first)) {
    const { x, y, width: w, height: h } = row.item.pose;
    if (x >= right || y >= bottom || x + w <= left || y + h <= top) continue;
    const marked = marks.has(row.item.id);
    const parent = parents.get(row.item.id);
    if (parent && base.has(parent) && !marked && !base.has(row.item.id)) continue;
    const selected = base.has(row.item.id) || marked;
    if (
      !selected &&
      ![...drawn].some(
        ({ item: { pose: p } }) =>
          x < p.x + p.width && x + w > p.x && y < p.y + p.height && y + h > p.y,
      )
    )
      continue;
    // A mark can precede its translucent base in paint order. Once it has
    // contributed pixels, intervening masks must cover those pixels as well.
    if (row.kind === 'image' && base.has(row.item.id)) drawn.add(row);
    if (marked) drawn.add(images.find(image => image.item.id === parent)!);
    ctx.save();
    if (marked && !base.has(row.item.id)) {
      const p = images.find(image => image.item.id === parent)!.item.pose;
      ctx.beginPath();
      ctx.rect(p.x,p.y,p.width,p.height);
      ctx.clip();
    }
    ctx.translate(x, y);
    // Anonymous silhouettes only cover pixels already contributed by a selected image.
    ctx.globalCompositeOperation = selected ? 'source-over' : 'source-atop';
    ctx.fillStyle = ctx.strokeStyle = '#a3a3a3';
    function drawText(runs: readonly {text:string; bold?:boolean | undefined; color?:string | undefined}[]) {
      const lines = layout?.lines?.filter(line => line.id === row.item.id);
      requireThat(lines?.length,'CANVAS_IMAGE_MASK_UNAVAILABLE','无法读取所选批注的文字排版，请在画布打开时重试。',422);
      for (const line of lines) {
        const run = runs[line.run];
        if (!run) continue;
        const text = run.text.slice(line.start,line.end);
        ctx.font = (run.bold ? 'bold ' : '') + (row.kind === 'text' ? row.content.fontSize : line.fontSize) + 'px "Helvetica Neue", "PingFang SC", sans-serif';
        ctx.fillStyle = run.color ?? '#252933';
        ctx.textBaseline = 'middle';
        const measured = ctx.measureText(text).width;
        if (!measured) continue;
        ctx.save();
        ctx.translate(line.x-x,line.y-y+line.height/2);
        ctx.scale(line.width/measured,1);
        ctx.fillText(text,0,0);
        ctx.restore();
      }
    }
    if (row.kind === 'image') {
      const source = asset(row.content.assetId);
      const bytes = Buffer.from(source.base64, 'base64');
      requireThat(
        source.kind !== 'file' &&
          source.width &&
          source.height &&
          ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'].includes(
            source.mime,
          ),
        'CANVAS_IMAGE_FORMAT_UNAVAILABLE',
        '无法读取画布图片原件。',
        422,
      );
      let animated =
        source.mime === 'image/gif'
          ? gifFrameCount(bytes) !== 1
          : source.mime === 'image/webp'
            ? bytes.toString('ascii', 12, 16) === 'VP8X' && !!(bytes[20]! & 2)
            : false;
      if (source.mime === 'image/png') {
        for (let at = 8; at + 12 <= bytes.length; at += 12 + bytes.readUInt32BE(at)) {
          if (bytes.toString('ascii', at + 4, at + 8) === 'acTL') {
            animated = true;
            break;
          }
        }
      }
      requireThat(
        !animated,
        'CANVAS_IMAGE_FORMAT_UNAVAILABLE',
        '无法核实这张图片在画布上的静态画面。',
        422,
      );
      const bitmap = await loadImage(bytes);
      const { crop } = row.content,
        rotation = row.item.pose.rotation;
      const odd = rotation === 90 || rotation === 270,
        dw = odd ? h : w,
        dh = odd ? w : h;
      ctx.translate(w / 2, h / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'low';
      if (selected) {
        ctx.drawImage(
          bitmap,
          crop.x * bitmap.width,
          crop.y * bitmap.height,
          crop.width * bitmap.width,
          crop.height * bitmap.height,
          -dw / 2,
          -dh / 2,
          dw,
          dh,
        );
      } else {
        // Per-pixel alpha could spell out a private label. A uniform opacity
        // permits an anonymous rectangle without exposing the image's silhouette.
        const mask = createCanvas(bitmap.width, bitmap.height).getContext('2d');
        mask.drawImage(bitmap, 0, 0);
        const cx = crop.x * bitmap.width,
          cy = crop.y * bitmap.height,
          cw = crop.width * bitmap.width,
          ch = crop.height * bitmap.height;
        const sx = Math.floor(cx),
          sy = Math.floor(cy),
          sw = Math.ceil(cx + cw) - sx,
          sh = Math.ceil(cy + ch) - sy;
        const pixels = mask.getImageData(sx, sy, sw, sh).data;
        const firstAlpha = pixels[3]!;
        let uniform = true;
        for (let i = 7; i < pixels.length; i += 4) {
          if (pixels[i] !== firstAlpha) {
            uniform = false;
            break;
          }
        }
        if (uniform) {
          ctx.globalAlpha = firstAlpha / 255;
          ctx.fillRect(-dw / 2, -dh / 2, dw, dh);
        } else {
          // Interpolation can spread an opaque source pixel beyond its scaled
          // source rectangle. Measure alpha after the exact output transform.
          const projected = createCanvas(width, height).getContext('2d');
          projected.setTransform(ctx.getTransform());
          projected.imageSmoothingEnabled = ctx.imageSmoothingEnabled;
          projected.imageSmoothingQuality = ctx.imageSmoothingQuality;
          projected.drawImage(bitmap, cx, cy, cw, ch, -dw / 2, -dh / 2, dw, dh);
          const alpha = projected.getImageData(0, 0, width, height).data;
          let x0 = width,
            y0 = height,
            x1 = 0,
            y1 = 0;
          for (let y = 0; y < height; y++)
            for (let x = 0; x < width; x++) {
              if (alpha[(y * width + x) * 4 + 3]) {
                x0 = Math.min(x0, x);
                y0 = Math.min(y0, y);
                x1 = Math.max(x1, x + 1);
                y1 = Math.max(y1, y + 1);
              }
            }
          ctx.resetTransform();
          if (x1 > x0 && y1 > y0) ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        }
      }
    } else if (row.kind === 'stroke') {
      if (marked) {
        const {path,color,width,opacity} = row.content;
        ctx.globalAlpha = opacity;
        ctx.strokeStyle = ctx.fillStyle = color;
        ctx.lineWidth = width;
        ctx.lineCap = ctx.lineJoin = 'round';
        ctx.beginPath();
        if (path.length === 1) {
          ctx.arc(path[0]!.x,path[0]!.y,width/2,0,2*Math.PI);
          ctx.fill();
        } else {
          ctx.moveTo(path[0]!.x,path[0]!.y);
          for (const point of path.slice(1)) ctx.lineTo(point.x,point.y);
          ctx.stroke();
        }
      } else if (row.content.opacity > 0) {
        const r = row.content.width / 2;
        let x0 = Infinity,
          y0 = Infinity,
          x1 = -Infinity,
          y1 = -Infinity;
        for (const point of row.content.path) {
          x0 = Math.min(x0, point.x - r);
          y0 = Math.min(y0, point.y - r);
          x1 = Math.max(x1, point.x + r);
          y1 = Math.max(y1, point.y + r);
        }
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
    } else if (row.kind === 'text') {
      if (row.content.runs.some((run) => run.text.trim())) {
        const rect = bounds.get('item:' + row.item.id);
        requireThat(
          rect,
          'CANVAS_IMAGE_MASK_UNAVAILABLE',
          '无法读取画布文字的排版位置，请在画布打开时重试。',
          422,
        );
        if (marked) drawText(row.content.runs);
        else ctx.fillRect(rect.x - x, rect.y - y, rect.width, rect.height);
      }
    } else {
      const path = new Path2D();
      const shape = row.kind === 'card' ? 'card' : row.content.shapeType;
      if (shape === 'ellipse') path.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, 2 * Math.PI);
      else if (shape === 'diamond' || shape === 'triangle') {
        path.moveTo(w / 2, 0);
        if (shape === 'diamond') {
          path.lineTo(w, h / 2);
          path.lineTo(w / 2, h);
          path.lineTo(0, h / 2);
        } else {
          path.lineTo(w, h);
          path.lineTo(0, h);
        }
        path.closePath();
      } else
        path.roundRect(0, 0, w, h, shape === 'card' ? 9 : shape === 'roundedRectangle' ? 12 : 0);
      if (row.kind === 'card') ctx.fill(path);
      else {
        const polygon = shape === 'diamond' || shape === 'triangle';
        const opacity = row.content.opacity ?? 1;
        // 填充与描边重合处只应用一次不透明度。文字和遮挡区域单独绘制。
        const layer = row.content.fill && opacity > 0 && opacity < 1 ? createCanvas(width, height) : null;
        const paint = layer?.getContext('2d') ?? ctx;
        paint.save();
        if (layer) paint.setTransform(ctx.getTransform());
        else paint.globalAlpha = opacity;
        paint.strokeStyle = marked ? row.content.stroke ?? '#cbd5e1' : '#a3a3a3';
        if (row.content.fill) {
          paint.fillStyle = marked ? row.content.fill : '#a3a3a3';
          paint.fill(path);
        }
        // CSS borders sit inside the box. The polygon SVG is clipped to its container.
        if (!polygon) paint.clip(path);
        paint.lineWidth = (row.content.strokeWidth ?? 1) * (polygon ? 1 : 2);
        paint.stroke(path);
        paint.restore();
        if (layer) {
          ctx.save();
          ctx.resetTransform();
          ctx.globalAlpha = opacity;
          ctx.drawImage(layer, 0, 0);
          ctx.restore();
        }
        if (row.content.shortText.trim() && (marked || !row.content.fill || opacity < 1 || polygon || shape === 'ellipse')) {
          const rect = bounds.get('item:' + row.item.id);
          requireThat(
            rect,
            'CANVAS_IMAGE_MASK_UNAVAILABLE',
            '无法读取形状文字的排版位置，请在画布打开时重试。',
            422,
          );
          // The shape's DOM clips its text to the rounded CSS border box.
          // A polygon is drawn by a child SVG inside a rectangular DOM box.
          if (polygon) {
            ctx.beginPath();
            ctx.rect(0, 0, w, h);
            ctx.clip();
          } else ctx.clip(path);
          if (marked) drawText([{text:row.content.shortText}]);
          else ctx.fillRect(rect.x - x, rect.y - y, rect.width, rect.height);
        }
      }
    }
    ctx.restore();
  }
  // These DOM labels occupy the control layer above every content node.
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = '#a3a3a3';
  for (const connector of state.connectors ?? []) {
    if (!connector.label?.text) continue;
    const point = (end: ConnectorEndpoint) => {
      if (end.kind === 'free') return end.point;
      const box = endpointBounds(state, end);
      return box && sidePoint(box, end.side);
    };
    const a = point(connector.start),
      b = point(connector.end);
    if (!a || !b) continue;
    const label = connector.label,
      anchor = labelAnchor(a, b, connector.path ?? 'straight', label.position);
    const rect = bounds.get('label:' + connector.id);
    if (rect) {
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    } else {
      // Without live browser layout, only proceed if even the largest possible
      // label box around its path-distance anchor misses every selected image.
      const halfWidth = Math.min(140, 4 + label.text.length * label.fontSize) + anchor.margin;
      const halfHeight = 2 + label.text.length * label.fontSize * 0.7 + anchor.margin;
      requireThat(
        images.every(
          ({ item: { pose: p } }) =>
            p.x >= anchor.x + halfWidth ||
            p.x + p.width <= anchor.x - halfWidth ||
            p.y >= anchor.y + halfHeight ||
            p.y + p.height <= anchor.y - halfHeight,
        ),
        'CANVAS_IMAGE_MASK_UNAVAILABLE',
        '无法核实连线标签的排版位置，请在画布打开时重试。',
        422,
      );
    }
  }
  ctx.resetTransform();
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  const bytes = surface.toBuffer('image/png');
  const grant: ImageGrant = {
    images: images.map((i) => ({
      itemId: i.item.id,
      version: i.versionId,
      poseVersion: i.item.versionId,
    })),
    ...(annotations.length ? {annotations} : {}),
    width,
    height,
    sha256: digest(bytes),
    pixelSha256: digest(new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer)),
  };
  const sources = images.map(({item,versionId}) => ({projectId:state.project.id,itemId:item.id,version:versionId,
    title:'图片 '+item.createdOrder, bounds:{x:(item.pose.x-left)*scale,y:(item.pose.y-top)*scale,width:item.pose.width*scale,height:item.pose.height*scale}}));
  return { grant, sources, url: 'data:image/png;base64,' + bytes.toString('base64') };
}

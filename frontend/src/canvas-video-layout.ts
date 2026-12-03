import type { Viewport } from '@xyflow/react';
import { VIDEO_TITLE_HEIGHT } from './video-resize';

type Size = { width: number; height: number };
type Point = { x: number; y: number };
export type CanvasAnchor = Point & Size;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const videoToolbarHeight = (width: number) => width < 320 ? 62 : VIDEO_TITLE_HEIGHT;

export function centeredViewport(pane: Pick<HTMLElement, 'clientWidth' | 'clientHeight'>, anchor: CanvasAnchor, zoom: number): Viewport {
  return { x: pane.clientWidth / 2 - (anchor.x + anchor.width / 2) * zoom,
    y: pane.clientHeight / 2 - (anchor.y + anchor.height / 2) * zoom, zoom };
}

export function videoIntersectsPane(source: DOMRectReadOnly, pane: DOMRectReadOnly) {
  return source.left < pane.right && source.right > pane.left && source.top < pane.bottom && source.bottom > pane.top;
}

export function inlineVideoLayout(pane: Size, anchor: CanvasAnchor, viewport: Viewport, aspect: number, minHeight: number,
  enlargedAt: number | null, showingError: boolean) {
  const sourceWidth = anchor.width * viewport.zoom, sourceHeight = anchor.height * viewport.zoom;
  const scale = enlargedAt === null ? 0 : viewport.zoom / enlargedAt;
  // Preserve the existing inline enlarge action, including a square player in narrow panes.
  const enlargedWidth = Math.max(280, Math.ceil(minHeight * aspect));
  let width = Math.min(pane.width, Math.max(sourceWidth, scale * enlargedWidth));
  let header = videoToolbarHeight(width);
  let height = Math.min(pane.height, Math.max(sourceHeight, scale * (minHeight + header)));
  const small = width < 200 || height - header < minHeight;
  if (small || showingError) {
    width = Math.min(pane.width, Math.max(220, width));
    header = videoToolbarHeight(width);
    height = Math.min(pane.height, Math.max(100 + header, height));
  }
  const x = anchor.x * viewport.zoom + viewport.x + (sourceWidth - width) / 2;
  const y = anchor.y * viewport.zoom + viewport.y + (sourceHeight - height) / 2;
  const visible = x < pane.width && y < pane.height && x + width > 0 && y + height > 0;
  return { width, height, header, small,
    canEnlarge: pane.width >= 200 && pane.height >= minHeight + videoToolbarHeight(Math.min(pane.width, Math.max(sourceWidth, enlargedWidth))),
    left: visible ? clamp(x, 0, pane.width - width) : x, top: visible ? clamp(y, 0, pane.height - height) : y };
}

export function miniVideoLayout(pane: Size, toolTop: number, aspect: number, minHeight: number, position: Point | null) {
  const margin = 18;
  const bottom = Math.max(0, toolTop - margin), upper = clamp(bottom - 180, 0, 60);
  const availableWidth = Math.max(1, pane.width - 2 * margin);
  const compact = aspect >= 1 ? clamp(pane.width * .21, 280, 420) : clamp(pane.height * .44, 240, 300) * aspect;
  const targetWidth = Math.min(availableWidth, Math.max(compact, 200, Math.ceil(minHeight * aspect)));
  const availableHeight = (header: number) => Math.max(1, bottom - upper - header - VIDEO_TITLE_HEIGHT);
  // Once the aspect-fitted width needs two rows of controls, reserve both rows before fitting the picture.
  const header = videoToolbarHeight(Math.min(targetWidth, availableHeight(videoToolbarHeight(targetWidth)) * aspect));
  const pictureWidth = Math.min(targetWidth, availableHeight(header) * aspect);
  const pictureHeight = pictureWidth / aspect;
  const small = pictureWidth < 200 || pictureHeight < minHeight;
  const width = small ? Math.min(availableWidth, Math.max(200, pictureWidth)) : pictureWidth;
  const height = header + pictureHeight + VIDEO_TITLE_HEIGHT;
  const right = pane.width - margin - width, lower = bottom - height;
  return { width, height, header, small, left: clamp(position?.x ?? right, margin, right), top: clamp(position?.y ?? lower, upper, lower) };
}

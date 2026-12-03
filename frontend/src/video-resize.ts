import { useRef, useState, type PointerEvent } from 'react';
import type { CanvasVideo } from '../../backend/src/mapping/video-contracts';

import { VIDEO_TITLE_HEIGHT } from '../../backend/src/mapping/video-contracts';
export { VIDEO_TITLE_HEIGHT };
export const VIDEO_DEFAULT_SIZE = { width: 272, height: 172 };
export const videoCorners = { nw: '左上', ne: '右上', sw: '左下', se: '右下' } as const;
type Corner = keyof typeof videoCorners;
type Pose = CanvasVideo['item']['pose'];

export function useVideoResize(projectId: string | undefined, zoom: () => number,
  save: (projectId: string, value: CanvasVideo, pose: Pose) => Promise<unknown>) {
  const gesture = useRef<{
    projectId: string; value: CanvasVideo; corner: Corner; zoom: number;
    pointerId: number; element: HTMLButtonElement; x: number; y: number;
  } | null>(null);
  const [preview, setPreview] = useState<{ projectId: string; itemId: string; pose: Pose } | null>(null);

  function release() {
    const current = gesture.current;
    gesture.current = null;
    if (current?.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId);
  }

  function update(event: PointerEvent<HTMLButtonElement>, finish: boolean) {
    const current = gesture.current;
    if (!current || event.pointerId !== current.pointerId) return;
    event.stopPropagation();
    const { corner, value, zoom, x, y } = current;
    const west = corner.endsWith('w'), north = corner.startsWith('n');
    const dx = (event.clientX - x) / zoom, dy = (event.clientY - y) / zoom;
    const before = value.item.pose;
    const hasPicture = before.height > VIDEO_TITLE_HEIGHT;
    const pictureHeight = hasPicture ? before.height - VIDEO_TITLE_HEIGHT
      : before.width * (VIDEO_DEFAULT_SIZE.height - VIDEO_TITLE_HEIGHT) / VIDEO_DEFAULT_SIZE.width;
    const requestedScale = 1 + ((west ? -dx : dx) * before.width + (north ? -dy : dy) * pictureHeight)
      / (before.width ** 2 + pictureHeight ** 2);
    const minimum = Math.min(1, Math.max(40 / before.width, 30 / pictureHeight));
    const scale = Math.max(minimum, requestedScale);
    const changed = hasPicture ? scale !== 1 : requestedScale > 1;
    const width = before.width * scale, height = pictureHeight * scale + VIDEO_TITLE_HEIGHT;
    const pose = { width, height, x: west ? before.x + (before.width - width) : before.x,
      y: north ? before.y + (before.height - height) : before.y };
    const next = { projectId: current.projectId, itemId: value.item.id, pose };
    if (finish) {
      release();
      if (!changed || current.projectId !== projectId) { setPreview(null); return; }
      setPreview(next);
      void save(current.projectId, value, pose).finally(() => setPreview(previous => previous === next ? null : previous));
    } else setPreview(changed ? next : null);
  }

  return {
    preview: preview?.projectId === projectId ? preview : null,
    hasGesture: () => !!gesture.current,
    start(event: PointerEvent<HTMLButtonElement>, value: CanvasVideo, corner: Corner) {
      if (!projectId || gesture.current || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      gesture.current = { projectId, value, corner, zoom: zoom(), pointerId: event.pointerId,
        element: event.currentTarget, x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    move: (event: PointerEvent<HTMLButtonElement>) => update(event, false),
    finish: (event: PointerEvent<HTMLButtonElement>) => update(event, true),
    cancel() { if (gesture.current) { release(); setPreview(null); } },
  };
}

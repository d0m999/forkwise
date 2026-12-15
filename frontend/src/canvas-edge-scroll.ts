import { useLayoutEffect, useRef } from 'react';
import type { useStoreApi } from '@xyflow/react';

type Client = { x: number; y: number };
type Drag = { client: Client; active: () => boolean; preview: () => void };
export type TrackEdge = (client: Client, active: Drag['active'], preview: Drag['preview']) => void;

function movement(pointer: number, start: number, end: number) {
  const band = Math.min(40, (end - start) / 2);
  if (band <= 0) return 0;
  return Math.min(1, Math.max(0, 1 - (pointer - start) / band)) -
    Math.min(1, Math.max(0, 1 - (end - pointer) / band));
}

// One loop for the current gesture. Keep its client point fixed while the world moves underneath.
export function useCanvasEdgeScroll(store: ReturnType<typeof useStoreApi>, projectId: string | undefined) {
  const drag = useRef<Drag | null>(null);
  const frame = useRef<number | null>(null);
  const previous = useRef<number | null>(null);
  const remainder = useRef({ x: 0, y: 0 });
  function stop() {
    drag.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = previous.current = null;
    remainder.current.x = remainder.current.y = 0;
  }
  useLayoutEffect(() => stop, [projectId]);

  async function tick(time: number) {
    frame.current = null;
    const current = drag.current;
    const { domNode, panBy } = store.getState();
    if (!current?.active() || !domNode) return stop();
    const { client } = current;
    const bounds = domNode.getBoundingClientRect();
    // Split panes already shrink React Flow. Project navigation only covers part of its left edge.
    const nav = document.getElementById('project-navigation')?.getBoundingClientRect();
    const left = nav && client.y >= nav.top && client.y <= nav.bottom ? Math.max(bounds.left, nav.right) : bounds.left;
    const step = previous.current === null ? 10 : Math.min(32, time - previous.current) * 0.6;
    previous.current = time;
    const dx = movement(client.x, left, bounds.right) * step;
    const dy = movement(client.y, bounds.top, bounds.bottom) * step;
    if (!dx && !dy) return stop();
    // Keep viewport and node CSS translations consistent in float32. Carry tiny steps forward.
    const rawX = dx ? dx + remainder.current.x : 0;
    const rawY = dy ? dy + remainder.current.y : 0;
    const x = Math.round(rawX * 64) / 64, y = Math.round(rawY * 64) / 64;
    remainder.current = { x: rawX - x, y: rawY - y };
    if (!x && !y) {
      frame.current = requestAnimationFrame(tick);
      return;
    }
    const panned = await panBy({ x, y });
    if (drag.current !== current) return;
    if (!panned || !current.active()) return stop();
    current.preview();
    frame.current = requestAnimationFrame(tick);
  }

  const track: TrackEdge = (client, active, preview) => {
    if (!projectId) return;
    drag.current = { client, active, preview };
    frame.current ??= requestAnimationFrame(tick);
  };
  return { track, stop };
}

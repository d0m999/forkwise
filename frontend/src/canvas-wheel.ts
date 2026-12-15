import { useCallback } from 'react';
import type { useStoreApi } from '@xyflow/react';
import type { WorkspaceAppearance } from '../../backend/src/mapping/workspace-appearance';

type Device = WorkspaceAppearance['inputDevice'];
type Wheel = Pick<WheelEvent, 'ctrlKey' | 'deltaMode' | 'deltaX' | 'deltaY'> & { wheelDeltaY?: number };

export function shouldPan(device: Device, event: Wheel) {
  // Pinches are Ctrl+wheel in Chromium. Leave them and mouse zoom to React Flow.
  if (event.ctrlKey || device === 'mouse') return false;
  if (device === 'trackpad') return true;
  if (event.deltaMode !== 0) return false;
  if (event.deltaX) return true;

  // WheelEvent has no device ID. Prefer smooth pixel movement over discrete wheel ticks.
  const { wheelDeltaY, deltaY } = event;
  if (wheelDeltaY && wheelDeltaY === -3 * deltaY) return true;
  if (wheelDeltaY && wheelDeltaY % 120 === 0) return false;
  return deltaY % 100 !== 0 && deltaY % 120 !== 0;
}

export function useCanvasWheel(store: ReturnType<typeof useStoreApi>, device: Device) {
  return useCallback((root: HTMLDivElement | null) => {
    if (!root || device === 'mouse') return;
    function wheel(event: WheelEvent) {
      const { userSelectionActive, panBy, width, height } = store.getState();
      const target = event.target;
      if (!(target instanceof Element) || !target.closest('.react-flow__renderer') ||
        target.closest('.nowheel, .react-flow__panel, input, textarea, select, [contenteditable="true"]') ||
        userSelectionActive || !shouldPan(device, event)) return;
      event.preventDefault();
      event.stopPropagation();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      const page = event.deltaMode === WheelEvent.DOM_DELTA_PAGE;
      void panBy({
        x: -event.deltaX * (page ? width : unit),
        y: -event.deltaY * (page ? height : unit),
      });
    }
    root.addEventListener('wheel', wheel, { capture: true, passive: false });
    return () => root.removeEventListener('wheel', wheel, true);
  }, [device, store]);
}

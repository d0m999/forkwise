import { useEffect, useLayoutEffect, useRef } from 'react';
import type { useStoreApi } from '@xyflow/react';
import type { ProjectState } from './api';
import type { ConnectorTarget } from './connector-targets';
import { canvasItems, normalize, type CanvasSelection, type useCanvasSelection } from './canvas-selection';

type Store = ReturnType<typeof useStoreApi>;
type Selection = Pick<ReturnType<typeof useCanvasSelection>, 'current' | 'set' | 'marquee'>;
type Rect = { x: number; y: number; width: number; height: number };
type MarqueeOptions = {
  targets: readonly ConnectorTarget[];
  fullCardSelection: boolean;
  connectors: string[];
  frames: string[];
  apply(connectors: string[], frames: string[]): void;
};
type Session = {
  projectId: string;
  before: CanvasSelection; connectors: string[]; frames: string[];
  shift: boolean; start: { x: number; y: number } | null; active: boolean;
  paths?: (Rect & { id: string })[];
};

// ConnectorDrawing places an unscaled SVG at the line's world origin inside ViewportPortal.
// Measure the path once per geometry update, excluding SVG padding, stroke, markers and label.
function connectorBounds(root: HTMLElement | null) {
  const paths = root?.querySelectorAll<SVGPathElement>('svg.canvas-connector[data-connector-id] > path') ?? [];
  return Array.from(paths, path => {
    const svg = path.ownerSVGElement!, box = path.getBBox();
    return { id: svg.dataset.connectorId!, x: parseFloat(svg.style.left) + box.x,
      y: parseFloat(svg.style.top) + box.y, width: box.width, height: box.height };
  });
}

// RF 12.12 publishes container-CSS rectangles with a fixed flow-coordinate start.
// Keep this version-sensitive store/coordinate boundary separate from selection folding.
export function useCanvasMarquee(store: Store, state: ProjectState | null, selection: Selection, options: MarqueeOptions) {
  const latest = useRef({ state, selection, options });
  latest.current = { state, selection, options };
  const session = useRef<Session | null>(null);
  function publish(current: Session, rect: Rect, snapshot: ReturnType<Store['getState']>) {
    const project = latest.current.state;
    if (!project) return;
    const [x, y, zoom] = snapshot.transform;
    const left = (rect.x - x) / zoom, top = (rect.y - y) / zoom;
    const right = (rect.x + rect.width - x) / zoom, bottom = (rect.y + rect.height - y) / zoom;
    const contains = (box: Rect) => box.x >= left && box.y >= top &&
      box.x + box.width <= right && box.y + box.height <= bottom;
    const { options, selection } = latest.current;
    const partialCards = new Set<string>();
    if (!options.fullCardSelection && right > left && bottom > top) {
      for (const card of project.cards) partialCards.add(card.item.id);
      // Outside the entered group, every member still needs full containment.
      for (const group of project.groups ?? []) if (group.id !== current.before.enteredGroupId)
        for (const id of group.memberItemIds) partialCards.delete(id);
    }
    const ids = canvasItems(project).filter(({ item }) => {
      const node = snapshot.nodeLookup.get(item.id), pose = item.pose;
      if (!node || node.hidden || !(node.selectable ?? snapshot.elementsSelectable)) return false;
      return contains(pose) || (partialCards.has(item.id) && pose.x < right && pose.y < bottom &&
        pose.x + pose.width > left && pose.y + pose.height > top);
    }).map(value => value.item.id);
    current.paths ??= connectorBounds(snapshot.domNode);
    const connectors = new Set(current.shift ? current.connectors : []);
    for (const path of current.paths) if (contains(path)) connectors.add(path.id);
    selection.marquee(ids, current.before, current.shift);
    options.apply([...connectors], current.shift ? current.frames : []);
  }
  function rectangle(start: NonNullable<Session['start']>, event: { clientX: number; clientY: number }, snapshot: ReturnType<Store['getState']>) {
    const bounds = snapshot.domNode?.getBoundingClientRect();
    if (!bounds) return;
    const [x, y, zoom] = snapshot.transform;
    const startX = start.x * zoom + x, startY = start.y * zoom + y;
    const endX = event.clientX - bounds.left, endY = event.clientY - bounds.top;
    return { startX: start.x, startY: start.y, x: Math.min(startX, endX), y: Math.min(startY, endY),
      width: Math.abs(endX - startX), height: Math.abs(endY - startY) };
  }
  useLayoutEffect(() => {
    const current = session.current;
    if (!current) return;
    if (!state || state.project.id !== current.projectId) {
      session.current = null;
      store.setState({ userSelectionRect: null, userSelectionActive: false, nodesSelectionActive: false });
      return;
    }
    // Undo can move or remove objects while the pointer is stationary. Reconcile
    // the cancel/Shift baseline and measure again after the new SVG has committed.
    current.before = normalize(state, current.before);
    current.connectors = current.connectors.filter(id => state.connectors?.some(line => line.id === id));
    current.frames = current.frames.filter(id => state.frames?.some(frame => frame.id === id));
    // Bound endpoints may render one commit after their target object moves.
    delete current.paths;
    const snapshot = store.getState();
    if (current.active && snapshot.userSelectionRect) publish(current, snapshot.userSelectionRect, snapshot);
  }, [state, store, options.targets]);
  useEffect(() => {
    const unsubscribe = store.subscribe((next, previous) => {
      const current = session.current, rect = next.userSelectionRect;
      if (!current) return;
      if (!rect) {
        // An active gesture's rect is cleared immediately before onSelectionEnd.
        if (!current.active) session.current = null;
        return;
      }
      if (rect === previous.userSelectionRect) return;
      current.start ??= { x: rect.startX, y: rect.startY };
      // Initial pointerdown publishes a zero rect before the engine's threshold.
      if (!next.userSelectionActive) return;
      current.active = true;
      publish(current, rect, next);
    });
    return () => { session.current = null; unsubscribe(); };
  }, [store]);
  return {
    begin(shift: boolean) {
      const { state, options: { connectors, frames }, selection } = latest.current;
      if (!state) return;
      session.current = { projectId: state.project.id, before: structuredClone(selection.current()), connectors, frames,
        shift, start: null, active: false };
    },
    hasGesture: () => !!session.current,
    active: () => !!session.current?.active,
    refresh(event: { clientX: number; clientY: number }) {
      const start = session.current?.start;
      const rect = start && rectangle(start, event, store.getState());
      if (rect) store.setState({ userSelectionRect: rect });
    },
    retire() { session.current = null; },
    finish(event: { clientX: number; clientY: number }) {
      const current = session.current;
      session.current = null;
      if (!current?.active || !current.start) return;
      const snapshot = store.getState(), rect = rectangle(current.start, event, snapshot);
      if (rect) publish(current, rect, snapshot);
    },
    cancel() {
      const current = session.current;
      session.current = null;
      if (!current) return;
      store.setState({ userSelectionRect: null, userSelectionActive: false, nodesSelectionActive: false });
      latest.current.selection.set(current.before);
      latest.current.options.apply(current.connectors, current.frames);
    },
  };
}

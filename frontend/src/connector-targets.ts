import { sidePoint } from '../../backend/src/mapping/container-endpoints';
import { endpointKey } from '../../backend/src/mapping/connector-contracts';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNodesInitialized, useStore, type Node } from '@xyflow/react';
import type { ConnectorEndpoint } from '../../backend/src/mapping/connector-contracts';
import type { ProjectState } from './api';
import type { ConnectorPoint } from './connector-geometry';

type Side = Extract<ConnectorEndpoint, { kind: 'bound' }>['side'];
export type ConnectorTarget = { itemId: string; targetKind?: 'group' | 'frame'; side: Side; point: ConnectorPoint; label: string };
const SNAP_DISTANCE = 12;

function boundSideKey(endpoint: Extract<ConnectorEndpoint, { kind: 'bound' }>) {
  return endpointKey(endpoint) + ':' + endpoint.side;
}

export function indexConnectorTargets(targets: readonly ConnectorTarget[]) {
  const bySide = new Map<string, ConnectorTarget>();
  for (const target of targets) {
    const { itemId, targetKind, side } = target;
    bySide.set(boundSideKey({ kind: 'bound', itemId, targetKind, side }), target);
  }
  const findBound = (endpoint: Extract<ConnectorEndpoint, { kind: 'bound' }>) => bySide.get(boundSideKey(endpoint));
  return {
    findBound,
    resolve: (endpoint: ConnectorEndpoint) =>
      endpoint.kind === 'free' ? endpoint.point : findBound(endpoint)?.point ?? null,
  };
}

export const connectorControlsLayer = (nodes: { zIndex?: number | undefined }[]) =>
  nodes.reduce((layer, node) => Math.max(layer, (node.zIndex ?? 0) + 1), 5);

type TargetSurface = Pick<ConnectorTarget, 'itemId' | 'targetKind' | 'label'> & { surface: HTMLElement };

function sameNodeFrame(a: Node, b: Node) {
  // The preview size can change before React Flow updates measured.
  return a.id === b.id && a.type === b.type && a.hidden === b.hidden &&
    a.measured?.width === b.measured?.width && a.measured?.height === b.measured?.height &&
    a.width === b.width && a.height === b.height &&
    a.initialWidth === b.initialWidth && a.initialHeight === b.initialHeight &&
    a.style?.width === b.style?.width && a.style?.height === b.style?.height;
}

function sameNodeGeometry(previous: Node[], next: Node[]) {
  return previous.length === next.length && next.every((node, index) => {
    const saved = previous[index]!;
    return saved === node || (sameNodeFrame(saved, node) &&
      saved.position.x === node.position.x && saved.position.y === node.position.y);
  });
}

function collectSurfaces(project: ProjectState | null, ui: (label: string, ...args: string[]) => string) {
  const allowed = new Map<string, { selector: string; label: string }>([
    ...(project?.cards.map(card => [card.item.id, { selector: 'article.thought-card', label: ui('卡片') + ' ' + card.title }] as const) ?? []),
    ...(project?.shapes?.map(shape => [shape.item.id, { selector: 'div[role=img]', label: ui('形状') + ' ' + shape.id }] as const) ?? []),
    ...(project?.texts?.map(text => [text.item.id, { selector: 'article.canvas-text', label: ui('独立文字') + ' ' + text.id }] as const) ?? []),
    ...(project?.videos?.map(video => [video.item.id, { selector: '.canvas-video-placeholder', label: ui('{0}视频', video.content.site) }] as const) ?? []),
    ...(project?.images?.map(image => [image.item.id, { selector: '.canvas-image-object', label: ui('图片') + ' ' + image.id }] as const) ?? []),
  ]);
  const surfaces: TargetSurface[] = [];
  for (const node of document.querySelectorAll<HTMLElement>('.react-flow__node[data-id]')) {
    const itemId = node.dataset.id;
    if (!itemId) continue;
    const target = allowed.get(itemId);
    const surface = target && node.querySelector<HTMLElement>(target.selector);
    if (target && surface) surfaces.push({ itemId, label: target.label, surface });
  }
  for (const container of [
    ...(project?.groups?.map(group => ({ itemId: group.itemId, targetKind: 'group' as const, selector: `[data-group-id="${CSS.escape(group.id)}"]`, label: ui('组合') })) ?? []),
    ...(project?.frames?.map(frame => ({ itemId: frame.id, targetKind: 'frame' as const, selector: `[data-frame-id="${CSS.escape(frame.id)}"]`, label: ui('分区') + ' ' + frame.name })) ?? []),
  ]) {
    const surface = document.querySelector<HTMLElement>(container.selector);
    if (surface) surfaces.push({ itemId: container.itemId, targetKind: container.targetKind, label: container.label, surface });
  }
  return { surfaces, itemCount: allowed.size };
}

function measureSurface({ surface, ...target }: TargetSurface, world: (client: ConnectorPoint) => ConnectorPoint) {
  const box = surface.getBoundingClientRect();
  if (!box.width || !box.height) return [];
  return (['top', 'right', 'bottom', 'left'] as const).map(side => {
    const client = sidePoint(box, side);
    return { ...target, side, point: world(client), client, surface, box };
  });
}

function drawingTarget({ itemId, targetKind, side, point, label }: ConnectorTarget): ConnectorTarget {
  return { itemId, ...(targetKind ? { targetKind } : {}), side, point, label };
}

export function useConnectorTargets(state: ProjectState | null, visible: boolean, world: (client: ConnectorPoint) => ConnectorPoint, ui: (label: string, ...args: string[]) => string, mobileNavigation: boolean) {
  const nodesInitialized = useNodesInitialized();
  // Object ranks and the temporary selected-card lift can exceed the default control layer.
  const controlsLayer = useStore(store => connectorControlsLayer(store.nodes));
  const nodes = useStore(store => store.nodes, sameNodeGeometry);
  const current = useRef({ state, world });
  useLayoutEffect(() => { current.current = { state, world }; });
  const [targets, setTargets] = useState<ConnectorTarget[]>([]);
  const { findBound, resolve } = useMemo(() => indexConnectorTargets(targets), [targets]);
  const updateGeometry = useRef<((nodes: Node[]) => void) | null>(null);

  function read(purpose: 'draw' | 'hit' | 'export') {
    const { surfaces, itemCount } = collectSurfaces(current.current.state, ui);
    const values = surfaces.flatMap(target => {
      const { surface } = target;
      if (!surface.getClientRects().length) return [];
      if (purpose !== 'export') {
        const inert = surface.closest('[inert]');
        // 手机导航只阻止画布交互，背景仍需绘制连线。对象自身的禁用状态继续生效。
        if (inert && !(purpose === 'draw' && mobileNavigation && inert.matches('.workspace-main'))) return [];
        if (getComputedStyle(surface).visibility !== 'visible') return [];
      }
      return measureSurface(target, current.current.world);
    });
    return { surfaces, itemCount, values };
  }

  useLayoutEffect(() => {
    if (!state || !visible) {
      setTargets(previous => previous.length ? [] : previous);
      return;
    }
    const resize = new ResizeObserver(measureAll);
    const movement = new MutationObserver(records => {
      // A portal can mount after the first scan, or remount the same frame id.
      const changed = records.some(record => {
        if (record.type === 'attributes') return true;
        if (record.target instanceof Element && record.target.matches('.react-flow__nodes, .react-flow__node, [data-gif-scope]')) return true;
        return [...record.addedNodes, ...record.removedNodes].some(node =>
          node instanceof Element && node.matches('[data-frame-id], [data-group-id]'));
      });
      if (changed) measureAll();
    });
    let observed = new Set<HTMLElement>();
    let previous = nodes;
    let points: ConnectorTarget[] = [];
    let movable: Map<string, { target: TargetSurface; offset: number }> | null = null;

    function measureAll() {
      const { surfaces, itemCount, values } = read('draw');
      const next = new Set(surfaces.map(target => target.surface));
      for (const surface of observed) if (!next.has(surface)) resize.unobserve(surface);
      movement.disconnect();
      const viewport = document.querySelector('.react-flow__viewport');
      if (viewport) movement.observe(viewport, { subtree: true, childList: true, attributes: true, attributeFilter: ['inert', 'hidden'] });
      for (const surface of next) {
        if (!observed.has(surface)) resize.observe(surface);
        movement.observe(surface, { attributes: true, attributeFilter: ['style'] });
      }
      observed = next;
      points = values.map(drawingTarget);
      // React Flow can reset nodesInitialized for shapes and videos with only initial sizes.
      // Re-scan on that transition, but rely on the actual surfaces and known node dimensions.
      movable = !state?.groups?.length && !state?.frames?.length &&
        surfaces.length === itemCount && points.length === itemCount * 4 &&
        previous.every(node => node.type === 'canvasStroke' ||
          ((node.measured?.width ?? node.width ?? node.initialWidth ?? 0) > 0 &&
           (node.measured?.height ?? node.height ?? node.initialHeight ?? 0) > 0))
        ? new Map(surfaces.map((target, index) => [target.itemId, { target, offset: index * 4 }]))
        : null;
      const measured = points;
      setTargets(saved => JSON.stringify(saved) === JSON.stringify(measured) ? saved : measured);
    }

    measureAll();
    updateGeometry.current = next => {
      const last = previous;
      previous = next;
      if (last === next) return;
      if (!movable || last.length !== next.length) return measureAll();
      const moved = [];
      for (const [index, node] of next.entries()) {
        const saved = last[index]!;
        if (!sameNodeFrame(saved, node)) return measureAll();
        if (node.type === 'canvasStroke') continue;
        const entry = movable.get(node.id);
        const surface = entry?.target.surface;
        if (!entry || !surface || !surface.isConnected || surface.closest('[inert]') ||
            !surface.checkVisibility?.({ visibilityProperty: true })) return measureAll();
        if (saved.position.x !== node.position.x || saved.position.y !== node.position.y) moved.push(entry);
      }
      if (!moved.length) return;
      const updated = points.slice();
      for (const { target, offset } of moved) {
        const sides = measureSurface(target, current.current.world);
        if (!sides.length) return measureAll();
        updated.splice(offset, sides.length, ...sides.map(drawingTarget));
      }
      points = updated;
      setTargets(updated);
    };
    return () => {
      updateGeometry.current = null;
      resize.disconnect();
      movement.disconnect();
    };
  }, [state, visible, nodesInitialized, ui, mobileNavigation]);
  // Compare the complete batch after React Flow has committed all follower transforms.
  useLayoutEffect(() => { updateGeometry.current?.(nodes); }, [nodes]);
  return {
    controlsLayer,
    values: mobileNavigation ? [] : targets,
    measureForExport() {
      // Measure before capture changes the viewport. Hidden workspace panes
      // retain their real layout boxes, even though they cannot accept hits.
      return indexConnectorTargets(read('export').values).resolve;
    },
    origin(client: ConnectorPoint, lookup?: 'card-edge') {
      const candidates = read('hit').values;
      let nearest = candidates.map(value => ({ ...value, distance: Math.hypot(value.client.x - client.x, value.client.y - client.y) }))
        .filter(value => value.distance <= SNAP_DISTANCE).sort((a, b) => a.distance - b.distance)[0];
      if (!nearest && lookup === 'card-edge') {
        const hit = document.elementFromPoint(client.x, client.y);
        const card = hit?.closest('article.thought-card');
        if (card || hit?.classList.contains('react-flow__pane')) {
          nearest = candidates.flatMap(value => {
            if (!value.surface.matches('article.thought-card') || card && card !== value.surface) return [];
            const horizontal = value.side === 'top' || value.side === 'bottom';
            const { left, right, top, bottom } = value.box;
            const distance = horizontal ? Math.abs(client.y - value.client.y) : Math.abs(client.x - value.client.x);
            const onEdge = horizontal ? client.x >= left && client.x <= right : client.y >= top && client.y <= bottom;
            if (!onEdge || distance > SNAP_DISTANCE) return [];
            // The visible card face can extend past an edge covered by another object.
            // Hit-test the edge itself even when the pointer is inside the card.
            const inside = horizontal
              ? { x: client.x, y: value.client.y + (value.side === 'top' ? 1 : -1) }
              : { x: value.client.x + (value.side === 'left' ? 1 : -1), y: client.y };
            return document.elementFromPoint(inside.x, inside.y)?.closest('article.thought-card') === value.surface
              ? [{ ...value, distance }] : [];
          }).sort((a, b) => a.distance - b.distance)[0];
        }
      }
      return nearest ? { endpoint: { kind: 'bound' as const, itemId: nearest.itemId, ...(nearest.targetKind ? { targetKind: nearest.targetKind } : {}), side: nearest.side }, point: nearest.point } : null;
    },
    findBound,
    resolve,
  };
}

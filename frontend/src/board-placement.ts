import { spatialItems, type Rect } from '../../backend/src/mapping/frame-spatial';
import { INITIAL_CARD_SIZE } from '../../backend/src/mapping/presentation-values';
import type { ProjectState } from './api';

export function boardCardPosition(state: ProjectState, origin: Rect) {
  const { width, height } = INITIAL_CARD_SIZE;
  const gap = 32;
  const occupied = [...spatialItems(state).map(value => value.item.pose), ...(state.videos ?? []).map(video => video.item.pose)];
  const free = ({ x, y }: { x: number; y: number }) => occupied.every(other =>
    x + width <= other.x || other.x + other.width <= x || y + height <= other.y || other.y + other.height <= y);
  const right = origin.x + origin.width + gap;
  const below = origin.y + origin.height + gap;
  const left = origin.x - width - gap;
  const above = origin.y - height - gap;
  const nearby = [
    { x: right, y: origin.y }, { x: origin.x, y: below }, { x: left, y: origin.y }, { x: origin.x, y: above },
    { x: right, y: below }, { x: right, y: above }, { x: left, y: below }, { x: left, y: above },
  ].find(free);
  if (nearby) return nearby;

  // A dense neighborhood may contain wide objects. Jump directly to their edges.
  const candidates = occupied.flatMap(rect => [
    { x: rect.x + rect.width + gap, y: origin.y }, { x: rect.x - width - gap, y: origin.y },
    { x: origin.x, y: rect.y + rect.height + gap }, { x: origin.x, y: rect.y - height - gap },
  ]);
  const distance = (point: { x: number; y: number }) => Math.hypot(point.x - origin.x, point.y - origin.y);
  return candidates.sort((a, b) => distance(a) - distance(b)).find(free)!;
}

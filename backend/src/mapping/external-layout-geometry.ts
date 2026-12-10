import { requireThat } from '../domain/errors.js';
import type { ExternalLayoutIntent, LayoutGeometry } from './external-layout-contracts.js';
import type { Rect } from './frame-spatial.js';

type Placement = Extract<ExternalLayoutIntent, { kind: LayoutGeometry['kind'] }>;

export function planLayoutGeometry(intent: Placement, targets: LayoutGeometry['targets']) {
  const basis: LayoutGeometry = { kind: intent.kind, targets };
  if (intent.kind === 'move') {
    return { basis, positions: targets.map(({ rect }) => ({ x: rect.x + intent.dx, y: rect.y + intent.dy })) };
  }

  if (intent.kind === 'two-columns') {
    requireThat(targets.length >= 2, 'INVALID_LAYOUT_TARGETS', '两列布局至少需要两个对象', 400);
    const x = Math.min(...targets.map(v => v.rect.x));
    const y = Math.min(...targets.map(v => v.rect.y));
    const leftWidth = Math.max(...targets.filter((_, index) => index % 2 === 0).map(v => v.rect.width));
    let rowY = y;
    const positions = targets.map(({ rect }, index) => {
      const right = index % 2 === 1;
      const position = { x: right ? x + leftWidth + intent.gap : x, y: rowY };
      if (right) rowY += Math.max(rect.height, targets[index - 1]!.rect.height) + intent.gap;
      return position;
    });
    return { basis: { ...basis, origin: { x, y }, gap: intent.gap, columns: 2 }, positions };
  }

  const axis = intent.axis === 'horizontal' ? 'x' : 'y';
  const size = intent.axis === 'horizontal' ? 'width' : 'height';
  basis.axis = intent.axis;
  const at = (rect: Rect, value: number) => ({ x: rect.x, y: rect.y, [axis]: value });
  if (intent.kind === 'align') {
    requireThat(targets.length >= 2, 'INVALID_LAYOUT_TARGETS', '对齐至少需要两个对象', 400);
    const start = Math.min(...targets.map(({ rect }) => rect[axis]));
    const end = Math.max(...targets.map(({ rect }) => rect[axis] + rect[size]));
    const fraction = intent.edge === 'start' ? 0 : intent.edge === 'end' ? 1 : 0.5;
    const anchor = start + (end - start) * fraction;
    return { basis: { ...basis, edge: intent.edge, anchor }, positions: targets.map(({ rect }) => at(rect, anchor - rect[size] * fraction)) };
  }

  requireThat(targets.length >= 3, 'INVALID_LAYOUT_TARGETS', '均匀分布至少需要三个对象', 400);
  const ordered = targets.map((target, index) => ({ ...target, index }))
    .sort((a, b) => a.rect[axis] - b.rect[axis] || a.index - b.index);
  const start = ordered[0]!.rect[axis];
  const last = ordered.at(-1)!.rect;
  const occupied = ordered.reduce((sum, value) => sum + value.rect[size], 0);
  const gap = Math.max(0, (last[axis] + last[size] - start - occupied) / (ordered.length - 1));
  let next = start;
  const positions: { x: number; y: number }[] = [];
  for (const { rect, index } of ordered) {
    positions[index] = at(rect, next);
    next += rect[size] + gap;
  }
  const end = positions[ordered.at(-1)!.index]![axis] + last[size];
  return { basis: { ...basis, targets: ordered.map(({ reference, rect }) => ({ reference, rect })), span: [start, end] as [number, number], gap }, positions };
}

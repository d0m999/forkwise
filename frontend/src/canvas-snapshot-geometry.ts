export const COPY_OFFSET = 24;

export type Box = { x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };
export type PasteSequence = { projectId: string; clipboard: string; drop: string; viewport: string; count: number };

export function pasteClientPoint(box: Box, pointer: Point | null): Point {
  if (pointer && pointer.x >= box.x && pointer.x < box.x + box.width &&
      pointer.y >= box.y && pointer.y < box.y + box.height) return pointer;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export function boundsCenter(boxes: Box[], points: Point[]): Point {
  const left = Math.min(...boxes.map(box => box.x), ...points.map(point => point.x));
  const right = Math.max(...boxes.map(box => box.x + box.width), ...points.map(point => point.x));
  const top = Math.min(...boxes.map(box => box.y), ...points.map(point => point.y));
  const bottom = Math.max(...boxes.map(box => box.y + box.height), ...points.map(point => point.y));
  return { x: (left + right) / 2, y: (top + bottom) / 2 };
}

export function pasteTranslation(center: Point, drop: Point, index: number): Point {
  return { x: drop.x - center.x + index * COPY_OFFSET, y: drop.y - center.y + index * COPY_OFFSET };
}

// Exact keys only. Pointer jitter and intervening edits stay undecided, so neither adds a reset rule.
export function nextPaste(previous: PasteSequence | null, keys: Omit<PasteSequence, 'count'>): { index: number; sequence: PasteSequence } {
  const same = !!previous && previous.projectId === keys.projectId && previous.clipboard === keys.clipboard && previous.drop === keys.drop && previous.viewport === keys.viewport;
  const index = same ? previous.count : 0;
  return { index, sequence: { ...keys, count: index + 1 } };
}

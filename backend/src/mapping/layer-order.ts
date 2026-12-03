import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { requireThat } from '../domain/errors.js';
import type { Card, Command } from './contracts.js';
import type { CanvasText } from './text-contracts.js';
import type { CanvasShape } from './shape-contracts.js';
import type { CanvasImage } from './image-contracts.js';
import type { CanvasStroke } from './stroke-contracts.js';
import { readTexts } from './text.js';
import { readShapes } from './shape.js';
import { readImages } from './image.js';
import { readStrokes } from './stroke.js';
import { retainCardVersions } from './versions.js';
import { nextLayerOrder } from './layer-algorithm.js';
import type { CanvasVideo, VideoChange } from './video-contracts.js';
import { readVideos, writeVideoPose } from './video.js';

type StackEntry = { kind: 'card'; value: Card } | { kind: 'text'; value: CanvasText } |
  { kind: 'shape'; value: CanvasShape } | { kind: 'image'; value: CanvasImage } |
  { kind: 'stroke'; value: CanvasStroke } | { kind: 'video'; value: CanvasVideo };
const layerTables = { card: 'mapping_cards', text: 'mapping_texts', shape: 'mapping_shapes', image: 'mapping_images' } as const;

function readStack(db: Database.Database, projectId: string): StackEntry[] {
  const cards = (
    db
      .prepare(
        'SELECT c.value FROM mapping_cards c JOIN mapping_card_ids i ON i.id=c.id WHERE c.project_id=? ORDER BY i.rowid',
      )
      .all(projectId) as { value: string }[]
  ).map(row => JSON.parse(row.value) as Card);
  const entries: StackEntry[] = [
    ...cards.map(value => ({ kind: 'card' as const, value })),
    ...readTexts(db, projectId).map(value => ({ kind: 'text' as const, value })),
    ...readShapes(db, projectId).map(value => ({ kind: 'shape' as const, value })),
    ...readImages(db, projectId).map(value => ({ kind: 'image' as const, value })),
    ...readStrokes(db, projectId).map(value => ({ kind: 'stroke' as const, value })),
    ...readVideos(db, projectId).map(value => ({ kind: 'video' as const, value })),
  ];
  return entries.sort((a, b) => (a.value.item.createdOrder ?? 0) - (b.value.item.createdOrder ?? 0));
}

function writeLayerOrder<T extends Card | CanvasText | CanvasShape | CanvasImage>(db: Database.Database,
  projectId: string, table: (typeof layerTables)[keyof typeof layerTables], before: T, createdOrder: number) {
  const after = { ...before, item: { ...before.item, createdOrder, versionId: randomUUID() } };
  db.prepare(`UPDATE ${table} SET value=? WHERE id=? AND project_id=?`).run(JSON.stringify(after), after.id, projectId);
  if (table !== layerTables.card) db.prepare(
    'INSERT OR IGNORE INTO mapping_versions(project_id,domain,id,version_id,value) VALUES(?,?,?,?,?)',
  ).run(projectId, 'pose', after.item.id, after.item.versionId, JSON.stringify(after.item));
  return { before, after };
}

export function layerCanvas(
  db: Database.Database,
  command: Extract<Command, { type: 'canvas.layer' }>,
) {
  const entries = readStack(db, command.projectId),
    content = entries.filter(entry => entry.kind !== 'stroke'),
    byId = new Map(entries.map(entry => [entry.value.item.id, entry])),
    itemIds = command.payload.itemIds;
  requireThat(new Set(itemIds).size === itemIds.length, 'INVALID_COMMAND', '同一层级操作不可重复对象', 400);
  const selected = new Set<string>();
  for (const id of itemIds) {
    const entry = byId.get(id);
    requireThat(entry, 'NOT_FOUND', '层级对象不存在于当前项目', 404);
    requireThat(entry.kind !== 'stroke', 'INVALID_COMMAND', '笔迹不支持层级调整', 400);
    selected.add(id);
  }
  requireThat(
    Object.keys(command.expected).length === content.length &&
      content.every(({ value }) => Object.hasOwn(command.expected, value.item.id)),
    'EXPECTED_DOMAINS',
    '须校验全部层级对象的布局版本',
    400,
  );
  for (const { value } of content)
    requireThat(
      value.item.versionId === command.expected[value.item.id],
      'VERSION_CONFLICT',
      '层级已更新，请重新读取',
      409,
    );
  const contentOrder = nextLayerOrder(
    content.map(({ value }) => ({ id: value.item.id, pose: value.item.pose })),
    selected,
    command.payload.operation,
  );
  if (contentOrder.every((id, index) => id === content[index]!.value.item.id))
    return { cardChanges: [], textChanges: [], shapeChanges: [], imageChanges: [], videoChanges: [], changedIds: [] };
  const ids = contentOrder;
  const ordinals = new Map(ids.map((id, index) => [id, index + 1])),
    cardChanges: { before: Card; after: Card }[] = [],
    textChanges: { before: CanvasText; after: CanvasText }[] = [],
    shapeChanges: { before: CanvasShape; after: CanvasShape }[] = [],
    imageChanges: { before: CanvasImage; after: CanvasImage }[] = [],
    videoChanges: VideoChange[] = [],
    changedIds: string[] = [];
  for (const id of ids) {
    const entry = byId.get(id)!,
      createdOrder = ordinals.get(id)!;
    if ((entry.value.item.createdOrder ?? 0) === createdOrder) continue;
    const projectId = command.projectId;
    switch (entry.kind) {
      case 'card': {
        const change = writeLayerOrder(db, projectId, layerTables.card, entry.value, createdOrder);
        retainCardVersions(db, projectId, change.after);
        cardChanges.push(change);
        break;
      }
      case 'text':
        textChanges.push(writeLayerOrder(db, projectId, layerTables.text, entry.value, createdOrder));
        break;
      case 'shape':
        shapeChanges.push(writeLayerOrder(db, projectId, layerTables.shape, entry.value, createdOrder));
        break;
      case 'image':
        imageChanges.push(writeLayerOrder(db, projectId, layerTables.image, entry.value, createdOrder));
        break;
      case 'video':
        videoChanges.push(writeVideoPose(db, projectId, entry.value, entry.value.item.pose, createdOrder));
        break;
      case 'stroke':
        continue;
    }
    changedIds.push(id);
  }
  return { cardChanges, textChanges, shapeChanges, imageChanges, videoChanges, changedIds };
}

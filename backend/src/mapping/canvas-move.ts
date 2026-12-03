import { moveStroke } from './stroke.js';
import type { CanvasStroke, StrokeChange } from './stroke-contracts.js';
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { Card, Command } from './contracts.js';
import type { CanvasText } from './text-contracts.js';
import type { CanvasShape } from './shape-contracts.js';
import { requireThat } from '../domain/errors.js';
import { writeText } from './text.js';
import { moveShape } from './shape.js';
import { transformImage } from './image.js';
import type { CanvasImage, ImageChange } from './image-contracts.js';
import type { CanvasVideo, VideoChange } from './video-contracts.js';
import { videoGesturePose, writeVideoPose } from './video.js';

export const canvasMoveTables = {
  card: 'mapping_cards', text: 'mapping_texts', shape: 'mapping_shapes',
  image: 'mapping_images', stroke: 'mapping_strokes', video: 'mapping_videos',
} satisfies Record<Extract<Command, { type: 'canvas.move' }>['payload']['targets'][number]['kind'], string>;

export function moveCanvas(
  db: Database.Database,
  command: Extract<Command, { type: 'canvas.move' }>,
  translation?: { dx: number; dy: number },
) {
  const { targets } = command.payload;
  requireThat(
    new Set(targets.map((target) => target.itemId)).size === targets.length &&
      new Set(targets.map((target) => `${target.kind}:${target.id}`)).size === targets.length,
    'INVALID_COMMAND',
    '同一移动不可重复对象',
    400,
  );
  requireThat(
    Object.keys(command.expected).length === targets.length &&
      targets.every((target) => Object.hasOwn(command.expected, target.itemId)),
    'EXPECTED_DOMAINS',
    '须校验全部移动对象的布局版本',
    400,
  );
  const validated = targets.map((target) => {
    const row = db
      .prepare(
        `SELECT value FROM ${canvasMoveTables[target.kind]} WHERE id=? AND project_id=?`,
      )
      .get(target.id, command.projectId) as { value: string } | undefined;
    requireThat(row, 'NOT_FOUND', '移动对象不存在于当前项目', 404);
    const value = JSON.parse(row.value) as Card | CanvasText | CanvasShape | CanvasImage | CanvasStroke | CanvasVideo;
    requireThat(
      value.item.id === target.itemId && (target.kind === 'video' || value.item.versionId === command.expected[target.itemId]),
      'VERSION_CONFLICT',
      '布局已更新，请重新读取',
      409,
    );
    const pose = target.kind === 'video'
      ? videoGesturePose(db, command.projectId, value as CanvasVideo, command.expected[target.itemId]!)
      : value.item.pose;
    // Selection moves carry a delta. Apply it to the frame the user grabbed,
    // even when the group's live members already contain an automatic fit.
    const destination = target.kind === 'video' && translation
      ? { ...target, x: pose.x + translation.dx, y: pose.y + translation.dy } : target;
    return { target: destination, value, pose };
  });
  const strokeChanges: StrokeChange[] = [];
  const cardChanges: { before: Card; after: Card }[] = [];
  const textChanges: { before: CanvasText; after: CanvasText }[] = [];
  const shapeChanges: { before: CanvasShape; after: CanvasShape }[] = [];
  const imageChanges: ImageChange[] = [];
  const videoChanges: VideoChange[] = [];
  for (const { target, value, pose: gesturePose } of validated) {
    if (target.x === gesturePose.x && target.y === gesturePose.y) continue;
    if (target.kind === 'stroke') {
      strokeChanges.push(moveStroke(db, command.projectId, value as CanvasStroke, { x: target.x, y: target.y }));
    } else if (target.kind === 'image') {
      const image = value as CanvasImage;
      const { rotation: _rotation, ...pose } = image.item.pose;
      imageChanges.push(transformImage(db, { commandId: command.commandId, projectId: command.projectId,
        type: 'image.transform', expected: { image: image.versionId, pose: image.item.versionId },
        payload: { id: image.id, pose: { ...pose, x: target.x, y: target.y } } })!);
    } else if (target.kind === 'video') {
      const video = value as CanvasVideo;
      videoChanges.push(writeVideoPose(db, command.projectId, video, { ...gesturePose, x: target.x, y: target.y, manualPosition: true }));
    } else if (target.kind === 'text') {
      const change = writeText(db, {
        commandId: command.commandId,
        projectId: command.projectId,
        type: 'text.move',
        expected: value.item.versionId,
        payload: { id: target.id, x: target.x, y: target.y },
      })!;
      textChanges.push({ before: change.before!, after: change.after! });
    } else if (target.kind === 'shape') {
      const change = moveShape(db, {
        commandId: command.commandId,
        projectId: command.projectId,
        type: 'shape.move',
        expected: value.item.versionId,
        payload: { id: target.id, x: target.x, y: target.y },
      })!;
      shapeChanges.push({ before: change.before!, after: change.after! });
    } else {
      const before = value as Card;
      const after = {
        ...before,
        item: {
          ...before.item,
          versionId: randomUUID(),
          pose: { ...before.item.pose, x: target.x, y: target.y },
        },
      };
      db.prepare('UPDATE mapping_cards SET value=? WHERE id=? AND project_id=?').run(
        JSON.stringify(after),
        target.id,
        command.projectId,
      );
      cardChanges.push({ before, after });
    }
  }
  return {
    cardChanges,
    strokeChanges,
    textChanges,
    shapeChanges,
    imageChanges,
    videoChanges,
    changedIds: [...cardChanges, ...textChanges, ...shapeChanges, ...imageChanges, ...strokeChanges, ...videoChanges].map((change) => change.after!.item.id),
  };
}

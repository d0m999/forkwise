import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { requireThat } from '../domain/errors.js';
import { nextCreatedOrder } from './created-order.js';
import type { CanvasVideo, VideoChange, VideoCreate } from './video-contracts.js';
import { videoLinkContent } from './video-link.js';

export function initializeVideos(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS mapping_videos(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id), value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS mapping_video_ids(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES mapping_projects(id));`);
}

export const VIDEO_ROWS_BY_IDENTITY = `
  SELECT v.value
  FROM mapping_videos v JOIN mapping_video_ids i ON i.id=v.id AND i.project_id=v.project_id
  WHERE v.project_id=? ORDER BY i.rowid
`;

export function readVideos(db: Database.Database, projectId: string): CanvasVideo[] {
  const rows = db.prepare(VIDEO_ROWS_BY_IDENTITY)
    .all(projectId) as { value: string }[];
  return rows.map(row => JSON.parse(row.value));
}

export function createVideo(db: Database.Database, command: VideoCreate, revision: number): CanvasVideo {
  const { projectId, payload } = command;
  requireThat(!db.prepare('SELECT 1 FROM mapping_video_ids WHERE id=?').get(payload.id),
    'ID_CONFLICT', '身份已使用，请重新创建', 409);
  const video: CanvasVideo = {
    kind: 'video',
    id: payload.id,
    versionId: randomUUID(),
    content: videoLinkContent(payload.url),
    item: { id: randomUUID(), versionId: randomUUID(), createdOrder: nextCreatedOrder(db, projectId, revision), pose: payload.pose },
  };
  db.prepare('INSERT INTO mapping_video_ids VALUES(?,?)').run(video.id, projectId);
  insertVideo(db, projectId, video);
  return video;
}

export function restoreVideo(
  db: Database.Database,
  projectId: string,
  change: VideoChange,
  type: 'history.undo' | 'history.redo',
): VideoChange {
  const desired = type === 'history.undo' ? change.before : change.after;
  const identity = (change.after ?? change.before)!.id;
  const row = db.prepare('SELECT value FROM mapping_videos WHERE id=? AND project_id=?')
    .get(identity, projectId) as { value: string } | undefined;
  const before: CanvasVideo | null = row ? JSON.parse(row.value) : null;
  const after = desired ? { ...desired, versionId: randomUUID(), item: { ...desired.item, versionId: randomUUID() } } : null;
  if (after) insertVideo(db, projectId, after);
  else db.prepare('DELETE FROM mapping_videos WHERE id=? AND project_id=?').run(identity, projectId);
  return { before, after };
}

function insertVideo(db: Database.Database, projectId: string, { id, versionId, content, item, kind }: CanvasVideo) {
  db.prepare('INSERT INTO mapping_videos VALUES(?,?,?)').run(id, projectId, JSON.stringify({ kind, id, versionId, content, item }));
  const version = db.prepare('INSERT INTO mapping_versions VALUES(?,?,?,?,?)');
  version.run(projectId, 'video', id, versionId, JSON.stringify({ id, versionId, content }));
  version.run(projectId, 'pose', item.id, item.versionId, JSON.stringify(item));
}

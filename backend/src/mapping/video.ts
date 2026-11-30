import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { requireThat } from '../domain/errors.js';
import type { Card } from './contracts.js';
import { insertCard } from './versions.js';
import { nextCreatedOrder } from './created-order.js';
import type { CanvasVideo, VideoChange, VideoCreate, VideoResize, VideoRecognition, ShortLinkResult } from './video-contracts.js';
import { readBilibiliShortLink, readDirectVideoLink } from './video-link.js';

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
  // Apply the new-input policy after the receipt lookup. Historical snapshots and
  // already committed commands keep their original content.
  const url = new URL(payload.url);
  const direct = readDirectVideoLink(payload.url, url);
  const link = direct ?? readBilibiliShortLink(payload.url, url);
  requireThat(link,
    'VIDEO_LINK_UNSUPPORTED', '请提供 YouTube 或哔哩哔哩的视频直链或 B 站短链', 422);
  requireThat(payload.markerSeconds === undefined || !direct && (link.content.startSeconds === null || link.content.startSeconds === payload.markerSeconds),
    'INVALID_SHARE_MARKER', '标记时间须与 B 站短链一致', 422);
  const video: CanvasVideo = {
    kind: 'video',
    id: payload.id,
    versionId: randomUUID(),
    content: direct ? direct.content : { ...link.content, startSeconds: payload.markerSeconds ?? link.content.startSeconds, shortLink: { state: 'pending', intent: payload.intent ?? 'explicit' } },
    item: { id: randomUUID(), versionId: randomUUID(), createdOrder: nextCreatedOrder(db, projectId, revision), pose: payload.pose },
  };
  saveNewVideo(db, projectId, video);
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
  const before = findVideo(db, projectId, identity);
  if (desired && before) {
    // Geometry history has its own version. The unchanged content keeps its identity.
    return writeVideoPose(db, projectId, before, desired.item.pose, desired.item.createdOrder);
  }
  const after = desired ? { ...desired, versionId: randomUUID(), item: { ...desired.item, versionId: randomUUID() } } : null;
  if (after) insertVideo(db, projectId, after);
  else db.prepare('DELETE FROM mapping_videos WHERE id=? AND project_id=?').run(identity, projectId);
  return { before, after };
}

export function saveNewVideo(db: Database.Database, projectId: string, video: CanvasVideo) {
  requireThat(!db.prepare('SELECT 1 FROM mapping_video_ids WHERE id=?').get(video.id),
    'ID_CONFLICT', '身份已使用，请重新创建', 409);
  db.prepare('INSERT INTO mapping_video_ids VALUES(?,?)').run(video.id, projectId);
  insertVideo(db, projectId, video);
}

export function findVideo(db: Database.Database, projectId: string, id: string): CanvasVideo | null {
  const row = db.prepare('SELECT value FROM mapping_videos WHERE id=? AND project_id=?')
    .get(id, projectId) as { value: string } | undefined;
  return row ? JSON.parse(row.value) : null;
}

export function recognizeVideo(db: Database.Database, command: VideoRecognition, result?: ShortLinkResult) {
  const { projectId, expected, payload } = command;
  const before = findVideo(db, projectId, payload.id);
  if (!before || before.versionId !== expected) return null;
  const short = before.content.shortLink;
  requireThat(short && readBilibiliShortLink(before.content.originalUrl), 'NOT_SHORT_LINK', '此对象没有可识别的 B 站短链', 422);
  const { intent } = short;
  const content = { ...before.content };
  if (command.type === 'video.retry') {
    requireThat(short.state !== 'confirmed', 'VIDEO_CONFIRMED', '该视频已确认', 409);
    content.shortLink = { state: 'pending', intent };
  } else {
    requireThat(short.state === 'pending' && result, 'RECOGNITION_REQUIRED', '请从正在识别的短链获取站点结果', 409);
    if ('reason' in result) {
      if (intent === 'paste') {
        const url = content.originalUrl;
        const card: Card = { id: randomUUID(), versionId: randomUUID(), title: '',
          body: { id: randomUUID(), versionId: randomUUID(), blocks: [{ id: randomUUID(), type: 'text',
            text: url, marks: [{ type: 'link', start: 0, end: url.length, value: url }] }] },
          item: { ...before.item, versionId: randomUUID(), heightPolicy: { manualHeight: before.item.pose.height, necessaryHeight: 0, previewFloor: 0 } },
        };
        db.prepare('DELETE FROM mapping_videos WHERE id=? AND project_id=?').run(before.id, projectId);
        insertCard(db, projectId, card);
        return { before, after: null, card, reason: result.reason };
      }
      content.shortLink = { state: 'original-page', intent, reason: result.reason };
    } else {
      Object.assign(content, result, { startSeconds: content.startSeconds ?? result.startSeconds });
      content.shortLink = { state: 'confirmed', intent };
    }
  }
  const after = { ...before, versionId: randomUUID(), content };
  db.prepare('UPDATE mapping_videos SET value=? WHERE id=? AND project_id=?').run(JSON.stringify(after), after.id, projectId);
  db.prepare('INSERT INTO mapping_versions VALUES(?,?,?,?,?)').run(projectId, 'video', after.id, after.versionId,
    JSON.stringify({ id: after.id, versionId: after.versionId, content }));
  return { before, after };
}

export function resizeVideo(db: Database.Database, { projectId, expected, payload }: VideoResize) {
  const before = findVideo(db, projectId, payload.id);
  requireThat(before, 'NOT_FOUND', '视频不存在于当前项目', 404);
  requireThat(before.item.versionId === expected, 'VERSION_CONFLICT', '视频布局已更新，请重新读取', 409);
  const { x, y, width, height } = before.item.pose;
  const pose = payload.pose;
  if (x === pose.x && y === pose.y && width === pose.width && height === pose.height) return null;
  return writeVideoPose(db, projectId, before, { ...before.item.pose, ...pose });
}

export function writeVideoPose(db: Database.Database, projectId: string, before: CanvasVideo,
  pose: CanvasVideo['item']['pose'], createdOrder = before.item.createdOrder) {
  const after = { ...before, item: { ...before.item, pose, createdOrder, versionId: randomUUID() } };
  db.prepare('UPDATE mapping_videos SET value=? WHERE id=? AND project_id=?').run(JSON.stringify(after), after.id, projectId);
  db.prepare('INSERT INTO mapping_versions VALUES(?,?,?,?,?)').run(projectId, 'pose', after.item.id, after.item.versionId, JSON.stringify(after.item));
  return { before, after };
}

export function deleteVideo(db: Database.Database, projectId: string, before: CanvasVideo, expected: { video: string; pose: string }): VideoChange {
  requireThat(before.versionId === expected.video && before.item.versionId === expected.pose,
    'VERSION_CONFLICT', '视频或布局已更新，请重新读取', 409);
  db.prepare('DELETE FROM mapping_videos WHERE id=? AND project_id=?').run(before.id, projectId);
  return { before, after: null };
}

function insertVideo(db: Database.Database, projectId: string, video: CanvasVideo) {
  const { id, versionId, content, item } = video;
  db.prepare('INSERT INTO mapping_videos VALUES(?,?,?)').run(id, projectId, JSON.stringify(video));
  const version = db.prepare('INSERT INTO mapping_versions VALUES(?,?,?,?,?)');
  version.run(projectId, 'video', id, versionId, JSON.stringify({ id, versionId, content }));
  version.run(projectId, 'pose', item.id, item.versionId, JSON.stringify(item));
}

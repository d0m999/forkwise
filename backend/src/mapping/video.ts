import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { CoverLicense, VIDEO_TITLE_HEIGHT, type MetadataResult, type VideoMetadata } from './video-contracts.js';
import { saveAsset } from './media.js';
import { DomainError, requireThat } from '../domain/errors.js';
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

// Older projects recorded user moves and resizes before either ownership flag
// existed. Package import retains those changes under the same CanvasItem ID.
export function legacyVideoPlacement(db: Database.Database, projectId: string, item: Pick<CanvasVideo['item'], 'id' | 'pose'>) {
  return db.prepare(`WITH changes(receipt) AS (
      SELECT receipt FROM mapping_changes WHERE project_id=@projectId
      UNION ALL SELECT entry.value -> '$.receipt' FROM mapping_import_archive,
        json_each(mapping_import_archive.changes) AS entry WHERE project_id=@projectId
    ), frames AS (
      SELECT pair.value -> '$.before.item.pose' AS old, pair.value -> '$.after.item.pose' AS new,
        pair.value ->> '$.before.item.versionId' AS basis FROM changes, json_each(receipt,'$.videoChanges') AS pair
      WHERE json_type(receipt,'$.historyTarget') IS NULL AND pair.value ->> '$.after.item.id'=@id
        AND json_type(pair.value,'$.after.item.pose.manualPosition') IS NULL
    ) SELECT
      MAX(new ->> '$.width'=@width AND new ->> '$.height'=@height AND json_type(new,'$.manualSize') IS NULL
        AND (old ->> '$.width'!=@width OR old ->> '$.height'!=@height)) AS resized,
      MAX(CASE WHEN new ->> '$.x'=@x AND new ->> '$.y'=@y AND (old ->> '$.x'!=@x OR old ->> '$.y'!=@y)
        AND old ->> '$.width'=new ->> '$.width' AND old ->> '$.height'=new ->> '$.height' THEN basis END) AS movedFrom
    FROM frames`).get({ projectId, id: item.id, x: item.pose.x, y: item.pose.y, width: item.pose.width, height: item.pose.height }) as
    { resized: number | null; movedFrom: string | null };
}

export function videoCopyPose(db: Database.Database, projectId: string, item: Pick<CanvasVideo['item'], 'id' | 'pose'>) {
  const { pose } = item;
  if (pose.manualSize) return pose;
  const legacy = legacyVideoPlacement(db, projectId, item);
  if (legacy.resized) return { ...pose, manualSize: true as const };
  if (!pose.manualPosition && legacy.movedFrom) return { ...pose, manualPosition: true as const };
  return pose;
}

export function fittedVideoPose(db: Database.Database, projectId: string, item: CanvasVideo['item'], content: CanvasVideo['content']) {
  const { pose } = item;
  const { aspect, preserveFrame } = content;
  if (!aspect || preserveFrame || pose.manualPosition || videoCopyPose(db, projectId, item).manualSize) return pose;
  const height = pose.width * aspect.height / aspect.width + VIDEO_TITLE_HEIGHT;
  return { ...pose, y: pose.y + (pose.height - height) / 2, height };
}

export function completeVideoMetadata(db: Database.Database, command: VideoMetadata, result: MetadataResult) {
  const { projectId } = command;
  const before = findVideo(db, projectId, command.payload.id);
  if (!before || before.versionId !== command.expected) return null;
  const content = { ...before.content, metadataAttempted: true as const };
  if (result.title && !content.title) content.title = result.title;
  if (result.aspect && !content.aspect) {
    content.aspect = result.aspect;
    if (before.item.pose.manualPosition || result.movedFromPose) content.preserveFrame = true;
  }
  if (result.cover && !content.coverAssetId) {
    const id = randomUUID();
    try {
      saveAsset(db, { type: 'asset.save', projectId, commandId: command.commandId, expected: null, payload: {
        id, name: '视频封面.' + result.cover.mime.split('/')[1], ...result.cover,
      } });
      content.coverAssetId = id;
      content.coverLicense = CoverLicense;
    } catch (error) {
      if (!(error instanceof DomainError) || error.code !== 'INVALID_IMAGE') throw error;
    }
  }
  if (JSON.stringify(content) === JSON.stringify(before.content)) return null;
  const pose = !before.content.aspect && content.aspect ? fittedVideoPose(db, projectId, before.item, content) : before.item.pose;
  const item = pose.height === before.item.pose.height ? before.item : { ...before.item, pose, versionId: randomUUID() };
  const after = { ...before, versionId: randomUUID(), content, item };
  db.prepare('UPDATE mapping_videos SET value=? WHERE id=? AND project_id=?').run(JSON.stringify(after), after.id, projectId);
  const version = db.prepare('INSERT INTO mapping_versions VALUES(?,?,?,?,?)');
  version.run(projectId, 'video', after.id, after.versionId, JSON.stringify({ id: after.id, versionId: after.versionId, content }));
  if (item !== before.item) version.run(projectId, 'pose', item.id, item.versionId, JSON.stringify(item));
  return { before, after };
}

// Accept the original gesture frame only across a single, committed automatic fit.
// A user move, resize, deletion or history restore breaks this exact version pair.
export function videoGesturePose(db: Database.Database, projectId: string, video: CanvasVideo, expected: string) {
  if (video.item.versionId === expected) return video.item.pose;
  const pose = db.prepare(`SELECT json_extract(c.receipt,'$.videoChange.before.item.pose')
    FROM mapping_changes c JOIN mapping_receipts r
      ON r.project_id=c.project_id AND r.command_id=json_extract(c.receipt,'$.commandId')
    WHERE c.project_id=? AND json_extract(r.request,'$.type')='video.metadata'
      AND json_extract(c.receipt,'$.videoChange.before.id')=?
      AND json_extract(c.receipt,'$.videoChange.before.item.versionId')=?
      AND json_extract(c.receipt,'$.videoChange.after.item.versionId')=? LIMIT 1`).pluck().get(projectId, video.id, expected, video.item.versionId);
  requireThat(typeof pose === 'string', 'VERSION_CONFLICT', '视频布局已更新，请重新读取', 409);
  return JSON.parse(pose) as CanvasVideo['item']['pose'];
}

export function resizeVideo(db: Database.Database, { projectId, expected, payload }: VideoResize) {
  const before = findVideo(db, projectId, payload.id);
  requireThat(before, 'NOT_FOUND', '视频不存在于当前项目', 404);
  videoGesturePose(db, projectId, before, expected);
  const { x, y, width, height } = before.item.pose;
  const pose = payload.pose;
  if (x === pose.x && y === pose.y && width === pose.width && height === pose.height) return null;
  return writeVideoPose(db, projectId, before, { ...before.item.pose, x: pose.x, y: pose.y,
    width: pose.width, height: pose.height, manualSize: true });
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

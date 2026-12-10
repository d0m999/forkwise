import { validImage } from './media-blocks.js';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { staticSvg } from './static-svg.js';
import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { requireThat } from '../domain/errors.js';
import { rasterImage } from '../services/raster-image.js';
import type { AssetChange, Command, MediaAsset } from './contracts.js';
export type { MediaAsset, ImageAsset } from './contracts.js';

// 资源内容指纹的唯一算式：写入时计算，跨项目复用时按同一算式比对冻结内容。
export function assetHash(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function initializeMedia(db: Database.Database) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS mapping_assets(project_id TEXT NOT NULL REFERENCES mapping_projects(id), id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(project_id,id))',
  );
}
export function readAsset(db: Database.Database, projectId: string, id: string): MediaAsset {
  const value = readAssetRow(db, projectId, id);
  requireThat(value, 'MEDIA_NOT_PERSISTED', '所需媒体尚未持久保存，请完成或移除媒体后重试', 409);
  let asset: MediaAsset;
  try {
    asset = JSON.parse(value) as MediaAsset;
  } catch {
    requireThat(false, 'ASSET_CORRUPT', '原件记录损坏，无法读取');
  }
  verifyAssetBytes(asset);
  return asset;
}

export function readPdfMetadata(db: Database.Database, projectId: string, assetId: string) {
  // 选卡和固定只投影身份，不把 base64 原件载入工作台或对话。
  const row = db.prepare(`SELECT id AS assetId, json_extract(value, '$.name') AS name,
    json_extract(value, '$.hash') AS version FROM mapping_assets
    WHERE project_id=? AND id=? AND json_extract(value, '$.kind')='file'
    AND (json_extract(value, '$.mime')='application/pdf'
      OR (json_extract(value, '$.mime')='application/octet-stream' AND lower(json_extract(value, '$.name')) LIKE '%.pdf'))`).get(projectId, assetId);
  return (row as {assetId: string; name: string; version: string} | undefined) ?? null;
}

export function verifyAssetBytes(asset: Pick<MediaAsset, 'base64' | 'hash'>) {
  requireThat(
    typeof asset?.base64 === 'string' && asset.base64.length > 0,
    'ASSET_CORRUPT',
    '原件字节损坏，无法读取',
  );
  const bytes = Buffer.from(asset.base64, 'base64');
  requireThat(
    bytes.length > 0 && assetHash(bytes) === asset.hash,
    'ASSET_CORRUPT',
    '原件字节损坏，无法读取',
  );
}
export function saveAsset(
  db: Database.Database,
  command: Extract<Command, { type: 'asset.save' }>,
) {
  if (command.payload.kind === 'file') {
    saveFileAsset(db, command);
    return;
  }
  const p = command.payload,
    bytes = Buffer.from(p.base64, 'base64');
  requireThat(
    bytes.length > 0 && bytes.length <= 512 * 1024 && bytes.toString('base64') === p.base64,
    'INVALID_IMAGE',
    '图片须为有效字节且不超过512 KiB',
    413,
  );
  // Reject incomplete containers even when a tolerant decoder reports dimensions.
  const complete =
    p.mime === 'image/png'
      ? completePng(bytes)
      : p.mime === 'image/jpeg'
        ? bytes.subarray(-2).equals(Buffer.from([255, 217]))
        : p.mime === 'image/gif'
          ? bytes.at(-1) === 0x3b
          : p.mime === 'image/webp'
            ? bytes.length >= 12 && bytes.readUInt32LE(4) + 8 === bytes.length
            : p.mime === 'image/svg+xml';
  requireThat(complete, 'INVALID_IMAGE', '图片文件不完整，原内容已保留');
  const { width, height } =
    p.mime === 'image/svg+xml' ? staticSvg(bytes) : rasterImage(bytes, p.mime);
  const decoded = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('../workers/media-decode.mjs', import.meta.url))],
    { input: bytes, timeout: 5000, maxBuffer: 1024 * 1024, windowsHide: true },
  );
  requireThat(
    decoded.status === 0 && !decoded.error,
    'INVALID_IMAGE',
    '图片像素无法完整解码或处理超时，原内容已保留',
  );
  const dimensions = JSON.parse(decoded.stdout.toString()) as { width: number; height: number };
  requireThat(
    dimensions.width === width && dimensions.height === height,
    'INVALID_IMAGE',
    '图片解码尺寸不一致',
  );
  const value: MediaAsset = {
    id: p.id,
    name: p.name,
    mime: p.mime,
    base64: p.base64,
    width,
    height,
    hash: assetHash(bytes),
  };
  writeAssetRow(db, command.projectId, value);
}

function saveFileAsset(db: Database.Database, command: Extract<Command, { type: 'asset.save' }>) {
  const p = command.payload;
  const bytes = Buffer.from(p.base64, 'base64');
  requireThat(
    bytes.length > 0 && bytes.length <= 10 * 1024 * 1024 && bytes.toString('base64') === p.base64,
    'INVALID_FILE',
    '文件须为有效字节且不超过10 MiB',
    413,
  );
  requireThat(/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(p.mime), 'INVALID_FILE', '文件类型格式无效', 400);
  const value: MediaAsset = { id: p.id, name: p.name, mime: p.mime, base64: p.base64, hash: assetHash(bytes), kind: 'file' };
  writeAssetRow(db, command.projectId, value);
}

function readAssetRow(db: Database.Database, projectId: string, id: string) {
  const row = db
    .prepare('SELECT value FROM mapping_assets WHERE project_id=? AND id=?')
    .get(projectId, id) as { value: string } | undefined;
  return row?.value;
}

// 资源写入统一经此校验：redo 恢复历史资源时也不能覆盖同 ID 的不可变内容。
export function writeAssetRow(db: Database.Database, projectId: string, value: MediaAsset) {
  const serialized = JSON.stringify(value);
  const existing = readAssetRow(db, projectId, value.id);
  requireThat(!existing || existing === serialized, 'ID_CONFLICT', '不可变资源身份已使用', 409);
  if (!existing) db.prepare('INSERT INTO mapping_assets VALUES(?,?,?)').run(projectId, value.id, serialized);
}

// 资源内容不可变：undo 只需幂等移除本次粘贴新建的行；redo 的写入仍走 writeAssetRow 的身份校验。
export function restoreAsset(
  db: Database.Database,
  projectId: string,
  change: AssetChange,
  direction: 'history.undo' | 'history.redo',
) {
  if (direction === 'history.undo')
    db.prepare('DELETE FROM mapping_assets WHERE project_id=? AND id=?').run(projectId, change.after.id);
  else writeAssetRow(db, projectId, change.after);
}

export function completePng(bytes: Buffer): boolean {
  if (bytes.length < 20) return false;
  for (let at = 8; at + 12 <= bytes.length; ) {
    const size = bytes.readUInt32BE(at),
      type = bytes.toString('ascii', at + 4, at + 8);
    if (at + size + 12 > bytes.length) return false;
    at += size + 12;
    if (type === 'IEND') return size === 0 && at === bytes.length;
  }
  return false;
}

export function validateImageAssets(
  db: Database.Database,
  projectId: string,
  blocks: import('./contracts.js').Block[],
) {
  for (const block of blocks)
    if (validImage(block)) {
      const a = readAsset(db, projectId, String(block.assetId));
      requireThat(
        block.name === a.name &&
          block.mime === a.mime &&
          block.naturalWidth === a.width &&
          block.naturalHeight === a.height,
        'INVALID_IMAGE',
        '图片引用与已保存原件不一致',
        409,
      );
    }
}

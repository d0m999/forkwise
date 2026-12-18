import Database from 'better-sqlite3';
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { DomainError, requireThat } from '../domain/errors.js';
import type { AccessService } from '../services/access.js';
import { OrganizeTasks } from './organize.js';
import { buildFullPackage, startRetrievalSizeCheck } from './full-package.js';
import type { Project } from './contracts.js';
import { readHistory } from './history.js';
import { readAsset } from './media.js';
import { validImage } from './media-blocks.js';
import { readProjectState } from './project-state.js';
import { hashFile, identity, requireAllowed, type BackupRetention, type Members } from './workspace-backup-retention.js';
import { WORKSPACE_DATABASE_FILENAME } from './workspace-storage-contract.js';

export type ReviewCopy = {
  id: string;
  directory: string;
  sha256: string;
  members: Members;
};

export function checkedCopy(copy: ReviewCopy, retention: BackupRetention) {
  const { copies, deadlines } = retention.read();
  requireAllowed(copy.members, deadlines);
  const registered = copies.filter(item => item.id === copy.id);
  const record = registered[0];
  const path = join(copy.directory, WORKSPACE_DATABASE_FILENAME);
  try {
    const directory = lstatSync(copy.directory);
    if (!record || registered.length !== 1 || record.sha256 !== copy.sha256 || !isDeepStrictEqual(record.members, copy.members) ||
        !directory.isDirectory() || directory.uid !== process.getuid?.() || (directory.mode & 0o7777) !== 0o700 ||
        identity(copy.directory) !== record.directory) throw new Error();
    const entries = readdirSync(copy.directory);
    const file = lstatSync(path);
    if (entries.length !== 1 || entries[0] !== WORKSPACE_DATABASE_FILENAME ||
        !file.isFile() || file.nlink !== 1 || file.uid !== process.getuid?.() || (file.mode & 0o7777) !== 0o600 ||
        identity(path) !== record.file || hashFile(path) !== copy.sha256) throw new Error();
    return path;
  } catch {
    throw new DomainError('BACKUP_COPY_CHANGED', '已有恢复目录的身份、权限或内容不匹配。请检查原目录，保留已有文件后重新校验。', 409);
  }
}

// Each request has its own read-only connection. No workspace startup, migrations,
// execution, external references or background task runners are available here.
function withCopy<T>(path: string, read: (db: Database.Database) => T): T {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    db.pragma('trusted_schema = OFF');
    return read(db);
  } finally {
    db.close();
  }
}

export function packageCopy(path: string, projectId: string, createdAt: string, access: AccessService, limit: number) {
  return withCopy(path, db => {
    const countBytes = startRetrievalSizeCheck(db, projectId, limit);
    // Project task state at backup time so retries produce the same receipt fingerprint.
    const tasks = new OrganizeTasks(db, access).archive(projectId, Date.parse(createdAt), countBytes);
    return buildFullPackage(db, projectId, createdAt, undefined, tasks, limit);
  });
}

export function readCopy(path: string, projectId: string, attachment?: { cardId: string; assetId: string }) {
  return withCopy(path, db => {
    const project = db.prepare('SELECT id,name,version_id AS versionId,revision FROM mapping_projects WHERE id=?')
      .get(projectId) as Project | undefined;
    requireThat(project, 'NOT_FOUND', '副本中没有这项研究。', 404);
    const beforeVideos = !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='mapping_videos'").get();
    const state = readProjectState(db, project, { beforeVideos });
    if (attachment) {
      const { cardId, assetId } = attachment;
      const card = state.cards.find(item => item.id === cardId);
      requireThat(card && (card.attachments?.items.some(item => item.assetId === assetId) ||
        card.body.blocks.some(block => validImage(block) && block.assetId === assetId)),
        'NOT_FOUND', '原件缺失或不属于这张卡片。', 404);
      return { asset: readAsset(db, projectId, assetId) };
    }
    const imageIds = new Set(state.images?.map(image => image.content.assetId));
    const media = [...imageIds].map(id => readAsset(db, projectId, id)).filter(asset => asset.kind !== 'file');
    return { state: { ...state, media, history: readHistory(db, project) } };
  });
}

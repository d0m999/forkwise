import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, stat } from 'node:fs/promises';
import { canonical } from '../domain/canonical.js';
import { requireThat } from '../domain/errors.js';
import { isRestrictedCanvasImage } from '../services/redact-canvas.js';
import { actionVideos, recognitionResult } from './video-recognition-history.js';
import type { AssetChange, Change, Project, Receipt } from './contracts.js';
import { parseCardReference } from './card-reference.js';
import { assetHash, readAsset, verifyAssetBytes } from './media.js';
import { validImage } from './media-blocks.js';
import { hasVideoChangeEvidence, isRecord, verifyConnectorTargets, verifyProjectRecords, verifyVideoPlacementArchive, verifyVideoRecord, type PackageFailure, type VideoRecordReferences } from './package-verify.js';
import { OrganizeArchiveImportCheck } from './organize-archive.js';
import type { OrganizeTask } from './organize-contracts.js';
import { VerificationBinding } from './verification-contracts.js';
import { invalidVerificationReferences, verificationReferences, type VerificationReference } from './verification-evidence.js';
import { isVideoCoverAsset, VideoCreateHistoryImportCheck, type CanvasVideo } from './video-contracts.js';
import { videoHistoryFailure } from './video-history-verify.js';
import { externalCandidateSourceProblem, matchesVerificationBinding, verificationBindingVersion } from './versions.js';
import { readProjectState } from './project-state.js';
import { snapshotMembers } from './workspace-backup-retention.js';
import { WORKSPACE_APPLICATION_ID, WORKSPACE_DATABASE_VERSION } from './workspace-storage-contract.js';

type HistoryAction = {
  session: string;
  before?: Change['before'];
  after?: Change['after'];
  cardLifecycleChanges?: Change['cardLifecycleChanges'];
  cardChanges?: Change['cardChanges'];
  assetChanges?: AssetChange[];
  label?: string;
  videoChanges?: Change['videoChanges'];
  videoChange?: Change['videoChange'];
  videoResults?: Record<string, string>;
};
type History = Record<'undo' | 'redo', HistoryAction[]>;

function workspaceSchema(db: Database.Database, omitAppearance: boolean, beforeProjectDirectories = false, beforeChatLayout = false, beforeVideos = false, beforeShares = false, beforeShareRequests = false, beforeExternalOperations = false) {
  return JSON.stringify(db.prepare(`
    SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'
      AND (? = 0 OR name <> 'mapping_project_directories')
      AND (? = 0 OR name <> 'workspace_chat_layout')
      AND (? = 0 OR name NOT IN ('mapping_videos', 'mapping_video_ids'))
      AND (? = 0 OR tbl_name <> 'workspace_external_shares')
      AND (? = 0 OR tbl_name <> 'workspace_external_share_requests')
      AND (? = 0 OR tbl_name <> 'workspace_external_operations')
      AND (? = 0 OR type <> 'table' OR name <> 'workspace_appearance')
    ORDER BY type,name
  `).all(Number(beforeProjectDirectories), Number(beforeChatLayout), Number(beforeVideos), Number(beforeShares), Number(beforeShareRequests), Number(beforeExternalOperations), Number(omitAppearance)));
}

function records(values: unknown) {
  return Array.isArray(values) ? values.filter(isRecord) : [];
}

type Gap = { kind: 'file' | 'material'; id: string | null; name: string | null; reason: string | null; restricted: boolean };
type Inventory = { originals: number; historyOnly: number; archived: number; gaps: Gap[] };

function checkArchivedResearch(archive: Record<string, unknown>, inventory: Inventory) {
  const objects = records(archive.objects);
  const restricted = new Set(objects.flatMap(object =>
    object.kind === 'source' && typeof object.id === 'string' && isRecord(object.data) && object.data.rights === 'restricted'
      ? [object.id] : []));
  const unavailable = new Set(objects.flatMap(object =>
    object.kind === 'source_version' && typeof object.id === 'string' && isRecord(object.data) &&
      typeof object.data.sourceId === 'string' && restricted.has(object.data.sourceId) ? [object.id] : []));
  const rightsNotice = '旧研究归档含有权利限制的原文，无法生成或恢复此备份';
  requireThat(!records(archive.artifacts).some(artifact => typeof artifact.sourceVersionId === 'string' && unavailable.has(artifact.sourceVersionId)),
    'BACKUP_RESTRICTED_RESEARCH', rightsNotice);
  // Match the v1 exporter's known citation, artifact and source-text forms
  // wherever they are retained in the v1 archive's versions or task results.
  const pending: unknown[] = unavailable.size ? [archive] : [];
  while (pending.length) {
    const value = pending.pop();
    if (Array.isArray(value)) {
      for (const item of value) pending.push(item);
    } else if (isRecord(value)) {
      const blocked = typeof value.sourceVersionId === 'string' && unavailable.has(value.sourceVersionId);
      if (blocked && ('quote' in value || value.kind === 'image')) {
        requireThat(value.unavailableReason === 'rights' && (!('quote' in value) || value.quote === ''),
          'BACKUP_RESTRICTED_RESEARCH', rightsNotice);
      } else if (blocked && 'artifact' in value) {
        requireThat(value.artifact === null && typeof value.omission === 'string' && value.omission,
          'BACKUP_RESTRICTED_RESEARCH', rightsNotice);
      } else if (typeof value.id === 'string' && unavailable.has(value.id) && 'text' in value) {
        requireThat(value.text === null && typeof value.omission === 'string' && value.omission,
          'BACKUP_RESTRICTED_RESEARCH', rightsNotice);
      }
      for (const item of Object.values(value)) pending.push(item);
    }
  }

  for (const material of records(archive.materials)) {
    if (typeof material.text === 'string' && !material.omission) continue;
    const id = typeof material.id === 'string' ? material.id : null;
    inventory.gaps.push({ kind: 'material', id, name: null, restricted: id !== null && unavailable.has(id),
      reason: typeof material.omission === 'string' ? material.omission : null });
  }
  const restrictedHashes = new Set<string>();
  for (const file of records(archive.files)) {
    const restrictedFile = typeof file.sourceId === 'string' && restricted.has(file.sourceId);
    if (restrictedFile && typeof file.hash === 'string') restrictedHashes.add(file.hash);
    const base64 = file.base64;
    if (typeof base64 === 'string' && base64) {
      requireThat(!restrictedFile, 'BACKUP_RESTRICTED_RESEARCH', rightsNotice);
      const bytes = Buffer.from(base64, 'base64');
      requireThat(typeof file.hash !== 'string' || assetHash(bytes) === file.hash,
        'ASSET_CORRUPT', '旧研究归档的原件字节损坏');
      inventory.archived++;
    } else {
      requireThat(typeof file.omission === 'string' && file.omission, 'BACKUP_ASSET_MISSING', '旧研究归档缺失原件及省略说明');
      inventory.gaps.push({ kind: 'file', id: typeof file.id === 'string' ? file.id : null,
        name: typeof file.name === 'string' ? file.name : null, reason: file.omission, restricted: restrictedFile });
    }
  }
  if (!restrictedHashes.size) return;
  const layouts = [isRecord(archive.layout) ? archive.layout.data : undefined];
  if (isRecord(archive.actionHistory)) {
    for (const { layout } of records(archive.actionHistory.entries))
      if (isRecord(layout)) layouts.push(layout.before, layout.after);
  }
  for (const layout of layouts) {
    const canvas = isRecord(layout) ? layout.canvas : undefined;
    const annotations = isRecord(canvas) ? canvas.annotations : undefined;
    const files = isRecord(annotations) ? annotations.files : undefined;
    if (isRecord(files)) requireThat(
      !Object.values(files).some(file => isRecord(file) && isRestrictedCanvasImage(file.dataURL, restrictedHashes)),
      'BACKUP_RESTRICTED_RESEARCH',
      '旧研究归档的画布含有权利限制的原件，无法生成或恢复此备份',
    );
  }
}

export function currentArchiveGaps(db: Database.Database) {
  const rows = db.prepare('SELECT project_id, research FROM mapping_import_archive WHERE research IS NOT NULL')
    .all() as { project_id: string; research: string }[];
  return rows.flatMap(row => {
    const archive: unknown = JSON.parse(row.research);
    const inventory: Inventory = { originals: 0, historyOnly: 0, archived: 0, gaps: [] };
    if (isRecord(archive)) checkArchivedResearch(archive, inventory);
    return inventory.gaps.map(gap => ({ ...gap, projectId: row.project_id }));
  });
}

function checkSnapshot(db: Database.Database, beforeVideos = false) {
  requireThat(
    db.pragma('application_id', { simple: true }) === WORKSPACE_APPLICATION_ID &&
      db.pragma('user_version', { simple: true }) === WORKSPACE_DATABASE_VERSION &&
      db.pragma('journal_mode', { simple: true }) === 'delete',
    'BACKUP_DATABASE_FORMAT',
    '备份的数据库格式或版本不受支持',
  );
  requireThat(
    db.pragma('integrity_check', { simple: true }) === 'ok' && !db.prepare('PRAGMA foreign_key_check').get(),
    'BACKUP_DATABASE_INTEGRITY',
    '备份数据库完整性检查失败',
  );
  requireThat(!db.prepare('SELECT 1 FROM sessions LIMIT 1').get(), 'BACKUP_SESSIONS', '备份含有效范围以外的会话记录');
  const videoIdentity = beforeVideos ? null : db.prepare('SELECT 1 FROM mapping_video_ids WHERE project_id=? AND id=?');
  const readHistory = db.prepare('SELECT value FROM mapping_history WHERE project_id=?');
  for (const row of db.prepare('SELECT project_id AS projectId,id FROM mapping_assets').iterate() as Iterable<{ projectId: string; id: string }>)
    readAsset(db, row.projectId, row.id);
  // Only current, known references require a current asset row. An undone
  // paste can legitimately keep its bytes exclusively on the redo stack.
  const hasAsset = db.prepare('SELECT 1 FROM mapping_assets WHERE project_id = ? AND id = ?');
  const requireAsset = (projectId: string, id: unknown) => requireThat(
    typeof id === 'string' && hasAsset.get(projectId, id),
    'BACKUP_ASSET_MISSING',
    '备份数据库缺少当前内容引用的原件',
  );
  // These projections join their identity table for ordering. A missing
  // identity would silently hide a current record; historical identities may remain.
  for (const [current, identity, label] of [
    ['mapping_cards', 'mapping_card_ids', '卡片'],
    ['mapping_connectors', 'mapping_connector_ids', '普通连线'],
    ['mapping_frames', 'mapping_frame_ids', '分区'],
    ['mapping_groups', 'mapping_group_ids', '组合'],
    ...(!beforeVideos ? [['mapping_videos', 'mapping_video_ids', '视频']] : []),
  ]) {
    requireThat(!db.prepare(`
      SELECT 1 FROM ${current} records
      LEFT JOIN ${identity} ids ON ids.id = records.id AND ids.project_id = records.project_id
      WHERE ids.id IS NULL LIMIT 1
    `).get(), 'BACKUP_DATABASE_INTEGRITY', `备份数据库缺少与现有${label}同项目的身份记录`);
  }
  const readVersion = db.prepare('SELECT value FROM mapping_versions WHERE project_id=? AND domain=? AND id=? AND version_id=?');
  const projects = db.prepare('SELECT id,name,version_id AS versionId,revision FROM mapping_projects').iterate() as Iterable<Project>;
  const inventories = new Map<string, Inventory>();
  const count = db.prepare('SELECT COUNT(*) FROM mapping_assets WHERE project_id=?').pluck();
  for (const project of projects) {
    const inventory: Inventory = { originals: count.get(project.id) as number, historyOnly: 0, archived: 0, gaps: [] };
    inventories.set(project.id, inventory);
    const versionForProject = (domain: string, id: string, versionId: string) => {
      const row = readVersion.get(project.id, domain, id, versionId) as { value: string } | undefined;
      return row && JSON.parse(row.value) as unknown;
    };
    const candidateEvidenceError = '备份中的外部候选缺少一致的固定来源版本';
    const requireCandidateSources = (origin: unknown) => {
      requireThat(!externalCandidateSourceProblem(origin, versionForProject), 'BACKUP_DATABASE_INTEGRITY', candidateEvidenceError);
    };
    for (const row of db.prepare('SELECT receipt FROM mapping_receipts WHERE project_id=?')
      .iterate(project.id) as Iterable<{ receipt: string }>) {
      const candidate = (JSON.parse(row.receipt) as Receipt).externalCandidate;
      if (!candidate) continue;
      requireCandidateSources({ external: candidate.origin });
      const sources = candidate.display?.sources;
      requireThat(Array.isArray(sources) && canonical(sources.map(({ title: _, ...source }) => source)) === canonical(candidate.origin.sources) &&
        canonical(candidate.display.gaps) === canonical(candidate.origin.gaps),
        'BACKUP_DATABASE_INTEGRITY', candidateEvidenceError);
      for (const source of sources) if (source.part === 'title') {
        const version = versionForProject('externalCandidateTitle', parseCardReference(source.reference).cardId, source.version);
        requireThat(isRecord(version) && version.title === source.title, 'BACKUP_DATABASE_INTEGRITY', candidateEvidenceError);
      }
    }
    const videoReferences: VideoRecordReferences = {
      readVersion: (domain, id, versionId) => {
        const row = readVersion.get(project.id, domain, id, versionId) as { value: string } | undefined;
        return row && JSON.parse(row.value);
      },
      hasIdentity: id => Boolean(videoIdentity?.get(project.id, id)),
    };
    const history = readHistory.get(project.id) as { value: string } | undefined;
    if (history) {
      const stack = JSON.parse(history.value) as History;
      const redoAssets = new Map(stack.redo.flatMap(action => (action.assetChanges ?? []).map(pair => [pair.after.id, pair.after] as const)));
      const historyOnly = new Set<string>();
      for (const direction of ['undo', 'redo'] as const) {
        for (const [index, action] of stack[direction].entries()) {
          requireThat(action.session === '', 'BACKUP_SESSIONS', '备份历史含会话身份记录');
          for (const value of [action.before, action.after,
            ...[...(action.cardLifecycleChanges ?? []), ...(action.cardChanges ?? [])].flatMap(pair => [pair.before, pair.after])]) {
            if (value && 'body' in value) requireCandidateSources(value.aiOrigin);
          }
          const failure = videoHistoryFailure(db, project.id, action, `mapping.history.${direction}[${index}]`);
          requireThat(!failure, 'BACKUP_DATABASE_INTEGRITY', `备份的可执行视频历史含不可重放的记录（${failure}）。`);
          for (const pair of actionVideos(action)) {
            const basis = pair?.after ?? pair?.before;
            if (!basis?.content) continue;
            const commandId = action.videoResults?.[basis.id];
            const result = commandId ? recognitionResult(db, project.id, basis, commandId) : undefined;
            const cover = result ? ('video' in result ? result.video.content.coverAssetId : null) : basis.content.coverAssetId;
            if (cover) {
              const asset = hasAsset.get(project.id, cover) ? readAsset(db, project.id, cover) : redoAssets.get(cover);
              requireThat(isVideoCoverAsset(asset), 'BACKUP_ASSET_MISSING', '备份缺少视频历史恢复所需的项目封面');
            }
          }
          if (action.label !== 'video.create' && !Object.hasOwn(action, 'videoChange')) {
            for (const { after } of action.assetChanges ?? []) {
              verifyAssetBytes(after);
              if (!hasAsset.get(project.id, after.id)) historyOnly.add(after.id);
            }
            continue;
          }
          const parsed = VideoCreateHistoryImportCheck.safeParse(action);
          requireThat(videoIdentity && parsed.success,
            'BACKUP_DATABASE_INTEGRITY', '备份的可执行视频历史缺少身份表或创建记录无效');
          const { target, changedIds, videoChange } = parsed.data;
          const failures: PackageFailure[] = [];
          const path = `mapping.history.${direction}[${index}].videoChange.after`;
          verifyVideoRecord(videoChange.after, path, failures, videoReferences);
          requireThat(failures.length === 0, 'BACKUP_DATABASE_INTEGRITY',
            `备份的可执行视频历史含不可重放的记录（${failures[0]?.path ?? ''}）。`);
          const video = videoChange.after as CanvasVideo;
          requireThat(target.id === video.id && changedIds[0] === video.id && changedIds[1] === video.item.id,
            'BACKUP_DATABASE_INTEGRITY', '备份的可执行视频历史与视频创建动作的身份不一致');
        }
      }
      inventory.historyOnly = historyOnly.size;
    }
    const verification: VerificationReference[] = [];
    const bindings = new Map<string, VerificationBinding>();
    for (const row of db.prepare(`SELECT id,version_id AS versionId,value FROM mapping_versions WHERE project_id=? AND domain='verificationOrigin'`)
      .iterate(project.id) as Iterable<{ id: string; versionId: string; value: string }>) {
      const binding = VerificationBinding.safeParse(JSON.parse(row.value));
      requireThat(binding.success && binding.data.id === row.id,
        'BACKUP_VERIFICATION_EVIDENCE', '备份中的查证卡版本格式无效');
      bindings.set(`${row.id}\u0000${row.versionId}`, binding.data);
      verification.push({ origin: binding.data.origin, path: `versions.${row.id}` });
    }
    // Use the normal read path so structurally valid SQLite files still have
    // to open as projects, including blocks above SQLite JSON's nesting limit.
    const state = readProjectState(db, project, { beforeVideos });
    const failures: PackageFailure[] = [];
    const projection = { ...state };
    verifyProjectRecords(projection, failures);
    verifyConnectorTargets(projection, failures);
    (state.videos ?? []).forEach((value, index) => verifyVideoRecord(value, `mapping.videos[${index}]`, failures, videoReferences));
    requireThat(failures.length === 0, 'BACKUP_DATABASE_INTEGRITY',
      `备份数据库含不可读取的项目记录（${failures[0]?.path ?? ''}）。`);
    for (const card of state.cards) {
      requireCandidateSources(card.aiOrigin);
      for (const block of card.body.blocks)
        if (validImage(block)) requireAsset(project.id, block.assetId);
      for (const item of card.attachments?.items ?? []) requireAsset(project.id, item.assetId);
      const bound = bindings.get(`${card.id}\u0000${verificationBindingVersion(card.versionId, card.body.versionId)}`);
      if (card.verificationOrigin || bound) {
        requireThat(!card.aiOrigin && matchesVerificationBinding(bound, card.verificationOrigin, card.title, card.body.blocks),
          'BACKUP_VERIFICATION_EVIDENCE', '备份中当前卡片的查证原文与冻结版本不一致');
      }
    }
    for (const video of state.videos ?? []) if (video.content.coverAssetId) {
      requireAsset(project.id, video.content.coverAssetId);
      requireThat(isVideoCoverAsset(readAsset(db, project.id, video.content.coverAssetId)),
        'BACKUP_ASSET_MISSING', '视频封面须引用本项目图片');
    }
    for (const image of state.images ?? []) requireAsset(project.id, image.content.assetId);
    for (const row of db.prepare('SELECT id,task FROM mapping_organize_tasks WHERE project_id=?')
      .iterate(project.id) as Iterable<{ id: string; task: string }>) {
      verification.push(...verificationReferences(JSON.parse(row.task) as OrganizeTask, `tasks.${row.id}`));
    }
    const archived = db.prepare('SELECT research,extensions FROM mapping_import_archive WHERE project_id=?')
      .get(project.id) as { research: string; extensions: string } | undefined;
    if (archived) {
      const research: unknown = JSON.parse(archived.research);
      if (isRecord(research)) {
        requireThat(!records(research.tasks).some(task => task.runToken != null),
          'BACKUP_SESSIONS', '备份中的旧研究归档含任务运行凭据');
        checkArchivedResearch(research, inventory);
      }
      const extensions: unknown = JSON.parse(archived.extensions);
      verifyVideoPlacementArchive(isRecord(extensions) ? extensions.forkwiseVideoPlacement : undefined, videoReferences, failures);
      requireThat(failures.length === 0, 'BACKUP_DATABASE_INTEGRITY', '备份中的视频摆放依据与布局版本不一致');
      if (isRecord(extensions) && extensions.forkwiseOrganize !== undefined) {
        const parsed = OrganizeArchiveImportCheck.safeParse(extensions.forkwiseOrganize);
        requireThat(parsed.success, 'BACKUP_VERIFICATION_EVIDENCE', '备份中的查证或整理归档格式无效');
        for (const archive of parsed.data)
          for (const task of archive.tasks) verification.push(...verificationReferences(task, `archive.${task.id}`));
      }
    }
    for (const { reason } of invalidVerificationReferences(verification, id => {
      if (!hasAsset.get(project.id, id)) return;
      const asset = readAsset(db, project.id, id);
      return { kind: asset.kind, mime: asset.mime, hash: asset.hash, raw: () => Buffer.from(asset.base64, 'base64').toString('utf8') };
    })) requireThat(false, 'BACKUP_VERIFICATION_EVIDENCE', reason);
  }
  return inventories;
}

function members(db: Database.Database) {
  // The first change belongs to this snapshot. A later rename changes the
  // current version, and another workspace may reuse the same project ID.
  const result = snapshotMembers.safeParse(db.prepare(`
    SELECT p.id, c.revision IS NULL AND NOT EXISTS (
      SELECT 1 FROM mapping_receipts known WHERE known.project_id = p.id
        AND json_extract(known.request, '$.type') IN ('project.create', 'project.import')
    ) AS legacy, CASE WHEN json_extract(r.request, '$.type') IN ('project.create', 'project.import')
      AND json_extract(c.receipt, '$.after.id') = p.id THEN json_extract(c.receipt, '$.after.versionId') END AS origin
    FROM mapping_projects p LEFT JOIN mapping_changes c ON c.project_id = p.id AND c.revision = 1
    LEFT JOIN mapping_receipts r ON r.project_id = p.id AND r.command_id = json_extract(c.receipt, '$.commandId')
  `).all());
  requireThat(result.success, 'BACKUP_DATABASE_INTEGRITY', '无法读取或校验备份数据库。');
  return result.data;
}

// Compare persisted content, not SQLite pages, session credentials or idempotency receipts.
// Compute the publication baseline from the same online copy before credential scrubbing.
export function savedFingerprint(db: Database.Database) {
  const hash = createHash('sha256');
  const tables = db.prepare(`SELECT name FROM sqlite_schema WHERE type='table'
    AND ((name GLOB 'mapping_*' AND name <> 'mapping_receipts')
      OR name IN ('workspace_appearance','workspace_chat_layout','workspace_guide'))
    ORDER BY name`).pluck().all() as string[];
  for (const name of tables) {
    hash.update(JSON.stringify(name));
    const rows = db.prepare(`SELECT * FROM "${name.replaceAll('"', '""')}" ORDER BY rowid`).raw().iterate();
    for (const row of rows) hash.update(JSON.stringify(row));
  }
  return hash.digest('hex');
}

export async function writeWorkspaceSnapshot(source: Database.Database, destination: string, protection = false) {
  await source.backup(destination);
  await chmod(destination, 0o600);
  const db = new Database(destination, { fileMustExist: true });
  try {
    // The protection copy is disposable until fully verified. Do not put
    // old pages containing session data in a second on-disk rollback file.
    db.pragma(protection ? 'journal_mode = MEMORY' : 'journal_mode = DELETE');
    const fingerprint = savedFingerprint(db);
    db.pragma('foreign_keys = ON');
    db.pragma('secure_delete = ON');
    db.transaction(() => {
      db.exec('DELETE FROM sessions');
      const update = db.prepare('UPDATE mapping_history SET value = ? WHERE project_id = ?');
      const rows = db.prepare('SELECT project_id,value FROM mapping_history').all() as { project_id: string; value: string }[];
      for (const row of rows) {
        const stack = JSON.parse(row.value) as History;
        // Keep the string field and the history order. This field is a
        // token hash used only to group edits from the originating session.
        for (const action of [...stack.undo, ...stack.redo]) action.session = '';
        update.run(JSON.stringify(stack), row.project_id);
      }
      const updateResearch = db.prepare('UPDATE mapping_import_archive SET research = ? WHERE project_id = ?');
      const archives = db.prepare('SELECT project_id,research FROM mapping_import_archive WHERE research IS NOT NULL').all() as
        { project_id: string; research: string }[];
      for (const row of archives) {
        const research: unknown = JSON.parse(row.research);
        if (!isRecord(research)) continue;
        const tasksWithToken = records(research.tasks).filter(task => task.runToken != null);
        if (!tasksWithToken.length) continue;
        for (const task of tasksWithToken) task.runToken = null;
        updateResearch.run(JSON.stringify(research), row.project_id);
      }
    })();
    db.exec('VACUUM');
    if (protection) db.pragma('journal_mode = DELETE');
    checkSnapshot(db);
    return { members: members(db), fingerprint };
  } finally {
    db.close();
  }
}

export function projectIdentities(db: Database.Database, identities = members(db)) {
  const names = new Map((db.prepare('SELECT id,name FROM mapping_projects').all() as { id: string; name: string }[])
    .map(project => [project.id, project.name]));
  return identities.map(({ id, origin }) => ({ id, origin, name: names.get(id)! }));
}

export function compareProjects(source: Database.Database, backup: ReturnType<typeof checkWorkspaceRestore>) {
  const current = new Map(projectIdentities(source).map(project => [project.id, project]));
  const projects = backup.projects.map(project => {
    const match = current.get(project.id);
    const relation = !match ? 'backup-only' : !match.origin || !project.origin ? 'unknown'
      : match.origin === project.origin ? 'same' : 'different';
    if (relation === 'same' || relation === 'unknown') current.delete(project.id);
    return { ...project, relation, currentName: match?.name, currentOrigin: match?.origin };
  });
  return { projects, currentOnly: [...current.values()] };
}

export function checkWorkspaceRestore(source: Database.Database, path: string) {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    db.pragma('trusted_schema = OFF');
    // Older full-workspace backups predate the additive binding table. Opening
    // the restored workspace installs it without assigning paths to old projects.
    const appearance = db.prepare("SELECT type,sql FROM sqlite_schema WHERE name='workspace_appearance'").get() as
      { type: string; sql: string } | undefined;
    const originalAppearance = "CREATE TABLE workspace_appearance(slot INTEGER PRIMARY KEY CHECK(slot=1), theme TEXT NOT NULL CHECK(theme IN ('apricot','mist','pine')), tooltips INTEGER NOT NULL CHECK(tooltips IN (0,1))";
    const withMode = originalAppearance + ", mode TEXT NOT NULL DEFAULT 'light' CHECK(mode IN ('light','dark','system'))";
    const beforeRecentStyles = appearance?.type === 'table' && (appearance.sql === originalAppearance + ')' ||
      appearance.sql === withMode + ')' ||
      appearance.sql === withMode + ", language TEXT CHECK(language IN ('zh-CN','en')))");
    const beforeBindings = !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='mapping_project_directories'").get();
    const beforeChatLayout = !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='workspace_chat_layout'").get();
    const beforeVideos = !db.prepare("SELECT 1 FROM sqlite_schema WHERE name IN ('mapping_videos', 'mapping_video_ids')").get();
    const beforeShares = !db.prepare("SELECT 1 FROM sqlite_schema WHERE tbl_name='workspace_external_shares'").get();
    const beforeShareRequests = !db.prepare("SELECT 1 FROM sqlite_schema WHERE tbl_name='workspace_external_share_requests'").get();
    const beforeExternalOperations = !db.prepare("SELECT 1 FROM sqlite_schema WHERE tbl_name='workspace_external_operations'").get();
    requireThat((!beforeBindings || beforeChatLayout) &&
      (!beforeShares || beforeShareRequests) &&
      workspaceSchema(db, beforeRecentStyles) ===
        workspaceSchema(source, !appearance || beforeRecentStyles, beforeBindings, beforeChatLayout, beforeVideos, beforeShares, beforeShareRequests, beforeExternalOperations),
      'BACKUP_DATABASE_FORMAT', '备份数据库结构与当前版本不兼容');
    if (beforeVideos) {
      requireThat(!db.prepare("SELECT 1 FROM mapping_versions WHERE domain='video' LIMIT 1").get(),
        'BACKUP_DATABASE_INTEGRITY', '备份数据库含视频版本但缺少视频记录表');
      for (const table of ['mapping_changes', 'mapping_receipts']) {
        for (const row of db.prepare(`SELECT receipt FROM ${table}`).iterate() as Iterable<{ receipt: string }>)
          requireThat(!hasVideoChangeEvidence(JSON.parse(row.receipt)),
            'BACKUP_DATABASE_INTEGRITY', '备份数据库含视频回执但缺少视频记录表');
      }
    }
    const inventories = checkSnapshot(db, beforeVideos);
    const identities = members(db);
    const projects = projectIdentities(db, identities).map(project => ({ ...project, ...inventories.get(project.id)! }));
    return { members: identities, projects };
  } finally {
    db.close();
  }
}

export async function workspaceFileDigest(path: string, signal?: AbortSignal) {
  const sha = createHash('sha256');
  for await (const bytes of createReadStream(path, signal ? { signal } : {})) sha.update(bytes);
  return { bytes: (await stat(path)).size, sha256: sha.digest('hex') };
}

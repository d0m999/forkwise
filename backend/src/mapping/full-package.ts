import type Database from 'better-sqlite3';
import { DomainError } from '../domain/errors.js';
import { assetHash } from './media.js';
import { SECRET_KEYS } from './secret-keys.js';
import { contentEditTimes } from './search-edits.js';
import { VIDEO_ROWS_BY_IDENTITY } from './video.js';
import { writeZip } from './zip-store.js';
import type { OrganizeTask } from './organize-contracts.js';

const RECORD_QUERIES = {
  cards: 'SELECT c.value AS value FROM mapping_cards c JOIN mapping_card_ids i ON i.id=c.id WHERE c.project_id=? ORDER BY i.rowid',
  texts: 'SELECT value FROM mapping_texts WHERE project_id=? ORDER BY rowid',
  shapes: 'SELECT value FROM mapping_shapes WHERE project_id=? ORDER BY rowid',
  strokes: 'SELECT value FROM mapping_strokes WHERE project_id=? ORDER BY rowid',
  videos: VIDEO_ROWS_BY_IDENTITY,
  images: 'SELECT value FROM mapping_images WHERE project_id=? ORDER BY rowid',
  connectors: 'SELECT c.value AS value FROM mapping_connectors c JOIN mapping_connector_ids i ON i.id=c.id WHERE c.project_id=? ORDER BY i.rowid',
  frames: 'SELECT f.value AS value FROM mapping_frames f JOIN mapping_frame_ids i ON i.id=f.id WHERE f.project_id=? ORDER BY i.rowid',
  groups: 'SELECT g.value AS value FROM mapping_groups g JOIN mapping_group_ids i ON i.id=g.id WHERE g.project_id=? ORDER BY i.rowid',
  containment: 'SELECT value FROM mapping_containment WHERE project_id=? ORDER BY rowid',
  attachments: 'SELECT value FROM mapping_attachments WHERE project_id=? ORDER BY rowid',
  tags: 'SELECT value FROM mapping_tags WHERE project_id=? ORDER BY id',
} as const;

type RecordName = keyof typeof RECORD_QUERIES;
type JsonRecord = Record<string, unknown>;

function records(db: Database.Database, projectId: string, name: RecordName): { parsed: unknown[]; stored: { json: string }[] } {
  // A validated pre-video workspace is opened read-only, without running migrations.
  if (db.readonly && name === 'videos' && !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='mapping_videos'").get())
    return { parsed: [], stored: [] };
  const rows = db.prepare(RECORD_QUERIES[name]).all(projectId) as { value: string }[];
  return {
    parsed: rows.map((row) => JSON.parse(row.value) as unknown),
    stored: rows.map((row) => ({ json: row.value })),
  };
}

function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => redactSecrets(item));
  if (!value || typeof value !== 'object') return value;
  const copy: JsonRecord = {};
  for (const [key, child] of Object.entries(value as JsonRecord)) {
    if (SECRET_KEYS.has(key)) continue;
    copy[key] = redactSecrets(child);
  }
  return copy;
}

// Retrieval only. Count a lower bound before materializing all rows or
// allocating the ZIP. Individual JSON rows and originals still need memory. The HTTP boundary still checks the final ZIP.
export function startRetrievalSizeCheck(db: Database.Database, projectId: string, limit: number) {
  let minimum = 0;
  function count(bytes: number) {
    minimum += bytes;
    if (minimum > limit) throw new DomainError('BACKUP_PACKAGE_LIMIT',
      `完整项目包至少为 ${minimum} 字节，超过取回上限 ${limit} 字节（命令上限 48 MiB）。请保留备份，继续只读核对。`, 413);
  }
  // Current records and versions each appear twice: parsed and as stored JSON strings.
  for (const [name, query] of Object.entries({ ...RECORD_QUERIES, versions: 'SELECT value FROM mapping_versions WHERE project_id=?' })) {
    if (name === 'videos' && !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='mapping_videos'").get()) continue;
    const values = db.prepare(query).pluck().iterate(projectId) as Iterable<string>;
    for (const value of values) {
      count(Buffer.byteLength(JSON.stringify(value)));
      count(Buffer.byteLength(JSON.stringify(JSON.parse(value))));
    }
  }
  // Use the exporter's JS parser and decoder for deep vendor metadata and non-canonical base64.
  const assets = db.prepare('SELECT value FROM mapping_assets WHERE project_id=?').pluck().iterate(projectId) as Iterable<string>;
  for (const value of assets) {
    const asset = JSON.parse(value) as unknown;
    count(Buffer.byteLength(JSON.stringify(asset)));
    for (const resource of resourceDrafts([asset], null)) count(resource.bytes.length);
  }

  // Include keys and structure, using the exporter's JSON semantics even when
  // vendor data exceeds SQLite's JSON nesting limit. Live tasks only append.
  const archive = db.prepare('SELECT research, extensions FROM mapping_import_archive WHERE project_id=?')
    .get(projectId) as { research: string; extensions: string } | undefined;
  if (archive) {
    const research = JSON.parse(archive.research) ?? null;
    count(Buffer.byteLength(JSON.stringify(research)));
    for (const resource of resourceDrafts([], research)) count(resource.bytes.length);
    count(Buffer.byteLength(JSON.stringify(JSON.parse(archive.extensions) ?? {})));
  }
  // JSON formatting and credentials are not part of the exported history.
  // Walk one entry at a time so an oversized change log never accumulates in memory.
  const rows = db.prepare(`
    SELECT receipt AS value FROM mapping_changes WHERE project_id=?
    UNION ALL SELECT value FROM mapping_history WHERE project_id=?
    UNION ALL SELECT history FROM mapping_import_archive WHERE project_id=?
    UNION ALL SELECT changes FROM mapping_import_archive WHERE project_id=?
  `).pluck().iterate(projectId, projectId, projectId, projectId) as Iterable<string>;
  for (const value of rows) count(Buffer.byteLength(JSON.stringify(redactSecrets(JSON.parse(value)))));
  // Continue the same budget as each live task is projected for the archive.
  return count;
}

function stackOf(mapping: {
  cards?: unknown[];
  texts?: unknown[];
  shapes?: unknown[];
  strokes?: unknown[];
  images?: unknown[];
  videos?: unknown[];
}): { kind: string; id: string; createdOrder: number | null }[] {
  const rows: { kind: string; id: string; createdOrder: number | null }[] = [];
  const take = (kind: string, values: unknown[] | undefined) => {
    for (const value of values ?? []) {
      if (!value || typeof value !== 'object') continue;
      const record = value as JsonRecord;
      const item = record.item;
      if (!item || typeof item !== 'object' || typeof (item as JsonRecord).id !== 'string') continue;
      const order = (item as JsonRecord).createdOrder;
      rows.push({
        kind,
        id: String(record.id),
        createdOrder: typeof order === 'number' ? order : null,
      });
    }
  };
  take('card', mapping.cards);
  take('text', mapping.texts);
  take('shape', mapping.shapes);
  take('stroke', mapping.strokes);
  take('image', mapping.images);
  take('video', mapping.videos);
  rows.sort((left, right) => {
    const leftOrder = left.createdOrder ?? Number.MAX_SAFE_INTEGER;
    const rightOrder = right.createdOrder ?? Number.MAX_SAFE_INTEGER;
    if (leftOrder !== rightOrder) return leftOrder - rightOrder;
    if (left.kind !== right.kind) return left.kind < right.kind ? -1 : 1;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  return rows;
}

function membershipOf(
  frames: unknown[],
  groups: unknown[],
  containment: unknown[],
): { frames: { id: string; memberItemIds: string[] }[]; groups: { id: string; memberItemIds: string[] }[] } {
  const rows = containment.filter((row): row is JsonRecord => !!row && typeof row === 'object');
  const members = (kind: string, id: string) =>
    rows
      .filter((row) => {
        const parent = row.parent;
        return !!parent && typeof parent === 'object' && (parent as JsonRecord).kind === kind && (parent as JsonRecord).id === id;
      })
      .map((row) => String(row.id));
  return {
    frames: frames.filter((frame): frame is JsonRecord => !!frame && typeof frame === 'object').map((frame) => ({
      id: String(frame.id),
      memberItemIds: members('frame', String(frame.id)),
    })),
    groups: groups.filter((group): group is JsonRecord => !!group && typeof group === 'object').map((group) => ({
      id: String(group.id),
      memberItemIds: members('group', String(group.itemId)),
    })),
  };
}

interface DraftResource {
  id: string;
  mime: string;
  bytes: Buffer;
}

function* resourceDrafts(assets: unknown[], research: unknown): Generator<DraftResource> {
  for (const asset of assets) {
    if (!asset || typeof asset !== 'object') continue;
    const record = asset as JsonRecord;
    if (typeof record.id !== 'string' || typeof record.mime !== 'string' || typeof record.base64 !== 'string' || record.base64.length === 0)
      continue;
    yield { id: record.id, mime: record.mime, bytes: Buffer.from(record.base64, 'base64') };
  }
  const files = research && typeof research === 'object' ? (research as JsonRecord).files : undefined;
  if (Array.isArray(files)) {
    for (const file of files) {
      if (!file || typeof file !== 'object') continue;
      const record = file as JsonRecord;
      if (typeof record.id !== 'string' || typeof record.base64 !== 'string' || record.base64.length === 0) continue;
      yield {
        id: `research:${record.id}`,
        mime: typeof record.mime === 'string' ? record.mime : 'application/octet-stream',
        bytes: Buffer.from(record.base64, 'base64'),
      };
    }
  }
}

export function buildFullPackage(db: Database.Database, projectId: string, exportedAt: string, research?: unknown, organizeTasks: OrganizeTask[] | null = [], retrievalLimit?: number): Buffer {
  const project = db
    .prepare('SELECT id, name, version_id AS versionId, revision FROM mapping_projects WHERE id=?')
    .get(projectId) as { id: string; name: string; versionId: string; revision: number } | undefined;
  if (!project) throw new DomainError('NOT_FOUND', '项目不存在', 404);
  const archived = db
    .prepare('SELECT research, extensions, history, changes FROM mapping_import_archive WHERE project_id=?')
    .get(projectId) as { research: string; extensions: string; history: string; changes: string } | undefined;
  const effectiveResearch = research === undefined ? (archived ? (JSON.parse(archived.research) as unknown) : null) : research ?? null;
  const extensions = archived ? (JSON.parse(archived.extensions) as JsonRecord | null) ?? {} : {};
  if (organizeTasks === null) delete extensions.forkwiseOrganize;
  else if (organizeTasks.length) {
    const previous = extensions.forkwiseOrganize;
    extensions.forkwiseOrganize = [
      ...(Array.isArray(previous) ? previous : previous === undefined ? [] : [previous]),
      { projectId, tasks: organizeTasks },
    ];
  }
  // 旧历史只作为不可执行的归档随包保留；重导出不再用活表覆盖它。
  const archive = archived
    ? {
        history: redactSecrets((JSON.parse(archived.history) as unknown) ?? { undo: [], redo: [] }),
        changes: redactSecrets((JSON.parse(archived.changes) as unknown) ?? []),
      }
    : null;
  const editTimes = [...contentEditTimes(db, projectId)]
    .map(([cardId, editedAt]) => ({ cardId, editedAt }))
    .sort((left, right) => (left.cardId < right.cardId ? -1 : left.cardId > right.cardId ? 1 : 0));
  const loaded = Object.fromEntries(
    (Object.keys(RECORD_QUERIES) as RecordName[]).map((name) => [name, records(db, projectId, name)]),
  ) as Record<RecordName, { parsed: unknown[]; stored: { json: string }[] }>;
  const assets = (db.prepare('SELECT value FROM mapping_assets WHERE project_id=? ORDER BY id').all(projectId) as { value: string }[]).map(
    (row) => JSON.parse(row.value) as unknown,
  );
  const versions = (
    db
      .prepare('SELECT domain, id, version_id AS versionId, value FROM mapping_versions WHERE project_id=? ORDER BY domain, id, version_id')
      .all(projectId) as { domain: string; id: string; versionId: string; value: string }[]
  ).map((row) => ({
    domain: row.domain,
    id: row.id,
    versionId: row.versionId,
    value: JSON.parse(row.value) as unknown,
    json: row.value,
  }));
  const historyRow = db.prepare('SELECT value FROM mapping_history WHERE project_id=?').get(projectId) as { value: string } | undefined;
  const history = redactSecrets(historyRow ? JSON.parse(historyRow.value) : { undo: [], redo: [] });
  const changes = (
    db.prepare('SELECT revision, receipt FROM mapping_changes WHERE project_id=? ORDER BY revision').all(projectId) as {
      revision: number;
      receipt: string;
    }[]
  ).map((row) => ({ revision: row.revision, receipt: redactSecrets(JSON.parse(row.receipt) as unknown) }));
  const mappingRecords = Object.fromEntries((Object.keys(RECORD_QUERIES) as RecordName[]).map((name) => [name, loaded[name].parsed]));
  const drafts = [...resourceDrafts(assets, effectiveResearch)];
  drafts.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  const resources = drafts.map((draft, index) => {
    const sha256 = assetHash(draft.bytes);
    return {
      id: draft.id,
      mime: draft.mime,
      sha256,
      path: `resources/${String(index).padStart(4, '0')}-${sha256}`,
      bytes: draft.bytes,
    };
  });
  const manifest = {
    format: 'forkwise-project' as const,
    schemaVersion: 2 as const,
    exportedAt,
    projectId: project.id,
    revision: project.revision,
    research: effectiveResearch,
    mapping: {
      project,
      ...mappingRecords,
      assets,
      versions: versions.map(({ domain, id, versionId, value }) => ({ domain, id, versionId, value })),
      history,
      changes,
      archive,
      editTimes,
      membership: membershipOf(loaded.frames.parsed, loaded.groups.parsed, loaded.containment.parsed),
      stack: stackOf(mappingRecords),
      stored: {
        ...Object.fromEntries((Object.keys(RECORD_QUERIES) as RecordName[]).map((name) => [name, loaded[name].stored])),
        versions: versions.map(({ domain, id, versionId, json }) => ({ domain, id, versionId, json })),
      },
    },
    resources: resources.map(({ id, mime, sha256, path }) => ({ id, mime, sha256, path })),
    extensions,
  };
  const entries = [
    { name: 'forkwise-project.json', data: Buffer.from(JSON.stringify(manifest)) },
    ...resources.map((resource) => ({ name: resource.path, data: resource.bytes })),
  ];
  if (retrievalLimit !== undefined) {
    // STORE writes a 30-byte header and a 46-byte directory entry per file, plus the end record.
    const size = entries.reduce((sum, entry) => sum + 30 + 46 + 2 * Buffer.byteLength(entry.name) + entry.data.length, 22);
    if (size > retrievalLimit) throw new DomainError('BACKUP_PACKAGE_LIMIT',
      `完整项目包为 ${size} 字节，超过取回上限 ${retrievalLimit} 字节（命令上限 48 MiB）。请保留备份，继续只读核对。`, 413);
  }
  return writeZip(entries);
}

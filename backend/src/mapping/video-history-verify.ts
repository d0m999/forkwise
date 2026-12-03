import { recognitionHistoryFailure } from './video-recognition-history.js';
import type Database from 'better-sqlite3';
import { isDeepStrictEqual } from 'node:util';
import { isRecord, verifyProjectRecords, verifyVideoRecord, type PackageFailure } from './package-verify.js';
import type { Block } from './contracts.js';
import { imageTask } from './media-blocks.js';
import { projectMediaHistoryBlocks, recordedMediaResults } from './media-history.js';
import { VideoHistoryBatch, type CanvasVideo } from './video-contracts.js';

const replayCollections = {
  cardChanges: 'cards', cardLifecycleChanges: 'cards', textChanges: 'texts', shapeChanges: 'shapes',
  imageChanges: 'images', strokeChanges: 'strokes', videoChanges: 'videos', connectorChanges: 'connectors',
  frameChanges: 'frames', groupChanges: 'groups', containmentChanges: 'containment',
  attachmentChanges: 'attachments', tagChanges: 'tags', assetChanges: null,
} as const;

const batchLabels = new Set(['video.resize', 'canvas.move', 'canvas.move-selection', 'canvas.layer',
  'canvas.duplicate', 'canvas.paste', 'canvas.delete-selection']);

export function videoHistoryFailure(db: Database.Database, projectId: string, action: unknown, path: string): string | null {
  if (!isRecord(action)) return null;
  const recognition = recognitionHistoryFailure(db, projectId, action, path + '.videoResults');
  if (recognition) return recognition;
  const marked = action.label === 'video.resize' || Object.hasOwn(action, 'videoChanges');
  if (typeof action.label !== 'string') return marked ? path : null;
  if (!marked && !batchLabels.has(action.label)) return null;
  const missingOrigin = marked ? `${path}.receipt` : null;
  if (typeof action.id !== 'string') return missingOrigin;
  // Measurements can advance lastRevision; the executing command's receipt
  // gives the committed revision of this action's original change set.
  const origin = db.prepare('SELECT request,receipt FROM mapping_receipts WHERE project_id=? AND command_id=?')
    .get(projectId, action.id) as { request: string; receipt: string } | undefined;
  if (!origin) return missingOrigin;
  let change: unknown, request: unknown;
  let needsVideoCheck = marked;
  try {
    const receipt: unknown = JSON.parse(origin.receipt);
    if (!isRecord(receipt) || receipt.projectId !== projectId || receipt.commandId !== action.id ||
      !Number.isSafeInteger(receipt.revision)) return missingOrigin;
    const row = db.prepare('SELECT receipt FROM mapping_changes WHERE project_id=? AND revision=?')
      .get(projectId, receipt.revision) as { receipt: string } | undefined;
    if (!row) return missingOrigin;
    change = JSON.parse(row.receipt);
    if (!isRecord(change)) return missingOrigin;
    needsVideoCheck ||= Object.hasOwn(change, 'videoChanges');
    if (!needsVideoCheck) return null;
    if (change.revision !== receipt.revision) return `${path}.receipt`;
    request = JSON.parse(origin.request);
  } catch {
    return needsVideoCheck ? `${path}.receipt` : null;
  }

  const parsed = VideoHistoryBatch.safeParse(action);
  if (!parsed.success) return path;
  const history: Record<string, unknown> = parsed.data;
  if (!isRecord(request) || request.type !== parsed.data.label || request.projectId !== projectId || request.commandId !== parsed.data.id ||
    change.projectId !== projectId || change.commandId !== parsed.data.id ||
    !isDeepStrictEqual(change.actor, parsed.data.actor)) return `${path}.receipt`;
  if (!isDeepStrictEqual(change.changedIds, parsed.data.changedIds)) return `${path}.changedIds`;

  const version = db.prepare('SELECT value FROM mapping_versions WHERE project_id=? AND domain=? AND id=? AND version_id=?');
  const readVersion = (domain: string, id: string, versionId: string): unknown => {
    const row = version.get(projectId, domain, id, versionId) as { value: string } | undefined;
    return row && JSON.parse(row.value);
  };
  const videoIdentity = db.prepare('SELECT 1 FROM mapping_video_ids WHERE project_id=? AND id=?');
  const videoReferences = { readVersion, hasIdentity: (id: string) => Boolean(videoIdentity.get(projectId, id)) };
  const videoIds = new Set<string>();
  const { label, changedIds } = parsed.data;
  let mediaResults: ReturnType<typeof recordedMediaResults> | undefined;
  for (const [name, collection] of Object.entries(replayCollections)) {
    const sides = history[name] ?? [], recorded = change[name] ?? [];
    if (!Array.isArray(sides) || !Array.isArray(recorded) || sides.length !== recorded.length) return `${path}.${name}`;
    for (const [index, pair] of sides.entries()) {
      const pairPath = `${path}.${name}[${index}]`;
      const original: unknown = recorded[index];
      if (!isRecord(pair) || !isRecord(original) || !isDeepStrictEqual(pair.changedIds, original.changedIds)) return pairPath;
      if (name === 'cardChanges' && (!pair.before || !pair.after)) return pairPath;
      if (name === 'tagChanges' && !pair.after) return pairPath;
      for (const key of ['before', 'after'] as const) {
        const record: unknown = pair[key], basis = original[key], sidePath = `${pairPath}.${key}`;
        if (record !== null && collection !== null) {
          const failures: PackageFailure[] = [];
          if (collection === 'videos') verifyVideoRecord(record, sidePath, failures, videoReferences);
          else {
            verifyProjectRecords({ [collection]: [record] }, failures);
            if (failures[0]) return sidePath + failures[0].path.slice(`mapping.${collection}[0]`.length);
          }
          if (failures[0]) return failures[0].path;
        }
        if (record === null && basis === null) continue;
        if (!isRecord(record) || !isRecord(basis)) return sidePath;
        let expected = basis;
        if (collection === 'cards' && isRecord(basis.body) && Array.isArray(basis.body.blocks)) {
          const original = basis.body.blocks as Block[];
          if (original.some(imageTask)) {
            try { mediaResults ??= recordedMediaResults(db, projectId, Number(change.revision)); }
            catch { return `${sidePath}.body`; }
            let blocks = original;
            for (const { cardId, ticket, replacement } of mediaResults) {
              if (cardId === basis.id) blocks = projectMediaHistoryBlocks(blocks, ticket, replacement) ?? blocks;
            }
            if (blocks !== original) {
              const body = record.body;
              if (!isRecord(body) || typeof body.id !== 'string' || body.id !== basis.body.id ||
                typeof body.versionId !== 'string' || !isDeepStrictEqual(readVersion('body', body.id, body.versionId), body))
                return `${sidePath}.body`;
              expected = { ...basis, body: { ...basis.body, blocks, versionId: body.versionId } };
            }
          }
        }
        if (isDeepStrictEqual(record, expected)) continue;
        const field = Object.keys(expected).find(field => !isDeepStrictEqual(expected[field], record[field]));
        return field ? `${sidePath}.${field}` : sidePath;
      }
      if (collection === 'videos') {
        const before = pair.before as CanvasVideo | null, after = pair.after as CanvasVideo | null;
        const video = after ?? before!;
        const valid = label === 'canvas.paste' || label === 'canvas.duplicate' ? before === null && after !== null
          : label === 'canvas.delete-selection' ? before !== null && after === null
          : before && after && before.id === after.id && before.item.id === after.item.id &&
            before.versionId === after.versionId && before.item.versionId !== after.item.versionId;
        if (!valid || videoIds.has(video.id) || !changedIds.includes(video.item.id) ||
          ((!before || !after) && !changedIds.includes(video.id))) return pairPath;
        videoIds.add(video.id);
      }
    }
  }
  return null;
}

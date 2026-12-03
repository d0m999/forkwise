import type Database from 'better-sqlite3';
import { isDeepStrictEqual } from 'node:util';
import { isRecord, verifyProjectRecords, verifyVideoRecord, type PackageFailure } from './package-verify.js';
import { fallbackCardPose, fittedVideoPose } from './video.js';
import { ShortLinkReason, VideoMetadataCommand, VideoResolveCommand, VideoRetryCommand, type CanvasVideo } from './video-contracts.js';
import type { Card, Change, Receipt } from './contracts.js';

type RecognitionResult = { video: CanvasVideo; fittedFrom?: string } | { card: Card };
type RecognitionAction = { videoChange?: Change['videoChange']; videoChanges?: Change['videoChanges'] };

export function actionVideos(action: RecognitionAction) {
  return [...(action.videoChange ? [action.videoChange] : []), ...(action.videoChanges ?? [])];
}

// The history stack points to the exact derived command. Audit rows and immutable
// versions must agree before a restore can depend on either the card or the video.
export function recognitionResult(db: Database.Database, projectId: string, original: CanvasVideo, commandId: string): RecognitionResult | undefined {
  const row = db.prepare('SELECT request,receipt FROM mapping_receipts WHERE project_id=? AND command_id=?')
    .get(projectId, commandId) as { request: string; receipt: string } | undefined;
  if (!row) return;
  const raw = JSON.parse(row.request);
  const parsed = (raw?.type === 'video.metadata' ? VideoMetadataCommand : raw?.type === 'video.retry' ? VideoRetryCommand : VideoResolveCommand).safeParse(raw);
  if (!parsed.success) return;
  const command = parsed.data, receipt: Receipt = JSON.parse(row.receipt);
  if (command.commandId !== commandId || receipt.commandId !== commandId || command.projectId !== projectId ||
      receipt.projectId !== projectId || command.payload.id !== original.id || !Number.isSafeInteger(receipt.revision)) return;
  const stored = db.prepare('SELECT receipt FROM mapping_changes WHERE project_id=? AND revision=?')
    .get(projectId, receipt.revision) as { receipt: string } | undefined;
  if (!stored) return;
  const change: Change = JSON.parse(stored.receipt);
  if (change.commandId !== commandId || change.projectId !== projectId || change.revision !== receipt.revision ||
      !isDeepStrictEqual(change.changedIds, receipt.changedIds)) return;
  const before = change.videoChange?.before, after = change.videoChange?.after;
  if (!before) return;
  const version = db.prepare('SELECT value FROM mapping_versions WHERE project_id=? AND domain=? AND id=? AND version_id=?');
  const readVersion = (domain: string, id: string, versionId: string) => {
    const row = version.get(projectId, domain, id, versionId) as { value: string } | undefined;
    return row && JSON.parse(row.value);
  };
  const failures: PackageFailure[] = [];
  verifyVideoRecord(before, 'before', failures, { readVersion });
  if (failures.length || before.id !== original.id || before.item.id !== original.item.id || before.versionId !== command.expected ||
      before.content.originalUrl !== original.content.originalUrl) return;
  if (command.type === 'video.metadata') {
    if (!after || change.after !== null || after.id !== before.id || !after.content.metadataAttempted) return;
    verifyVideoRecord(after, 'after', failures, { readVersion });
    const { title, coverAssetId, coverLicense, aspect, preserveFrame, metadataAttempted, ...identity } = after.content;
    const was = before.content;
    const { title: oldTitle, coverAssetId: oldCover, coverLicense: oldLicense, aspect: oldAspect, preserveFrame: earlierMove, metadataAttempted: attempted, ...oldIdentity } = was;
    const field = command.payload.field;
    const canFill = (name: string) => field === 'missing' || field === name;
    if (failures.length || !isDeepStrictEqual(identity, oldIdentity) ||
        (oldTitle || !canFill('title')) && title !== oldTitle ||
        (oldCover || !canFill('cover')) && (oldCover !== coverAssetId || oldLicense !== coverLicense) ||
        (oldAspect || !canFill('aspect')) && (!isDeepStrictEqual(oldAspect, aspect) || earlierMove !== preserveFrame)) return;
    if (!oldAspect && preserveFrame && !before.item.pose.manualPosition) {
      if (change.metadataStartPose) {
        const start = readVersion('pose', before.item.id, change.metadataStartPose)?.pose;
        if (!start || start.x === before.item.pose.x && start.y === before.item.pose.y) return;
      } else if (before.item.pose.autoFit && !before.item.pose.keepFrame) return;
    }
    // Old receipts may contain a committed centre fit without today's opt-in.
    // Verify that exact transformation only when the immutable pose version changed.
    const newPoseVersion = after.item.versionId !== before.item.versionId;
    const pose = !oldAspect && aspect
      ? fittedVideoPose(before.item.pose, after.content, before.item.pose.autoFit === true || newPoseVersion)
      : before.item.pose;
    const poseChanged = !isDeepStrictEqual(pose, before.item.pose);
    const ids = [before.id, ...(poseChanged ? [before.item.id] : []), ...(!oldCover && coverAssetId ? [coverAssetId] : [])];
    if (!isDeepStrictEqual(after.item, { ...before.item, pose, versionId: after.item.versionId }) ||
        poseChanged !== (after.item.versionId !== before.item.versionId) || !isDeepStrictEqual(receipt.changedIds, ids) ||
        !isDeepStrictEqual(receipt.videoVersions, { video: after.versionId, pose: after.item.versionId }) || receipt.deletedIds || change.deletedIds) return;
    return { video: after, ...(poseChanged ? { fittedFrom: before.item.versionId } : {}) };
  }
  if (!before.content.shortLink ||
      command.type === 'video.resolve' && before.content.shortLink.state !== 'pending') return;
  if (after) {
    verifyVideoRecord(after, 'after', failures, { readVersion });
    if (failures.length || change.after !== null || after.id !== before.id || !isDeepStrictEqual(after.item, before.item) ||
        !isDeepStrictEqual(receipt.changedIds, [before.id]) || receipt.deletedIds !== undefined || change.deletedIds !== undefined ||
        after.content.originalUrl !== before.content.originalUrl || after.content.shortLink?.intent !== before.content.shortLink.intent ||
        (command.type === 'video.retry' ? after.content.shortLink.state !== 'pending' : after.content.shortLink.state === 'pending') ||
        !isDeepStrictEqual(receipt.videoVersions, { video: after.versionId, pose: after.item.versionId })) return;
    return { video: after };
  }
  const card = change.after;
  if (command.type !== 'video.resolve' || before.content.shortLink.intent !== 'paste' || !card || !('body' in card)) return;
  verifyProjectRecords({ cards: [card] }, failures);
  if (failures.length || card.item.id !== original.item.id || card.item.createdOrder !== before.item.createdOrder || !isDeepStrictEqual(card.item.pose, fallbackCardPose(before.item.pose)) ||
      !isDeepStrictEqual(receipt.changedIds, [before.id, card.id, card.body.id, card.item.id]) ||
      !isDeepStrictEqual(receipt.deletedIds, [before.id]) || !isDeepStrictEqual(change.deletedIds, receipt.deletedIds) ||
      !ShortLinkReason.safeParse(receipt.shortLinkReason).success || change.shortLinkReason !== receipt.shortLinkReason ||
      !isDeepStrictEqual(receipt.versions, { thought: card.versionId, body: card.body.versionId, pose: card.item.versionId }) ||
      !isDeepStrictEqual(readVersion('body', card.body.id, card.body.versionId), card.body) ||
      !isDeepStrictEqual(readVersion('pose', card.item.id, card.item.versionId), card.item) ||
      !db.prepare('SELECT 1 FROM mapping_card_ids WHERE project_id=? AND id=?').get(projectId, card.id)) return;
  return { card };
}

type VideoTravel = { actionId: string; label: string; direction: 'history.undo' | 'history.redo' };

function previousVideoPose(db: Database.Database, project: string, side: CanvasVideo, travel: VideoTravel, aspect: NonNullable<CanvasVideo['content']['aspect']>) {
  // A retained SQLite workspace has the actual request direction for every travel.
  // Project imports have their own fresh history. Never consult their archive.
  const complete = db.prepare(`SELECT count(r.command_id)=p.revision AND count(c.revision)=p.revision
      AND min(c.revision)=1 AND max(c.revision)=p.revision
    FROM mapping_projects p LEFT JOIN mapping_changes c ON c.project_id=p.id LEFT JOIN mapping_receipts r
    ON r.project_id=c.project_id AND r.command_id=c.receipt ->> '$.commandId' WHERE p.id=?`).pluck().get(project);
  const rows = db.prepare(`SELECT r.command_id AS id, r.request ->> '$.type' AS type,
      coalesce(c.receipt ->> '$.videoHistoryActionId', r.request ->> '$.payload.actionId') AS bound,
      pair.value -> '$.before.item' AS item, pair.value -> '$.before.content.aspect' AS aspect
    FROM mapping_changes c JOIN mapping_receipts r ON r.project_id=c.project_id AND r.command_id=c.receipt ->> '$.commandId'
    JOIN json_each(CASE WHEN json_type(c.receipt,'$.videoChange')='object' THEN json_array(c.receipt -> '$.videoChange')
      ELSE c.receipt -> '$.videoChanges' END) pair
    WHERE c.project_id=@project AND (r.request ->> '$.type'=@label OR
      (r.request ->> '$.type' IN ('history.undo','history.redo') AND c.receipt ->> '$.historyTarget.label'=@label))
      AND coalesce(pair.value ->> '$.before.id',pair.value ->> '$.after.id')=@video
      AND coalesce(pair.value ->> '$.before.item.id',pair.value ->> '$.after.item.id')=@item ORDER BY c.revision`);
  type Row = { id: string; type: string; bound: string | null; item: string | null; aspect: string | null };
  const undo: string[] = [], redo: string[] = [];
  let previous: Row | undefined;
  // Each original video command of this label is one action. Filtering both
  // originals and actual travels to this item preserves their relative stack
  // order. An evicted/abandoned entry is never travelled by the source writer.
  for (const row of rows.iterate({ project, label: travel.label, video: side.id, item: side.item.id }) as Iterable<Row>) {
    if (row.type === travel.label) {
      undo.push(row.id);
      redo.length = 0;
      continue;
    }
    const undoing = row.type === 'history.undo';
    const selected = (undoing ? undo : redo).pop();
    if (complete && (!selected || row.bound && row.bound !== selected)) return;
    if (selected) (undoing ? redo : undo).push(selected);
    if (row.type !== travel.direction) continue;
    const action = row.bound ?? (complete ? selected : undefined);
    if (!action) previous = undefined;
    else if (action === travel.actionId) previous = row;
  }
  if (!previous?.item || !previous.aspect || !isDeepStrictEqual(JSON.parse(previous.aspect), aspect)) return;
  const item = JSON.parse(previous.item) as CanvasVideo['item'];
  const saved = db.prepare("SELECT value FROM mapping_versions WHERE project_id=? AND domain='pose' AND id=? AND version_id=?")
    .pluck().get(project, side.item.id, item.versionId);
  if (typeof saved === 'string' && isDeepStrictEqual(JSON.parse(saved), item)) return item.pose;
}

// Recover only committed, immutable frames. A legacy frame alone carries no fit permission.
export function restoredVideoPose(db: Database.Database, projectId: string, side: CanvasVideo, content: CanvasVideo['content'],
  previous?: VideoTravel) {
  if (side.content.aspect || !content.aspect) return side.item.pose;
  if (side.item.pose.autoFit) return fittedVideoPose(side.item.pose, content);
  const saved = previous && previousVideoPose(db, projectId, side, previous, content.aspect);
  if (saved) return saved;

  // Other historical sides can reuse only a verified metadata fit of their own
  // input pose version, regardless of which title/cover receipt completed last.
  const id = db.prepare(`SELECT receipt ->> '$.commandId' FROM mapping_changes
    WHERE project_id=? AND receipt ->> '$.videoChange.before.id'=? AND receipt ->> '$.videoChange.before.item.id'=?
      AND receipt ->> '$.videoChange.before.item.versionId'=? AND receipt ->> '$.videoChange.before.content.aspect' IS NULL
      AND receipt ->> '$.videoChange.after.content.aspect' IS NOT NULL
      AND receipt ->> '$.videoChange.before.item.versionId' != receipt ->> '$.videoChange.after.item.versionId' LIMIT 1`)
    .pluck().get(projectId, side.id, side.item.id, side.item.versionId);
  if (typeof id === 'string') {
    const result = recognitionResult(db, projectId, side, id);
    if (result && 'video' in result && result.fittedFrom === side.item.versionId &&
        isDeepStrictEqual(result.video.content.aspect, content.aspect)) return result.video.item.pose;
  }
  return side.item.pose;
}

export function recognitionHistoryFailure(db: Database.Database, projectId: string, action: Record<string, unknown>, path: string) {
  const pairs = [...(action.videoChange ? [action.videoChange] : []), ...(Array.isArray(action.videoChanges) ? action.videoChanges : [])];
  const references = action.videoResults ?? {};
  if (!isRecord(references)) return path;
  const remaining = new Set(Object.keys(references));
  // A missing or replaced pointer must not silently restore the pre-recognition video.
  for (const pair of pairs) {
    const basis = isRecord(pair) && (pair.after ?? pair.before);
    if (!isRecord(basis) || !isRecord(basis.content)) continue;
    if (!isRecord(basis.item) || typeof basis.id !== 'string' || typeof action.id !== 'string') return path;
    const latest = db.prepare(`SELECT r.command_id FROM mapping_receipts origin JOIN mapping_receipts r ON r.project_id=origin.project_id
      WHERE origin.project_id=? AND origin.command_id=? AND json_extract(r.request,'$.payload.id')=?
        AND json_extract(r.request,'$.type') IN ('video.resolve','video.retry','video.metadata')
        AND json_extract(r.receipt,'$.revision') > json_extract(origin.receipt,'$.revision')
        AND (json_type(r.receipt,'$.videoVersions')='object' OR json_type(r.receipt,'$.versions')='object')
      ORDER BY json_extract(r.receipt,'$.revision') DESC LIMIT 1`).pluck().get(projectId, action.id, basis.id);
    const commandId = Object.hasOwn(references, basis.id) ? references[basis.id] : undefined;
    if (commandId !== latest || commandId !== undefined && (typeof commandId !== 'string' ||
        !recognitionResult(db, projectId, basis as unknown as CanvasVideo, commandId))) return path;
    remaining.delete(basis.id);
  }
  return remaining.size ? path : null;
}

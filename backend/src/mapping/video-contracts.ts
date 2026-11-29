import { z } from 'zod';
import { parseVideoUrl } from './video-link.js';

const Id = z.string().min(1).max(160);
const VideoUrl = z.string().refine(value => parseVideoUrl(value) !== null, '请输入有效的 HTTP(S) 视频链接');
export const VideoPose = z.strictObject({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
});

const VideoContentFields = {
  originalUrl: VideoUrl,
  site: z.string().min(1),
  contentId: z.string().min(1).nullable(),
  part: z.int().positive().nullable(),
  startSeconds: z.number().finite().nonnegative().nullable(),
  title: z.null(),
  coverAssetId: z.null(),
};
export const VideoContentImportCheck = z.object(VideoContentFields);
export const VideoSnapshotContent = z.looseObject(VideoContentFields);

export const VideoCreateCommand = z.strictObject({
  type: z.literal('video.create'),
  commandId: Id,
  projectId: Id,
  expected: z.null(),
  payload: z.strictObject({ id: Id, url: VideoUrl, pose: VideoPose }),
});
export type VideoCreate = z.infer<typeof VideoCreateCommand>;

export const VideoResizeCommand = VideoCreateCommand.extend({
  type: z.literal('video.resize'),
  expected: Id,
  payload: z.strictObject({ id: Id, pose: VideoPose }),
});
export type VideoResize = z.infer<typeof VideoResizeCommand>;

const VideoHistoryEnvelope = z.strictObject({
  session: z.string(),
  lastRevision: z.int().positive(),
  id: Id,
  target: z.strictObject({ id: z.string().min(1), title: z.string() }),
  actor: z.strictObject({ id: z.string().min(1), type: z.enum(['human', 'agent', 'system']) }),
  before: z.null(),
  after: z.null(),
});

// This is the exact shape of actions already recorded by #87.
export const VideoCreateHistoryImportCheck = VideoHistoryEnvelope.extend({
  label: z.literal('video.create'),
  videoChange: z.strictObject({ before: z.null(), after: z.unknown() }),
  changedIds: z.tuple([Id, Id]),
});

const HistoryRecord = z.looseObject({ id: z.string().min(1) });
const VersionedRecord = HistoryRecord.extend({ versionId: z.string().min(1) });
const ChangeSides = { before: VersionedRecord.nullable(), after: VersionedRecord.nullable() };
const ChangePair = z.strictObject(ChangeSides).refine(change => change.before !== null || change.after !== null);
const CardLifecyclePairs = z.array(z.strictObject({ ...ChangeSides, changedIds: z.array(z.string()).optional() })
  .refine(change => change.before !== null || change.after !== null)).optional();
const AssetPairs = z.array(z.strictObject({ before: HistoryRecord.nullable(), after: HistoryRecord })).optional();
const Pairs = z.array(ChangePair).optional();
const VideoBatchEnvelope = VideoHistoryEnvelope.extend({
  videoChanges: z.array(ChangePair).min(1),
  changedIds: z.array(z.string().min(1)),
});
const Geometry = { cardChanges: Pairs, textChanges: Pairs, shapeChanges: Pairs, imageChanges: Pairs, strokeChanges: Pairs };
const Scene = { frameChanges: Pairs, groupChanges: Pairs, containmentChanges: Pairs, connectorChanges: Pairs,
  cardLifecycleChanges: CardLifecyclePairs, textChanges: Pairs, shapeChanges: Pairs, imageChanges: Pairs, strokeChanges: Pairs };
const StructuralReceipt = {
  commandId: Id.optional(),
  projectId: Id.optional(),
  revision: z.int().positive().optional(),
  writtenAt: z.string().optional(),
  deletedIds: z.array(z.string()).optional(),
};
const VersionMap = z.record(z.string(), z.string()).optional();
const Empty = z.tuple([]).optional();

// Mixed video actions still restore their own card, frame and connector changes.
// Every variant permits only the fields its writer can produce.
export const VideoHistoryBatch = z.discriminatedUnion('label', [
  VideoBatchEnvelope.extend({
    label: z.literal('video.resize'),
    videoChanges: z.tuple([ChangePair]),
    cardChanges: Empty, textChanges: Empty, shapeChanges: Empty, imageChanges: Empty, strokeChanges: Empty,
  }),
  VideoBatchEnvelope.extend({ label: z.literal('canvas.layer'), ...Geometry }),
  VideoBatchEnvelope.extend({
    label: z.enum(['canvas.move', 'canvas.move-selection']),
    ...Geometry, ...StructuralReceipt, containmentChanges: Pairs, itemPoseVersions: VersionMap,
  }),
  VideoBatchEnvelope.extend({
    label: z.enum(['canvas.duplicate', 'canvas.paste']),
    ...Scene, ...StructuralReceipt, connectorVersions: VersionMap, tagChanges: Pairs, assetChanges: AssetPairs,
  }),
  VideoBatchEnvelope.extend({
    label: z.literal('canvas.delete-selection'),
    ...Scene, ...StructuralReceipt, connectorVersions: VersionMap, attachmentChanges: Pairs,
  }),
]);

export function hasVideoBatchHistory(action: { label?: string | undefined }) {
  return action.label === 'video.resize' || Object.hasOwn(action, 'videoChanges');
}

export interface CanvasVideo {
  kind: 'video';
  id: string;
  versionId: string;
  content: z.infer<typeof VideoContentImportCheck>;
  item: { id: string; versionId: string; createdOrder: number; pose: z.infer<typeof VideoPose> };
}
export type VideoVersion = Pick<CanvasVideo, 'id' | 'versionId' | 'content'>;
export type VideoChange = { before: CanvasVideo | null; after: CanvasVideo | null };

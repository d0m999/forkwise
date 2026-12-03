import { z } from 'zod';
import { parseVideoUrl, readBilibiliShortLink } from './video-link.js';

const Id = z.string().min(1).max(160);
const VideoUrl = z.string().refine(value => parseVideoUrl(value) !== null, '请输入有效的 HTTP(S) 视频链接');
const VideoPoseFields = {
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
};
const VideoPose = z.strictObject(VideoPoseFields);
export const VideoSnapshotPose = z.looseObject({ ...VideoPoseFields, autoFit: z.literal(true).optional(), manualSize: z.literal(true).optional(), manualPosition: z.literal(true).optional(), keepFrame: z.literal(true).optional() });
const LegacyPlacement = z.enum(['auto', 'move', 'resize', 'keep']);
export const VideoPlacementArchive = z.array(z.looseObject({
  itemId: Id, currentVersionId: Id, versions: z.array(z.tuple([Id, LegacyPlacement])),
}));
export type VideoPlacementArchive = z.infer<typeof VideoPlacementArchive>;
export const VIDEO_TITLE_HEIGHT = 34;
export const VideoAspect = z.strictObject({ width: z.int().positive().max(65535), height: z.int().positive().max(65535) });
export const coverMimeTypes = ['image/jpeg', 'image/png', 'image/webp'] as const;
export function isVideoCoverAsset(value: unknown) {
  if (!value || typeof value !== 'object') return false;
  const asset = value as Record<string, unknown>;
  return asset.kind !== 'file' && coverMimeTypes.some(type => type === asset.mime) &&
    typeof asset.width === 'number' && asset.width > 0 && typeof asset.height === 'number' && asset.height > 0;
}
export const CoverLicense = 'https://creativecommons.org/publicdomain/zero/1.0/';

const LinkIntent = z.enum(['paste', 'explicit']);
export const ShortLinkReason = z.enum(['non-video', 'unavailable', 'restricted', 'timeout', 'unknown', 'destination', 'limit']);
export type ShortLinkReason = z.infer<typeof ShortLinkReason>;
const ShortLink = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('pending'), intent: LinkIntent }),
  z.strictObject({ state: z.literal('confirmed'), intent: LinkIntent }),
  z.strictObject({ state: z.literal('original-page'), intent: z.literal('explicit'), reason: ShortLinkReason }),
]);
export type ShortLinkResult = { contentId: string; part: number | null; startSeconds: number | null }
  | { reason: ShortLinkReason };

const VideoContentFields = {
  originalUrl: VideoUrl,
  shortLink: ShortLink.optional(),
  site: z.string().min(1),
  contentId: z.string().min(1).nullable(),
  part: z.int().positive().nullable(),
  startSeconds: z.number().finite().nonnegative().nullable(),
  title: z.string().trim().min(1).max(1000).nullable(),
  coverAssetId: Id.nullable(),
  coverLicense: z.literal(CoverLicense).optional(),
  aspect: VideoAspect.optional(),
  preserveFrame: z.literal(true).optional(),
  metadataAttempted: z.literal(true).optional(),
};
type BaseContent = z.infer<z.ZodObject<typeof VideoContentFields>>;
function checkVideoContent(content: BaseContent, ctx: z.RefinementCtx) {
  if (content.preserveFrame && !content.aspect)
    ctx.addIssue({ code: 'custom', path: ['preserveFrame'], message: '保留比例补齐前的外框须有正片比例' });
  if (Boolean(content.coverAssetId) !== Boolean(content.coverLicense))
    ctx.addIssue({ code: 'custom', path: ['coverLicense'], message: '已保存的封面与封面许可须同时存在' });
  if (content.shortLink && !(content.site === '哔哩哔哩' && readBilibiliShortLink(content.originalUrl) &&
      (content.shortLink.state === 'confirmed' ? /^(?:BV[\da-zA-Z]{10}|av\d+)$/u.test(content.contentId ?? '') : content.contentId === null)))
    ctx.addIssue({ code: 'custom', path: ['shortLink'], message: '短链状态与来源或视频身份不一致' });
}
export const VideoContentImportCheck = z.object(VideoContentFields).superRefine(checkVideoContent);
export const VideoSnapshotContent = z.looseObject(VideoContentFields).superRefine(checkVideoContent);

export const VideoCreateCommand = z.strictObject({
  type: z.literal('video.create'),
  commandId: Id,
  projectId: Id,
  expected: z.null(),
  payload: z.strictObject({ id: Id, url: VideoUrl, intent: LinkIntent.optional(), markerSeconds: z.int().nonnegative().optional(), pose: VideoPose }),
});
export type VideoCreate = z.infer<typeof VideoCreateCommand>;

export const VideoResizeCommand = VideoCreateCommand.extend({
  type: z.literal('video.resize'),
  expected: Id,
  // Callers may round-trip known read-only pose flags. The writer derives
  // ownership from the stored frame and applies only the requested geometry.
  payload: z.strictObject({ id: Id, pose: VideoPose.extend({
    autoFit: VideoSnapshotPose.shape.autoFit, keepFrame: VideoSnapshotPose.shape.keepFrame, manualPosition: VideoSnapshotPose.shape.manualPosition, manualSize: VideoSnapshotPose.shape.manualSize,
  }) }),
});
export type VideoResize = z.infer<typeof VideoResizeCommand>;

export const VideoResolveCommand = VideoResizeCommand.extend({
  type: z.literal('video.resolve'), payload: z.strictObject({ id: Id }),
});
export const VideoRetryCommand = VideoResolveCommand.extend({ type: z.literal('video.retry') });
export const VideoMetadataCommand = VideoResolveCommand.extend({
  type: z.literal('video.metadata'), payload: z.strictObject({ id: Id, field: z.enum(['missing', 'title', 'cover', 'aspect']) }),
});
export type VideoMetadata = z.infer<typeof VideoMetadataCommand>;
export type MetadataField = VideoMetadata['payload']['field'];
export type MetadataResult = { movedFromPose?: string; title?: string; aspect?: z.infer<typeof VideoAspect>;
  cover?: { mime: typeof coverMimeTypes[number]; base64: string } };
export type VideoRecognition = z.infer<typeof VideoResolveCommand> | z.infer<typeof VideoRetryCommand>;

const VideoHistoryEnvelope = z.strictObject({
  session: z.string(),
  lastRevision: z.int().positive(),
  videoResults: z.record(Id, Id).optional(),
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

export interface CanvasVideo {
  kind: 'video';
  id: string;
  versionId: string;
  content: z.infer<typeof VideoContentImportCheck>;
  item: { id: string; versionId: string; createdOrder: number; pose: z.infer<typeof VideoPose> & { autoFit?: true | undefined; manualSize?: true | undefined; manualPosition?: true | undefined; keepFrame?: true | undefined } };
}
export type VideoVersion = Pick<CanvasVideo, 'id' | 'versionId' | 'content'>;
export type VideoChange = { before: CanvasVideo | null; after: CanvasVideo | null };

import { z } from 'zod';
import { parseVideoUrl } from './video-link.js';

const Id = z.string().min(1).max(160);
const VideoUrl = z.string().refine(value => parseVideoUrl(value) !== null, '请输入有效的 HTTP(S) 视频链接');
const VideoPose = z.strictObject({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
});

export const VideoContentImportCheck = z.object({
  originalUrl: VideoUrl,
  site: z.string().min(1),
  contentId: z.string().min(1).nullable(),
  part: z.int().positive().nullable(),
  startSeconds: z.number().finite().nonnegative().nullable(),
  title: z.null(),
  coverAssetId: z.null(),
});

export const VideoCreateCommand = z.strictObject({
  type: z.literal('video.create'),
  commandId: Id,
  projectId: Id,
  expected: z.null(),
  payload: z.strictObject({ id: Id, url: VideoUrl, pose: VideoPose }),
});
export type VideoCreate = z.infer<typeof VideoCreateCommand>;

// Mirrors recordAction for a video creation. Other action fields can dispatch
// undo/redo to a different handler even when videoChange itself is intact.
export const VideoCreateHistoryImportCheck = z.strictObject({
  session: z.string(),
  lastRevision: z.int().positive(),
  id: Id,
  label: z.literal('video.create'),
  target: z.strictObject({ id: Id, title: z.string() }),
  actor: z.strictObject({ id: z.string().min(1), type: z.enum(['human', 'agent', 'system']) }),
  before: z.null(),
  after: z.null(),
  videoChange: z.strictObject({ before: z.null(), after: z.unknown() }),
  changedIds: z.tuple([Id, Id]),
});

export interface CanvasVideo {
  kind: 'video';
  id: string;
  versionId: string;
  content: z.infer<typeof VideoContentImportCheck>;
  item: { id: string; versionId: string; createdOrder: number; pose: z.infer<typeof VideoPose> };
}
export type VideoVersion = Pick<CanvasVideo, 'id' | 'versionId' | 'content'>;
export type VideoChange = { before: CanvasVideo | null; after: CanvasVideo | null };

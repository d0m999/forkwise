import { z } from 'zod';
import type { ProjectState } from './contracts.js';
import type { CanvasVideo } from './video-contracts.js';

export const EXPORT_RENDERER_PATH = '/workspace/selection-export-renderer';
export const EXPORT_CLAIM_PATH = '/api/workspace/external-exports/claim';
export const EXPORT_COMPLETE_PATH = '/api/workspace/external-exports/complete';
export const ExportFormat = z.enum(['png', 'markdown']);
export type ExportFormat = z.infer<typeof ExportFormat>;
export const ExportTaskId = z.uuid();
export const SharedExportRequest = z.strictObject({
  requestId: z.uuid(), shareId: z.uuid(), snapshot: z.uuid(), format: ExportFormat,
});
export type SharedExportRequest = z.infer<typeof SharedExportRequest>;

export const MAX_EXPORT_PNG_BYTES = 4 * 1024 * 1024;
export const MAX_EXPORT_MARKDOWN_BYTES = 512 * 1024;
export const MAX_EXPORT_DIMENSION = 4096;
export const MAX_EXPORT_PIXELS = 8_000_000;
export const MAX_EXPORT_UPLOAD = Math.ceil(MAX_EXPORT_PNG_BYTES / 3) * 4 + 1024;
export const EXPORT_SIZE_MESSAGE = '成品尺寸超过本机选区导出上限，请缩小选区后重新分享。';

export const RenderFailure = z.enum(['EXPORT_SIZE_LIMIT', 'EXPORT_MEDIA_UNAVAILABLE', 'EXPORT_RENDER_FAILED']);
export const SharedExportCompletion = z.strictObject({
  projectId: z.string().min(1).max(160),
  taskId: ExportTaskId,
  lease: z.uuid(),
  result: z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('ready'), base64: z.string().min(1).max(Math.ceil(MAX_EXPORT_PNG_BYTES / 3) * 4) }),
    z.strictObject({ status: z.literal('failed'), code: RenderFailure }),
  ]),
});
export type SharedExportCompletion = z.infer<typeof SharedExportCompletion>;

export type ExportFrameMember = { frameId: string; kind: 'frame' | 'group' | 'item'; id: string };

type ExportVideo = Pick<CanvasVideo, 'id' | 'versionId' | 'item' | 'kind'> & {
  content: Pick<CanvasVideo['content'], 'site' | 'title' | 'coverAssetId'>;
};
export type SharedExportScene = Omit<ProjectState, 'videos'> & { videos: ExportVideo[] };
export type RenderAssignment = {
  projectId: string;
  taskId: string;
  lease: string;
  scene: SharedExportScene;
  media: { id: string; mime: string; base64: string }[];
};

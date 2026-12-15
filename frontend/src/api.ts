import type { Language } from './workspace-language';
import type { SearchQuery, SearchResult, SearchStateView } from '../../backend/src/mapping/search-contracts';
import type { MediaAsset, ImageAsset } from '../../backend/src/mapping/media';
import type { CutStateView } from '../../backend/src/mapping/cut-contracts';
import type { ImportPreview } from '../../backend/src/mapping/package-import';
import type { CanvasShape } from '../../backend/src/mapping/shape-contracts';
import type { ExternalCandidateBodyRead, ExternalCandidateTitleVersion } from '../../backend/src/mapping/external-candidate-contracts';
import type { PdfSegmentRequest, PdfSegmentResult } from '../../backend/src/mapping/pdf-segment-contracts';
import type { OrganizeRequest, OrganizeStatus, OrganizeSummary, OrganizeTask, OrganizeTaskView } from '../../backend/src/mapping/organize-contracts';
import type {
  Card,
  CardIdentity,
  Command,
  Project,
  Receipt,
  ProjectHistory,
  ProjectDirectoryStatus,
} from "../../backend/src/mapping/contracts";
import {
  readCompactMap,
  syncCompactMap,
  type WorkspaceProjection,
} from "./compact-map";
import { TRANSPORT_FALLBACK_CODE } from '../../backend/src/mapping/recovery-contract';
export type ProjectState = WorkspaceProjection;
export type {
  Card,
  Command,
  Project,
} from "../../backend/src/mapping/contracts";
export class MappingError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly status?: number,
  ) {
    super(message);
  }
}
export function isWorkspaceUnauthorized(error: unknown) {
  return error instanceof MappingError && error.status === 401 && error.code === "UNAUTHORIZED";
}
async function request<T>(path: string, body?: unknown, keepalive = false, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/mapping" + path, {
    credentials: "same-origin",
    keepalive,
    ...(signal ? { signal } : {}),
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  const result = await response.json();
  if (!response.ok)
    throw new MappingError(
      result.code ?? TRANSPORT_FALLBACK_CODE,
      result.message ?? "本机服务暂时不可用",
      result.details,
      response.status,
    );
  return result as T;
}
const MISSING_IMAGE_SIZE = '图片原件缺少尺寸';
export function missingImageSizeMessage(error: unknown): string | null {
  return error instanceof Error && error.message === MISSING_IMAGE_SIZE ? error.message : null;
}
function readMediaAsset(projectId: string, id: string, signal?: AbortSignal) {
  return request<MediaAsset>(`/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(id)}`, undefined, false, signal);
}
function organizePath(projectId: string) {
  return `/projects/${encodeURIComponent(projectId)}/organize`;
}
export const api = {
  videoMetadata: (projectId: string, id: string, expected: string, field: import('../../backend/src/mapping/video-contracts').MetadataField, signal: AbortSignal) =>
    request<{ versionId?: string; preview?: { mime: string; base64: string } }>('/video/metadata',
      { type: 'video.metadata', commandId: crypto.randomUUID(), projectId, expected, payload: { id, field } }, false, signal),
  resolveVideo: (projectId: string, id: string, expected: string, signal: AbortSignal) =>
    request('/video/resolve', { type: 'video.resolve', commandId: crypto.randomUUID(), projectId, expected, payload: { id } }, false, signal),
  cardPdfs: (projectId:string, cardId:string) => request<import('../../backend/src/agent-chat/pdf-context').PdfChip[]>(
    `/projects/${encodeURIComponent(projectId)}/cards/${encodeURIComponent(cardId)}/pdfs`),
  readPdfSegment: (projectId: string, input: PdfSegmentRequest, signal?: AbortSignal) => request<PdfSegmentResult>(
    `/external-access/projects/${encodeURIComponent(projectId)}/pdf-segment`, input, false, signal),
  chooseProjectDirectory: (language: Language, projectId?: string) =>
    request<{ path: string | null }>("/project-directory/choose", { projectId, ...(language === 'en' && { language }) }),
  projectDirectory: (projectId: string) => request<ProjectDirectoryStatus>(`/projects/${encodeURIComponent(projectId)}/directory`),
  organizeStatus: (projectId: string, verification = false) => request<OrganizeStatus>(`${organizePath(projectId)}/status${verification ? '?kind=verification' : ''}`),
  organizeList: (projectId: string, cardId?: string, verification = false) => request<OrganizeSummary[]>((cardId
    ? `/projects/${encodeURIComponent(projectId)}/cards/${encodeURIComponent(cardId)}/organize/tasks`
    : `${organizePath(projectId)}/tasks`) + (verification ? '?kind=verification' : '')),
  organizeStart: (projectId: string, input: OrganizeRequest) =>
    request<OrganizeTask>(`${organizePath(projectId)}/tasks`, input),
  organizeCancelStart: (projectId: string, input: OrganizeRequest) =>
    request<OrganizeTask>(`${organizePath(projectId)}/tasks/cancel-start`, input),
  organizeTask: (projectId: string, taskId: string) =>
    request<OrganizeTaskView>(`${organizePath(projectId)}/tasks/${encodeURIComponent(taskId)}`),
  organizeRetry: (projectId: string, taskId: string, attempt: number, requestId: string, disclosureId?: string) =>
    request<OrganizeTask>(`${organizePath(projectId)}/tasks/${encodeURIComponent(taskId)}/retry`, { attempt, requestId, disclosureId }),
  organizeCancel: (projectId: string, taskId: string, attempt: number) =>
    request<OrganizeTask>(`${organizePath(projectId)}/tasks/${encodeURIComponent(taskId)}/cancel`, { attempt }),
  searchState: (projectId: string) => request<SearchStateView>(`/projects/${encodeURIComponent(projectId)}/search-state`),
  search: (projectId: string, query: Omit<SearchQuery, "type" | "projectId">) =>
    request<SearchResult>(`/projects/${encodeURIComponent(projectId)}/search`, query),
  asset: readMediaAsset,
  // 图片消费方只走这里：尺寸在读取边界判一次，调用方拿到的是有尺寸的原件视图。
  imageAsset: async (projectId: string, id: string, signal?: AbortSignal): Promise<ImageAsset> => {
    const asset = await readMediaAsset(projectId, id, signal);
    if (asset.width === undefined || asset.height === undefined) throw new Error(MISSING_IMAGE_SIZE);
    return { ...asset, width: asset.width, height: asset.height };
  },
  cardIdentity: (projectId: string, cardId: string) =>
    request<CardIdentity>(
      `/projects/${encodeURIComponent(projectId)}/cards/${encodeURIComponent(cardId)}/identity`,
    ),
  resolveCardReference: (reference: string) =>
    request<CardIdentity & { projectId: string; cardId: string }>(
      `/card-reference?${new URLSearchParams({ reference })}`,
    ),
  resolveObjectReference: (reference: string) =>
    request<ReturnType<import('../../backend/src/mapping/mapping').Mapping['resolveObjectReference']>>(
      `/object-reference?${new URLSearchParams({ reference })}`,
    ),
  history: (id: string) =>
    request<ProjectHistory>("/projects/" + encodeURIComponent(id) + "/history"),
  cutState: (projectId: string, cutId: string) =>
    request<CutStateView>(`/projects/${encodeURIComponent(projectId)}/cuts/${encodeURIComponent(cutId)}`),
  projects: () => request<Project[]>("/projects"),
  previewImport: (base64: string) => request<ImportPreview>("/import.preview", { base64 }),
  project: (id: string) => readCompactMap(id, request),
  readableSummary: async (id: string, revision: number): Promise<Blob> => {
    const response = await fetch(`/api/mapping/projects/${encodeURIComponent(id)}/export.md?revision=${revision}`, { credentials: 'same-origin' });
    if (!response.ok) {
      const result = await response.json().catch(() => ({})) as { code?: string; message?: string; details?: unknown };
      throw new MappingError(result.code ?? TRANSPORT_FALLBACK_CODE, result.message ?? '摘要生成失败，请重试；项目未修改', result.details, response.status);
    }
    return response.blob();
  },
  fullPackage: async (id: string, revision: number): Promise<{ blob: Blob; restorable: boolean; limit: number }> => {
    const response = await fetch(`/api/mapping/projects/${encodeURIComponent(id)}/export.package?revision=${revision}`, { credentials: 'same-origin' });
    if (!response.ok) {
      const result = await response.json().catch(() => ({})) as { code?: string; message?: string; details?: unknown };
      throw new MappingError(result.code ?? TRANSPORT_FALLBACK_CODE, result.message ?? '完整项目包生成失败，请重试；项目未修改', result.details, response.status);
    }
    const limit = Number(response.headers.get('X-Forkwise-Package-Limit') ?? 0);
    return {
      blob: await response.blob(),
      restorable: response.headers.get('X-Forkwise-Package-Restorable') !== 'no',
      limit,
    };
  },
  poseVersion: (projectId: string, itemId: string, versionId: string) =>
    request<CanvasShape["item"]>(`/projects/${encodeURIComponent(projectId)}/versions/pose/${encodeURIComponent(itemId)}/${encodeURIComponent(versionId)}`),
  externalCandidateBodyVersion: (projectId: string, selection: ExternalCandidateBodyRead) =>
    request<Card['body']>(`/projects/${encodeURIComponent(projectId)}/candidate-source/body-version`, selection),
  externalCandidateTitleVersion: (projectId: string, cardId: string, versionId: string) =>
    request<ExternalCandidateTitleVersion>(`/projects/${encodeURIComponent(projectId)}/versions/externalCandidateTitle/${encodeURIComponent(cardId)}/${encodeURIComponent(versionId)}`),
  synchronize: (value: WorkspaceProjection) => syncCompactMap(value, request),
  execute: (command: Command, options?: { keepalive?: boolean }) => request<Receipt>("/execute", command, options?.keepalive),
};

const workspaceApprovalKey = 'forkwise.workspaceApproval';

export function workspaceApprovalHeaders(): Record<string, string> {
  try {
    const approval = sessionStorage.getItem(workspaceApprovalKey);
    return approval ? { 'X-Forkwise-Workspace-Approval': approval } : {};
  } catch {
    return {};
  }
}

export async function requestWorkspaceApproval<T>(path: string, method = 'GET', payload?: unknown, signal?: AbortSignal,
  idempotencyKey?: string): Promise<T> {
  const response = await fetch(path, {
    method, credentials: 'same-origin', ...(signal ? { signal } : {}),
    headers: { ...workspaceApprovalHeaders(), ...(payload ? { 'Content-Type': 'application/json' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new MappingError(result.code, result.message ?? '外部会话暂时不可用。', result.details, response.status);
  return result as T;
}

export async function authorizeLocalSession() {
  const fragment = new URLSearchParams(location.hash.slice(1));
  const token = fragment.get("token");
  const workspaceApproval = fragment.get("workspaceApproval");
  if (!token) return;
  history.replaceState(null, "", location.pathname + location.search);
  const response = await fetch("/api/session", {
    method: "POST",
    credentials: "same-origin",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok)
    throw new MappingError(TRANSPORT_FALLBACK_CODE, "本机启动凭证无效，请从 local-access.json 重新打开", undefined, response.status);
  try {
    if (workspaceApproval) sessionStorage.setItem(workspaceApprovalKey, workspaceApproval);
    else sessionStorage.removeItem(workspaceApprovalKey);
  } catch {
    // Regular workspace access still works when the browser disables storage.
  }
}

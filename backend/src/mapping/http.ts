import { createHash } from 'node:crypto';
import { retentionDays } from './workspace-backup-records.js';
import { serveYouTubePlayer, youtubePlayerOrigin, youtubePlayerPath } from './video-player-origin.js';
import { handoffRequest, handoffAccess } from '../agent-chat/handoff.js';
import { candidateParagraph, candidateRequest } from './chat-candidate.js';
import { imageLayout as imageLayoutSchema } from '../agent-chat/image-context.js';
import { parseCanvasReference, parseCardReference } from './card-reference.js';
import { CardReader, changeContext, hashText, questionParts } from '../agent-chat/card-context.js';
import { confirmedMaterials } from '../agent-chat/disclosure.js';
import { appearancePatch } from './workspace-appearance.js';
import { chatLayoutPatch } from './chat-layout.js';
import { chooseProjectDirectory } from './project-directory.js';
import { Hono, type MiddlewareHandler } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { bodyLimit } from 'hono/body-limit';
import { z, ZodError } from 'zod';
import type { Mapping } from './mapping.js';
import type { Principal } from '../services/access.js';
import { DomainError, requireThat } from '../domain/errors.js';
import { CompactQuerySchema } from './compact-contracts.js';
import { ObserveQuerySchema } from './observe-contracts.js';
import { SearchQuerySchema } from './search-contracts.js';
import { EXECUTE_FALLBACK_CODE } from './recovery-contract.js';
import { versionDomains } from './read-contracts.js';
import { readableMarkdown } from './readable-summary.js';
import { chatModelName, nativeProjectApprovalPolicy } from '../agent-chat/codex.js';
import { nativeAnswer } from '../agent-chat/turn-controls.js';
import { nativePreviewStream } from '../agent-chat/preview-stream.js';
import { publicVerificationDecision } from '../agent-chat/public-verification.js';
import { VerificationQuery } from './verification-contracts.js';
import type { AgentChat } from '../agent-chat/chat.js';
import { ExternalScope, OpenExternalSession } from './external-access-contracts.js';
import { ShareId, ShareRequestKey, ShareSelection, SharedRead, SharedSearch } from './external-share-contracts.js';
import { ExternalCommandKey, ExternalOwnerDecision, ExternalTitleRequest, ExternalTitleSubmission } from './external-operation-contracts.js';
import { ExternalLayoutDecision, ExternalLayoutRequest, ExternalLayoutSubmission } from './external-layout-contracts.js';
import { ExternalCandidateBodyRead, ExternalCandidateDecision, ExternalCandidateRequest, ExternalCandidateSubmission } from './external-candidate-contracts.js';
import { PdfSegmentProjectId, PdfSegmentRequest } from './pdf-segment-contracts.js';
import {
  EXPORT_CLAIM_PATH, EXPORT_COMPLETE_PATH, EXPORT_RENDERER_PATH, EXPORT_SIZE_MESSAGE,
  ExportFormat, ExportTaskId, MAX_EXPORT_UPLOAD, SharedExportCompletion, SharedExportRequest,
} from './external-export-contracts.js';

// 命令接口的 JSON 请求体上限（asset.save、canvas.paste、project.import 共用）。
export const EXECUTE_BODY_LIMIT = 48 * 1024 * 1024;
// base64 膨胀后能装回这个请求体的 ZIP 上限；扣掉命令外壳与名称的余量。
const PACKAGE_REQUEST_OVERHEAD = 4 * 1024;
export const PACKAGE_MAX_BYTES = Math.floor((EXECUTE_BODY_LIMIT - PACKAGE_REQUEST_OVERHEAD) / 4) * 3;
const externalSelfPath = '/api/mapping/external-access/self';
const externalProjectsPath = '/api/mapping/external-access/projects';
const externalSearchPath = `${externalProjectsPath}/:id/search` as const;
const externalProjectPath = '/api/mapping/projects/:id/external-access';
const ownerSharePath = '/api/mapping/projects/:id/external-shares';
const ownerOperationPath = '/api/mapping/projects/:id/external-operations';
const ownerLayoutPath = '/api/mapping/projects/:id/external-layout';
const externalLayoutPath = `${externalProjectsPath}/:id/canvas-layout` as const;
const ownerCandidatePath = '/api/mapping/projects/:id/external-candidates';
const externalCandidatePath = `${externalProjectsPath}/:id/candidate` as const;
const pdfSegmentPath = `${externalProjectsPath}/:id/pdf-segment` as const;
const externalTitlePath = `${externalProjectsPath}/:id/card-title` as const;
const externalSharePath = `${externalProjectsPath}/:id/shares` as const;
const externalExportPath = `${externalProjectsPath}/:id/exports` as const;
const externalDecision = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('approve'), scope: ExternalScope }),
  z.strictObject({ action: z.literal('cancel') }),
  z.strictObject({ action: z.literal('revoke') }),
]);

function restrictedWorkspaceRoute(method: string, path: string): boolean {
  if (method === 'GET') return path === externalProjectsPath || path === '/api/mapping/projects' || path === '/api/mapping/card-reference' ||
    /^\/api\/mapping\/external-access\/projects\/[^/]+\/shares$/.test(path) ||
    /^\/api\/mapping\/external-access\/projects\/[^/]+\/exports\/[^/]+$/.test(path) ||
    /^\/api\/mapping\/external-access\/projects\/[^/]+\/(card-title|canvas-layout|candidate)\/receipt$/.test(path) ||
    /^\/api\/mapping\/projects\/[^/]+\/(map|cards\/[^/]+\/identity)$/.test(path);
  return method === 'POST' && (path === '/api/mapping/execute' ||
    /^\/api\/mapping\/external-access\/projects\/[^/]+\/pdf-segment$/.test(path) ||
    /^\/api\/mapping\/external-access\/projects\/[^/]+\/exports$/.test(path) ||
    /^\/api\/mapping\/external-access\/projects\/[^/]+\/shares\/[^/]+\/(open|read|search)$/.test(path) ||
    /^\/api\/mapping\/external-access\/projects\/[^/]+\/(card-title|canvas-layout|candidate)\/(preview|execute)$/.test(path) ||
    /^\/api\/mapping\/(external-access\/)?projects\/[^/]+\/search$/.test(path));
}

function isVerificationKind(kind: string | undefined) {
  requireThat(kind === undefined || kind === 'organize' || kind === 'verification',
    'INVALID_COMMAND', '任务类别只能是 organize 或 verification', 400);
  return kind === 'verification';
}

function assetResponse(asset: import('./media.js').MediaAsset, requested?: string) {
  const bytes = new Uint8Array(Buffer.from(asset.base64, 'base64'));
  if (asset.kind !== 'file') {
    return new Response(bytes, { headers: { 'Content-Type': asset.mime, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox; style-src 'none'; img-src 'none'" } });
  }
  if (requested !== undefined && requested !== 'inline' && requested !== 'attachment')
    throw new DomainError('INVALID_COMMAND', '打开方式只能是 inline 或 attachment', 400);
  const mime = asset.mime;
  const forced = mime === 'text/html' || mime === 'application/xhtml+xml' || mime === 'image/svg+xml' || mime === 'application/xml' || mime === 'text/xml' || mime.endsWith('+xml') || mime === 'application/javascript' || mime === 'text/javascript' || mime === 'application/ecmascript' || mime === 'text/ecmascript';
  const inlineable = !forced && (mime === 'application/pdf' || mime === 'text/plain' || mime.startsWith('image/'));
  const disposition = !inlineable || requested === 'attachment' ? 'attachment' : 'inline';
  const encoded = encodeURIComponent(asset.name).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return new Response(bytes, { headers: {
    'Content-Type': mime,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': disposition === 'inline' ? "default-src 'none'; style-src 'none'; img-src 'none'" : "default-src 'none'; sandbox; style-src 'none'; img-src 'none'",
    'Content-Disposition': `${disposition}; filename*=UTF-8''${encoded}`,
  } });
}

export function createWorkspaceApp(
  mapping: Mapping,
  origin: string,
  staticFile: (path: string) => Response,
  chat?: AgentChat,
  shutdown?: AbortSignal,
  activation?: {
    restart: (source: string, digest: string, createdAt: string, protection?: string) => string;
    resume: (key: string) => string | undefined;
  },
) {
  const url = new URL(origin);
  requireThat(
    url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.origin === origin,
    'INVALID_ORIGIN',
    '仅支持本机回环入口',
  );
  const playerOrigin = youtubePlayerOrigin(url);
  const playerHost = new URL(playerOrigin).host;
  const cookieName = `forkwise_workspace_${url.port}`;
  const app = new Hono<{ Variables: { principal: Principal; chatProject?: string } }>();
  app.use('*', async (c, next) => {
    const host = c.req.header('host') ?? new URL(c.req.url).host;
    if (host === playerHost) return serveYouTubePlayer(c.req.method, c.req.path, origin, staticFile);
    requireThat(
      host === url.host,
      'INVALID_HOST',
      '本机入口地址不匹配',
      403,
    );
    const requestOrigin = c.req.header('origin');
    requireThat(
      !requestOrigin || requestOrigin === origin,
      'INVALID_ORIGIN',
      '仅允许本机页面访问',
      403,
    );
    const site = c.req.header('sec-fetch-site');
    requireThat(
      !site || site === 'none' || site === 'same-origin',
      'CROSS_SITE',
      '拒绝跨站访问',
      403,
    );
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD')
      requireThat(requestOrigin === origin, 'INVALID_ORIGIN', '写入需要本机页面来源', 403);
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header(
      'Content-Security-Policy',
      c.req.path === EXPORT_RENDERER_PATH
        ? "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; connect-src " +
          origin + EXPORT_CLAIM_PATH + " " + origin + EXPORT_COMPLETE_PATH +
          "; frame-src 'none'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"
        : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self' " + playerOrigin + youtubePlayerPath + " https://player.bilibili.com/player.html; font-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    await next();
  });
  let stopping = false;
  let requests = 0;
  let drained: (() => void) | undefined;
  app.use('/api/*', async (c, next) => {
    requireThat(!stopping, 'WORKSPACE_STOPPING', '工作台正在重新打开。', 503);
    requests++;
    try { await next(); } finally { if (--requests === 1) drained?.(); }
  });
  if (activation) app.post('/api/workspace/resume', c => {
    const fragment = activation.resume(c.req.header('X-Workspace-Resume') ?? '');
    requireThat(fragment, 'UNAUTHORIZED', '请从 local-access.json 重新打开工作台。', 401);
    return c.json({ fragment });
  });
  app.use('/api/*', async (c, next) => {
    requireThat(c.req.header('X-Backup-Review') === undefined || c.req.path.startsWith('/api/workspace/backup/review/'),
      'BACKUP_READ_ONLY', '恢复副本仅供只读核对。', 403);
    if (c.req.path === externalSelfPath && (c.req.method === 'GET' || c.req.method === 'POST')) return next();
    const token =
      c.req.header('authorization')?.replace(/^Bearer /, '') ?? getCookie(c, cookieName) ?? '';
    const generation = mapping.activation?.active?.generation;
    if (generation && !c.req.header('authorization') && !['GET','HEAD'].includes(c.req.method))
      requireThat(c.req.header('X-Workspace-Generation') === generation, 'UNAUTHORIZED', '工作台已切换，请重新打开。', 401);
    const principal = mapping.access.authenticate(token);
    requireThat(!principal.restricted || restrictedWorkspaceRoute(c.req.method, c.req.path),
      'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权不包含此工作台入口', 403);
    c.set('principal', principal);
    await next();
  });
  const tooLarge = (c: { json: (body: { code: string; message: string }, status: 413) => Response }) =>
    c.json({ code: 'TOO_LARGE', message: '内容超过本次保存上限' }, 413);
  const smallBody = bodyLimit({ maxSize: 1_000_000, onError: tooLarge });
  const executeBody = bodyLimit({ maxSize: EXECUTE_BODY_LIMIT, onError: tooLarge });
  const exportUpload = bodyLimit({ maxSize: MAX_EXPORT_UPLOAD,
    onError: c => c.json({ code: 'EXPORT_SIZE_LIMIT', message: EXPORT_SIZE_MESSAGE }, 413) });
  app.use('/api/*', async (c, next) => {
    if (c.req.method === 'POST' && (c.req.path === '/api/mapping/execute' ||
      c.req.path === '/api/mapping/import.preview' || c.req.path === '/api/workspace/backup/validate' ||
      c.req.path === '/api/workspace/backup/restore')) return next();
    if (c.req.method === 'POST' && c.req.path === EXPORT_COMPLETE_PATH) return exportUpload(c, next);
    return smallBody(c, next);
  });
  app.post('/api/session', (c) => {
    mapping.access.human(c.get('principal'));
    const token = c.req.header('authorization')?.replace(/^Bearer /, '') ?? '';
    // Navigation headers establish origin context, never the OS user's identity.
    mapping.access.human(mapping.access.authenticate(token));
    setCookie(c, cookieName, token, {
      httpOnly: true,
      sameSite: 'Strict',
      path: '/',
      maxAge: 8 * 60 * 60,
    });
    return c.json({ authorized: true });
  });
  app.get(externalSelfPath, c =>
    c.json(mapping.access.externalSelf(c.req.header('authorization')?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1] ?? '')));
  app.post(externalSelfPath, async c => {
    const token = c.req.header('authorization')?.match(/^Bearer ([A-Za-z0-9_-]+)$/)?.[1] ?? '';
    return c.json(mapping.access.requestExternal(token, ExternalScope.parse(await c.req.json())));
  });
  const requireWorkspaceApproval: MiddlewareHandler<{ Variables: { principal: Principal } }> = async (c, next) => {
    const owner = c.get('principal');
    mapping.access.human(owner);
    requireThat(!c.req.header('authorization') && c.req.header('sec-fetch-site') === 'same-origin' &&
      mapping.access.matchesWorkspaceProof(owner, c.req.header('x-forkwise-workspace-approval') ?? ''),
      'WORKSPACE_SESSION_REQUIRED', '请从本机启动入口重新打开工作台，再管理外部授权', 403);
    await next();
  };
  app.use(externalProjectPath, requireWorkspaceApproval);
  app.use(ownerSharePath, requireWorkspaceApproval);
  app.use(ownerOperationPath, requireWorkspaceApproval);
  app.use(ownerLayoutPath, requireWorkspaceApproval);
  app.use(ownerCandidatePath, requireWorkspaceApproval);
  app.use(EXPORT_CLAIM_PATH, requireWorkspaceApproval);
  app.use(EXPORT_COMPLETE_PATH, requireWorkspaceApproval);
  app.post(externalExportPath, async c =>
    c.json(mapping.externalExports.prepare(c.req.param('id'), SharedExportRequest.parse(await c.req.json()), c.get('principal'))));
  app.get(`${externalExportPath}/:taskId`, c => {
    const { format } = z.strictObject({ format: ExportFormat }).parse(c.req.query());
    return c.json(mapping.externalExports.download(c.req.param('id'), ExportTaskId.parse(c.req.param('taskId')), format, c.get('principal')));
  });
  app.post(EXPORT_CLAIM_PATH, c => c.json(mapping.externalExports.claim(c.get('principal'))));
  app.post(EXPORT_COMPLETE_PATH, async c => c.json(mapping.externalExports.complete(SharedExportCompletion.parse(await c.req.json()), c.get('principal'))));
  app.get(externalProjectPath, c =>
    c.json(mapping.access.externalForProject(c.get('principal'), c.req.param('id'))));
  app.post(externalProjectPath, async c =>
    c.json(mapping.access.openExternal(c.get('principal'), c.req.param('id'), OpenExternalSession.parse(await c.req.json())), 201));
  app.put(externalProjectPath, async c => {
    const { sessionId, decision } = z.strictObject({
      sessionId: z.string().min(1).max(160), decision: externalDecision,
    }).parse(await c.req.json());
    return c.json(mapping.access.manageExternal(c.get('principal'), c.req.param('id'), sessionId, decision));
  });
  app.post(pdfSegmentPath, async c => {
    const signal = shutdown ? AbortSignal.any([shutdown, c.req.raw.signal]) : c.req.raw.signal;
    return c.json(await mapping.readPdfSegment(PdfSegmentProjectId.parse(c.req.param('id')), PdfSegmentRequest.parse(await c.req.json()),
      c.get('principal'), signal));
  });
  app.get(ownerOperationPath, c => c.json(mapping.externalOperations.forProject(c.req.param('id'), c.get('principal'))));
  app.post(ownerOperationPath, async c => c.json(mapping.externalOperations.decide(c.req.param('id'),
    ExternalOwnerDecision.parse(await c.req.json()), c.get('principal'))));
  app.post(`${externalTitlePath}/preview`, async c => c.json(mapping.externalOperations.previewTitle(c.req.param('id'),
    ExternalTitleRequest.parse(await c.req.json()), c.get('principal'))));
  app.post(`${externalTitlePath}/execute`, async c => c.json(mapping.externalOperations.executeTitle(c.req.param('id'),
    ExternalTitleSubmission.parse(await c.req.json()), c.get('principal'))));
  app.get(`${externalTitlePath}/receipt`, c => {
    const { commandId } = ExternalCommandKey.parse(c.req.query());
    return c.json(mapping.externalOperations.titleReceipt(c.req.param('id'), commandId, c.get('principal')));
  });
  app.get(ownerLayoutPath, c => c.json(mapping.externalLayout.forProject(c.req.param('id'), c.get('principal'))));
  app.post(ownerLayoutPath, async c => c.json(mapping.externalLayout.decide(c.req.param('id'),
    ExternalLayoutDecision.parse(await c.req.json()), c.get('principal'))));
  app.post(`${externalLayoutPath}/preview`, async c => c.json(mapping.externalLayout.preview(c.req.param('id'),
    ExternalLayoutRequest.parse(await c.req.json()), c.get('principal'))));
  app.post(`${externalLayoutPath}/execute`, async c => c.json(mapping.externalLayout.execute(c.req.param('id'),
    ExternalLayoutSubmission.parse(await c.req.json()), c.get('principal'))));
  app.get(`${externalLayoutPath}/receipt`, c => {
    const { commandId } = ExternalCommandKey.parse(c.req.query());
    return c.json(mapping.externalLayout.receipt(c.req.param('id'), commandId, c.get('principal')));
  });
  app.get(ownerCandidatePath, c => c.json(mapping.externalCandidates.forProject(c.req.param('id'), c.get('principal'))));
  app.post(ownerCandidatePath, async c => c.json(mapping.externalCandidates.decide(c.req.param('id'),
    ExternalCandidateDecision.parse(await c.req.json()), c.get('principal'))));
  app.post(`${externalCandidatePath}/preview`, async c => c.json(mapping.externalCandidates.preview(c.req.param('id'),
    ExternalCandidateRequest.parse(await c.req.json()), c.get('principal'))));
  app.post(`${externalCandidatePath}/execute`, async c => c.json(mapping.externalCandidates.execute(c.req.param('id'),
    ExternalCandidateSubmission.parse(await c.req.json()), c.get('principal'))));
  app.get(`${externalCandidatePath}/receipt`, c => {
    const { commandId } = ExternalCommandKey.parse(c.req.query());
    return c.json(mapping.externalCandidates.receipt(c.req.param('id'), commandId, c.get('principal')));
  });
  app.post(ownerSharePath, async c => {
    const input = ShareSelection.parse(await c.req.json());
    const submission = input.action === 'share' ? { ...input, requestKey: ShareRequestKey.parse(c.req.header('Idempotency-Key')) } : input;
    const result = mapping.externalShares.select(c.req.param('id'), submission, c.get('principal'));
    return c.json(result.body, result.status);
  });
  app.get(externalSharePath, c => c.json(mapping.externalShares.list(c.req.param('id'), c.get('principal'))));
  app.post(`${externalSharePath}/:shareId/open`, c => {
    const { shareId } = ShareId.parse({ shareId: c.req.param('shareId') });
    return c.json(mapping.externalShares.reopen(c.req.param('id'), shareId, c.get('principal')));
  });
  app.post(`${externalSharePath}/:shareId/read`, async c => {
    const { shareId } = ShareId.parse({ shareId: c.req.param('shareId') });
    return c.json(mapping.externalShares.read(c.req.param('id'), shareId, SharedRead.parse(await c.req.json()), c.get('principal')));
  });
  app.post(`${externalSharePath}/:shareId/search`, async c => {
    const { shareId } = ShareId.parse({ shareId: c.req.param('shareId') });
    return c.json(await mapping.externalShares.search(c.req.param('id'), shareId, SharedSearch.parse(await c.req.json()), c.get('principal')));
  });
  app.get('/api/workspace/chat-layout', c => c.json(mapping.readChatLayout(c.get('principal'))));
  app.put('/api/workspace/chat-layout', async c => {
    const value = chatLayoutPatch.parse(await c.req.json());
    mapping.saveChatLayout(c.get('principal'), value);
    return c.body(null, 204);
  });
  app.get('/api/workspace/appearance', c => c.json(mapping.readAppearance(c.get('principal'))));
  app.put('/api/workspace/appearance', async c => {
    const patch = appearancePatch.parse(await c.req.json());
    mapping.saveAppearance(c.get('principal'), patch);
    return c.body(null, 204);
  });
  app.get('/api/workspace/guide', (c) =>
    c.json({ preference: mapping.readWorkspaceGuide(c.get('principal')) }));
  app.put('/api/workspace/guide', async (c) => {
    const { preference } = z.object({ preference: z.enum(['skipped', 'completed']) }).strict().parse(await c.req.json());
    mapping.saveWorkspaceGuide(preference, c.get('principal'));
    return c.body(null, 204);
  });
  app.post('/api/mapping/video/metadata', async c => {
    const signal = shutdown ? AbortSignal.any([shutdown, c.req.raw.signal]) : c.req.raw.signal;
    c.header('Cache-Control', 'no-store');
    return c.json(await mapping.resolveVideoMetadata(await c.req.json(), c.get('principal'), signal));
  });
  app.post('/api/mapping/video/resolve', async c => {
    const signal = shutdown ? AbortSignal.any([shutdown, c.req.raw.signal]) : c.req.raw.signal;
    await mapping.resolveShortLink(await c.req.json(), c.get('principal'), signal);
    return c.json({ done: true });
  });
  app.post('/api/mapping/project-directory/choose', async c => {
    const actor = c.get('principal');
    mapping.access.human(actor);
    const { projectId, language } = z.strictObject({
      projectId: z.string().min(1).max(160).optional(),
      language: z.enum(['zh-CN', 'en']).optional(),
    }).parse(await c.req.json());
    mapping.access.project(actor, projectId ?? '*');
    if (projectId) mapping.projectDirectory(projectId);
    return c.json({ path: await chooseProjectDirectory(shutdown, language) });
  });
  app.get('/api/mapping/projects/:id/directory', c => c.json(mapping.projectDirectoryStatus(c.get('principal'), c.req.param('id'))));
  if (chat) {
    app.use('/api/agent-chat/*', async (c, next) => {
      const actor = c.get('principal');
      mapping.access.human(actor);
      const projectId = z.string().min(1).max(160).optional().parse(c.req.query('projectId'));
      mapping.access.project(actor, projectId ?? '*');
      if (projectId) {
        mapping.projectDirectory(projectId);
        c.set('chatProject', projectId);
      }
      await next();
    });
    app.get('/api/agent-chat/status', async (c) => c.json(await chat.status()));
    app.get('/api/agent-chat/external', async c => {
      mapping.access.project(c.get('principal'), '*');
      return c.json(await chat.externalSessions(c.get('chatProject'), z.string().max(4096).optional().parse(c.req.query('cursor'))));
    });
    app.post('/api/agent-chat/external', async c => {
      mapping.access.project(c.get('principal'), '*');
      const { threadId } = z.strictObject({ threadId: z.uuid() }).parse(await c.req.json());
      return c.json(await chat.openExternal(threadId, c.get('chatProject')));
    });
    app.post('/api/agent-chat/conversations/:id/assign', async c => {
      mapping.access.project(c.get('principal'), '*');
      const projectId = z.string().min(1).parse(c.get('chatProject'));
      z.strictObject({}).parse(await c.req.json());
      return c.json(await chat.assign(z.uuid().parse(c.req.param('id')), projectId));
    });
    app.post('/api/agent-chat/conversations/:id/remove', async c => {
      z.strictObject({}).parse(await c.req.json());
      await chat.remove(z.uuid().parse(c.req.param('id')), c.get('chatProject'));
      return c.json({ removed: true });
    });
    app.get('/api/agent-chat/conversations', c => {
      const projectId = c.get('chatProject');
      const directory = projectId ? mapping.projectDirectoryStatus(c.get('principal'),projectId) : undefined;
      return c.json({ conversations: chat.list(projectId),
        ...(projectId && chat.qualifiedOpenAIAvailable ? { qualifiedOpenAIAvailable: true } : {}),
        workspaceDirectory: directory?.binding?.path ?? null,
        ...(directory ? { workspaceDirectorySignature: hashText(JSON.stringify([projectId,directory])) } : {}) });
    });
    app.post('/api/agent-chat/conversations', async (c) => {
      z.object({}).strict().parse(await c.req.json());
      return c.json(chat.create(c.get('chatProject')), 201);
    });
    app.get('/api/agent-chat/conversations/:id/preview', c => {
      const projectId = c.get('chatProject');
      requireThat(projectId, 'PROJECT_REQUIRED', '请打开当前项目的对话。', 400);
      const id = z.uuid().parse(c.req.param('id'));
      // Hono routes HEAD through GET and discards its body without cancelling it.
      if (c.req.method === 'HEAD') return c.body(null, 405, { Allow: 'GET' });
      const actor = c.get('principal');
      const signal = shutdown ? AbortSignal.any([shutdown, c.req.raw.signal]) : c.req.raw.signal;
      const stream = nativePreviewStream(chat, id, projectId, () => {
        mapping.access.validate(actor);
        mapping.access.project(actor, projectId);
        mapping.projectDirectory(projectId);
      }, signal);
      return c.body(stream, 200, { 'Content-Type': 'text/event-stream' });
    });
    app.get('/api/agent-chat/conversations/:id', async c => {
      const id = z.uuid().parse(c.req.param('id')), projectId = c.get('chatProject');
      const detail = await chat.get(id,projectId);
      if (!projectId) return c.json(detail);
      const actor = c.get('principal');
      mapping.access.validate(actor);
      return c.json({ ...detail, ...chat.context(id, projectId, new CardReader(mapping, actor, projectId)) });
    });
    const publicVerifications = '/api/agent-chat/conversations/:id/public-verifications';
    const authorizePublicVerification = (actor: Principal, projectId?: string) => {
      mapping.access.validate(actor);
      mapping.access.human(actor);
      mapping.access.project(actor, projectId ?? '*');
    };
    app.get(publicVerifications, c =>
      c.json(chat.listPublicVerifications(z.uuid().parse(c.req.param('id')), c.get('chatProject'))));
    app.post(publicVerifications, async c => {
      const projectId = c.get('chatProject');
      const query = VerificationQuery.parse(await c.req.json());
      return c.json(await chat.preparePublicVerification(z.uuid().parse(c.req.param('id')), projectId, query,
        () => authorizePublicVerification(c.get('principal'), projectId)), 201);
    });
    app.post(`${publicVerifications}/:receiptId`, async c => {
      const { decision } = z.strictObject({ decision: publicVerificationDecision }).parse(await c.req.json());
      const projectId = c.get('chatProject');
      authorizePublicVerification(c.get('principal'), projectId);
      return c.json(chat.decidePublicVerification(z.uuid().parse(c.req.param('id')), projectId,
        z.uuid().parse(c.req.param('receiptId')), decision));
    });
    app.get(`${publicVerifications}/:receiptId/source`, c => {
      const { bytes, name } = chat.readPublicVerificationSource(z.uuid().parse(c.req.param('id')), c.get('chatProject'),
        z.uuid().parse(c.req.param('receiptId')));
      return c.body(new Uint8Array(bytes), 200, {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename="${name}"`,
      });
    });
    app.post('/api/agent-chat/conversations/:id/material-status', async c => {
      const projectId = c.get('chatProject');
      requireThat(projectId,'PROJECT_REQUIRED','请打开当前项目的对话。',400);
      const input = z.strictObject({model:chatModelName,cardIds:z.array(z.string().min(1).max(160)).max(257)}).parse(await c.req.json());
      return c.json(chat.materialStatus(z.uuid().parse(c.req.param('id')),projectId,input.model,
        new CardReader(mapping,c.get('principal'),projectId),input.cardIds));
    });
    app.post('/api/agent-chat/conversations/:id/terminal', async (c) => {
      z.object({}).strict().parse(await c.req.json());
      const projectId = c.get('chatProject');
      return c.json(await chat.terminal(z.uuid().parse(c.req.param('id')), projectId,
        projectId ? new CardReader(mapping, c.get('principal'), projectId) : undefined), 201);
    });
    app.post('/api/agent-chat/conversations/:id/requests/:token', async (c) => {
      const answer = nativeAnswer.parse(await c.req.json());
      return c.json(chat.answer(z.uuid().parse(c.req.param('id')), z.uuid().parse(c.req.param('token')), answer, c.get('chatProject')));
    });
    app.post('/api/agent-chat/conversations/:id/interrupt', async (c) => {
      const { turnId } = z.strictObject({ turnId: z.string().min(1) }).parse(await c.req.json());
      return c.json(await chat.interrupt(z.uuid().parse(c.req.param('id')), turnId, c.get('chatProject')));
    });
    app.get('/api/agent-chat/conversations/:id/context', c => {
      const projectId = c.get('chatProject');
      requireThat(projectId, 'PROJECT_REQUIRED', '请打开当前项目的对话。', 400);
      const reader = new CardReader(mapping,c.get('principal'),projectId);
      const id = z.uuid().parse(c.req.param('id'));
      return c.json(chat.context(id,projectId,reader));
    });
    app.post('/api/agent-chat/conversations/:id/context', async c => {
      const projectId = c.get('chatProject');
      requireThat(projectId, 'PROJECT_REQUIRED', '请打开当前项目的对话。', 400);
      const change = changeContext.parse(await c.req.json());
      return c.json(chat.changeCards(z.uuid().parse(c.req.param('id')), projectId, change, new CardReader(mapping, c.get('principal'), projectId)));
    });
    app.post('/api/agent-chat/conversations/:id/handoffs',async c=>{
      const sourceProject = c.get('chatProject'), actor = c.get('principal');
      requireThat(sourceProject,'PROJECT_REQUIRED','请在原项目对话中选择结论。',400);
      const request = handoffRequest.parse(await c.req.json());
      return c.json(await chat.handoff(z.uuid().parse(c.req.param('id')),sourceProject,request,()=>{
        mapping.access.validate(actor);
        mapping.access.project(actor,sourceProject);
        mapping.access.project(actor,request.targetProjectId);
      }),201);
    });
    app.get('/api/agent-chat/conversations/:id/handoff/cards/:cardId',c=>{
      const projectId = c.get('chatProject'), sourceProject = z.string().min(1).max(160).parse(c.req.query('sourceProjectId'));
      requireThat(projectId,'PROJECT_REQUIRED','请打开交接对话。',400);
      const cardId = c.req.param('cardId');
      const source = chat.sourceReader(z.uuid().parse(c.req.param('id')),projectId,sourceProject,'card',cardId,new CardReader(mapping,c.get('principal'),projectId));
      return c.json(source.read(cardId,z.enum(['title','body']).default('body').parse(c.req.query('part'))));
    });
    app.post('/api/agent-chat/conversations/:id/handoff/access',async c=>{
      const projectId = c.get('chatProject');
      requireThat(projectId,'PROJECT_REQUIRED','请打开目标项目的交接对话。',400);
      const change = handoffAccess.parse(await c.req.json());
      return c.json(chat.materialAccess(z.uuid().parse(c.req.param('id')),projectId,change,new CardReader(mapping,c.get('principal'),projectId)));
    });
    app.post('/api/agent-chat/conversations/:id/candidates', async c => {
      const projectId = c.get('chatProject');
      requireThat(projectId,'PROJECT_REQUIRED','请打开当前项目的对话。',400);
      const conversationId = z.uuid().parse(c.req.param('id'));
      const {requestId,text,answerRef,x,y} = candidateRequest.parse(await c.req.json());
      const paragraph = candidateParagraph(text);
      requireThat(paragraph,'CHAT_ADD_INTENT_REQUIRED','请明确指定要加入画布的回答段落。',400);
      return c.json(await mapping.addChatCandidate({commandId:requestId,projectId,type:'chat.candidate.add',expected:null,
        payload:{conversationId,...answerRef,paragraph,x,y}},c.get('principal'),()=>chat.candidate(conversationId,projectId,answerRef,paragraph)));
    });
    app.post('/api/agent-chat/conversations/:id/turns', async (c) => {
      const options = z.strictObject({ imageLayout: imageLayoutSchema.optional(), raisedCards: z.array(z.string().min(1).max(160)).optional(),
        model: chatModelName.optional(), plan: z.boolean().optional(), confirmedMaterials: confirmedMaterials.optional() });
      const plainTurn = options.extend({ text: z.string().trim().min(1).max(32_000), nativeRequestId: z.uuid().optional(),
        approvalPolicy: nativeProjectApprovalPolicy.optional() });
      const input = z.union([plainTurn, options.extend({ questionParts })]).parse(await c.req.json());
      const { model, plan, raisedCards, imageLayout } = input;
      const projectId = c.get('chatProject');
      const parts = 'questionParts' in input ? input.questionParts : undefined;
      if (parts) requireThat(projectId && parts.every(part => typeof part === 'string' || part.projectId === projectId),
        'PROJECT_FORBIDDEN', '只能引用本轮对话所属项目的卡片。', 403);
      const id = z.uuid().parse(c.req.param('id'));
      const reader = projectId ? new CardReader(mapping,c.get('principal'),projectId) : undefined;
      const detail = await chat.send(id,'text' in input ? input.text : '',projectId,undefined,model,plan,reader,raisedCards,imageLayout,parts,
        { confirmedMaterials: input.confirmedMaterials, nativeRequestId: 'text' in input ? input.nativeRequestId : undefined,
          approvalPolicy: 'text' in input ? input.approvalPolicy : undefined,
          onDispatchNotStarted: () => c.header('X-Forkwise-Codex-Dispatch', 'not-started') });
      return c.json(projectId && reader ? {...detail,...chat.context(id,projectId,reader)} : detail,202);
    });
    app.post('/api/agent-chat/conversations/:id/openai-preview', async c => {
      const projectId = c.get('chatProject');
      requireThat(projectId, 'PROJECT_REQUIRED', '请打开当前项目的对话。', 400);
      const { cardId, question } = z.strictObject({ cardId: z.string().min(1).max(160), question: z.string().trim().min(1).max(32_000) }).parse(await c.req.json());
      const reader = new CardReader(mapping, c.get('principal'), projectId);
      return c.json(chat.qualifiedPreview(z.uuid().parse(c.req.param('id')), reader, cardId, question));
    });
    app.post('/api/agent-chat/conversations/:id/openai-turn', async c => {
      const projectId = c.get('chatProject');
      requireThat(projectId, 'PROJECT_REQUIRED', '请打开当前项目的对话。', 400);
      const { grant, question } = z.strictObject({ grant: z.uuid(), question: z.string().trim().min(1).max(32_000) }).parse(await c.req.json());
      const reader = new CardReader(mapping, c.get('principal'), projectId);
      return c.json(chat.sendQualified(z.uuid().parse(c.req.param('id')), reader, question, grant), 202);
    });
  }
  const backup = mapping.backup;
  if (backup) {
    app.get('/api/workspace/backup', (c) => c.json(backup.status(c.get('principal'))));
    app.post('/api/workspace/backup/automatic', async (c) => {
      const { enabled } = z.strictObject({ enabled: z.boolean() }).parse(await c.req.json());
      return c.json(backup.setAutomatic(c.get('principal'), enabled));
    });
    app.post('/api/workspace/backup/retry-automatic', async (c) =>
      c.json(await backup.retryAutomatic(c.get('principal'))));
    app.post('/api/workspace/backup/retry-copies', (c) => c.json(backup.retryCopies(c.get('principal'))));
    app.post('/api/workspace/backup/records/:id/remove', async (c) => {
      const { confirm } = z.strictObject({ confirm: z.hash('sha256') }).parse(await c.req.json());
      return c.json(backup.remove(c.get('principal'), c.req.param('id'), confirm));
    });
    app.post('/api/workspace/backup/retention', async (c) => {
      const { days } = z.strictObject({ days: retentionDays }).parse(await c.req.json());
      return c.json(backup.setRetention(c.get('principal'), days));
    });
    app.post('/api/workspace/backup/key/check', async (c) =>
      c.json(backup.checkKey(c.get('principal'), await c.req.text())));
    app.on('POST', ['/api/workspace/backup/key', '/api/workspace/backup/key/replace'], (c) =>
      c.body(backup.generateKey(c.get('principal'), c.req.path.endsWith('/replace')), 200, {
        'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store',
        'Content-Disposition': 'attachment; filename="forkwise-recovery.txt"',
      }));
    app.on('POST', ['/api/workspace/backup/create', '/api/workspace/backup/create/replace'], async (c) => {
      const signal = shutdown ? AbortSignal.any([shutdown, c.req.raw.signal]) : c.req.raw.signal;
      return c.json(await backup.save(c.get('principal'), c.req.header('X-Recovery-Digest'),
        c.req.path.endsWith('/replace'), signal), 201);
    });
    app.on('POST', ['/api/workspace/backup/download', '/api/workspace/backup/records/:id'], async (c) => {
      const id = c.req.param('id');
      const { body, filename, size } = id ? await backup.download(c.get('principal'), id, c.req.header('X-Backup-Record')) : await backup.create(c.get('principal'));
      return c.body(body, 200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(size),
        'Content-Disposition': `attachment; filename="${filename}"`,
      });
    });
    if (activation) app.post('/api/workspace/backup/review/activate', async c => {
      const body = z.discriminatedUnion('action', [
        z.strictObject({ action: z.literal('preview') }),
        z.strictObject({ action: z.literal('confirm'), proof: z.string() }),
        z.strictObject({ action: z.literal('protect'), proof: z.string(), key: z.string().max(16384) }),
      ]).parse(await c.req.json());
      const actor = c.get('principal');
      const review = c.req.header('X-Backup-Review') ?? '';
      const { preview } = backup.activation(actor, review);
      if (body.action === 'preview') return c.json({ ...preview, eligible: mapping.canActivate() });
      const changed = '工作台有变化，请重新核对差异后确认。';
      requireThat(!stopping && !shutdown?.aborted && preview.proof === body.proof, 'WORKSPACE_CHANGED', changed, 409);
      if (body.action === 'protect') backup.checkKey(actor, body.key);
      else requireThat(mapping.canActivate(), 'WORKSPACE_CHANGED', changed, 409);
      const control = mapping.activation!;
      control.exclusive();
      stopping = true;
      try {
        const signal = shutdown ? AbortSignal.any([shutdown, c.req.raw.signal]) : c.req.raw.signal;
        const automatic = backup.pause();
        if (requests > 1) await new Promise<void>(resolve => { drained = resolve; });
        await Promise.all([automatic, mapping.organize.drain()]);
        signal.throwIfAborted();
        requireThat(!chat?.busy, 'WORKSPACE_BUSY', '请先完成或停止正在运行的对话和查证任务。', 409);
        const current = backup.activation(actor, review);
        requireThat(current.preview.proof === body.proof && (body.action === 'protect' || mapping.canActivate()),
          'WORKSPACE_CHANGED', changed, 409);
        const protection = body.action === 'protect' ? await backup.protect(actor, body.key, signal, control) : undefined;
        signal.throwIfAborted();
        // The copy and its source may expire during encryption and verification.
        const { source, digest, preview: final } = backup.activation(actor, review);
        requireThat(final.proof === body.proof, 'WORKSPACE_CHANGED', changed, 409);
        return c.json({ key: activation.restart(source, digest, final.createdAt, protection) }, 202);
      } catch (error) {
        backup.resume();
        stopping = false;
        control.release();
        throw error;
      } finally { drained = undefined; }
    });
    app.post('/api/workspace/backup/review/retrieve/:id', async c => {
      const body = z.discriminatedUnion('action', [
        z.strictObject({ action: z.literal('preview') }),
        z.strictObject({ action: z.literal('confirm'), proof: z.string(), projectId: z.uuid(),
          name: z.string(), workspaceDirectory: z.object({}).passthrough() }),
      ]).parse(await c.req.json());
      const actor = c.get('principal');
      const id = c.req.param('id');
      const { archive, digest, proof, currentProjects } = backup.retrieve(actor, c.req.header('X-Backup-Review') ?? '', id, PACKAGE_MAX_BYTES);
      requireThat(archive.length <= PACKAGE_MAX_BYTES, 'BACKUP_PACKAGE_LIMIT',
        `完整项目包为 ${archive.length} 字节，超过取回上限 ${PACKAGE_MAX_BYTES} 字节（命令上限 48 MiB）。请保留备份，继续只读核对。`, 413);
      const base64 = archive.toString('base64');
      if (body.action === 'preview') return c.json({
        ...mapping.previewImport(base64, actor, 'workspace'), digest, proof, bytes: archive.length, limit: PACKAGE_MAX_BYTES,
        currentProjects: currentProjects(),
      });
      requireThat(body.proof === proof && body.projectId !== id, 'BACKUP_CHANGED', '来源或目标不匹配，请重新预览。', 409);
      const command = {
        type: 'project.import', expected: null, projectId: body.projectId,
        commandId: createHash('sha256').update(JSON.stringify([digest, body.projectId, body.name, body.workspaceDirectory])).digest('hex'),
        payload: { name: body.name, workspaceDirectory: body.workspaceDirectory, base64 },
      };
      requireThat(Buffer.byteLength(JSON.stringify(command)) <= EXECUTE_BODY_LIMIT, 'BACKUP_COMMAND_LIMIT',
        '取回命令超过 48 MiB，请缩短研究名称或工作目录路径。', 413);
      try {
        mapping.execute(command, actor);
      } catch (error) {
        // A retry after a lost response may have a different name or folder.
        // Mapping only reports priorImport for this actor, target ID and archive hash.
        if (!(error instanceof DomainError && error.code === 'ID_CONFLICT' && error.details &&
          typeof error.details === 'object' && 'priorImport' in error.details)) throw error;
      }
      return c.json({ projects: mapping.read({ type: 'projects' }, actor) });
    });
    app.post('/api/workspace/backup/review/open', c => {
      backup.openReview(c.get('principal'), c.req.header('X-Backup-Review') ?? '');
      return c.body(null, 204);
    });
    app.post('/api/workspace/backup/review/close', c => {
      backup.review(c.get('principal'), c.req.header('X-Backup-Review') ?? '');
      return c.body(null, 204);
    });
    app.post('/api/workspace/backup/review/project/:id', c => {
      const result = backup.review(c.get('principal'), c.req.header('X-Backup-Review') ?? '', c.req.param('id'));
      return c.json(result!.state, 200, { 'Cache-Control': 'no-store' });
    });
    app.post('/api/workspace/backup/review/asset/:id/:cardId/:assetId', c => {
      const result = backup.review(c.get('principal'), c.req.header('X-Backup-Review') ?? '', c.req.param('id'),
        { cardId: c.req.param('cardId'), assetId: c.req.param('assetId') });
      return assetResponse(result!.asset!, 'attachment');
    });
    app.on('POST', ['/api/workspace/backup/records/:id/validate', '/api/workspace/backup/records/:id/restore'], async c => {
      const selected = c.req.header('content-type') === 'application/octet-stream';
      const key = await c.req.text();
      requireThat(selected ? Buffer.byteLength(key) <= 16_384 : !key, 'BACKUP_KEY_FILE', '请选择不超过 16 KiB 的恢复密钥文件。', 400);
      const local = { id: c.req.param('id')!, source: c.req.header('X-Backup-Record') ?? '', key };
      const signal = shutdown ? AbortSignal.any([shutdown, c.req.raw.signal]) : c.req.raw.signal;
      const actor = c.get('principal');
      c.header('Cache-Control', 'no-store');
      return c.req.path.endsWith('/validate')
        ? c.json(await backup.validate(actor, null, { local, selected, signal, preview: true }))
        : c.json(await backup.restore(actor, null, { local, selected, signal, proof: c.req.header('X-Backup-Preview') }), 201);
    });
    app.on('POST', ['/api/workspace/backup/validate', '/api/workspace/backup/restore'], async (c) => {
      const selected = c.req.header('content-type') === 'application/vnd.forkwise.keyed-backup';
      requireThat(selected || c.req.header('content-type') === 'application/octet-stream', 'BACKUP_FILE_REQUIRED', '请选择一个已加密的工作台备份文件。', 400);
      const actor = c.get('principal');
      const signal = shutdown ? AbortSignal.any([shutdown, c.req.raw.signal]) : c.req.raw.signal;
      const response = c.req.path.endsWith('/validate')
        ? c.json(await backup.validate(actor, c.req.raw.body, { selected, signal,
          preview: selected || c.req.header('accept') === 'application/vnd.forkwise.backup-preview+json' }))
        : c.json(await backup.restore(actor, c.req.raw.body, { selected, signal, proof: c.req.header('X-Backup-Preview') }), 201);
      response.headers.set('Cache-Control', 'no-store');
      return response;
    });
  }
  app.on('GET', ['/api/mapping/projects', externalProjectsPath], c => {
    const actor = c.get('principal');
    requireThat(c.req.path !== externalProjectsPath || actor.restricted,
      'EXTERNAL_SESSION_REQUIRED', '请使用工作台授予的新外部会话', 403);
    return c.json(mapping.read({ type: 'projects' }, actor));
  });
  app.get('/api/mapping/projects/:id', (c) =>
    c.json(mapping.read({ type: 'project', projectId: c.req.param('id') }, c.get('principal'))),
  );
  app.get('/api/mapping/projects/:id/map', (c) => {
    const parameters = c.req.query();
    const query = CompactQuerySchema.parse({
      ...parameters,
      type: 'map',
      projectId: c.req.param('id'),
      ...(parameters.budget === undefined ? {} : { budget: Number(parameters.budget) }),
    });
    return c.json(mapping.read(query, c.get('principal')));
  });
  app.on('POST', ['/api/mapping/projects/:id/search', externalSearchPath], async c => {
    const actor = c.get('principal');
    requireThat(!c.req.path.startsWith(externalProjectsPath + '/') || actor.restricted,
      'EXTERNAL_SESSION_REQUIRED', '请使用工作台授予的新外部会话', 403);
    const input = SearchQuerySchema.omit({ type: true, projectId: true }).parse(await c.req.json());
    return c.json(await mapping.read({ ...input, type: 'search', projectId: c.req.param('id') }, actor));
  });
  app.get('/api/mapping/projects/:id/search-state', (c) =>
    c.json(mapping.read({ type: 'search.state', projectId: c.req.param('id') }, c.get('principal'))),
  );
  app.get('/api/mapping/card-reference', (c) => {
    const query = c.req.queries();
    const reference = Object.keys(query).length === 1 && query.reference?.length === 1
      ? query.reference[0] : undefined;
    const { projectId, cardId } = parseCardReference(reference);
    const identity = mapping.read({ type: 'card.identity', projectId, id: cardId }, c.get('principal'));
    return c.json({ projectId, cardId, ...identity });
  });
  app.get('/api/mapping/object-reference', (c) => {
    const query = c.req.queries();
    const reference = Object.keys(query).length === 1 && query.reference?.length === 1 ? query.reference[0] : undefined;
    const { projectId, ...target } = parseCanvasReference(reference);
    return c.json(mapping.resolveObjectReference(projectId, target, c.get('principal')));
  });
  app.get('/api/mapping/projects/:id/cards/:cardId/identity', (c) =>
    c.json(
      mapping.read(
        { type: 'card.identity', projectId: c.req.param('id'), id: c.req.param('cardId') },
        c.get('principal'),
      ),
    ),
  );
  app.get('/api/mapping/projects/:id/organize/status', (c) =>
    c.json(mapping.organize.status(c.req.param('id'), c.get('principal'), isVerificationKind(c.req.query('kind')))));
  app.get('/api/mapping/projects/:id/cards/:cardId/organize/tasks', (c) =>
    c.json(mapping.organize.list(c.req.param('id'), c.req.param('cardId'), c.get('principal'), isVerificationKind(c.req.query('kind')))));
  app.get('/api/mapping/projects/:id/organize/tasks', (c) =>
    c.json(mapping.organize.list(c.req.param('id'), undefined, c.get('principal'), isVerificationKind(c.req.query('kind')))));
  app.post('/api/mapping/projects/:id/organize/tasks', async (c) => {
    const { task, created } = await mapping.organize.start(c.req.param('id'), await c.req.json(), c.get('principal'));
    return c.json(task, created ? 201 : 200);
  });
  app.post('/api/mapping/projects/:id/organize/tasks/cancel-start', async (c) => {
    const task = await mapping.organize.cancelStart(c.req.param('id'), await c.req.json(), c.get('principal'));
    return c.json(task);
  });
  app.get('/api/mapping/projects/:id/organize/tasks/:taskId', (c) =>
    c.json(mapping.organize.get(c.req.param('id'), c.req.param('taskId'), c.get('principal'))));
  app.post('/api/mapping/projects/:id/organize/tasks/:taskId/retry', async (c) =>
    c.json(mapping.organize.retry(c.req.param('id'), c.req.param('taskId'), await c.req.json(), c.get('principal'))));
  app.post('/api/mapping/projects/:id/organize/tasks/:taskId/cancel', async (c) =>
    c.json(mapping.organize.cancel(c.req.param('id'), c.req.param('taskId'), await c.req.json(), c.get('principal'))));
  app.get('/api/mapping/projects/:id/cards/:cardId/pdfs', c => {
    const reader = new CardReader(mapping,c.get('principal'),c.req.param('id'));
    return c.json(reader.attachmentIds(c.req.param('cardId')).flatMap(id=>reader.pdfMetadata(id) ?? []));
  });
  app.get('/api/mapping/projects/:id/assets/:assetId', (c) =>
    c.json(mapping.read({type:'asset',projectId:c.req.param('id'),id:c.req.param('assetId')},c.get('principal'))));
  app.get('/api/mapping/projects/:id/assets/:assetId/content', (c) => {
    const conversation = c.req.query('handoffConversation'), targetProject = c.req.query('handoffProject');
    if (conversation !== undefined || targetProject !== undefined) {
      requireThat(chat && conversation && targetProject,'HANDOFF_REQUIRED','请打开交接对话。',403);
      const reader = new CardReader(mapping,c.get('principal'),targetProject);
      reader.validate();
      const source = chat.sourceReader(conversation,targetProject,c.req.param('id'),'pdf',c.req.param('assetId'),reader);
      requireThat(source.pdfMetadata(c.req.param('assetId')),'PDF_NOT_AVAILABLE','找不到指定的 PDF。',404);
    }
    let asset;
    try {
      asset = mapping.read({ type: 'asset', projectId: c.req.param('id'), id: c.req.param('assetId') }, c.get('principal'));
    } catch (error) {
      if (error instanceof DomainError && error.code === 'MEDIA_NOT_PERSISTED')
        throw new DomainError('NOT_FOUND', '原件缺失或不属于本项目', 404);
      throw error;
    }
    const version = c.req.query('version');
    requireThat(!version || asset.hash === version,'ASSET_VERSION_MISMATCH','原件版本与引用不一致。',409);
    return assetResponse(asset, c.req.query('disposition'));
  });
  const savedForExport = (projectId: string, revision: string | undefined, actor: Principal) => {
    const expectedRevision = z.coerce.number().int().nonnegative().optional().parse(revision);
    const state = mapping.read({ type: 'project', projectId }, actor);
    requireThat(
      expectedRevision === undefined || state.project.revision === expectedRevision,
      'EXPORT_REVISION_CHANGED',
      '项目已保存状态已变化，请重新打开导出菜单',
      409,
    );
    return state;
  };
  app.get('/api/mapping/projects/:id/export.md', (c) => {
    const state = savedForExport(c.req.param('id'), c.req.query('revision'), c.get('principal'));
    return new Response(readableMarkdown(state, new Date().toISOString()), {
      headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
    });
  });
  app.get('/api/mapping/projects/:id/export.package', (c) => {
    const state = savedForExport(c.req.param('id'), c.req.query('revision'), c.get('principal'));
    const bytes = new Uint8Array(mapping.fullPackage(state.project.id, c.get('principal'), new Date().toISOString()));
    const safe = state.project.name.replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 80) || '见岔项目';
    const filename = encodeURIComponent(`${safe}-r${state.project.revision}.zip`).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    return new Response(bytes, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename*=UTF-8''${filename}`,
        // 超过导入上限的包仍可下载，但界面要在下载时说明它无法从本入口恢复。
        'X-Forkwise-Package-Restorable': bytes.length <= PACKAGE_MAX_BYTES ? 'yes' : 'no',
        'X-Forkwise-Package-Limit': String(PACKAGE_MAX_BYTES),
      },
    });
  });
  app.get('/api/mapping/projects/:id/history', (c) =>
    c.json(mapping.read({ type: 'history', projectId: c.req.param('id') }, c.get('principal'))),
  );
  app.get('/api/mapping/projects/:id/cuts/:cutId', (c) =>
    c.json(mapping.read({ type: 'cut.state', projectId: c.req.param('id'), cutId: c.req.param('cutId') }, c.get('principal'))),
  );
  app.get('/api/mapping/projects/:id/changes', (c) =>
    c.json(
      mapping.observe(
        ObserveQuerySchema.parse(
          (() => {
            const { after, budget, limit, ...parameters } = c.req.query();
            return {
              ...parameters,
              projectId: c.req.param('id'),
              afterRevision: Number(after ?? 0),
              ...(budget === undefined ? {} : { budget: Number(budget) }),
              ...(limit === undefined ? {} : { limit: Number(limit) }),
            };
          })(),
        ),
        c.get('principal'),
      ),
    ),
  );
  app.get('/api/mapping/projects/:id/video-copy-pose/:itemId/:versionId', c =>
    c.json(mapping.videoClipboardPose(c.req.param('id'), c.req.param('itemId'), c.req.param('versionId'), c.get('principal'))));
  app.post('/api/mapping/projects/:id/candidate-source/body-version', async c => {
    const projectId = c.req.param('id'), owner = c.get('principal');
    const source = mapping.externalCandidates.bodySource(projectId, ExternalCandidateBodyRead.parse(await c.req.json()), owner);
    return c.json(mapping.read({ type: 'version', domain: 'body', projectId, ...source }, owner));
  });
  app.get('/api/mapping/projects/:id/versions/:domain/:objectId/:versionId', (c) =>
    c.json(
      mapping.read(
        {
          type: 'version',
          projectId: c.req.param('id'),
          domain: z.enum(versionDomains).parse(c.req.param('domain')),
          id: c.req.param('objectId'),
          versionId: c.req.param('versionId'),
        },
        c.get('principal'),
      ),
    ),
  );
  app.post('/api/mapping/import.preview', executeBody, async (c) => {
    const body = z.object({ base64: z.string().min(1) }).strict().parse(await c.req.json());
    return c.json(mapping.previewImport(body.base64, c.get('principal')));
  });
  app.post('/api/mapping/execute', executeBody, async (c) => {
    const raw = await c.req.text();
    const oversized = Buffer.byteLength(raw) > 1_000_000;
    let command: unknown;
    try {
      command = JSON.parse(raw);
    } catch (error) {
      if (oversized && error instanceof SyntaxError) return tooLarge(c);
      throw error;
    }
    const type = command && typeof command === 'object' && 'type' in command ? command.type : undefined;
    // 48 MiB 只留给原件、跨项目粘贴和完整项目包导入。普通命令仍在字段校验前按 1 MiB 拒绝。
    if (oversized && type !== 'asset.save' && type !== 'canvas.paste' && type !== 'project.import') return tooLarge(c);
    return c.json(mapping.execute(command, c.get('principal')));
  });
  app.get('/', (c) => {
    requireThat(
      c.req.header('sec-fetch-mode') === 'navigate' &&
        ['none', 'same-origin'].includes(c.req.header('sec-fetch-site') ?? ''),
      'LOCAL_NAVIGATION_REQUIRED',
      '请在本机浏览器直接打开工作台',
      403,
    );
    const file = staticFile('/index.html');
    return c.newResponse(file.body, file);
  });
  app.get(EXPORT_RENDERER_PATH, c => {
    requireThat(c.req.header('sec-fetch-site') === 'same-origin' && c.req.header('sec-fetch-dest') === 'iframe',
      'WORKSPACE_SESSION_REQUIRED', '请从本机启动入口打开工作台以生成选区图像', 403);
    const file = staticFile('/index.html');
    return c.newResponse(file.body, file);
  });
  app.get('/assets/*', (c) => {
    const file = staticFile(c.req.path);
    return c.newResponse(file.body, file);
  });
  app.onError((error, c) => {
    const searching = c.req.path.endsWith('/search');
    const readingPdfSegment = c.req.path.endsWith('/pdf-segment');
    const externalExport = /^\/api\/mapping\/external-access\/projects\/[^/]+\/exports(?:\/[^/]+)?$/.test(c.req.path) ||
      c.req.path === EXPORT_COMPLETE_PATH || c.req.path === EXPORT_CLAIM_PATH;
    const previewing = c.req.path.endsWith('/import.preview');
    const packageExport = c.req.path.endsWith('/export.package');
    const exporting = packageExport || c.req.path.endsWith('/export.md');
    const importing = previewing || c.req.path.endsWith('/execute');
    const sharedRead = /^\/api\/mapping\/external-access\/projects\/[^/]+\/shares\/[^/]+\/(read|search)$/.test(c.req.path);
    if (error instanceof DomainError)
      return c.json(
        {
          code: error.code,
          message: error.message,
          ...(error.details !== null &&
          ((c.req.path.endsWith('/map') || c.req.path.endsWith('/changes')) ||
            (sharedRead && (error.code === 'BUDGET_TOO_SMALL' || error.code === 'ITEM_EXCEEDS_BUDGET')) ||
            (importing && (error.code === 'INVALID_PACKAGE' || error.code === 'IMPORT_CLOSURE_FAILED')) ||
            (c.req.path === '/api/mapping/execute' && error.code === 'ID_CONFLICT' &&
              typeof error.details === 'object' && 'priorImport' in error.details))
            ? { details: error.details }
            : {}),
        },
        error.status,
      );
    if (error instanceof ZodError || error instanceof SyntaxError)
      return exporting ? c.json({ code: 'INVALID_EXPORT_REQUEST', message: '导出请求格式无效；项目未修改' }, 400)
        : previewing ? c.json({ code: 'INVALID_IMPORT_REQUEST', message: '导入预览请求格式无效；项目未修改' }, 400)
        : searching ? c.json({ code: 'INVALID_QUERY', message: '搜索条件格式无效；原输入未修改' }, 400)
        : readingPdfSegment ? c.json({ code: 'INVALID_PDF_SEGMENT', message: 'PDF 页段读取请求格式无效' }, 400)
        : externalExport ? c.json({ code: 'INVALID_EXPORT_REQUEST', message: '选区成品请求格式无效' }, 400)
        : c.req.path.endsWith('/map') || c.req.path.endsWith('/changes')
        ? c.json({ code: 'INVALID_QUERY', message: '地图读取请求格式无效' }, 400)
        : c.json({ code: 'INVALID_COMMAND', message: '保存请求格式无效；原内容未修改' }, 400);
    return packageExport ? c.json({ code: 'EXPORT_FAILED', message: '完整项目包生成失败，请重试；项目未修改' }, 503)
      : exporting ? c.json({ code: 'EXPORT_FAILED', message: '摘要生成失败，请重试；项目未修改' }, 503)
      : searching ? c.json({ code: 'SEARCH_FAILED', message: '搜索暂时不可用，请保留当前条件并重试' }, 503)
      : readingPdfSegment ? c.json({ code: 'PDF_SEGMENT_UNAVAILABLE', message: '暂时无法读取此 PDF 页段，请重试' }, 503)
      : externalExport ? c.json({ code: 'EXPORT_UNAVAILABLE', message: '暂时无法处理选区成品，请重试' }, 503)
      : c.json({ code: EXECUTE_FALLBACK_CODE, message: '保存失败，请保留当前输入并重试' }, 503);
  });
  return app;
}

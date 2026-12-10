import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { digest } from '../domain/canonical.js';
import { DomainError, requireThat } from '../domain/errors.js';
import type { AccessService, Principal } from '../services/access.js';
import { rasterImage } from '../services/raster-image.js';
import {
  EXPORT_SIZE_MESSAGE, MAX_EXPORT_DIMENSION, MAX_EXPORT_MARKDOWN_BYTES, MAX_EXPORT_PIXELS, MAX_EXPORT_PNG_BYTES,
  type ExportFormat, type RenderAssignment, type RenderFailure, type SharedExportCompletion, type SharedExportRequest,
} from './external-export-contracts.js';
import { exportGapLabels, readExportBodies, type ExportGap } from './external-export-projection.js';
import type { ExternalShares } from './external-shares.js';
import { assetHash, completePng, readAsset } from './media.js';
import { readableMarkdown } from './readable-summary.js';
import type { z } from 'zod';

const MAX_TASKS = 64;
const MAX_OUTSTANDING_BYTES = 48 * 1024 * 1024;
const MAX_SCENE_BYTES = 8 * 1024 * 1024;
const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
const LEASE_MS = 15_000;
const failures: Record<z.infer<typeof RenderFailure>, string> = {
  EXPORT_SIZE_LIMIT: EXPORT_SIZE_MESSAGE,
  EXPORT_MEDIA_UNAVAILABLE: '保存的画布素材无法绘制，请核对素材后重新分享。',
  EXPORT_RENDER_FAILED: '工作台暂时无法生成 PNG，请重新提交原导出请求并打开工作台重试。',
};

type CanvasInput = Pick<RenderAssignment, 'scene' | 'media'>;
type Artifact = { bytes: Buffer; sha256: string; width?: number; height?: number };
type State = { status: 'pending'; input: CanvasInput; lease?: { id: string; owner: string; expiresAt: number } } |
  { status: 'failed'; code: keyof typeof failures; input: CanvasInput } |
  { status: 'ready'; artifact: Artifact };
type Task = SharedExportRequest & {
  projectId: string; taskId: string; sessionKey: string; sessionId: string; expiresAt: number;
  revision: number; scopeDigest: string; coverage: { total: number; included: number; gaps: ExportGap[] };
  bytes: number; state: State; cleanup: NodeJS.Timeout;
};

export class ExternalExports {
  private readonly tasks = new Map<string, Task>();
  private readonly requests = new Map<string, Task>();
  private bytes = 0;

  constructor(private readonly db: Database.Database, private readonly access: AccessService,
    private readonly shares: ExternalShares, private readonly now = Date.now) {}

  close() {
    for (const task of this.tasks.values()) clearTimeout(task.cleanup);
    this.tasks.clear();
    this.requests.clear();
    this.bytes = 0;
  }

  prepare(projectId: string, request: SharedExportRequest, actor: Principal) {
    this.expire();
    const snapshot = this.shares.exportSnapshot(projectId, request.shareId, request.snapshot, request.format, actor);
    const key = `${actor.tokenHash}:${request.requestId}`;
    const prior = this.requests.get(key);
    if (prior) {
      requireThat(prior.projectId === projectId && prior.shareId === request.shareId && prior.snapshot === request.snapshot &&
        prior.format === request.format, 'IDEMPOTENCY_MISMATCH', '该导出请求编号已绑定到另一项成品', 409);
      if (prior.state.status === 'failed' && prior.state.code === 'EXPORT_RENDER_FAILED')
        prior.state = { status: 'pending', input: prior.state.input };
      return this.describe(prior);
    }
    const fixed = snapshot.projection;
    requireThat(fixed.rendered > 0, 'EXPORT_EMPTY_SELECTION', '此快照没有可导出的对象，请选中对象后重新分享', 409);
    requireThat(this.tasks.size < MAX_TASKS, 'EXPORT_CAPACITY', '本机导出任务已满，请等待旧成品过期后重试', 503);
    const { scene, gaps } = readExportBodies(this.db, fixed, request.format === 'markdown' ? MAX_EXPORT_MARKDOWN_BYTES : MAX_SCENE_BYTES);
    const scopeDigest = digest([projectId, request.shareId, request.snapshot, snapshot.revision, fixed.targets]);
    const coverage = { total: fixed.targets.length, included: fixed.rendered, gaps };
    let state: State, bytes: number;
    if (request.format === 'markdown') {
      const data = Buffer.from(readableMarkdown(scene, new Date(this.now()).toISOString(), {
        ...coverage, scopeDigest, gaps: gaps.map(gap => exportGapLabels[gap]), frameMembers: fixed.frameMembers,
      }));
      requireThat(data.length <= MAX_EXPORT_MARKDOWN_BYTES, 'EXPORT_SIZE_LIMIT', EXPORT_SIZE_MESSAGE, 413);
      bytes = data.length;
      state = { status: 'ready', artifact: { bytes: data, sha256: assetHash(data) } };
    } else {
      let remainingMedia = MAX_MEDIA_BYTES;
      const media = fixed.assets.map(({ id, hash }) => {
        try {
          const asset = readAsset(this.db, projectId, id);
          requireThat(asset.hash === hash && asset.kind !== 'file' && asset.mime.startsWith('image/') &&
            asset.width && asset.height, 'EXPORT_MEDIA_UNAVAILABLE', failures.EXPORT_MEDIA_UNAVAILABLE, 409);
          remainingMedia -= asset.base64.length;
          requireThat(remainingMedia >= 0, 'EXPORT_SIZE_LIMIT', '获准媒体超过本机选区导出上限，请缩小选区后重新分享。', 413);
          return { id, mime: asset.mime, base64: asset.base64 };
        } catch (error) {
          if (error instanceof DomainError && (error.code === 'MEDIA_NOT_PERSISTED' || error.code === 'ASSET_CORRUPT'))
            throw new DomainError('EXPORT_MEDIA_UNAVAILABLE', failures.EXPORT_MEDIA_UNAVAILABLE, 409);
          throw error;
        }
      });
      const input = { scene, media };
      bytes = Buffer.byteLength(JSON.stringify(input));
      requireThat(bytes <= MAX_SCENE_BYTES, 'EXPORT_SIZE_LIMIT', EXPORT_SIZE_MESSAGE, 413);
      state = { status: 'pending', input };
    }
    this.requireCapacity(bytes);
    const expiresAt = snapshot.expiresAt;
    const cleanup = setTimeout(() => this.expire(), Math.max(1, expiresAt - this.now()));
    cleanup.unref();
    const task: Task = { ...request, projectId, taskId: randomUUID(), sessionId: actor.actor.id, sessionKey: actor.tokenHash,
      expiresAt, revision: snapshot.revision, scopeDigest, coverage, bytes, state, cleanup };
    this.tasks.set(task.taskId, task);
    this.requests.set(key, task);
    this.bytes += bytes;
    return this.describe(task);
  }

  download(projectId: string, taskId: string, format: ExportFormat, actor: Principal) {
    this.access.validate(actor);
    this.access.project(actor, projectId);
    const task = this.task(projectId, taskId);
    requireThat(task.sessionKey === actor.tokenHash && task.format === format, 'EXPORT_TASK_UNAVAILABLE', '此外部会话或格式没有这项成品', 404);
    this.shares.exportSnapshot(projectId, task.shareId, task.snapshot, format, actor);
    const receipt = this.describe(task);
    if (task.state.status !== 'ready') return receipt;
    const { bytes, sha256, width, height } = task.state.artifact;
    return { ...receipt, artifact: { base64: bytes.toString('base64'), bytes: bytes.length, sha256,
      mimeType: format === 'png' ? 'image/png' as const : 'text/markdown' as const, width, height } };
  }

  claim(owner: Principal): RenderAssignment | null {
    this.access.validate(owner);
    this.access.human(owner);
    this.expire();
    for (const task of this.tasks.values()) {
      if (task.state.status !== 'pending' || task.state.lease && task.state.lease.expiresAt > this.now()) continue;
      if (!owner.projects.includes('*') && !owner.projects.includes(task.projectId)) continue;
      try {
        this.checkOwnerTask(owner, task);
      } catch (error) {
        if (error instanceof DomainError && error.status < 500) continue;
        throw error;
      }
      const lease = randomUUID();
      task.state.lease = { id: lease, owner: owner.tokenHash, expiresAt: this.now() + LEASE_MS };
      return { projectId: task.projectId, taskId: task.taskId, lease, ...task.state.input };
    }
    return null;
  }

  complete(completion: SharedExportCompletion, owner: Principal) {
    const { projectId, taskId } = completion;
    this.access.human(owner);
    this.access.project(owner, projectId);
    const task = this.task(projectId, taskId);
    this.checkOwnerTask(owner, task);
    const leased = task.state.status === 'pending' && task.state.lease;
    requireThat(leased && leased.id === completion.lease && leased.owner === owner.tokenHash && leased.expiresAt > this.now(),
      'EXPORT_RENDER_LEASE_INVALID', '工作台渲染凭据不属于此任务或已过期，请重新领取任务', 409);
    const result = completion.result;
    if (result.status === 'failed') {
      requireThat(task.state.status === 'pending', 'EXPORT_RENDER_LEASE_INVALID', '此任务已结束', 409);
      task.state = { status: 'failed', code: result.code, input: task.state.input };
    } else {
      const bytes = Buffer.from(result.base64, 'base64');
      requireThat(bytes.length <= MAX_EXPORT_PNG_BYTES, 'EXPORT_SIZE_LIMIT', EXPORT_SIZE_MESSAGE, 413);
      requireThat(bytes.toString('base64') === result.base64 && completePng(bytes) &&
        bytes.toString('ascii', 12, 16) === 'IHDR', 'INVALID_EXPORT_PNG', '工作台未交付完整 PNG 文件', 422);
      const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
      requireThat(width <= MAX_EXPORT_DIMENSION && height <= MAX_EXPORT_DIMENSION && width * height <= MAX_EXPORT_PIXELS,
        'EXPORT_SIZE_LIMIT', EXPORT_SIZE_MESSAGE, 413);
      rasterImage(bytes, 'image/png');
      this.requireCapacity(bytes.length - task.bytes);
      this.bytes += bytes.length - task.bytes;
      task.bytes = bytes.length;
      task.state = { status: 'ready', artifact: { bytes, width, height, sha256: assetHash(bytes) } };
    }
    return this.describe(task);
  }

  private checkOwnerTask(owner: Principal, task: Task) {
    const { principal } = this.access.externalActorForProject(owner, task.projectId, task.sessionId);
    requireThat(principal.tokenHash === task.sessionKey, 'EXPORT_TASK_UNAVAILABLE', '此任务的外部会话已失效', 404);
    this.shares.exportSnapshot(task.projectId, task.shareId, task.snapshot, task.format, principal);
  }

  private task(projectId: string, taskId: string) {
    this.expire();
    const task = this.tasks.get(taskId);
    requireThat(task?.projectId === projectId, 'EXPORT_TASK_UNAVAILABLE', '没有此项目的导出任务。若已过期，请重开原分享并明确选择新的快照。', 404);
    return task;
  }

  private requireCapacity(bytes: number) {
    requireThat(this.bytes + bytes <= MAX_OUTSTANDING_BYTES,
      'EXPORT_CAPACITY', '本机导出容量不足，请缩小选区或等待旧成品过期后重试', 503);
  }

  private expire() {
    const now = this.now();
    for (const [id, task] of this.tasks) if (task.expiresAt <= now) {
      clearTimeout(task.cleanup);
      this.tasks.delete(id);
      this.requests.delete(`${task.sessionKey}:${task.requestId}`);
      this.bytes -= task.bytes;
    }
  }

  private describe(task: Task) {
    const { requestId, taskId, projectId, shareId, snapshot, revision, scopeDigest, format, coverage, expiresAt, state } = task;
    return { requestId, taskId, projectId, shareId, snapshot, revision, scopeDigest, format, coverage, expiresAt,
      status: state.status,
      ...(state.status === 'pending' && { recovery: { path: `/?project=${encodeURIComponent(projectId)}`,
        message: '请从本机启动入口打开或恢复工作台，再读取原任务成品。' } }),
      ...(state.status === 'failed' && { error: { code: state.code, message: failures[state.code] } }),
    };
  }
}

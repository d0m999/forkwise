import type { WorkspaceActivation } from './workspace-activation.js';
import { imageTask } from './media-blocks.js';
import type { ChatCandidateOrigin } from './chat-candidate.js';
import { centerMotion } from './image-placement.js';
import { initialAppearance, toolPreferences, type AppearancePatch, type WorkspaceAppearance } from './workspace-appearance.js';
import { initialChatLayout, type ChatLayout, type ChatLayoutPatch } from './chat-layout.js';
import { bindProjectDirectory, inspectProjectDirectory, setProjectDirectory, type ProjectDirectory } from './project-directory.js';
import { resizeFrame } from './frame-resize.js';
import { applyFrameParents, planExplicitFrameMembership, updateFrameParents, validateSpatial } from './frame-membership.js';
import { planContainerConnectorRemoval, applyContainerConnectorRemoval } from './container-connector-lifecycle.js';
import { applyFrameCreation, createFrame, deleteFrame, editFrame, moveFrame } from './frame.js';
import type { FrameRecord } from './frame-contracts.js';
import { removeMember, ungroup, removeDeletedMember, groupOutcome, deleteGroup } from './group-lifecycle.js';
import { deleteSelection } from './selection-delete.js';
import { addGroupMembers, applyGroupMembership, createGroup, moveGroup, moveSelection, readGroups } from './group.js';
import { scaleGroup, rotateGroup } from './group-geometry.js';
import type { GroupRecord, Containment } from './group-contracts.js';
import type { CanvasConnector } from './connector-contracts.js';
import { createConnector, reconnectConnector, changeConnectorPath, moveConnector, styleConnector, reverseConnectors, labelConnector, deleteConnector, prepareIncidentConnectorDeletion, applyIncidentConnectorDeletion } from './connector.js';
import { cropImage, createImage, readImages, transformImage, rotateImage, deleteImage } from './image.js';
import type { ImageVersion } from './image-contracts.js';
import { canvasMoveTables, moveCanvas } from './canvas-move.js';
import { layerCanvas } from './layer-order.js';
import { pasteCanvas } from './snapshot.js';
import { cutCanvas, freezeOuterEnds, pasteCut, readCutState, recordCut } from './cut.js';
import type { CutStateView } from './cut-contracts.js';
import { duplicateCanvas } from './snapshot-duplicate.js';
import { nextCreatedOrder } from './created-order.js';
import { createStroke, deleteStroke } from './stroke.js';
import { resolveBilibiliShortLink, type BilibiliTransport } from './bilibili-short-link.js';
import { fetchVideoMetadata } from './video-metadata.js';
import { VideoMetadataCommand, VideoResolveCommand, type MetadataResult, type ShortLinkResult } from './video-contracts.js';
import { completeVideoMetadata, createVideo, resizeVideo, findVideo, recognizeVideo } from './video.js';
import type { VideoVersion } from './video-contracts.js';
import { createShape, deleteShape, editShape, moveShape, readShapes, transformShape } from './shape.js';
import type { ShapeVersion } from './shape-contracts.js';
import type { StrokeVersion } from './stroke-contracts.js';
import { readTexts, writeText } from './text.js';
import { attachAnnotation, detachAnnotation, followCardMotions, followCardPreviewResize, rejectAttachedPoseMove, releaseAttachments } from './attachment.js';
import { reconcileMediaTasks, completeMediaTask, shouldReconcileCardMediaTasks } from './media-tasks.js';
import { completeMediaHistory } from './history.js';
import { readImageChips, readCanvasSelection, type CanvasTarget } from './canvas-context.js';
import { readAsset, readPdfMetadata, saveAsset, validateImageAssets } from './media.js';
import { readPdfSegment } from './pdf-segment.js';
import { ExternalExports } from './external-exports.js';
import type { PdfSegmentRequest } from './pdf-segment-contracts.js';
import { buildFullPackage } from './full-package.js';
import { decodeArchive, importPackage, previewImport as previewPackageSource, type ImportPreview } from './package-import.js';
import { DEFAULT_APPEARANCE, DEFAULT_PREVIEW_HEIGHT, INITIAL_CARD_SIZE } from './presentation-values.js';
import { hasPreviewText } from './body-text.js';
import type Database from 'better-sqlite3';
import { CompactMaps, type CompactOptions } from './compact.js';
import { observeChanges, type ObserveOptions } from './observe.js';
import type { ObserveQuery } from './observe-contracts.js';
import type {
  CompactPage,
  CompactQuery,
  CardIndex,
  BodySlice,
  DetailChunk,
} from './compact-contracts.js';
import { completeVideoHistory, readHistory, recordAction, travelHistory, interruptGroup } from './history.js';
import { retainCardVersions, retainExternalCandidateTitles } from './versions.js';
import { writeGeometry } from './geometry.js';
import { canonical } from '../domain/canonical.js';
import { editedBlocks, requireBlockOwnership, bodyContentUnchanged, originalCopySources } from './body.js';
import { deleteCard } from './lifecycle.js';
import { createTagSelection, readTags, updateTag, writeCardTags, deleteTag } from './tags.js';
import { addCardAttachment, removeCardAttachment } from './card-attachment.js';
import { createHash, randomUUID } from 'node:crypto';
import { searchProject } from './search.js';
import { ExternalShares } from './external-shares.js';
import { ExternalLayoutOperations, type ApprovedExternalLayout } from './external-layout-operations.js';
import { layoutVersions, verifyLayoutResult, verifyLayoutWrites } from './external-layout-plan.js';
import { ExternalOperations, type ApprovedExternalTitle } from './external-operations.js';
import { measuredCardLayout } from './card-layout.js';
import { formatCardReference, formatCanvasReference, type CanvasObjectRef } from './card-reference.js';
import type { ExternalCandidateTitleVersion } from './external-candidate-contracts.js';
import { ExternalCandidateOperations, type ApprovedExternalCandidate } from './external-candidate-operations.js';
import { SearchLibraries, type SearchAssetReader } from './search-language.js';
import { contentEditTimes } from './search-edits.js';
import { readSearchState, saveSearchState, isSearchStateCommand } from './search-state.js';
import type { SearchStateView, SearchStateQuery } from './search-contracts.js';
import { SearchQuerySchema, type SearchQuery, type SearchResult } from './search-contracts.js';
import { AccessService, type Principal } from '../services/access.js';
import { projectExternalCard, readExternalCards, requireExternalCard } from './external-projection.js';
import { requireLayoutWrite } from './layout-scope.js';
import { parseBodyPatch, patchedBlocks, requireContentWrite } from './content-scope.js';
import { DomainError, requireThat } from '../domain/errors.js';
import { OrganizeTasks, type OrganizeModel } from './organize.js';
import type { VerificationSource } from './verification.js';
import { readProjectState } from './project-state.js';
import { WorkspaceBackup, type WorkspaceBackupSettings } from './workspace-backup.js';
import {
  type Command, MappingCommand,
  MAX_AGENT_BATCH_POSES,
  type Card,
  type CardIdentity,
  type IdentityQuery,
  type ProjectHistory,
  type Change,
  type Project,
  type ProjectState,
  type ReadQuery,
  type ProjectDirectoryStatus,
  type VersionQuery,
  type Receipt,
  type Tag,
  type MediaAsset,
} from './contracts.js';

export type WorkspaceGuidePreference = 'skipped' | 'completed';

export interface CommitOptions {
  // Installed by the Mac workspace. Legacy mapping-only hosts have no filesystem directory capability.
  defaultProjectParent?: string;
  organizeModel?: OrganizeModel;
  organizeBlockedReason?: string;
  verificationSource?: VerificationSource;
  bilibiliTransport?: BilibiliTransport;
  metadataTransport?: BilibiliTransport;
  workspaceBackup?: WorkspaceBackupSettings;
  // Local asset I/O seam for hosts and fault tests; never accepted from HTTP.
  searchAssetReader?: SearchAssetReader;
  compact?: CompactOptions;
  observe?: ObserveOptions;
  // Storage failure seam, injected only by an in-process host (never by HTTP).
  checkpoint?: (phase: 'versions' | 'history' | 'receipt', change: Change) => void;
}
export class Mapping {
  readonly access: AccessService;
  readonly externalShares: ExternalShares;
  readonly externalExports: ExternalExports;
  readonly externalOperations: ExternalOperations;
  readonly externalLayout: ExternalLayoutOperations;
  readonly externalCandidates: ExternalCandidateOperations;
  readonly organize: OrganizeTasks;
  readonly backup?: WorkspaceBackup;
  private readonly metadataRequests = new Map<string, AbortController>();
  private readonly compact: CompactMaps;
  private readonly searchLibraries: SearchLibraries;
  constructor(
    private readonly db: Database.Database,
    private readonly options: CommitOptions = {},
    readonly activation?: WorkspaceActivation,
  ) {
    this.access = new AccessService(db);
    this.organize = new OrganizeTasks(db, this.access, options.organizeModel, options.organizeBlockedReason, options.verificationSource);
    this.compact = new CompactMaps(db, options.compact);
    this.searchLibraries = new SearchLibraries(options.searchAssetReader);
    this.externalShares = new ExternalShares(db, this.access, id => this.project(id), this.searchLibraries, options.compact);
    this.externalExports = new ExternalExports(db, this.access, this.externalShares, options.compact?.clock);
    this.externalOperations = new ExternalOperations(db, this.access, this.externalShares, (command, actor, approval) =>
      this.commit(command, actor, undefined, undefined, undefined, approval));
    this.externalLayout = new ExternalLayoutOperations(db, this.access, this.externalShares,
      id => readProjectState(db, this.project(id)), (command, actor, approval) =>
        this.commit(command, actor, undefined, undefined, undefined, undefined, approval));
    this.externalCandidates = new ExternalCandidateOperations(db, this.access, this.externalShares, (command, actor, approval) =>
      this.commit(command, actor, undefined, undefined, undefined, undefined, undefined, approval));
    if (activation?.pending) this.prepareActivatedProjects();
    if (options.workspaceBackup) this.backup = new WorkspaceBackup(db, this.access, options.workspaceBackup, activation?.pending);
  }
  canActivate() {
    if (!this.activation?.fresh() || this.backup?.busy) return false;
    const tables = this.db.prepare(`SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name <> 'sessions'`).pluck().all() as string[];
    return tables.every(name => !this.db.prepare(`SELECT 1 FROM "${name.replaceAll('"','""')}" LIMIT 1`).get());
  }

  // The backup is a verified snapshot. Stop live capabilities, retaining
  // completed results and recording interrupted media via normal versioning.
  private prepareActivatedProjects() {
    const db = this.db;
    db.transaction(() => {
      db.exec('DELETE FROM sessions; DELETE FROM mapping_project_directories; DELETE FROM mapping_organize_requests');
      const actor = this.access.authenticate(this.access.issue('human', ['*']));
      for (const { id } of this.read({ type: 'projects' }, actor)) {
        this.organize.interruptRestored(id);
        const state = this.read({ type: 'project', projectId: id }, actor);
        for (const card of state.cards) for (const block of card.body.blocks) {
          const task = imageTask(block);
          if (task?.status === 'queued') this.execute({
            commandId: randomUUID(), projectId: id, type: 'media.fail', expected: task.ticket,
            payload: { id: card.id, blockId: block.id, reason: '备份中的原请求已停止，请明确重试' },
          }, actor);
        }
        this.read({ type: 'history', projectId: id }, actor);
      }
      db.exec("UPDATE mapping_media_tickets SET state='retired' WHERE state='active'");
      this.access.revoke(actor.tokenHash);
    })();
    requireThat(db.pragma('integrity_check', { simple: true }) === 'ok' && !db.prepare('PRAGMA foreign_key_check').get(),
      'BACKUP_DATABASE_INTEGRITY', '启用后完整性检查失败。');
  }

  close(keepLease = false) {
    for (const request of this.metadataRequests.values()) request.abort();
    const pending = this.backup?.close();
    this.externalExports.close();
    this.organize.close();
    const finish = () => {
      this.db.close();
      if (!keepLease) this.activation?.close();
    };
    if (pending) return pending.then(finish);
    finish();
  }

  resolveObjectReference(projectId: string, target: CanvasObjectRef, actor: Principal) {
    this.access.validate(actor);
    this.access.human(actor);
    this.access.project(actor, projectId);
    const table = target.kind === 'card' ? 'card' : target.kind;
    const identity = this.db.prepare(`SELECT 1 FROM mapping_${table}_ids WHERE project_id=? AND id=?`).get(projectId, target.id);
    const body = identity && this.db.prepare(`SELECT 1 FROM mapping_${table}s WHERE project_id=? AND id=?`).get(projectId, target.id);
    return { projectId, ...target, availability: body ? 'available' as const : identity ? 'deleted' as const : 'not_found' as const };
  }

  readPdfSegment(projectId: string, input: PdfSegmentRequest, actor: Principal, signal: AbortSignal) {
    return readPdfSegment(this.db, this.access, projectId, input, actor, signal);
  }

  projectDirectory(projectId: string): ProjectDirectory | null {
    this.project(projectId);
    return this.db.prepare('SELECT path, identity FROM mapping_project_directories WHERE project_id=?')
      .get(projectId) as ProjectDirectory | undefined ?? null;
  }

  projectDirectoryStatus(actor: Principal, projectId: string): ProjectDirectoryStatus {
    this.access.validate(actor);
    this.access.human(actor);
    this.access.project(actor, projectId);
    const binding = this.projectDirectory(projectId);
    if (!binding) return { binding, state: 'unbound' };
    try {
      const actual = inspectProjectDirectory(binding.path);
      if (actual.path === binding.path && actual.identity === binding.identity) return { binding, state: 'available' };
    } catch (error) {
      if (!(error instanceof DomainError) || error.code !== 'PROJECT_DIRECTORY_UNAVAILABLE') throw error;
    }
    return { binding, state: 'missing' };
  }

  boundDirectoryPaths(): string[] {
    return this.db.prepare('SELECT path FROM mapping_project_directories').pluck().all() as string[];
  }

  readChatLayout(actor: Principal): ChatLayout {
    this.access.validate(actor);
    this.access.human(actor);
    this.access.project(actor, '*');
    const row = this.db.prepare('SELECT visible, mode, width FROM workspace_chat_layout WHERE slot=1').get() as
      { visible: number; mode: ChatLayout['mode']; width: number } | undefined;
    return row ? { ...row, visible: Boolean(row.visible) } : initialChatLayout;
  }

  saveChatLayout(actor: Principal, patch: ChatLayoutPatch) {
    this.db.transaction(() => {
      const previous = this.readChatLayout(actor);
      this.db.prepare(`INSERT INTO workspace_chat_layout VALUES(1,?,?,?)
        ON CONFLICT(slot) DO UPDATE SET visible=excluded.visible, mode=excluded.mode, width=excluded.width`)
        .run(Number(patch.visible ?? previous.visible), patch.mode ?? previous.mode, patch.width ?? previous.width);
    }).immediate();
  }

  readAppearance(actor: Principal): WorkspaceAppearance {
    this.access.validate(actor);
    this.access.human(actor);
    this.access.project(actor, '*');
    const row = this.db.prepare('SELECT theme, mode, tooltips, language, recent_styles FROM workspace_appearance WHERE slot=1').get() as
      { theme: WorkspaceAppearance['theme']; mode: WorkspaceAppearance['mode']; tooltips: number; language: WorkspaceAppearance['language'] | null; recent_styles: string | null } | undefined;
    return row ? { theme: row.theme, mode: row.mode, tooltips: Boolean(row.tooltips),
      ...(row.language && { language: row.language }),
      ...(row.recent_styles !== null && toolPreferences.parse(JSON.parse(row.recent_styles))) } : initialAppearance;
  }

  saveAppearance(actor: Principal, patch: AppearancePatch) {
    this.db.transaction(() => {
      const { theme, mode, tooltips, language, ...tools } = { ...this.readAppearance(actor), ...patch };
      this.db.prepare(`INSERT INTO workspace_appearance(slot,theme,mode,tooltips,language,recent_styles) VALUES(1,?,?,?,?,?)
        ON CONFLICT(slot) DO UPDATE SET theme=excluded.theme, mode=excluded.mode, tooltips=excluded.tooltips,
          language=excluded.language, recent_styles=excluded.recent_styles`)
        .run(theme, mode, Number(tooltips), language ?? null, Object.keys(tools).length ? JSON.stringify(tools) : null);
    }).immediate();
  }

  readWorkspaceGuide(actor: Principal): WorkspaceGuidePreference | null {
    this.access.validate(actor);
    this.access.human(actor);
    this.access.project(actor, '*');
    const row = this.db.prepare('SELECT preference FROM workspace_guide WHERE slot = 1').get() as
      { preference: WorkspaceGuidePreference } | undefined;
    return row?.preference ?? null;
  }

  saveWorkspaceGuide(preference: WorkspaceGuidePreference, actor: Principal): void {
    this.db.transaction(() => {
      this.access.validate(actor);
      this.access.human(actor);
      this.access.project(actor, '*');
      this.db.prepare(`INSERT INTO workspace_guide(slot, preference) VALUES (1, ?)
        ON CONFLICT(slot) DO UPDATE SET preference = excluded.preference WHERE preference = 'skipped'`).run(preference);
    })();
  }

  read(query: SearchQuery, actor: Principal): Promise<SearchResult>;
  read(query: SearchStateQuery, actor: Principal): SearchStateView;
  read(query: CompactQuery & { view: 'index' }, actor: Principal): CompactPage<CardIndex>;
  read(query: CompactQuery & { view: 'body' }, actor: Principal): CompactPage<BodySlice>;
  read(query: CompactQuery & { view: 'detail' }, actor: Principal): CompactPage<DetailChunk>;
  read(query: CompactQuery, actor: Principal): CompactPage;
  read(query: {type:'canvas.image-chips';projectId:string;ids:string[]},actor:Principal): ReturnType<typeof readImageChips>;
  read(query: {type:'canvas.selection';projectId:string;target:CanvasTarget;includeMembers:boolean},actor:Principal): ReturnType<typeof readCanvasSelection>;
  read(query: {type:'asset.pdf-metadata';projectId:string;id:string}, actor: Principal): ReturnType<typeof readPdfMetadata>;
  read(query: {type:'asset';projectId:string;id:string}, actor: Principal): MediaAsset;
  read(query: IdentityQuery, actor: Principal): CardIdentity;
  read(query: { type: 'projects' }, actor: Principal): Project[];
  read(query: { type: 'history'; projectId: string }, actor: Principal): ProjectHistory;
  read(query: { type: 'cut.state'; projectId: string; cutId: string }, actor: Principal): CutStateView;
  read(query: { type: 'project'; projectId: string }, actor: Principal): ProjectState;
  read(query: VersionQuery & { domain: 'body' }, actor: Principal): Card['body'];
  read(query: VersionQuery & { domain: 'pose' }, actor: Principal): Card['item'];
  read(query: VersionQuery & { domain: 'appearance' }, actor: Principal): Card['appearance'];
  read(query: VersionQuery & { domain: 'tag' }, actor: Principal): Tag;
  read(query: VersionQuery & { domain: 'cardTags' }, actor: Principal): NonNullable<Card['cardTags']>;
  read(query: VersionQuery & { domain: 'attachments' }, actor: Principal): NonNullable<Card['attachments']>;
  read(query: VersionQuery & { domain: 'video' }, actor: Principal): VideoVersion;
  read(query: VersionQuery & { domain: 'shape' }, actor: Principal): ShapeVersion;
  read(query: VersionQuery & { domain: 'stroke' }, actor: Principal): StrokeVersion;
  read(query: VersionQuery & { domain: 'image' }, actor: Principal): ImageVersion;
  read(query: VersionQuery & { domain: 'connector' }, actor: Principal): CanvasConnector;
  read(query: VersionQuery & { domain: 'group' }, actor: Principal): GroupRecord;
  read(query: VersionQuery & { domain: 'containment' }, actor: Principal): Containment;
  read(query: VersionQuery & { domain: 'frame' }, actor: Principal): FrameRecord;
  read(query: VersionQuery & { domain: 'externalCandidateTitle' }, actor: Principal): ExternalCandidateTitleVersion;
  read(query: VersionQuery, actor: Principal): Card['body'] | Card['item'] | Card['appearance'] | Tag | NonNullable<Card['cardTags']> | NonNullable<Card['attachments']> | ShapeVersion | StrokeVersion | ImageVersion | VideoVersion | CanvasConnector | GroupRecord | Containment | FrameRecord | ExternalCandidateTitleVersion;
  read(
    query: ReadQuery,
    actor: Principal,
  ):
    | Project[]
    | ProjectState
    | ProjectHistory
    | Card['body']
    | Card['item']
    | Card['appearance']
    | CardIdentity
    | CompactPage
    | Tag
    | NonNullable<Card['cardTags']>
    | NonNullable<Card['attachments']>
    | ShapeVersion
    | StrokeVersion
    | ImageVersion
    | VideoVersion
    | CanvasConnector
    | GroupRecord
    | Containment
    | FrameRecord
    | ExternalCandidateTitleVersion
    | MediaAsset
    | ReturnType<typeof readImageChips>
    | ReturnType<typeof readCanvasSelection>
    | ReturnType<typeof readPdfMetadata>
    | SearchStateView
    | CutStateView
    | Promise<SearchResult> {
    if (query.type === 'search')
      return this.readSearch(SearchQuerySchema.parse(query), actor);
    return this.db.transaction(() => {
      const { external } = this.access.validate(actor);
      if (query.type === 'projects') {
        const rows = this.db
          .prepare(
            'SELECT id, name, version_id AS versionId, revision FROM mapping_projects ORDER BY rowid',
          )
          .all() as Project[];
        return rows.filter(
          (p) =>
            actor.projects.includes(p.id) ||
            (actor.actor.type === 'human' && actor.projects.includes('*')),
        );
      }
      this.access.project(actor, query.projectId);
      const scope = external?.state === 'active' ? external.approved : undefined;
      if (scope) {
        requireThat(scope.actions.includes('card.read') && (query.type === 'map' || query.type === 'card.identity'),
          'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权不包含此读取入口', 403);
        if (query.type === 'map') {
          const authority = createHash('sha256').update(canonical([actor.tokenHash, scope])).digest('hex');
          return this.compact.read(query, { authority, scope });
        }
        requireExternalCard(scope, query.id);
      }
      if (query.type === 'search.state') {
        const project = this.project(query.projectId);
        return { ...readSearchState(this.db, query.projectId), projectRevision: project.revision, tags: readTags(this.db, project.id) };
      }
      if (query.type === 'canvas.image-chips') return readImageChips(this.db,query.projectId,query.ids);
      if (query.type === 'canvas.selection') return readCanvasSelection(this.db,query.projectId,query.target,query.includeMembers);
      if (query.type === 'asset.pdf-metadata') return readPdfMetadata(this.db, query.projectId, query.id);
      if (query.type === 'asset') return readAsset(this.db, query.projectId, query.id);
      if (query.type === 'cut.state') return readCutState(this.db, query.projectId, query.cutId);
      if (query.type === 'map') return this.compact.read(query);
      if (query.type === 'card.identity') {
        this.project(query.projectId);
        const identity = this.db
          .prepare('SELECT 1 FROM mapping_card_ids WHERE id=? AND project_id=?')
          .get(query.id, query.projectId);
        if (!identity) return { availability: 'not_found' as const };
        const row = this.db
          .prepare('SELECT value FROM mapping_cards WHERE id=? AND project_id=?')
          .get(query.id, query.projectId) as { value: string } | undefined;
        if (row) {
          const card = JSON.parse(row.value) as Card;
          return { availability: 'available' as const, card: scope ? projectExternalCard(card, readTags(this.db, query.projectId)) : card };
        }
        if (!scope && query.deletedTitle) {
          // Both a direct deletion and a batch lifecycle operation retain the actual card in the write ledger.
          const last = this.db.prepare(`SELECT coalesce(
            CASE WHEN receipt ->> '$.before.id' = @id AND receipt ->> '$.after' IS NULL THEN receipt ->> '$.before.title' END,
            (SELECT value ->> '$.before.title' FROM json_each(receipt,'$.cardLifecycleChanges')
              WHERE value ->> '$.before.id' = @id AND value ->> '$.after' IS NULL LIMIT 1)
          ) AS title FROM mapping_changes WHERE project_id = @projectId AND title IS NOT NULL ORDER BY revision DESC LIMIT 1`)
            .get({ projectId: query.projectId, id: query.id }) as { title: string } | undefined;
          if (last) return { availability: 'deleted' as const, title: last.title };
        }
        return { availability: 'deleted' as const };
      }
      if (query.type === 'version') {
        if (query.domain === 'externalCandidateTitle') this.access.human(actor);
        const row = this.db
          .prepare(
            'SELECT value FROM mapping_versions WHERE project_id=? AND domain=? AND id=? AND version_id=?',
          )
          .get(query.projectId, query.domain, query.id, query.versionId) as
          | { value: string }
          | undefined;
        requireThat(row, 'NOT_FOUND', '版本不存在于当前项目', 404);
        return JSON.parse(row.value) as Card['body'] | Card['item'] | NonNullable<Card['cardTags']> | NonNullable<Card['attachments']> | ShapeVersion | StrokeVersion | ImageVersion | CanvasConnector | GroupRecord | Containment | FrameRecord | ExternalCandidateTitleVersion;
      }
      const project = this.project(query.projectId);
      if (query.type === 'history') return readHistory(this.db, project);
      return readProjectState(this.db, project);
    })();
  }

  videoClipboardPose(projectId: string, itemId: string, versionId: string, actor: Principal) {
    const item = this.read({ type: 'version', domain: 'pose', projectId, id: itemId, versionId }, actor);
    return item.pose;
  }

  fullPackage(projectId: string, actor: Principal, exportedAt: string, research?: unknown): Buffer {
    return this.db.transaction(() => {
      requireThat(!this.access.validate(actor).external, 'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权不包含完整项目包', 403);
      this.access.project(actor, projectId);
      return buildFullPackage(this.db, projectId, exportedAt, research,
        actor.actor.type === 'human' ? this.organize.archive(projectId) : null);
    })();
  }

  previewImport(base64: string, actor: Principal, source: 'package' | 'workspace' = 'package'): ImportPreview {
    return this.db.transaction(() => {
      this.access.validate(actor);
      this.access.human(actor);
      return previewPackageSource(base64, source);
    })();
  }

  private async readSearch(query: SearchQuery, actor: Principal): Promise<SearchResult> {
    const initial = this.access.validate(actor).external;
    this.access.project(actor, query.projectId);
    requireThat(!initial || initial.state === 'active' && initial.approved.actions.includes('card.read'),
      'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权不包含搜索', 403);
    const loaded = await this.searchLibraries.load(query.retry);
    return this.db.transaction(() => {
      // Reauthorize after the asynchronous boundary, then read all current facts
      // and edit times within this one SQLite snapshot.
      const { external } = this.access.validate(actor);
      this.access.project(actor, query.projectId);
      requireThat(!external || external.state === 'active' && external.approved.actions.includes('card.read'),
        'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权不包含搜索', 403);
      const project = this.project(query.projectId);
      const state = external?.state === 'active'
        ? readExternalCards(this.db, project, external.approved)
        : readProjectState(this.db, project);
      const capabilities: SearchResult['capabilities'] = {
        normalization: loaded.normalization ? 'ready' : 'failed',
        segmentation: loaded.segmentation ? 'ready' : 'failed',
      };
      if (!loaded.language || (!loaded.segmentation && !query.literal))
        return { state: 'failed', projectId: query.projectId, revision: state.project.revision,
          capabilities, query: { input: query.text, units: [], unclosedQuote: false }, invalidTagIds: [], results: [],
          message: '搜索库加载失败 · 重试' } as SearchResult;
      const result = searchProject(state, query, loaded.language, contentEditTimes(this.db, query.projectId));
      return { ...result, capabilities,
        ...(query.literal && result.state === 'ready' ? { state: 'degraded' as const, message: '当前按完整片段搜索，未自动识别中文词组' } : {}) };
    })();
  }

  private committedReceipt(command:{projectId:string;commandId:string}, actor:Principal, request:string) {
    const saved = this.db.prepare('SELECT actor_id, request, receipt FROM mapping_receipts WHERE project_id=? AND command_id=?')
      .get(command.projectId,command.commandId) as {actor_id:string;request:string;receipt:string} | undefined;
    if (!saved) return;
    requireThat(saved.actor_id === actor.actor.id && canonical(JSON.parse(saved.request)) === request,
      'IDEMPOTENCY_MISMATCH','命令编号已用于不同请求',409);
    return JSON.parse(saved.receipt) as Receipt;
  }

  async addChatCandidate(command:Extract<Command,{type:'chat.candidate.add'}>,actor:Principal,
    resolve:()=>Promise<{text:string;origin:ChatCandidateOrigin}>) {
    const capabilities = this.access.validate(actor);
    this.access.human(actor);
    this.access.project(actor,command.projectId);
    this.access.mappingWrite(actor,command.projectId,capabilities);
    const saved = this.committedReceipt(command,actor,canonical(command));
    if (saved) return saved;
    return this.execute(command,actor,await resolve());
  }

  async resolveShortLink(input: unknown, actor: Principal, signal: AbortSignal) {
    const command = VideoResolveCommand.parse(input);
    const capabilities = this.access.validate(actor);
    this.access.human(actor);
    this.access.project(actor, command.projectId);
    this.access.mappingWrite(actor, command.projectId, capabilities);
    const saved = this.committedReceipt(command, actor, canonical(command));
    if (saved) return saved;
    const video = findVideo(this.db, command.projectId, command.payload.id);
    if (!video || video.versionId !== command.expected || video.content.shortLink?.state !== 'pending') return;
    const result = await resolveBilibiliShortLink(video.content.originalUrl, signal, this.options.bilibiliTransport);
    signal.throwIfAborted();
    return this.execute(command, actor, undefined, result);
  }

  async resolveVideoMetadata(input: unknown, actor: Principal, signal: AbortSignal) {
    const command = VideoMetadataCommand.parse(input);
    const capabilities = this.access.validate(actor);
    this.access.human(actor);
    this.access.project(actor, command.projectId);
    this.access.mappingWrite(actor, command.projectId, capabilities);
    if (this.committedReceipt(command, actor, canonical(command))) return {};
    const video = findVideo(this.db, command.projectId, command.payload.id);
    if (!video || video.versionId !== command.expected) return {};
    // Video identities are globally claimed. A newer retry supersedes the old read,
    // even when both begin from the same committed content version.
    this.metadataRequests.get(video.id)?.abort();
    const request = new AbortController();
    this.metadataRequests.set(video.id, request);
    const lifetime = AbortSignal.any([signal, request.signal]);
    try {
      const metadata = await fetchVideoMetadata(video.content, command.payload.field, lifetime, this.options.metadataTransport);
      lifetime.throwIfAborted();
      if (metadata.unsupported) return {};
      const live = findVideo(this.db, command.projectId, video.id);
      if (!live || live.versionId !== command.expected) return {};
      if (metadata.result.aspect && !live.item.pose.manualPosition &&
          (live.item.pose.x !== video.item.pose.x || live.item.pose.y !== video.item.pose.y))
        metadata.result.movedFromPose = video.item.versionId;
      this.execute(command, actor, undefined, undefined, metadata.result);
      const current = findVideo(this.db, command.projectId, video.id)!;
      return { versionId: current.versionId, ...(!current.content.coverAssetId && metadata.preview ? { preview: metadata.preview } : {}) };
    } finally {
      if (this.metadataRequests.get(video.id) === request) this.metadataRequests.delete(video.id);
    }
  }

  execute(input: unknown, actor: Principal, candidate?: {text:string; origin:ChatCandidateOrigin}, recognition?: ShortLinkResult, metadata?: MetadataResult): Receipt {
    return this.commit(input, actor, candidate, recognition, metadata);
  }

  private commit(input: unknown, actor: Principal, candidate?: {text:string; origin:ChatCandidateOrigin},
    recognition?: ShortLinkResult, metadata?: MetadataResult, titleApproval?: ApprovedExternalTitle,
    layoutApproval?: ApprovedExternalLayout, candidateApproval?: ApprovedExternalCandidate): Receipt {
    let rollbackDirectory: (() => void) | undefined;
    const transaction = this.db.transaction(() => {
        // Re-read the session row once per execute: project, edit and layout
        // checks all use this snapshot, so a grant revoked or narrowed after
        // issue is never honoured from memory.
        const capabilities = this.access.validate(actor);
        // Check project scope before parsing content or returning an old receipt.
        if (
          input &&
          typeof input === 'object' &&
          'projectId' in input &&
          typeof input.projectId === 'string'
        )
          this.access.project(actor, input.projectId);
        const command = input && typeof input === 'object' && 'type' in input && input.type === 'body.patch'
          ? parseBodyPatch(input)
          : MappingCommand.parse(input);
        const external = capabilities.external?.state === 'active' ? capabilities.external : undefined;
        if (command.type === 'external.candidate.add') requireThat(external && candidateApproval &&
          candidateApproval.origin.agent.id === actor.actor.id && candidateApproval.origin.commandId === command.commandId &&
          candidateApproval.origin.displayVersion === command.payload.displayVersion,
        'CANDIDATE_APPROVAL_REQUIRED', '请从正式工作台选中并批准候选', 403);
        if (external) {
          this.access.project(actor, command.projectId);
          const scope = external.approved;
          requireThat(command.type === 'body.patch' && scope.actions.includes('body.patch') ||
            command.type === 'thought.title' && titleApproval && scope.actions.includes('card.title') ||
            layoutApproval && scope.actions.includes('canvas.layout') ||
            command.type === 'external.candidate.add' && candidateApproval && scope.actions.includes('candidate.add'),
            'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权未允许直接执行此命令', 403);
          if (command.type === 'body.patch' || command.type === 'thought.title') requireExternalCard(scope, command.payload.id);
          if (command.type === 'body.patch') requireContentWrite(actor, command, {
            contentDelegations: (scope.body ?? []).map(target => ({
              ...target, projectId: command.projectId, operations: ['body.patch'], objectKinds: ['card'],
            })),
          });
        }
        const scopedAgent = actor.actor.type === 'agent' &&
          (capabilities.layoutDelegations !== undefined || capabilities.contentDelegations !== undefined);
        if (command.type === 'body.patch' || scopedAgent || titleApproval || layoutApproval || candidateApproval)
          this.access.project(actor, command.projectId);
        else
          this.access.mappingWrite(actor, command.projectId, capabilities);
        const derivedVideo = command.type === 'video.metadata' || command.type === 'video.resolve' || command.type === 'video.retry';
        if (
          command.type === 'project.directory.bind' ||
          command.type === 'project.create' ||
          command.type === 'project.import' || derivedVideo || command.type === 'video.create' || command.type === 'video.resize' ||
          (command.type === 'canvas.duplicate' || command.type === 'canvas.paste') && command.payload.objects.some(object => object.kind === 'video') ||
          command.type === 'organize.add' || command.type === 'chat.candidate.add' ||
          command.type === 'frame.membership' && !layoutApproval ||
          isSearchStateCommand(command) ||
          command.type === 'history.undo' ||
          command.type === 'history.redo'
        )
          this.access.human(actor);
        if (command.type === 'video.metadata') requireThat(metadata, 'METADATA_REQUIRED', '请从本机站点获取视频信息', 403);
        if (command.type === 'video.resolve')
          requireThat(recognition, 'RECOGNITION_REQUIRED', '请从本机站点识别入口获取结果', 403);
        if (command.type === 'chat.candidate.add') {
          const {payload} = command;
          requireThat(candidate && candidate.origin.projectId === command.projectId && candidate.origin.conversationId === payload.conversationId &&
            candidate.origin.turnId === payload.turnId && candidate.origin.messageId === payload.messageId &&
            candidate.origin.answerHash === payload.answerHash && candidate.origin.paragraph === payload.paragraph,
            'CHAT_ANSWER_REQUIRED','请从项目对话中明确添加已展示的回答。',403);
        }
        // 同一份 ZIP 只解码一次：回执指纹与提交校验共用这段字节。
        const pendingImport = command.type === 'project.import'
          ? { command, archive: decodeArchive(command.payload.base64) }
          : undefined;
        const request = pendingImport
          ? canonical({
              ...pendingImport.command,
              payload: {
                name: pendingImport.command.payload.name,
                ...(pendingImport.command.payload.workspaceDirectory ? { workspaceDirectory: pendingImport.command.payload.workspaceDirectory } : {}),
                base64Sha256: createHash('sha256').update(pendingImport.archive).digest('hex'),
                base64Length: pendingImport.command.payload.base64.length,
              },
            })
          : canonical(command);
        const saved = this.committedReceipt(command,actor,request);
        if (saved) return saved;
        // A stored receipt records an already committed command. A narrowed
        // layout or content grant still permits replay by the original actor.
        if (!external) requireContentWrite(actor, command, capabilities);
        if (actor.actor.type === 'agent' && command.type === 'pose.batch') {
          requireThat(
            command.payload.poses.length <= MAX_AGENT_BATCH_POSES,
            'INVALID_COMMAND',
            `Agent 单次最多移动 ${MAX_AGENT_BATCH_POSES} 张卡片`,
            400,
          );
        }
        if (!layoutApproval) requireLayoutWrite(this.db, actor, command, capabilities);
        if (isSearchStateCommand(command)) {
          const project = this.project(command.projectId);
          let expected = command.expected;
          if (command.type === 'search.record' && command.payload.pending) {
            requireThat(command.payload.intent === 'exit', 'INVALID_SEARCH_EXIT', '只有退出搜索可收拢在途请求', 400);
            for (const pending of command.payload.pending) {
              const preceding = MappingCommand.parse({ ...pending, expected: 'expected' in pending ? pending.expected : expected });
              requireThat(isSearchStateCommand(preceding) && preceding.projectId === project.id && preceding.commandId !== command.commandId &&
                !(preceding.type === 'search.record' && preceding.payload.pending),
                'INVALID_SEARCH_EXIT', '退出搜索只能重放当前项目的搜索请求', 400);
              requireThat(preceding.expected === expected, 'VERSION_CONFLICT', '在途搜索请求不属于当前版本链', 409);
              // The outer expected is the start of this exact request chain.
              // Replayed receipts advance it; the final CAS still rejects a peer
              // write after that chain. This transaction rolls back every new
              // child write if any request or the final CAS fails.
              expected = this.execute(preceding, actor).searchState!.versionId;
            }
          }
          const searchState = { ...saveSearchState(this.db, { ...command, expected }), projectRevision: project.revision, tags: readTags(this.db, project.id) };
          const receipt: Receipt = { commandId: command.commandId, projectId: project.id, revision: project.revision, changedIds: [], searchState };
          this.db.prepare('INSERT INTO mapping_receipts VALUES(?,?,?,?,?)').run(project.id, command.commandId, actor.actor.id, request, JSON.stringify(receipt));
          return receipt;
        }
        if (command.type === 'project.directory.bind') {
          requireThat(this.options.defaultProjectParent, 'DIRECTORY_PICKER_UNAVAILABLE', '请使用 Mac 工作台更换工作文件夹。', 503);
          const binding = this.projectDirectory(command.projectId);
          requireThat(binding?.path === command.expected?.path && binding?.identity === command.expected?.identity,
            'VERSION_CONFLICT', '工作目录已变更，请重新选择。', 409);
          setProjectDirectory(this.db, command.projectId, command.payload.path);
          const receipt: Receipt = { commandId: command.commandId, projectId: command.projectId,
            revision: this.project(command.projectId).revision, changedIds: [] };
          this.db.prepare('INSERT INTO mapping_receipts VALUES(?,?,?,?,?)').run(command.projectId, command.commandId, actor.actor.id, request, JSON.stringify(receipt));
          return receipt;
        }
        if (command.type === 'asset.save') {
          const project=this.project(command.projectId);
          saveAsset(this.db,command);
          const receipt={commandId:command.commandId,projectId:command.projectId,revision:project.revision,changedIds:[]};
          this.db.prepare('INSERT INTO mapping_receipts VALUES(?,?,?,?,?)').run(command.projectId,command.commandId,actor.actor.id,request,JSON.stringify(receipt));
          return receipt;
        }
        if (command.type === 'body.edit')
          for (const id of command.payload.requiredAssetIds ?? []) readAsset(this.db, command.projectId, id);
        const titleOutcome = (approval: ApprovedExternalTitle, old: Card, current: Card): NonNullable<Receipt['externalTitle']> => ({
          action: 'card.title', status: old.versionId === current.versionId ? 'unchanged' : 'applied',
          actor: { id: actor.actor.id, type: 'agent' }, reference: approval.reference,
          title: { before: old.title, after: current.title, beforeVersion: old.versionId, afterVersion: current.versionId },
          ...(approval.layout ? { layout: { ...approval.layout.impact, afterVersion: current.item.versionId } } : {}),
        });
        let layoutState: ProjectState | undefined;
        const layoutOutcome = (status: 'applied' | 'unchanged'): NonNullable<Receipt['externalLayout']> => {
          const approval = layoutApproval!;
          const state = layoutState = readProjectState(this.db, this.project(command.projectId));
          verifyLayoutResult(state, approval.plan.diff, status);
          return { action: 'canvas.layout', status, actor: { id: actor.actor.id, type: 'agent' },
            shareId: approval.request.shareId, intent: approval.request.intent.kind, diff: approval.plan.diff,
            beforeVersions: approval.plan.beforeVersions, versions: layoutVersions(state, approval.plan.diff) };
        };
        const unchanged = (revision: number, card?: Card): Receipt => {
          if (!external && command.type !== 'card.layout' && command.type !== 'text.layout' && !derivedVideo)
            interruptGroup(this.db, command, actor.tokenHash);
          const receipt = {
            commandId: command.commandId,
            projectId: command.projectId,
            revision,
            changedIds: [],
            ...(external ? { approvedBy: layoutApproval?.approvedBy ?? titleApproval?.approvedBy ?? external.approvedBy } : {}),
            ...(titleApproval && card ? { externalTitle: titleOutcome(titleApproval, card, card) } : {}),
            ...(layoutApproval ? { externalLayout: layoutOutcome('unchanged') } : {}),
          };
          this.db
            .prepare('INSERT INTO mapping_receipts VALUES(?,?,?,?,?)')
            .run(
              command.projectId,
              command.commandId,
              actor.actor.id,
              request,
              JSON.stringify(receipt),
            );
          return receipt;
        };
        if ('placement' in command && command.placement) validateSpatial(this.db, command, command.placement.expected);
        const containerConnectorPlan = planContainerConnectorRemoval(this.db, command);
        let before: Card | Project | null = null;
        let after: Card | Project | null;
        let frameChanges: Change['frameChanges'];
        let groupChanges: Change['groupChanges'];
        let containmentChanges: Change['containmentChanges'];
        let connectorChanges: Change['connectorChanges'];
        let cardChanges: Change['cardChanges'];
        let cardLifecycleChanges: Change['cardLifecycleChanges'];
        let tagChange: Change['tagChange'];
        let tagChanges: Change['tagChanges'];
        let assetChanges: Change['assetChanges'];
        let textChange: Change['textChange'];
        let shapeChange: Change['shapeChange'];
        let shortLinkReason: Receipt['shortLinkReason'];
        let videoChange: Change['videoChange'];
        let videoChanges: Change['videoChanges'];
        let strokeChange: Change['strokeChange'];
        let strokeChanges: Change['strokeChanges'];
        let imageChange: Change['imageChange'];
        let imageChanges: Change['imageChanges'];
        let shapeChanges: Change['shapeChanges'];
        let textChanges: Change['textChanges'];
        let attachmentChanges: Change['attachmentChanges'];
        let cut: CutStateView | undefined;
        let cutOuterEnds: Change['cutOuterEnds'];
        let derivedPoseVersions: Receipt['derivedPoseVersions'];
        let travel: ReturnType<typeof travelHistory> | undefined;
        let revision: number;
        let changedIds: string[];
        if (command.type === 'frame.membership') {
          const project = this.project(command.projectId);
          const planned = layoutApproval?.plan.frameMembership ?? planExplicitFrameMembership(this.db, command);
          if (!planned.length) return unchanged(project.revision);
          containmentChanges = applyFrameParents(this.db, command.projectId, planned);
          changedIds = containmentChanges.map(change => change.after!.id);
          after = null; revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'frame.resize' || command.type === 'frame.create' || command.type === 'frame.edit' || command.type === 'frame.move' || command.type === 'frame.delete') {
          const project = this.project(command.projectId);
          if (command.type === 'frame.create') {
            const created = layoutApproval?.plan.frame
              ? applyFrameCreation(this.db, command.projectId, layoutApproval.plan.frame) : createFrame(this.db, command);
            frameChanges = [{ before: null, after: created.frame }];
            if (created.containmentChanges.length) containmentChanges = created.containmentChanges;
            changedIds = created.changedIds;
          } else if (command.type === 'frame.resize') {
            const result = resizeFrame(this.db, command);
            if (!result) return unchanged(project.revision);
            frameChanges = [result.frameChange]; containmentChanges = result.containmentChanges; changedIds = result.changedIds;
          } else if (command.type === 'frame.delete') {
            const result = deleteFrame(this.db, command);
            frameChanges = [result.frameChange];
            if (result.containmentChanges.length) containmentChanges = result.containmentChanges;
            changedIds = result.changedIds;
          } else if (command.type === 'frame.move') {
            const result = moveFrame(this.db, command);
            if (!result) return unchanged(project.revision);
            frameChanges = result.frameChanges;
            cardChanges = result.cardChanges; textChanges = result.textChanges; shapeChanges = result.shapeChanges;
            imageChanges = result.imageChanges; strokeChanges = result.strokeChanges;
            changedIds = result.changedIds;
          } else {
            const result = editFrame(this.db, command);
            if (!result) return unchanged(project.revision);
            frameChanges = [result];
            changedIds = [(result.after ?? result.before!).id];
          }
          after = null; revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'group.delete' || command.type === 'canvas.delete-selection' || command.type === 'canvas.cut') {
          const project = this.project(command.projectId);
          if (command.type === 'canvas.cut') {
            ({ frameChanges, groupChanges, containmentChanges, cardLifecycleChanges, textChanges, shapeChanges, imageChanges, strokeChanges, connectorChanges, attachmentChanges, changedIds } = cutCanvas(this.db, command));
            // 剪切记录与对象移除、版本、历史、changefeed 同事务提交。
            cut = recordCut(this.db, command.projectId, command.payload.cutId, project.revision + 1);
          } else
            ({ frameChanges, groupChanges, containmentChanges, cardLifecycleChanges, textChanges, shapeChanges, imageChanges, videoChanges, strokeChanges, connectorChanges, attachmentChanges, changedIds } = command.type === 'canvas.delete-selection' ? deleteSelection(this.db, command) : deleteGroup(this.db, command));
          after = null; revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'group.create' || command.type === 'group.add-members' || command.type === 'group.remove-member' || command.type === 'group.ungroup') {
          const project = this.project(command.projectId);
          if (layoutApproval?.plan.group) ({ groupChanges, containmentChanges, changedIds } =
            applyGroupMembership(this.db, command.projectId, layoutApproval.plan.group));
          else if (command.type === 'group.add-members') ({groupChanges,containmentChanges,changedIds} = addGroupMembers(this.db,command));
          else ({ groupChanges, containmentChanges, changedIds } = command.type === 'group.create' ? createGroup(this.db, command) : command.type === 'group.remove-member' ? removeMember(this.db, command) : ungroup(this.db, command));
          after = null; revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'connector.reverse') {
          const project = this.project(command.projectId);
          connectorChanges = reverseConnectors(this.db, command);
          if (!connectorChanges.length) return unchanged(project.revision);
          after = null; changedIds = connectorChanges.map(change => change.after!.id); revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'connector.create' || command.type === 'connector.reconnect' || command.type === 'connector.path' || command.type === 'connector.move' || command.type === 'connector.style' || command.type === 'connector.label' || command.type === 'connector.delete') {
          const project = this.project(command.projectId);
          const result = command.type === 'connector.create' ? { before: null, after: createConnector(this.db, command) } : command.type === 'connector.reconnect' ? reconnectConnector(this.db, command) : command.type === 'connector.path' ? changeConnectorPath(this.db, command) : command.type === 'connector.move' ? moveConnector(this.db, command) : command.type === 'connector.style' ? styleConnector(this.db, command) : command.type === 'connector.label' ? labelConnector(this.db, command) : deleteConnector(this.db, command);
          if (!result) return unchanged(project.revision);
          connectorChanges = [result];
          after = null; changedIds = [(result.after ?? result.before!).id]; revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'image.create' || command.type === 'image.crop' || command.type === 'image.transform' || command.type === 'image.rotate' || command.type === 'image.delete') {
          const project = this.project(command.projectId);
          let incident: NonNullable<Change['connectorChanges']> = [];
          if (command.type === 'image.delete') {
            const host = readImages(this.db, project.id).find(value => value.id === command.payload.id);
            requireThat(host, 'NOT_FOUND', '图片不存在于当前项目', 404);
            incident = prepareIncidentConnectorDeletion(this.db, project.id, host.item.id, command.expected.connectors ?? {});
          }
          imageChange = command.type === 'image.create' ? { before: null, after: createImage(this.db, command) } : command.type === 'image.crop' ? cropImage(this.db, command) ?? undefined : command.type === 'image.delete' ? deleteImage(this.db, command) : command.type === 'image.rotate' ? rotateImage(this.db, command) : transformImage(this.db, command) ?? undefined;
          if (!imageChange) return unchanged(project.revision);
          applyIncidentConnectorDeletion(this.db, project.id, incident);
          if (incident.length) connectorChanges = incident;
          const image = imageChange.after ?? imageChange.before!;
          after = null; changedIds = [...new Set([...(imageChange.before?.versionId !== imageChange.after?.versionId ? [image.id] : []), ...(imageChange.before?.item.versionId !== imageChange.after?.item.versionId ? [image.item.id] : []), ...incident.map(change => change.before!.id)])]; revision = project.revision + 1;
          if ((command.type === 'image.transform' || command.type === 'image.crop') && imageChange.before && imageChange.after) {
            const motion = centerMotion(image.item.id,imageChange.before.item.pose,imageChange.after.item.pose);
            const followed = followCardMotions(this.db,project.id,command.commandId,[motion],new Map(),command.followers,command.expectedFollowers);
            if (followed.changedIds.length) {
              ({textChanges,shapeChanges,imageChanges,strokeChanges} = followed);
              changedIds.push(...followed.changedIds);
            }
          }
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'stroke.create' || command.type === 'stroke.delete') {
          const project = this.project(command.projectId);
          strokeChange = command.type === 'stroke.create' ? { before: null, after: createStroke(this.db, command) } : deleteStroke(this.db, command);
          const stroke = strokeChange.after ?? strokeChange.before!;
          after = null;
          changedIds = [stroke.id, stroke.item.id];
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'group.scale' || command.type === 'group.rotate90') {
          const project = this.project(command.projectId);
          if (command.type === 'group.scale') ({ cardChanges, textChanges, shapeChanges, imageChanges, strokeChanges, changedIds } = scaleGroup(this.db, command));
          else ({ textChanges, shapeChanges, strokeChanges, imageChanges, changedIds } = rotateGroup(this.db, command));
          if (!changedIds.length) return unchanged(project.revision);
          after = null; revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'canvas.move' || command.type === 'group.move' || command.type === 'canvas.move-selection') {
          const project = this.project(command.projectId);
          if (command.type === 'canvas.move') {
            const motions: { itemId: string; dx: number; dy: number }[] = [];
            const moving = new Map<string, { dx: number; dy: number }>();
            for (const target of command.payload.targets) {
              if (target.kind === 'video') continue;
              const table = canvasMoveTables[target.kind];
              const row = this.db.prepare(`SELECT value FROM ${table} WHERE id=? AND project_id=?`).get(target.id, command.projectId) as { value: string } | undefined;
              if (!row) continue;
              const value = JSON.parse(row.value) as { item: { pose: { x: number; y: number } } };
              const dx = target.x - value.item.pose.x, dy = target.y - value.item.pose.y;
              motions.push({ itemId: target.itemId, dx, dy });
              if (target.kind !== 'card') moving.set(target.itemId, { dx, dy });
            }
            const followed = followCardMotions(this.db, command.projectId, command.commandId, motions, moving, command.followers, command.expectedFollowers);
            ({ cardChanges, textChanges, shapeChanges, imageChanges, videoChanges, strokeChanges, changedIds } = moveCanvas(this.db, command));
            if (followed.textChanges.length) textChanges = [...(textChanges ?? []), ...followed.textChanges];
            if (followed.shapeChanges.length) shapeChanges = [...(shapeChanges ?? []), ...followed.shapeChanges];
            if (followed.imageChanges.length) imageChanges = [...(imageChanges ?? []), ...followed.imageChanges];
            if (followed.strokeChanges.length) strokeChanges = [...(strokeChanges ?? []), ...followed.strokeChanges];
            changedIds = [...new Set([...changedIds, ...followed.changedIds])];
          } else
            ({ cardChanges, textChanges, shapeChanges, imageChanges, videoChanges, strokeChanges, changedIds } = command.type === 'canvas.move-selection' ? moveSelection(this.db, command) : moveGroup(this.db, command));
          if (!changedIds.length) return unchanged(project.revision);
          after = null; revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'canvas.layer') {
          const project = this.project(command.projectId);
          ({ cardChanges, textChanges, shapeChanges, imageChanges, videoChanges, changedIds } = layerCanvas(this.db, command));
          if (!changedIds.length) return unchanged(project.revision);
          after = null; revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'canvas.duplicate' || command.type === 'canvas.paste' || command.type === 'canvas.paste-cut') {
          const project = this.project(command.projectId);
          if (command.type === 'canvas.paste-cut') {
            const restored = pasteCut(this.db, command);
            ({ cardLifecycleChanges, textChanges, shapeChanges, imageChanges, strokeChanges, connectorChanges, groupChanges, frameChanges, containmentChanges, attachmentChanges, changedIds } = restored);
            cut = restored.cut;
          } else
            ({ cardLifecycleChanges, textChanges, shapeChanges, imageChanges, videoChanges, strokeChanges, connectorChanges, groupChanges, frameChanges, containmentChanges, changedIds, tagChanges, assetChanges } = command.type === 'canvas.duplicate' ? duplicateCanvas(this.db, command) : pasteCanvas(this.db, command));
          after = null; revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'video.create') {
          const project = this.project(command.projectId);
          const video = createVideo(this.db, command, project.revision);
          videoChange = { before: null, after: video };
          after = null;
          changedIds = [video.id, video.item.id];
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'video.resolve' || command.type === 'video.retry') {
          const project = this.project(command.projectId);
          const result = recognizeVideo(this.db, command, recognition);
          if (!result) return unchanged(project.revision);
          videoChange = { before: result.before, after: result.after };
          after = result.card ?? null;
          if (result.reason) shortLinkReason = result.reason;
          changedIds = after ? [result.before.id, after.id, after.body.id, after.item.id] : [result.before.id];
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'video.metadata') {
          const project = this.project(command.projectId);
          const result = completeVideoMetadata(this.db, command, metadata!);
          if (!result) return unchanged(project.revision);
          videoChange = result;
          changedIds = [result.after.id];
          if (result.before.item.versionId !== result.after.item.versionId) changedIds.push(result.after.item.id);
          if (result.after.content.coverAssetId && !result.before.content.coverAssetId) changedIds.push(result.after.content.coverAssetId);
          after = null;
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'video.resize') {
          const project = this.project(command.projectId);
          const result = resizeVideo(this.db, command);
          if (!result) return unchanged(project.revision);
          videoChanges = [result];
          after = null;
          changedIds = [result.after.item.id];
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'shape.create' || command.type === 'shape.edit' || command.type === 'shape.move' || command.type === 'shape.delete' || command.type === 'shape.transform') {
          const project = this.project(command.projectId);
          let incident: NonNullable<Change['connectorChanges']> = [];
          if (command.type === 'shape.delete') {
            const host = readShapes(this.db, project.id).find(value => value.id === command.payload.id);
            requireThat(host, 'NOT_FOUND', '形状不存在于当前项目', 404);
            incident = prepareIncidentConnectorDeletion(this.db, project.id, host.item.id, command.expected.connectors ?? {});
          }
          const result = command.type === 'shape.create'
            ? { before: null, after: createShape(this.db, command) }
            : command.type === 'shape.edit' ? editShape(this.db, command)
            : command.type === 'shape.move' ? moveShape(this.db, command)
            : command.type === 'shape.transform' ? transformShape(this.db, command) : deleteShape(this.db, command);
          if (!result) return unchanged(project.revision);
          shapeChange = result;
          applyIncidentConnectorDeletion(this.db, project.id, incident);
          if (incident.length) connectorChanges = incident;
          const shape = result.after ?? result.before!;
          after = null;
          changedIds = [
            ...(result.before?.versionId !== result.after?.versionId ? [shape.id] : []),
            ...(result.before?.item.versionId !== result.after?.item.versionId ? [shape.item.id] : []),
            ...incident.map(change => change.before!.id),
          ];
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'text.create' || command.type === 'text.edit' || command.type === 'text.transform' || command.type === 'text.move' || command.type === 'text.delete' || command.type === 'text.copy' || command.type === 'text.layout') {
          const project = this.project(command.projectId);
          let incident: NonNullable<Change['connectorChanges']> = [];
          if (command.type === 'text.delete') {
            const host = readTexts(this.db, project.id).find(value => value.id === command.payload.id);
            requireThat(host, 'NOT_FOUND', '文字不存在于当前项目', 404);
            incident = prepareIncidentConnectorDeletion(this.db, project.id, host.item.id, command.expected.connectors ?? {});
          }
          const result = writeText(this.db, command);
          if (!result) return unchanged(project.revision);
          textChange = result;
          applyIncidentConnectorDeletion(this.db, project.id, incident);
          if (incident.length) connectorChanges = incident;
          after = null;
          changedIds = [...new Set([...(result.before?.versionId !== result.after?.versionId ? [(result.after ?? result.before)!.id] : []), ...(result.before?.item.versionId !== result.after?.item.versionId ? [(result.after ?? result.before)!.item.id] : []), ...incident.map(change => change.before!.id)])];
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'history.undo' || command.type === 'history.redo') {
          const project = this.project(command.projectId);
          requireThat(
            command.expected === project.revision,
            'VERSION_CONFLICT',
            '项目历史已更新，请重新读取',
            409,
          );
          travel = travelHistory(this.db, project, command.type, command.payload.actionId);
          ({ before, after, changedIds } = travel);
          frameChanges = travel.frameChanges;
          groupChanges = travel.groupChanges;
          containmentChanges = travel.containmentChanges;
          attachmentChanges = travel.attachmentChanges;
          connectorChanges = travel.connectorChanges;
          cardChanges = travel.cardChanges;
          cardLifecycleChanges = travel.cardLifecycleChanges;
          tagChange = travel.tagChange;
          textChange = travel.textChange;
          textChanges = travel.textChanges;
          shapeChange = travel.shapeChange;
          videoChange = travel.videoChange;
          videoChanges = travel.videoChanges;
          strokeChange = travel.strokeChange;
          strokeChanges = travel.strokeChanges;
          imageChange = travel.imageChange;
          imageChanges = travel.imageChanges;
          shapeChanges = travel.shapeChanges;
          revision = project.revision + 1;
          this.db
            .prepare('UPDATE mapping_projects SET revision=? WHERE id=?')
            .run(revision, project.id);
        } else if (command.type === 'tag.delete') {
          const project = this.project(command.projectId);
          ({ tagChange, cardChanges, changedIds } = deleteTag(this.db, command));
          after = null;
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'tag.create') {
          const project = this.project(command.projectId);
          const result = createTagSelection(this.db, command);
          if (!result.changedIds.length) return unchanged(project.revision);
          tagChange = result.tagChange ?? undefined;
          if (tagChange) {
            after = null;
            if (result.cardChange) cardChanges = [{ before: result.cardChange.before, after: result.cardChange.after }];
          } else {
            before = result.cardChange!.before;
            after = result.cardChange!.after;
          }
          changedIds = result.changedIds;
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'tag.update') {
          const project = this.project(command.projectId);
          const created = updateTag(this.db, command);
          if (!created) return unchanged(project.revision);
          tagChange = created;
          after = null;
          changedIds = [created.after.id];
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'card.tags') {
          const project = this.project(command.projectId);
          const result = writeCardTags(this.db, command);
          if (!result) return unchanged(project.revision);
          ({ before, after, changedIds } = result);
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'card.attachment.add' || command.type === 'card.attachment.remove') {
          const project = this.project(command.projectId);
          const result = command.type === 'card.attachment.add' ? addCardAttachment(this.db, command) : removeCardAttachment(this.db, command);
          if (!result) return unchanged(project.revision);
          ({ before, after, changedIds } = result);
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'media.finish' || command.type === 'media.fail' || command.type === 'media.retry') {
          const project=this.project(command.projectId);
          const row=this.db.prepare('SELECT value FROM mapping_cards WHERE project_id=? AND id=?').get(command.projectId,command.payload.id) as {value:string}|undefined;
          requireThat(row,'MEDIA_TASK_STALE','原卡片已删除，晚到结果未写入',409);
          before=JSON.parse(row.value) as Card;
          const card=structuredClone(before);
          const replacement=completeMediaTask(this.db,project.id,card,command);
          card.body.blocks=card.body.blocks.map(b=>b.id===command.payload.blockId?replacement:b);
          card.body.versionId=randomUUID();after=card;changedIds=[card.body.id];revision=project.revision+1;
          this.db.prepare('UPDATE mapping_cards SET value=? WHERE id=? AND project_id=?').run(JSON.stringify(card),card.id,project.id);
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision,project.id);
          completeMediaHistory(this.db,project.id,card.id,command.expected,replacement,revision);
        } else if (command.type === 'attachment.attach' || command.type === 'attachment.detach') {
          const project = this.project(command.projectId);
          const result = command.type === 'attachment.attach' ? attachAnnotation(this.db, command) : detachAnnotation(this.db, command);
          attachmentChanges = result.attachmentChanges;
          changedIds = result.changedIds;
          after = null;
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'thought.delete') {
          const project = this.project(command.projectId);
          const row = this.db.prepare('SELECT value FROM mapping_cards WHERE id=? AND project_id=?').get(command.payload.id, project.id) as { value: string } | undefined;
          requireThat(row, 'NOT_FOUND', '卡片不存在于当前项目', 404);
          const card = JSON.parse(row.value) as Card;
          const incident = prepareIncidentConnectorDeletion(this.db, project.id, card.item.id, command.expected.connectors ?? {});
          ({ before, after, changedIds } = deleteCard(this.db, command));
          applyIncidentConnectorDeletion(this.db, project.id, incident);
          if (incident.length) connectorChanges = incident;
          changedIds = [...new Set([...changedIds, ...incident.map(change => change.before!.id)])];
          revision = project.revision + 1;
          this.db.prepare('UPDATE mapping_projects SET revision=? WHERE id=?').run(revision, project.id);
        } else if (command.type === 'pose.batch') {
          const project = this.project(command.projectId);
          const motions: { itemId: string; dx: number; dy: number }[] = [];
          for (const pose of command.payload.poses) {
            const row = this.db.prepare('SELECT value FROM mapping_cards WHERE id=? AND project_id=?').get(pose.id, command.projectId) as { value: string } | undefined;
            if (!row) continue;
            const card = JSON.parse(row.value) as Card;
            const current = card.item.pose;
            if (pose.x === current.x && pose.y === current.y && pose.width === current.width && pose.height === current.height) continue;
            const height = Math.max(pose.height, card.item.heightPolicy?.necessaryHeight ?? 0);
            const dx = pose.x + pose.width / 2 - (current.x + current.width / 2);
            const dy = pose.y + height / 2 - (current.y + current.height / 2);
            if (dx !== 0 || dy !== 0) motions.push({ itemId: card.item.id, dx, dy });
          }
          const followed = followCardMotions(this.db, command.projectId, command.commandId, motions, new Map(), command.followers, command.expectedFollowers);
          ({ cardChanges, changedIds } = writeGeometry(this.db, command));
          if (followed.textChanges.length) textChanges = followed.textChanges;
          if (followed.shapeChanges.length) shapeChanges = followed.shapeChanges;
          if (followed.imageChanges.length) imageChanges = followed.imageChanges;
          if (followed.strokeChanges.length) strokeChanges = followed.strokeChanges;
          changedIds = [...new Set([...changedIds, ...followed.changedIds])];
          if (!changedIds.length) return unchanged(project.revision);
          before = cardChanges[0]!.before;
          after = cardChanges[0]!.after;
          revision = project.revision + 1;
          this.db
            .prepare('UPDATE mapping_projects SET revision=? WHERE id=?')
            .run(revision, project.id);
        } else if (command.type === 'project.create') {
          requireThat(
            !this.db.prepare('SELECT 1 FROM mapping_projects WHERE id=?').get(command.projectId),
            'ID_CONFLICT',
            '身份已使用，请重新创建',
            409,
          );
          this.db
            .prepare('INSERT INTO mapping_projects VALUES(?,?,?,1)')
            .run(command.projectId, command.payload.name, randomUUID());
          bindProjectDirectory(this.db, this.options.defaultProjectParent, command.projectId, command.payload);
          revision = 1;
          changedIds = [command.projectId];
          after = this.project(command.projectId);
        } else if (command.type === 'project.import') {
          // 与本分支同一条件生成；这里只做类型收窄，走到缺失说明不变量已破坏，直接失败而非重新解码。
          if (!pendingImport) throw new Error('project.import 缺少已解码的包');
          try {
            ({ revision } = importPackage(this.db, {
              projectId: command.projectId, name: command.payload.name, archive: pendingImport.archive,
            }));
          } catch (error) {
            if (!(error instanceof DomainError) || error.code !== 'ID_CONFLICT') throw error;
            // A lost acknowledgement followed by an edited import uses a new command ID
            // but retains its destination project ID. Verify the actor and original ZIP.
            const prior = this.db.prepare(`SELECT p.id AS projectId, p.name, d.path AS workspaceDirectory
              FROM mapping_receipts r JOIN mapping_projects p ON p.id=r.project_id
              LEFT JOIN mapping_project_directories d ON d.project_id=p.id
              WHERE r.project_id=? AND r.actor_id=? AND json_extract(r.request,'$.type')='project.import'
              AND json_extract(r.request,'$.payload.base64Sha256')=json_extract(?,'$.payload.base64Sha256') LIMIT 1`)
              .get(command.projectId, actor.actor.id, request);
            if (prior) throw new DomainError('ID_CONFLICT', '前一次导入已生效。', 409, { priorImport: prior });
            throw error;
          }
          bindProjectDirectory(this.db, this.options.defaultProjectParent, command.projectId, command.payload,
            rollback => { rollbackDirectory = rollback; });
          changedIds = [command.projectId];
          after = this.project(command.projectId);
        } else if (command.type === 'thought.create' || command.type === 'organize.add' || command.type === 'chat.candidate.add' || command.type === 'external.candidate.add') {
          const project = this.project(command.projectId);
          const p = command.type === 'thought.create'
            ? { ...command.payload, aiOrigin: undefined, verificationOrigin: undefined }
            : command.type === 'chat.candidate.add' ? {id:randomUUID(),title:`回答 · 第 ${command.payload.paragraph} 段`,
                text:candidate!.text,aiOrigin:{mode:'real' as const,chat:candidate!.origin},attachment:undefined,verificationOrigin:undefined}
            : command.type === 'external.candidate.add' ? { id: command.payload.id, title: candidateApproval!.display.title,
                text: candidateApproval!.display.text, aiOrigin: { mode: 'real' as const, external: candidateApproval!.origin },
                attachment: undefined, verificationOrigin: undefined }
            : { ...this.organize.takeCandidate(
              project.id, command.payload.taskId, command.payload.attempt, command.payload.copyWhileCut, command.payload.outputAttempt,
            ), attachment: undefined };
          requireThat(
            !this.db.prepare('SELECT 1 FROM mapping_card_ids WHERE id=?').get(p.id),
            'ID_CONFLICT',
            '身份已使用，请重新创建',
            409,
          );
          const { attachment } = p;
          if (attachment)
            requireThat(
              this.db.prepare('SELECT 1 FROM mapping_assets WHERE project_id=? AND id=?').get(project.id, attachment.assetId),
              'NOT_FOUND',
              '资产不存在于当前项目',
              404,
            );
          const card: Card = {
            id: p.id,
            title: p.title,
            ...(p.aiOrigin ? { aiOrigin: p.aiOrigin } : {}),
            ...(p.verificationOrigin ? { verificationOrigin: p.verificationOrigin } : {}),
            versionId: randomUUID(),
            body: {
              id: randomUUID(),
              versionId: randomUUID(),
              blocks: [{ id: randomUUID(), type: 'text', text: p.text }],
            },
            item: {
              createdOrder: nextCreatedOrder(this.db, project.id, project.revision),
              id: randomUUID(),
              versionId: randomUUID(),
              pose: { x: command.payload.x, y: command.payload.y, ...INITIAL_CARD_SIZE },
              heightPolicy: {
                manualHeight: null,
                necessaryHeight: 0,
                previewFloor: p.text.trim() ? DEFAULT_PREVIEW_HEIGHT : 0,
              },
            },
            ...(attachment
              ? {
                  attachments: {
                    id: `attachments:${p.id}`,
                    versionId: randomUUID(),
                    items: [{ id: randomUUID(), assetId: attachment.assetId, name: attachment.name }],
                  },
                }
              : {}),
          };
          this.db.prepare('INSERT INTO mapping_card_ids VALUES(?,?)').run(card.id, project.id);
          this.db
            .prepare('INSERT INTO mapping_cards VALUES(?,?,?)')
            .run(card.id, project.id, JSON.stringify(card));
          if (candidateApproval) retainExternalCandidateTitles(this.db, project.id, candidateApproval.display.sources);
          revision = project.revision + 1;
          this.db
            .prepare('UPDATE mapping_projects SET revision=? WHERE id=?')
            .run(revision, project.id);
          changedIds = [card.id, card.body.id, card.item.id, ...(card.attachments ? [card.attachments.id] : [])];
          after = card;
        } else {
          const project = this.project(command.projectId);
          if (command.type === 'project.rename') {
            before = project;
            requireThat(
              command.expected === project.versionId,
              'VERSION_CONFLICT',
              '项目已更新，请重新读取',
              409,
            );
            if (command.payload.name === project.name) return unchanged(project.revision);
            this.db
              .prepare('UPDATE mapping_projects SET name=?, version_id=? WHERE id=?')
              .run(command.payload.name, randomUUID(), project.id);
            changedIds = [project.id];
            after = { ...this.project(project.id), revision: project.revision + 1 };
          } else {
            const row = (command.type === 'body.patch'
              ? this.db.prepare('SELECT value, project_id FROM mapping_cards WHERE id=?').get(command.payload.id)
              : this.db.prepare('SELECT value FROM mapping_cards WHERE id=? AND project_id=?').get(command.payload.id, project.id)) as
              { value: string; project_id?: string } | undefined;
            requireThat(row, 'NOT_FOUND', '卡片不存在于当前项目', 404);
            if (command.type === 'body.patch')
              requireThat(row.project_id === project.id, 'CONTENT_OBJECT_FORBIDDEN', '该卡片不属于当前项目', 403);
            const card = JSON.parse(row.value) as Card;
            const previous = JSON.parse(row.value) as Card;
            before = previous;
            if (command.type === 'body.patch') {
              const blocks = patchedBlocks(card, command);
              if (blocks === card.body.blocks) return unchanged(project.revision);
              card.body = { ...card.body, versionId: randomUUID(), blocks };
              changedIds = [card.body.id];
            } else if (command.type === 'card.layout') {
              requireThat(
                command.expected.thought === card.versionId &&
                  command.expected.body === card.body.versionId &&
                  command.expected.pose === card.item.versionId &&
                  command.expected.appearance === (card.appearance?.versionId ?? null) &&
                  (command.expected.cardTags ?? null) === (card.cardTags?.versionId ?? null),
                'VERSION_CONFLICT',
                '卡面测量依据已更新，请重新读取',
                409,
              );
              const layout = measuredCardLayout(card, command.payload.necessaryHeight);
              if (!layout) return unchanged(project.revision);
              const { height, heightPolicy } = layout;
              const layoutDy = (height - card.item.pose.height) / 2;
              const followed = followCardMotions(this.db, project.id, command.commandId, layoutDy === 0 ? [] : [{ itemId: card.item.id, dx: 0, dy: layoutDy }], new Map(), command.followers, command.expectedFollowers);
              if (followed.textChanges.length) textChanges = followed.textChanges;
              if (followed.shapeChanges.length) shapeChanges = followed.shapeChanges;
              if (followed.imageChanges.length) imageChanges = followed.imageChanges;
              if (followed.strokeChanges.length) strokeChanges = followed.strokeChanges;
              card.item = {
                ...card.item,
                versionId: randomUUID(),
                heightPolicy,
                pose: { ...card.item.pose, height },
              };
              changedIds = [card.item.id, ...(textChanges ?? []).map(change => change.after!.item.id), ...(shapeChanges ?? []).map(change => change.after!.item.id), ...(imageChanges ?? []).map(change => change.after!.item.id), ...(strokeChanges ?? []).map(change => change.after!.item.id)];
            } else if (command.type === 'card.appearance') {
              requireThat(
                command.expected === (card.appearance?.versionId ?? null),
                'VERSION_CONFLICT',
                '外观已更新，请重新读取',
                409,
              );
              const current = card.appearance ?? DEFAULT_APPEARANCE;
              if (
                current.titleColor === command.payload.titleColor &&
                current.showPreview === command.payload.showPreview
              )
                return unchanged(project.revision);
              card.appearance = {
                id: card.appearance?.id ?? `appearance:${card.id}`,
                versionId: randomUUID(),
                titleColor: command.payload.titleColor,
                showPreview: command.payload.showPreview,
              };
              changedIds = [card.appearance.id];
            } else if (command.type === 'thought.title') {
              requireThat(
                command.expected === card.versionId,
                'VERSION_CONFLICT',
                '标题已更新，请重新读取',
                409,
              );
              if (command.payload.title === card.title) return unchanged(project.revision, card);
              card.title = command.payload.title;
              card.versionId = randomUUID();
              changedIds = [card.id];
              if (titleApproval?.layout) {
                const { height, heightPolicy } = titleApproval.layout.update;
                card.item = { ...card.item, versionId: randomUUID(), heightPolicy, pose: { ...card.item.pose, height } };
                changedIds.push(card.item.id);
              }
            } else {
              // Validate the entire read/write set before constructing any version.
              if (command.type !== 'pose.move')
                requireThat(
                  (command.type === 'card.edit' ? command.expected.body : command.expected) ===
                    card.body.versionId,
                  'VERSION_CONFLICT',
                  '正文已更新，请重新读取',
                  409,
                );
              if (command.type !== 'body.edit')
                requireThat(
                  (command.type === 'card.edit' ? command.expected.pose : command.expected) ===
                    card.item.versionId,
                  'VERSION_CONFLICT',
                  '布局已更新，请重新读取',
                  409,
                );
              changedIds = [];
              if (command.type !== 'pose.move') {
                const blocks = editedBlocks(
                  card.body,
                  command.payload,
                  command.type === 'body.edit' && command.payload.copyOriginals
                    ? originalCopySources(this.db, command.projectId, card.body, command.payload.blocks)
                    : [],
                );
                requireBlockOwnership(this.db, card.body, blocks);
                validateImageAssets(this.db, command.projectId, blocks);
                if (!bodyContentUnchanged(card.body.blocks, blocks)) {
                  card.body.blocks = blocks;
                  card.body.versionId = randomUUID();
                  changedIds.push(card.body.id);
                }
              }
              if (
                command.type !== 'body.edit' &&
                (command.payload.x !== card.item.pose.x || command.payload.y !== card.item.pose.y)
              ) {
                if (command.type === 'pose.move') rejectAttachedPoseMove(this.db, project.id, card.item.id);
                card.item.pose.x = command.payload.x;
                card.item.pose.y = command.payload.y;
                card.item.versionId = randomUUID();
                changedIds.push(card.item.id);
              }
              if (!changedIds.length) return unchanged(project.revision);
            }
            const bodyEdited = card.body.versionId !== previous.body.versionId;
            const previewEnabled = command.type === 'card.appearance' &&
              previous.appearance?.showPreview === false && card.appearance?.showPreview === true;
            if (card.item.heightPolicy?.manualHeight === null && (bodyEdited || previewEnabled)) {
              const policy = card.item.heightPolicy;
              const oldFloor = policy.previewFloor ?? 0;
              const visibleBody = hasPreviewText(card.body);
              const showPreview = card.appearance?.showPreview ?? DEFAULT_APPEARANCE.showPreview;
              const previewFloor = !visibleBody ? 0 : oldFloor === 0 && showPreview && (previewEnabled || !hasPreviewText(previous.body))
                ? DEFAULT_PREVIEW_HEIGHT : oldFloor;
              if (previewFloor !== oldFloor) {
                // A zero necessary height means the title has yet to be
                // measured. Keep the current box until that measurement.
                const height = Math.max(previewFloor, policy.necessaryHeight || previous.item.pose.height);
                const dx = card.item.pose.x - previous.item.pose.x;
                const dy = card.item.pose.y - previous.item.pose.y + (height - previous.item.pose.height) / 2;
                card.item.heightPolicy = { ...policy, previewFloor };
                card.item.pose.height = height;
                if (card.item.versionId === previous.item.versionId) {
                  card.item.versionId = randomUUID();
                  changedIds.push(card.item.id);
                }
                derivedPoseVersions = {
                  [card.item.id]: { before: previous.item.versionId, after: card.item.versionId },
                };
                if (dx !== 0 || dy !== 0) {
                  const followed = followCardPreviewResize(this.db, project.id, command.commandId, { itemId: card.item.id, dx, dy });
                  if (followed.textChanges.length) textChanges = followed.textChanges;
                  if (followed.shapeChanges.length) shapeChanges = followed.shapeChanges;
                  if (followed.imageChanges.length) imageChanges = followed.imageChanges;
                  if (followed.strokeChanges.length) strokeChanges = followed.strokeChanges;
                  changedIds.push(...followed.changedIds);
                  for (const { before, after } of [...followed.textChanges, ...followed.shapeChanges, ...followed.imageChanges, ...followed.strokeChanges]) {
                    derivedPoseVersions[after.item.id] = { before: before.item.versionId, after: after.item.versionId };
                  }
                }
              }
            }
            after = card;
            this.db
              .prepare('UPDATE mapping_cards SET value=? WHERE id=? AND project_id=?')
              .run(JSON.stringify(card), card.id, project.id);
          }
          revision = project.revision + 1;
          this.db
            .prepare('UPDATE mapping_projects SET revision=? WHERE id=?')
            .run(revision, project.id);
        }
        // A shared canvas operation can change a video even when its selection only names other objects.
        // Reject the actual write set before publishing any receipts or history; the transaction rolls it all back.
        if (videoChanges?.length) this.access.human(actor);
        const createdItems = [
          ...(after && 'body' in after && !before ? [after] : []),
          ...[textChange, shapeChange, imageChange, strokeChange].flatMap(v => v?.after && !v.before ? [v.after] : []),
          ...[...(cardLifecycleChanges ?? []), ...(textChanges ?? []), ...(shapeChanges ?? []), ...(imageChanges ?? []), ...(strokeChanges ?? [])].flatMap(v => v.after && !v.before ? [v.after] : []),
        ];
        if (createdItems.length && ['thought.create', 'organize.add', 'chat.candidate.add', 'external.candidate.add', 'text.create', 'text.copy', 'shape.create', 'image.create', 'stroke.create'].includes(command.type)) {
          const added = updateFrameParents(this.db, command.projectId, createdItems.map(v => ({ id: v.item.id,
            point: { x: v.item.pose.x + v.item.pose.width / 2, y: v.item.pose.y + v.item.pose.height / 2 } })));
          if (candidateApproval) {
            const parent = added[0]?.after?.parent;
            const actual = parent ? formatCanvasReference(command.projectId, { kind: 'frame', id: parent.id }) : null;
            requireThat(actual === (candidateApproval.display.target.frame?.reference ?? null),
              'VERSION_CONFLICT', '候选实际落点已变化，请重新预览', 409);
          }
          if (added.length) containmentChanges = [...(containmentChanges ?? []), ...added];
        }
        if (['canvas.move', 'canvas.move-selection', 'group.move', 'frame.move', 'pose.move', 'pose.batch', 'text.move', 'shape.move', 'image.transform'].includes(command.type) || command.type === 'text.transform' && command.placement) {
          const pointer = 'placement' in command ? command.placement?.point : undefined;
          const moved = [
            ...(after && 'body' in after && before && 'body' in before ? [{ before, after }] : []),
            ...[textChange, shapeChange, imageChange].filter(v => v?.before && v.after),
            ...(cardChanges ?? []), ...(textChanges ?? []), ...(shapeChanges ?? []), ...(imageChanges ?? []), ...(strokeChanges ?? []),
          ].flatMap(v => v?.before && v.after && (v.before.item.pose.x !== v.after.item.pose.x || v.before.item.pose.y !== v.after.item.pose.y) ? [v.after] : []);
          const targets = moved.map(v => ({ id: v.item.id, kind: 'item' as 'item' | 'group' | 'frame', point: pointer ?? { x: v.item.pose.x + v.item.pose.width / 2, y: v.item.pose.y + v.item.pose.height / 2 } }));
          if (command.type === 'group.move' || command.type === 'canvas.move-selection') {
            const ids = command.type === 'group.move' ? [command.payload.id] : command.payload.groupIds;
            for (const group of readGroups(this.db, command.projectId).filter(g => ids.includes(g.id))) {
              const members = new Set(group.memberItemIds);
              for (let i = targets.length - 1; i >= 0; i--) if (members.has(targets[i]!.id)) targets.splice(i, 1);
              targets.push({ id: group.itemId, kind: 'group', point: pointer ?? { x: group.bounds.x + group.bounds.width / 2, y: group.bounds.y + group.bounds.height / 2 } });
            }
          }
          if (command.type === 'frame.move') {
            targets.splice(0); const frame = frameChanges!.find(v => v.after?.id === command.payload.id)!.after!;
            targets.push({ id: frame.id, kind: 'frame', point: pointer ?? { x: frame.pose.x + frame.pose.width / 2, y: frame.pose.y + frame.pose.height / 2 } });
          }
          const movedMemberships = updateFrameParents(this.db, command.projectId, targets);
          if (movedMemberships.length) containmentChanges = [...(containmentChanges ?? []), ...movedMemberships];
        }
        if (command.type === 'thought.delete' || command.type === 'text.delete' || command.type === 'shape.delete' || command.type === 'image.delete' || command.type === 'stroke.delete') {
          const itemId = before && 'body' in before ? before.item.id : (textChange?.before ?? shapeChange?.before ?? imageChange?.before ?? strokeChange?.before)!.item.id;
          const released = removeDeletedMember(this.db, command.projectId, itemId, command.expected.membership);
          groupChanges = released.groupChanges; containmentChanges = released.containmentChanges;
          const unbound = releaseAttachments(this.db, command.projectId, new Set([itemId]));
          if (unbound.length) attachmentChanges = [...(attachmentChanges ?? []), ...unbound];
          changedIds = [...new Set([...changedIds, ...(released.changedIds ?? [])])];
        }
        if (containerConnectorPlan.length) {
          connectorChanges = applyContainerConnectorRemoval(this.db, command.projectId, containerConnectorPlan, connectorChanges);
          changedIds = [...new Set([...changedIds, ...connectorChanges.map(change => (change.after ?? change.before!).id)])];
        }
        // A scoped body patch can resize its card preview and move annotations.
        // Those objects have their own authorization, so roll back the native write.
        if (external && !layoutApproval)
          requireThat(!textChanges?.length && !shapeChanges?.length && !imageChanges?.length && !strokeChanges?.length,
            'EXTERNAL_SCOPE_FORBIDDEN', '此修改会同时移动授权范围之外的画布对象', 403);
        // 外端指纹在容器连线合并之后取：挂在被删组合/分区上的线此时才算真正删除。
        if (command.type === 'canvas.cut') cutOuterEnds = freezeOuterEnds(this.db, command.projectId, connectorChanges ?? []);
        for (const c of cardLifecycleChanges ?? []) {
          reconcileMediaTasks(this.db, command.projectId, c.before, c.after);
          if (c.after) {
            this.db.prepare('INSERT INTO mapping_cards VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(c.after.id, command.projectId, JSON.stringify(c.after));
            retainCardVersions(this.db, command.projectId, c.after);
          }
        }
        if (before && 'body' in before || after && 'body' in after) {
          if (shouldReconcileCardMediaTasks(travel?.target.label ?? command.type)) {
            reconcileMediaTasks(
              this.db, command.projectId,
              before && 'body' in before ? before : null,
              after && 'body' in after ? after : null,
            );
          }
          if(after&&'body' in after)this.db.prepare('UPDATE mapping_cards SET value=? WHERE id=? AND project_id=?').run(JSON.stringify(after),after.id,command.projectId);
        }
        if (after && 'body' in after) retainCardVersions(this.db, command.projectId, after);
        for (const c of cardChanges ?? []) retainCardVersions(this.db, command.projectId, c.after);
        const structuralOutcome = (frameChanges || command.type === 'canvas.delete-selection' || command.type === 'canvas.cut' || command.type === 'canvas.paste-cut' || groupChanges || containmentChanges) ? groupOutcome({ before, after, frameChanges, groupChanges: groupChanges ?? [], containmentChanges: containmentChanges ?? [], cardLifecycleChanges: cardLifecycleChanges ?? [], textChange, shapeChange, imageChange, strokeChange, textChanges, shapeChanges, imageChanges, videoChanges, strokeChanges, connectorChanges, changedIds } as Partial<Change>) : null;
        if (structuralOutcome) changedIds = structuralOutcome.changedIds;
        const movedPoses = command.type === 'frame.move'
          ? [
              ...(frameChanges ?? []).flatMap(({ before, after }) => before && after && before.versionId !== after.versionId ? [[after.id, after.versionId]] : []),
              ...[...(cardChanges ?? []), ...(textChanges ?? []), ...(shapeChanges ?? []), ...(imageChanges ?? []), ...(strokeChanges ?? [])]
                .flatMap(({ before, after }) => before && after && before.item.versionId !== after.item.versionId ? [[after.item.id, after.item.versionId]] : []),
            ]
          : command.type === 'canvas.move' || command.type === 'group.move' || command.type === 'canvas.move-selection' || command.type === 'canvas.layer' || command.type === 'video.resize'
            ? [...(cardChanges ?? []), ...(textChanges ?? []), ...(shapeChanges ?? []), ...(imageChanges ?? []), ...(strokeChanges ?? []), ...(videoChanges ?? [])]
              .flatMap(({ before, after }) => before && after && before.item.versionId !== after.item.versionId
                ? [[after.item.id, after.item.versionId]] : []) : [];
        const receipt = {
          commandId: command.commandId,
          projectId: command.projectId,
          revision,
          changedIds,
          ...(external ? { approvedBy: candidateApproval?.origin.approvedBy ?? layoutApproval?.approvedBy ?? titleApproval?.approvedBy ?? external.approvedBy } : {}),
          ...(candidateApproval && after && 'body' in after ? { externalCandidate: {
            action: 'candidate.add' as const, status: 'applied' as const, ...candidateApproval,
            reference: formatCardReference(command.projectId, after.id), itemId: after.item.id,
            versions: { title: after.versionId, body: after.body.versionId, pose: after.item.versionId,
              containment: containmentChanges?.[0]?.after?.versionId ?? null },
          } } : {}),
          ...(layoutApproval ? { externalLayout: layoutOutcome('applied') } : {}),
          ...(titleApproval && before && 'body' in before && after && 'body' in after
            ? { externalTitle: titleOutcome(titleApproval, before, after) } : {}),
          ...(shortLinkReason && videoChange ? { shortLinkReason, deletedIds: [videoChange.before!.id] } : {}),
          ...(derivedPoseVersions ? { derivedPoseVersions } : {}),
          ...(movedPoses.length ? { itemPoseVersions: Object.fromEntries(movedPoses) } : {}),
          ...(command.type === 'pose.batch' && cardChanges ? { cardPoseVersions: Object.fromEntries(cardChanges.map(({ after }) => [after.item.id, after.item.versionId])) } : {}),
          ...(frameChanges?.some(change => !change.after) ? { deletedIds: frameChanges.filter(change => !change.after).map(change => change.before!.id) } : {}),
          ...(groupChanges?.some(change => !change.after) ? { deletedIds: groupChanges.filter(change => !change.after).flatMap(change => [change.before!.id, change.before!.itemId]) } : {}),
          ...(connectorChanges?.some(change => !change.after) ? { deletedIds: connectorChanges.filter(change => !change.after).map(change => change.before!.id) } : {}),
          ...(connectorChanges ? { connectorVersions: Object.fromEntries(connectorChanges.filter(change => change.after).map(change => [change.after!.id, change.after!.versionId])) } : {}),
          ...(videoChange?.after ? { videoVersions: { video: videoChange.after.versionId, pose: videoChange.after.item.versionId } } : {}),
          ...(imageChange?.after ? { imageVersions: { image: imageChange.after.versionId, pose: imageChange.after.item.versionId } } : {}),
          ...(strokeChange?.after ? { strokeVersions: { stroke: strokeChange.after.versionId, pose: strokeChange.after.item.versionId } } : {}),
          ...(shapeChange?.after ? { shapeVersions: { shape: shapeChange.after.versionId, pose: shapeChange.after.item.versionId } } : {}),
          ...(textChange?.after ? { textVersions: { text: textChange.after.versionId, pose: textChange.after.item.versionId } } : {}),
          ...(imageChange && !imageChange.after ? { deletedIds: changedIds } : {}),
          ...(textChange && !textChange.after ? { deletedIds: changedIds } : {}),
          ...(shapeChange && !shapeChange.after ? { deletedIds: changedIds } : {}),
          ...(strokeChange && !strokeChange.after ? { deletedIds: changedIds } : {}),
          ...(tagChange?.after.deleted ? { deletedIds: [tagChange.after.id] } : {}),
          ...(command.type === 'thought.delete' ? { deletedIds: changedIds, historyTarget: { id: command.payload.id, title: before && 'body' in before ? before.title : '', label: command.type } } : {}),
          ...(travel ? { deletedIds: travel.deletedIds, historyTarget: travel.target } : {}),
          ...(cut ? { cut } : {}),
          ...(after && 'body' in after && external && !titleApproval ? { bodyVersionId: after.body.versionId } : {}),
          ...(after && 'body' in after && !external
            ? {
                versions: {
                  thought: after.versionId,
                  body: after.body.versionId,
                  pose: after.item.versionId,
                  ...(after.appearance ? { appearance: after.appearance.versionId } : {}),
                },
              }
            : {}),
        };
        if (structuralOutcome) Object.assign(receipt, { deletedIds: structuralOutcome.deletedIds });
        const change: Change = {
          ...receipt,
          before,
          after,
          ...(frameChanges ? { frameChanges } : {}),
          ...(groupChanges ? { groupChanges } : {}),
          ...(containmentChanges ? { containmentChanges } : {}),
          ...(connectorChanges ? { connectorChanges } : {}),
          ...(imageChange ? { imageChange } : {}),
          ...(videoChange ? { videoChange } : {}),
          ...(travel && [videoChange, ...(videoChanges ?? [])].some(pair => pair?.before?.content.aspect && !pair.before.item.pose.autoFit)
            ? { videoHistoryActionId: travel.actionId } : {}),
          ...(metadata?.movedFromPose ? { metadataStartPose: metadata.movedFromPose } : {}),
          ...(videoChanges?.length ? { videoChanges } : {}),
          ...(imageChanges ? { imageChanges } : {}),
          ...(tagChange ? { tagChange } : {}),
          ...(tagChanges?.length ? { tagChanges } : {}),
          ...(assetChanges?.length ? { assetChanges } : {}),
          ...(shapeChange ? { shapeChange } : {}),
          ...(strokeChange ? { strokeChange } : {}),
          ...(strokeChanges ? { strokeChanges } : {}),
          ...(shapeChanges ? { shapeChanges } : {}),
          ...(textChange ? { textChange } : {}),
          ...(textChanges ? { textChanges } : {}),
          ...(cardChanges ? { cardChanges } : {}),
          ...(cardLifecycleChanges ? { cardLifecycleChanges } : {}),
          ...(attachmentChanges ? { attachmentChanges } : {}),
          ...(cutOuterEnds ? { cutOuterEnds } : {}),
          actor: actor.actor,
          writtenAt: new Date().toISOString(),
        };
        if (layoutApproval && layoutState) verifyLayoutWrites(layoutState, change, layoutApproval.plan);
        this.options.checkpoint?.('versions', structuredClone(change));
        if (derivedVideo && videoChange)
          completeVideoHistory(this.db, command.projectId, videoChange.before!.id, command.commandId, revision);
        if (!travel && !derivedVideo && command.type!=='media.finish' && command.type!=='media.fail' && command.type!=='media.retry') recordAction(this.db, command, change, actor.tokenHash);
        this.db
          .prepare('INSERT INTO mapping_changes VALUES(?,?,?)')
          .run(command.projectId, revision, JSON.stringify(change));
        this.options.checkpoint?.('history', structuredClone(change));
        this.db
          .prepare('INSERT INTO mapping_receipts VALUES(?,?,?,?,?)')
          .run(
            command.projectId,
            command.commandId,
            actor.actor.id,
            request,
            JSON.stringify(receipt),
          );
        this.options.checkpoint?.('receipt', structuredClone(change));
        return receipt;
      });
    try {
      return transaction.immediate();
    } catch (error) {
      rollbackDirectory?.();
      throw error;
    }
  }

  observe(query: ObserveQuery, actor: Principal) {
    return this.db.transaction(() => {
      requireThat(!this.access.validate(actor).external, 'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权不包含项目变更记录', 403);
      this.access.project(actor, query.projectId);
      return observeChanges(this.db, this.compact, query, this.options.observe);
    })();
  }

  private project(id: string): Project {
    const project = this.db
      .prepare(
        'SELECT id, name, version_id AS versionId, revision FROM mapping_projects WHERE id=?',
      )
      .get(id) as Project | undefined;
    requireThat(project, 'NOT_FOUND', '项目不存在', 404);
    return project;
  }
}

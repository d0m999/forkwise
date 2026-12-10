import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { requireThat } from '../domain/errors.js';
import { digest } from '../domain/canonical.js';
import type { AccessService, Principal } from '../services/access.js';
import { type CanvasObjectRef } from './card-reference.js';
import { CompactPages } from './compact-pages.js';
import type { CompactOptions } from './compact.js';
import type { Project, ProjectState } from './contracts.js';
import type { SharedRead, SharedSearch, ShareSubmission } from './external-share-contracts.js';
import type { ExternalScope } from './external-access-contracts.js';
import { mayShare, objectKey, projectSharedObjects, selectionMembers, shareObjects, type SharedObject } from './external-share-projection.js';
import { readProjectState } from './project-state.js';
import type { SearchResult } from './search-contracts.js';
import { contentEditTimes } from './search-edits.js';
import type { SearchLibraries } from './search-language.js';
import { searchProject, searchSegmentsFor } from './search.js';
import { readRetainedBody } from './versions.js';
import { captureExportSelection } from './external-export-projection.js';
import type { ExportFormat } from './external-export-contracts.js';

type Share = { shareId: string; projectId: string; sharedRevision: number; initialSnapshot: string;
  roots: CanvasObjectRef[]; members: CanvasObjectRef[]; typed: boolean; requiresReshare?: true };
type StoredShare = Omit<Share, 'roots' | 'members' | 'typed' | 'requiresReshare'> & { roots: string; members: string };
type SharedCard = ProjectState['cards'][number];
type Snapshot = {
  sessionKey: string; scopeKey: string; share: Share; id: string; expiresAt: number; bytes: number;
  state: ProjectState; editTimes: Map<string, string>;
  view: ReturnType<typeof projectSharedObjects>;
  exportView: ReturnType<typeof captureExportSelection> | null | undefined;
};
type PageRequest = Pick<SharedRead, 'snapshot' | 'cursor' | 'budget' | 'limit'>;
const columns = 'id AS shareId, project_id AS projectId, revision AS sharedRevision, initial_snapshot AS initialSnapshot, roots, members';
function readShare(row: StoredShare): Share {
  const members = JSON.parse(row.members) as CanvasObjectRef[] | { typed: true; objects: CanvasObjectRef[] };
  return { ...row, roots: JSON.parse(row.roots), members: Array.isArray(members) ? members : members.objects, typed: !Array.isArray(members) };
}
const scopeKey = (scope: ExternalScope) => JSON.stringify(scope);
function targetIsVisible(row: SharedObject | undefined): asserts row is SharedObject {
  requireThat(row, 'SHARED_OBJECT_UNAVAILABLE', '固定选区没有这个对象，或会话无权读取', 404);
}

function splitsSurrogate(text: string, offset: number) {
  return offset > 0 && /[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(text.slice(offset - 1, offset + 1));
}

export class ExternalShares {
  private readonly snapshots = new Map<string, Snapshot>();
  private readonly pages = new CompactPages();
  private snapshotBytes = 0;
  constructor(
    private readonly db: Database.Database,
    private readonly access: AccessService,
    private readonly project: (id: string) => Project,
    private readonly searchLibraries: SearchLibraries,
    private readonly options: CompactOptions = {},
  ) {}

  select(projectId: string, input: ShareSubmission, owner: Principal) {
    const result = this.db.transaction(() => {
      const { sessionKey, scope } = this.access.externalShareRecipient(owner, projectId, input.sessionId);
      const project = this.project(projectId);
      const request = input.action === 'share' ? digest([input.sessionId, input.revision, input.targets, input.includeAdjacentConnectors]) : null;
      if (input.action === 'share') {
        const saved = this.db.prepare(`SELECT share_id AS shareId, request_digest AS requestDigest FROM workspace_external_share_requests
          WHERE project_id=? AND owner_id=? AND request_key=?`).get(projectId, owner.actor.id, input.requestKey) as
          { shareId: string; requestDigest: string } | undefined;
        if (saved) {
          requireThat(saved.requestDigest === request, 'IDEMPOTENCY_MISMATCH', '确认编号已用于不同的分享请求', 409);
          const share = this.requireShare(projectId, saved.shareId, sessionKey);
          this.expire();
          const fixed = this.snapshots.get(share.initialSnapshot);
          return { status: 200 as const, body: this.confirmed(share, fixed?.scopeKey === scopeKey(scope) && fixed.share.requiresReshare === share.requiresReshare ? fixed : undefined) };
        }
        requireThat(input.revision === project.revision, 'SHARE_REVISION_CHANGED', '保存状态已变化，请重新核对分享范围', 409);
      }
      const state = readProjectState(this.db, project);
      const index = shareObjects(state);
      const { roots, members, restricted } = selectionMembers(state, input.targets, index.objects, scope, input.includeAdjacentConnectors);
      requireThat(roots.length && members.length, 'EMPTY_SHARED_SELECTION', '当前保存选区没有此外部会话可读取的对象', 409);
      requireThat(members.length <= 2000, 'SHARED_SELECTION_TOO_LARGE', '选区包含超过 2000 个获准对象，请缩小后重新分享', 413);
      if (input.action === 'preview') {
        return { status: 200 as const, body: { action: 'preview' as const, revision: project.revision, restricted,
          members: members.map(ref => {
            const row = index.objects.get(objectKey(ref))!;
            return { ...ref, label: row.label, reference: row.reference };
          }) } };
      }
      const share: Share = { shareId: randomUUID(), projectId, sharedRevision: project.revision, initialSnapshot: randomUUID(),
        roots, members, typed: true };
      const fixed = this.capture(state, share, scope, sessionKey, share.initialSnapshot, index);
      this.db.prepare('INSERT INTO workspace_external_shares VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(share.shareId, projectId, sessionKey, project.revision, share.initialSnapshot, JSON.stringify(roots), JSON.stringify({ typed: true, objects: members }));
      this.db.prepare('INSERT INTO workspace_external_share_requests VALUES (?, ?, ?, ?, ?)')
        .run(projectId, owner.actor.id, input.requestKey, request, share.shareId);
      return { status: 201 as const, body: this.confirmed(share, fixed), fixed };
    }).immediate();
    if ('fixed' in result) this.store(result.fixed);
    return { status: result.status, body: result.body };
  }

  list(projectId: string, actor: Principal) {
    this.grant(projectId, actor);
    const rows = this.db.prepare(`SELECT ${columns} FROM workspace_external_shares WHERE project_id=? AND session_key=? ORDER BY rowid DESC`)
      .all(projectId, actor.tokenHash) as StoredShare[];
    return rows.map(row => {
      const fixed = this.snapshots.get(row.initialSnapshot);
      return { shareId: row.shareId, projectId, sharedRevision: row.sharedRevision,
        initialSnapshot: fixed && fixed.expiresAt > this.now() ? row.initialSnapshot : null };
    });
  }

  layoutMembers(projectId: string, shareId: string, actor: Principal, scope: ExternalScope) {
    const share = this.requireShare(projectId, shareId, actor.tokenHash);
    return new Set(share.members.filter(ref => mayShare(scope, ref)).map(objectKey));
  }

  exportSnapshot(projectId: string, shareId: string, snapshot: string, format: ExportFormat, actor: Principal) {
    const fixed = this.requireSnapshot(projectId, shareId, snapshot, actor, `export.${format}`);
    requireThat(!fixed.share.requiresReshare, 'EXPORT_RESHARE_REQUIRED', '请在工作台重新分享选区再导出', 409);
    requireThat(fixed.exportView !== null, 'EXPORT_SIZE_LIMIT', '选区数据超过导出上限，请缩小选区后重新分享', 413);
    requireThat(fixed.exportView, 'EXPORT_RESHARE_REQUIRED', '此快照没有选区导出投影，请在工作台重新分享', 409);
    return { ...this.descriptor(fixed), projection: fixed.exportView };
  }

  coversSharedRelations(projectId: string, sessionKey: string, scope: ExternalScope, relations: CanvasObjectRef[][]) {
    const rows = this.db.prepare(`SELECT ${columns} FROM workspace_external_shares WHERE project_id=? AND session_key=?`)
      .all(projectId, sessionKey) as StoredShare[];
    const shares = rows.map(row => new Set(this.safeShare(readShare(row)).members.filter(ref => mayShare(scope, ref)).map(objectKey)));
    return relations.every(relation => {
      const keys = relation.map(objectKey);
      return shares.some(shared => keys.every(key => shared.has(key)));
    });
  }

  reopen(projectId: string, shareId: string, actor: Principal) {
    return this.db.transaction(() => {
      const scope = this.grant(projectId, actor);
      const share = this.requireShare(projectId, shareId, actor.tokenHash);
      const project = this.project(projectId);
      this.expire();
      const authority = scopeKey(scope);
      for (const fixed of this.snapshots.values()) {
        if (fixed.share.shareId === shareId && fixed.sessionKey === actor.tokenHash && fixed.scopeKey === authority &&
          fixed.state.project.revision === project.revision && fixed.share.requiresReshare === share.requiresReshare) return this.descriptor(fixed);
      }
      const state = readProjectState(this.db, project);
      const fixed = this.capture(state, share, scope, actor.tokenHash, randomUUID(), shareObjects(state));
      this.store(fixed);
      return this.descriptor(fixed);
    })();
  }

  read(projectId: string, shareId: string, input: SharedRead, actor: Principal) {
    const fixed = this.requireSnapshot(projectId, shareId, input.snapshot, actor);
    const { rows, neighbors } = fixed.view;
    switch (input.view) {
      case 'selection':
        return this.page(fixed, input, 'selection', [...rows.values()], {},
          [...rows.values()].some(row => row.gap === 'restricted'));
      case 'tags':
        return this.page(fixed, input, 'tags', fixed.state.tags ?? [], {}, false);
      case 'object': {
        const row = rows.get(objectKey(input.target));
        targetIsVisible(row);
        return this.page(fixed, input, ['object', input.target.kind, input.target.id], [row], {}, row.gap === 'restricted');
      }
      case 'frame': {
        const frame = rows.get(objectKey({ kind: 'frame', id: input.frameId }));
        targetIsVisible(frame);
        const visibleParents = new Set([objectKey(frame)]);
        const children = new Map<string, SharedObject[]>();
        for (const row of rows.values()) {
          if (!row.containment) continue;
          const key = objectKey(row.containment.parent), members = children.get(key) ?? [];
          members.push(row);
          children.set(key, members);
        }
        const items: SharedObject[] = [];
        for (const key of visibleParents) {
          for (const child of children.get(key) ?? []) {
            items.push(child);
            if (child.kind === 'frame' || child.kind === 'group') visibleParents.add(objectKey(child));
          }
        }
        return this.page(fixed, input, ['frame', input.frameId], items, { target: frame },
          frame.gap === 'restricted' || items.some(row => row.gap === 'restricted'));
      }
      case 'neighbors': {
        const card = rows.get(objectKey({ kind: 'card', id: input.cardId }));
        targetIsVisible(card);
        const oneHop = neighbors.get(input.cardId);
        const items = oneHop?.lineKeys.map(key => rows.get(key)!) ?? [];
        return this.page(fixed, input, ['neighbors', input.cardId], items, { target: card },
          oneHop?.restricted || items.some(row => row.gap === 'restricted'));
      }
      case 'body': {
        const card = rows.get(objectKey({ kind: 'card', id: input.cardId }));
        targetIsVisible(card);
        const body = card.bodyId !== undefined && card.bodyVersion !== undefined
          ? readRetainedBody(this.db, projectId, { id: card.bodyId, versionId: card.bodyVersion }) : undefined;
        const visible = body ? searchSegmentsFor(body.blocks).filter(row => !input.blockId || row.blockId === input.blockId) : [];
        const items = visible.flatMap(({ text, ...segment }) => {
          const points = [...text];
          const chunks = [];
          for (let offset = 0; offset < Math.max(1, points.length); offset += 128) {
            chunks.push({ ...segment, startCodePoint: offset, endCodePoint: Math.min(offset + 128, points.length),
              totalCodePoints: points.length, text: points.slice(offset, offset + 128).join('') });
          }
          return chunks;
        });
        return this.page(fixed, input, ['body', input.cardId, input.blockId ?? null], items, {
          target: card,
          blockId: input.blockId ?? null,
          blockAvailability: input.blockId && !visible.length ? 'not_available' : 'available',
          fidelity: 'visible_text_only',
        }, false);
      }
    }
  }

  async search(projectId: string, shareId: string, input: SharedSearch, actor: Principal) {
    this.requireSnapshot(projectId, shareId, input.snapshot, actor, 'card.read');
    const loaded = await this.searchLibraries.load(input.retry);
    const fixed = this.requireSnapshot(projectId, shareId, input.snapshot, actor, 'card.read');
    const capabilities = {
      normalization: loaded.normalization ? 'ready' as const : 'failed' as const,
      segmentation: loaded.segmentation ? 'ready' as const : 'failed' as const,
    };
    const { text, tagIds, literal } = input;
    const view = ['search', text, [...new Set(tagIds)].sort(), literal ?? false];
    if (!loaded.language || (!loaded.segmentation && !literal)) {
      requireThat(!input.cursor, 'SEARCH_UNAVAILABLE', '搜索库暂不可用，请在原快照重新搜索后续页', 503);
      return this.page(fixed, input, view, [], { state: 'failed', capabilities, message: '搜索库加载失败 · 重试' }, false);
    }
    const result = searchProject(fixed.state, { type: 'search', projectId, text, tagIds, literal }, loaded.language,
      fixed.editTimes, card => searchSegmentsFor(readRetainedBody(this.db, projectId, card.body).blocks));
    return this.page(fixed, input, view, result.results.map(hit => this.searchHit(fixed, hit)), {
      state: literal && result.state === 'ready' ? 'degraded' : result.state, capabilities,
      invalidTagIds: result.invalidTagIds,
    }, false);
  }

  private searchHit(fixed: Snapshot, hit: SearchResult['results'][number]) {
    const card = fixed.view.rows.get(objectKey({ kind: 'card', id: hit.cardId }))!;
    const snippets = hit.bodyHits.slice(0, 8).map(range => {
      const { text, ...segment } = hit.segments[range.segment]!;
      // Search offsets are UTF-16. Keep the reported slice on a code point boundary.
      let start = Math.max(0, range.start - 24);
      let end = Math.min(text.length, range.end + 24, start + 200);
      if (splitsSurrogate(text, start)) start--;
      if (splitsSurrogate(text, end)) end--;
      return { ...segment, text: text.slice(start, end), start, end,
        hit: { start: range.start, end: Math.min(range.end, end) } };
    });
    return { kind: 'card' as const, id: hit.cardId, reference: card.reference, title: hit.title,
      titleVersion: hit.thoughtVersion, bodyVersion: hit.bodyVersion, titleHits: hit.titleHits.slice(0, 16), snippets };
  }

  private grant(projectId: string, actor: Principal, action?: 'card.read' | `export.${ExportFormat}`) {
    const { external } = this.access.validate(actor);
    this.access.project(actor, projectId);
    requireThat(external?.state === 'active', 'EXTERNAL_SESSION_REQUIRED', '请使用工作台授予的外部会话', 403);
    requireThat(external.approved.actions.includes('card.read') || action !== 'card.read' &&
      external.approved.actions.includes('canvas.read'),
    'EXTERNAL_SCOPE_FORBIDDEN', '此外部会话没有所需的读取授权', 403);
    requireThat(!action || external.approved.actions.includes(action),
      'EXTERNAL_SCOPE_FORBIDDEN', '此外部会话没有此成品格式的授权', 403);
    return external.approved;
  }

  private requireShare(projectId: string, shareId: string, sessionKey: string) {
    const row = this.db.prepare(`SELECT ${columns} FROM workspace_external_shares WHERE id=? AND project_id=? AND session_key=?`)
      .get(shareId, projectId, sessionKey) as StoredShare | undefined;
    requireThat(row, 'SHARE_UNAVAILABLE', '没有可供此外部会话读取的选区', 404);
    return this.safeShare(readShare(row));
  }

  private safeShare(share: Share): Share {
    const roots = new Set(share.roots.map(objectKey));
    if (share.typed || share.members.every(ref => roots.has(objectKey(ref)))) return share;
    const index = shareObjects(readProjectState(this.db, this.project(share.projectId)));
    const history = this.db.prepare(`SELECT 'frame' AS kind, id, id AS slot FROM mapping_frame_ids WHERE project_id=?
      UNION SELECT 'item', id, id FROM mapping_versions WHERE project_id=? AND domain='pose'
      UNION SELECT 'group', id, json_extract(value, '$.itemId') FROM mapping_versions WHERE project_id=? AND domain='group'`)
      .all(share.projectId, share.projectId, share.projectId) as { kind: 'item' | 'group' | 'frame'; id: string; slot: string }[];
    const kinds = new Map<string, Set<string>>();
    const historicalContainers = new Map<string, string>();
    for (const row of history) {
      const domains = kinds.get(row.slot) ?? new Set<string>();
      domains.add(row.kind);
      kinds.set(row.slot, domains);
      if (row.kind !== 'item') historicalContainers.set(objectKey({ kind: row.kind, id: row.id }), row.slot);
    }
    const ambiguous = new Set([...kinds].filter(([, domains]) => domains.size > 1).map(([id]) => id));
    if (!ambiguous.size) return share;
    const unprovable = share.members.some(ref => {
      const key = objectKey(ref);
      const slot = index.objects.get(key)?.spatialId ?? historicalContainers.get(key);
      return slot ? ambiguous.has(slot) : ref.kind !== 'connector' && roots.has(key);
    });
    if (!unprovable) return share;
    // Earlier raw-ID traversal could include a different object and its
    // descendants. Persisted roots are the only provably intentional members.
    return { ...share, members: [...new Map(share.roots.map(ref => [objectKey(ref), ref])).values()], requiresReshare: true };
  }

  private requireSnapshot(projectId: string, shareId: string, id: string, actor: Principal, action?: 'card.read' | `export.${ExportFormat}`) {
    const scope = this.grant(projectId, actor, action);
    const share = this.requireShare(projectId, shareId, actor.tokenHash);
    this.expire();
    const fixed = this.snapshots.get(id);
    requireThat(fixed && fixed.share.shareId === shareId && fixed.sessionKey === actor.tokenHash && fixed.scopeKey === scopeKey(scope) &&
      fixed.share.requiresReshare === share.requiresReshare,
      'SNAPSHOT_EXPIRED', '快照已失效，请在原分享范围重新开启快照', 409);
    return fixed;
  }

  private now() {
    return (this.options.clock ?? Date.now)();
  }

  private expire() {
    const now = this.now();
    for (const [key, fixed] of this.snapshots) if (fixed.expiresAt <= now) {
      this.snapshots.delete(key);
      this.snapshotBytes -= fixed.bytes;
    }
  }

  private capture(state: ProjectState, share: Share, scope: ExternalScope, sessionKey: string, id: string, index: ReturnType<typeof shareObjects>) {
    this.expire();
    const members = share.members.filter(ref => mayShare(scope, ref));
    const view = projectSharedObjects(state, members, index);
    const keys = new Set(members.filter(ref => ref.kind === 'card').map(ref => ref.id));
    const cards = state.cards.filter(card => keys.has(card.id)).map(({ id, title, versionId, item, cardTags, body }): SharedCard => {
      const { x, y, width, height } = item.pose;
      return { id, title, versionId, body: { id: body.id, versionId: body.versionId, blocks: [] },
        item: { id: item.id, versionId: item.versionId, pose: { x, y, width, height } }, ...(cardTags && { cardTags }) };
    });
    const tagIds = new Set(cards.flatMap(row => row.cardTags?.tagIds ?? []));
    const tags = (state.tags ?? []).filter(row => tagIds.has(row.id) && !row.deleted)
      .map(({ id, name, versionId, color, deleted }) => ({ id, name, versionId, color, deleted }));
    const editTimes = new Map([...contentEditTimes(this.db, share.projectId)].filter(([cardId]) => keys.has(cardId)));
    const safeState = { project: state.project, cards, tags };
    let bytes = Buffer.byteLength(JSON.stringify([share, safeState, [...view.rows], [...view.neighbors], [...editTimes]]), 'utf8');
    const remaining = (this.options.maxSnapshotBytes ?? 67_108_864) - this.snapshotBytes - bytes;
    requireThat(this.snapshots.size < (this.options.maxSnapshots ?? 1024) && remaining >= 0,
    'SNAPSHOT_CAPACITY', '固定快照容量不足，请缩小选区或等待旧快照失效', 503);
    let exportView: Snapshot['exportView'];
    if (scope.actions.includes('export.png') || scope.actions.includes('export.markdown')) {
      const projection = captureExportSelection(this.db, state, index, view);
      const size = Buffer.byteLength(JSON.stringify(projection));
      if (size <= Math.min(2 * 1024 * 1024, remaining)) {
        exportView = projection;
        bytes += size;
      } else {
        exportView = null;
      }
    }
    return { share, sessionKey, scopeKey: scopeKey(scope), id, expiresAt: this.now() + (this.options.snapshotTtlMs ?? 300_000),
      state: safeState, editTimes, view, bytes, exportView };
  }

  private store(fixed: Snapshot) {
    this.snapshots.set(fixed.id, fixed);
    this.snapshotBytes += fixed.bytes;
  }

  private descriptor(fixed: Snapshot) {
    const { shareId, projectId, sharedRevision } = fixed.share;
    return { shareId, projectId, snapshot: fixed.id, sharedRevision, revision: fixed.state.project.revision, expiresAt: fixed.expiresAt,
      ...(fixed.share.requiresReshare && { requiresReshare: true }) };
  }

  private confirmed(share: Share, fixed: Snapshot | undefined) {
    return { action: 'share' as const, shareId: share.shareId, projectId: share.projectId, sharedRevision: share.sharedRevision,
      revision: share.sharedRevision, memberCount: share.members.length, snapshot: fixed?.id ?? null, expiresAt: fixed?.expiresAt ?? null,
      ...(share.requiresReshare && { requiresReshare: true }) };
  }

  private page<T, Meta extends object>(fixed: Snapshot, input: PageRequest, view: string | (string | string[] | boolean | null)[],
    items: T[], meta: Meta, restricted: boolean) {
    const position = typeof view === 'string' ? view : createHash('sha256').update(JSON.stringify(view)).digest('base64url');
    return this.pages.page({
      ...this.descriptor(fixed), ...meta, view: typeof view === 'string' ? view : view[0],
      scope: { kind: 'shared_selection', types: [...new Set([...fixed.view.rows.values()].map(row => row.kind))] },
      gap: restricted ? 'restricted' : null, budgetUnit: 'utf8_bytes' as const, totalItems: items.length,
    }, items, this.pages.offset(input.cursor, input.snapshot, position), input.budget, position, input.limit);
  }
}

import { readVideos } from './video.js';
import type { CanvasVideo } from './video-contracts.js';
import { readGroups, readContainment } from './group.js';
import { readAttachments } from './attachment.js';
import { readFrames } from './frame.js';
import type { CanvasFrame } from './frame-contracts.js';
import type { CanvasGroup, Containment } from './group-contracts.js';
import { connectorIndex, connectorDetail } from './connector-projection.js';
import type { ConnectorIndex } from './compact-contracts.js';
import { imageIndex, imageDetail } from './image-projection.js';
import type { ImageIndex } from './compact-contracts.js';
import { textIndex, textDetail } from './text-projection.js';
import { shapeIndex, shapeDetail } from './shape-projection.js';
import { strokeIndex, strokeDetail } from './stroke-projection.js';
import type { TextIndex, ShapeIndex, StrokeIndex } from './compact-contracts.js';
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { requireThat } from '../domain/errors.js';
import type { Card, Project, Tag } from './contracts.js';
import { readTags } from './tags.js';
import {
  CompactQuerySchema,
  type CompactQuery,
  type CompactPage,
  type CompactItem,
  type AttachmentIndex,
  type BodySlice,
  type DetailChunk,
} from './compact-contracts.js';
import { CompactPages } from './compact-pages.js';
import { blockPlainText } from './body-text.js';
import { allowsExternalCard, type ExternalScope } from './external-access-contracts.js';
import { projectExternalBlocks, readExternalCards, requireExternalCard } from './external-projection.js';
import { readRetainedBody } from './versions.js';

// Read-only copies of one SQLite read transaction. No projection accepts writes.
export interface CompactOptions {
  clock?: () => number;
  snapshotTtlMs?: number;
  maxSnapshots?: number;
  maxSnapshotBytes?: number;
}
type PinnedCard = Omit<Card, 'body'> & {
  externalCandidate?: true;
  body: { id: string; versionId: string; blockCount: number };
};
type Snapshot = {
  authority?: string;
  frames: CanvasFrame[];
  groups: CanvasGroup[];
  containment: Containment[];
  attachments: AttachmentIndex[];
  connectors: ConnectorIndex[];
  knownConnectorIds: Set<string>;
  images: ImageIndex[];
  videos: CanvasVideo[];
  knownImageIds: Set<string>;
  strokes: StrokeIndex[];
  knownStrokeIds: Set<string>;
  shapes: ShapeIndex[];
  knownShapeIds: Set<string>;
  texts: TextIndex[];
  knownTextIds: Set<string>;
  tags: Tag[];
  project: Project;
  cards: PinnedCard[];
  expiresAt: number;
  knownIds: Set<string>;
  bytes: number;
};
export class CompactMaps {
  private readonly snapshots = new Map<string, Snapshot>();
  private readonly pages = new CompactPages();
  constructor(
    private readonly db: Database.Database,
    private readonly options: CompactOptions = {},
  ) {}

  read(input: CompactQuery, external?: { authority: string; scope: ExternalScope }): CompactPage {
    const query = CompactQuerySchema.parse(input);
    if (external) {
      requireThat(query.view === 'index' || query.view === 'body' || query.view === 'tags',
        'EXTERNAL_SCOPE_FORBIDDEN', '此外部授权不包含此地图视图', 403);
      if (query.view === 'body') requireExternalCard(external.scope, query.cardId);
    }
    const now = (this.options.clock ?? Date.now)();
    for (const [token, state] of this.snapshots)
      if (state.expiresAt <= now) this.snapshots.delete(token);
    requireThat(!query.cursor || query.snapshot, 'INVALID_CURSOR', '续页必须携带固定快照', 409);
    let token = query.snapshot ?? randomUUID();
    let state = this.snapshots.get(token);
    if (!state) {
      requireThat(!query.snapshot, 'SNAPSHOT_EXPIRED', '读取快照已失效，请重新开始', 409);
      const project = this.db
        .prepare('SELECT id,name,version_id AS versionId,revision FROM mapping_projects WHERE id=?')
        .get(query.projectId) as Project | undefined;
      requireThat(project, 'NOT_FOUND', '项目不存在', 404);
      const cached = [...this.snapshots].find(
        ([, value]) =>
          value.project.id === project.id && value.project.revision === project.revision &&
          value.authority === external?.authority,
      );
      if (cached) {
        token = cached[0];
        state = cached[1];
      } else {
        requireThat(
          this.snapshots.size < (this.options.maxSnapshots ?? 1024),
          'SNAPSHOT_CAPACITY',
          '读取快照容量已满，请等待过期后重新开始',
          503,
        );
        const projection = external ? readExternalCards(this.db, project, external.scope) : undefined;
        const sourceCards = projection?.cards ?? (this.db
          .prepare(
            'SELECT c.value FROM mapping_cards c JOIN mapping_card_ids i ON i.id=c.id WHERE c.project_id=? ORDER BY i.rowid',
          )
          .all(query.projectId) as { value: string }[]).map(row => JSON.parse(row.value) as Card);
        const identities = this.db
          .prepare('SELECT id FROM mapping_card_ids WHERE project_id=?')
          .all(query.projectId) as { id: string }[];
        const cards: PinnedCard[] = sourceCards.map(card => {
          const origin = card.aiOrigin;
          const externalCandidate = origin !== undefined && 'external' in origin;
          // The index uses whole items. External sources stay lossless in the
          // card identity endpoint so their size cannot block canvas loading.
          const aiOrigin = externalCandidate ? { mode: origin.mode } : origin;
          return {
            id: card.id,
            title: card.title,
            versionId: card.versionId,
            item: card.item,
            ...(aiOrigin ? { aiOrigin } : {}),
            ...(externalCandidate ? { externalCandidate: true } : {}),
            ...(card.verificationOrigin ? { verificationOrigin: card.verificationOrigin } : {}),
            ...(card.cardTags ? { cardTags: card.cardTags } : {}),
            ...(card.appearance ? { appearance: card.appearance } : {}),
            ...(card.attachments ? { attachments: card.attachments } : {}),
            body: {
              id: card.body.id,
              versionId: card.body.versionId,
              blockCount: card.body.blocks.length,
            },
          };
        });
        const tags = projection ? projection.tags : readTags(this.db, query.projectId);
        const empty = { items: [], knownIds: [] };
        const texts = external ? [] : textIndex(this.db, query.projectId);
        const textIds = external ? [] : this.db.prepare('SELECT id FROM mapping_text_ids WHERE project_id=?').all(query.projectId) as { id: string }[];
        const { items: shapes, knownIds: shapeIds } = external ? empty : shapeIndex(this.db, query.projectId);
        const { items: strokes, knownIds: strokeIds } = external ? empty : strokeIndex(this.db, query.projectId);
        const { items: images, knownIds: imageIds } = external ? empty : imageIndex(this.db, query.projectId);
        const { items: connectors, knownIds: connectorIds } = external ? empty : connectorIndex(this.db, query.projectId);
        const videos = external ? [] : readVideos(this.db, query.projectId);
        const frames = external ? [] : readFrames(this.db, query.projectId);
        const groups = external ? [] : readGroups(this.db, query.projectId);
        const containment = external ? [] : readContainment(this.db, query.projectId);
        const attachments = external ? [] : readAttachments(this.db, query.projectId).flatMap(value => value.target ? [{ id: value.id, versionId: value.versionId, targetItemId: value.target.itemId }] : []);
        const visibleIds = external ? identities.filter(({ id }) => allowsExternalCard(external.scope, id)) : identities;
        const bytes = Buffer.byteLength(JSON.stringify({ frames, groups, containment, attachments, project, cards, identities: visibleIds, tags, texts, textIds, shapes, shapeIds, strokes, strokeIds, images, imageIds, videos, connectors, connectorIds }), 'utf8');
        const retainedBytes = [...this.snapshots.values()].reduce(
          (sum, value) => sum + value.bytes,
          0,
        );
        requireThat(
          bytes + retainedBytes <= (this.options.maxSnapshotBytes ?? 67_108_864),
          'SNAPSHOT_CAPACITY',
          '读取索引容量不足，请等待快照过期后重试',
          503,
        );
        state = {
          ...(external ? { authority: external.authority } : {}),
          frames, groups, containment, attachments,
          connectors, knownConnectorIds: new Set(connectorIds),
          videos,
          images, knownImageIds: new Set(imageIds),
          strokes, knownStrokeIds: new Set(strokeIds),
          shapes, knownShapeIds: new Set(shapeIds),
          texts, knownTextIds: new Set(textIds.map(value => value.id)),
          tags,
          project,
          cards,
          bytes,
          knownIds: new Set(visibleIds.map((i) => i.id)),
          expiresAt: now + (this.options.snapshotTtlMs ?? 300_000),
        };
        this.snapshots.set(token, state);
      }
    }
    requireThat(state.project.id === query.projectId, 'INVALID_SNAPSHOT', '快照不属于此项目', 409);
    requireThat(state.authority === external?.authority, 'AUTHORIZATION_CHANGED', '快照不属于当前授权，请重新开始', 403);
    let items: CompactItem[] = state.cards
      .map((card, order) => ({
        id: card.id,
        type: 'thought' as const,
        title: card.title,
        versionId: card.versionId,
        order,
        body: {
          id: card.body.id,
          versionId: card.body.versionId,
          blockCount: card.body.blockCount,
          availability: 'not_fetched' as const,
        },
        item: card.item,
        ...(card.aiOrigin ? { aiOrigin: card.aiOrigin } : {}),
        ...(card.externalCandidate ? { externalCandidate: true as const } : {}),
        ...(card.verificationOrigin ? { verificationOrigin: card.verificationOrigin } : {}),
        ...(card.cardTags ? { cardTags: card.cardTags } : {}),
        ...(card.appearance ? { appearance: card.appearance } : {}),
        ...(card.attachments ? { attachments: { count: card.attachments.items.length, id: card.attachments.id, versionId: card.attachments.versionId, items: card.attachments.items } } : {}),
      }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    let fidelity: CompactPage['fidelity'] = 'index';
    let availability: CompactPage['availability'] = 'available';
    let target: CompactPage['target'];
    const view = JSON.stringify([query.view, query.view === 'connector-detail' ? query.connectorId : query.view === 'image-detail' ? query.imageId : query.view === 'stroke-detail' ? query.strokeId : query.view === 'shape-detail' ? query.shapeId : query.view === 'text-detail' ? query.textId : query.view === 'body' || query.view === 'detail' ? query.cardId : null]);
    if (query.view === 'frame-index') { items = state.frames.map(({ kind: _, memberItemIds, ...value }) => ({ ...value, type: 'frame', memberCount: memberItemIds.length })); fidelity = 'frame-index'; }
    else if (query.view === 'group-index') { items = state.groups.map(({ kind: _, memberItemIds, ...value }) => ({ ...value, type: 'group', memberCount: memberItemIds.length })); fidelity = 'group-index'; }
    else if (query.view === 'containment') { items = state.containment; fidelity = 'containment'; }
    else if (query.view === 'attachment-index') { items = state.attachments; fidelity = 'attachment-index'; }
    else if (query.view === 'connector-index') { items = state.connectors; fidelity = 'connector-index'; }
    else if (query.view === 'connector-detail') {
      const value = state.connectors.find(item => item.id === query.connectorId);
      fidelity = 'lossless_json_chunks';
      target = { connectorId: query.connectorId, ...(value ? { versionId: value.versionId } : {}) };
      items = value ? connectorDetail(this.db, query.projectId, value) : [];
      if (!value) availability = state.knownConnectorIds.has(query.connectorId) ? 'deleted' : 'not_found';
    }
    else if (query.view === 'image-index') { items = state.images; fidelity = 'image-index'; }
    else if (query.view === 'image-detail') {
      const value = state.images.find(item => item.id === query.imageId);
      fidelity = 'lossless_json_chunks';
      target = { imageId: query.imageId, ...(value ? { versionId: value.versionId } : {}) };
      items = value ? imageDetail(this.db, query.projectId, value) : [];
      if (!value) availability = state.knownImageIds.has(query.imageId) ? 'deleted' : 'not_found';
    }
    else if (query.view === 'stroke-index') { items = state.strokes; fidelity = 'stroke-index'; }
    else if (query.view === 'stroke-detail') {
      const value = state.strokes.find(item => item.id === query.strokeId);
      fidelity = 'lossless_json_chunks';
      target = { strokeId: query.strokeId, ...(value ? { versionId: value.versionId } : {}) };
      items = value ? strokeDetail(this.db, query.projectId, value) : [];
      if (!value) availability = state.knownStrokeIds.has(query.strokeId) ? 'deleted' : 'not_found';
    }
    else if (query.view === 'video-index') { items = state.videos; fidelity = 'video-index'; }
    else if (query.view === 'shape-index') { items = state.shapes; fidelity = 'shape-index'; }
    else if (query.view === 'shape-detail') {
      const value = state.shapes.find(item => item.id === query.shapeId);
      fidelity = 'lossless_json_chunks';
      target = { shapeId: query.shapeId, ...(value ? { versionId: value.versionId } : {}) };
      items = value ? shapeDetail(this.db, query.projectId, value) : [];
      if (!value) availability = state.knownShapeIds.has(query.shapeId) ? 'deleted' : 'not_found';
    }
    else if (query.view === 'text-index') { items = state.texts; fidelity = 'text-index'; }
    else if (query.view === 'text-detail') {
      const value = state.texts.find(item => item.id === query.textId);
      fidelity = 'lossless_json_chunks';
      target = { cardId: query.textId };
      items = value ? textDetail(this.db, query.projectId, value) : [];
      if (!value) availability = state.knownTextIds.has(query.textId) ? 'deleted' : 'not_found';
    }
    else if (query.view === 'tags') { items = state.tags; fidelity = 'tags'; }
    else if (query.view !== 'index') {
      const card = state.cards.find((c) => c.id === query.cardId);
      if (!card) {
        availability = state.knownIds.has(query.cardId) ? 'deleted' : 'not_found';
        target = { cardId: query.cardId };
        fidelity = query.view === 'body' ? 'partial_body' : 'lossless_json_chunks';
        items = [];
      } else {
        const body = readRetainedBody(this.db, query.projectId, card.body);
        target = { cardId: card.id, bodyId: card.body.id, versionId: card.body.versionId };
        if (query.view === 'body') {
          fidelity = 'partial_body';
          const blocks = external ? projectExternalBlocks(body.blocks) : body.blocks;
          items = blocks.map((block): BodySlice => {
            const points = Array.from(blockPlainText(block));
            return {
              id: block.id,
              type: block.type,
              text: points.slice(0, 128).join(''),
              coverage: {
                returnedCodePoints: Math.min(128, points.length),
                totalCodePoints: points.length,
                complete: points.length <= 128,
              },
            };
          });
        } else {
          fidelity = 'lossless_json_chunks';
          const points = Array.from(JSON.stringify(body));
          items = [];
          for (let at = 0; at < points.length; at += 128) {
            const chunk: DetailChunk = {
              id: card.body.id,
              chunkIndex: at / 128,
              chunkCount: Math.ceil(points.length / 128),
              jsonText: points.slice(at, at + 128).join(''),
            };
            items.push(chunk);
          }
        }
      }
    }
    const start = this.pages.offset(query.cursor, token, view);
    return this.pages.page(
      {
        scope: { types: query.view === 'attachment-index' ? ['text', 'shape', 'stroke', 'image'] : query.view === 'frame-index' ? ['frame'] : query.view === 'group-index' || query.view === 'containment' ? ['group'] : query.view === 'connector-index' || query.view === 'connector-detail' ? ['connector'] : query.view === 'video-index' ? ['video'] : query.view === 'image-index' || query.view === 'image-detail' ? ['image'] : query.view === 'stroke-index' || query.view === 'stroke-detail' ? ['stroke'] : query.view === 'shape-index' || query.view === 'shape-detail' ? ['shape'] : query.view === 'text-index' || query.view === 'text-detail' ? ['text'] : ['thought'], relations: query.view === 'attachment-index' ? 'attachments' : query.view === 'frame-index' || query.view === 'group-index' || query.view === 'containment' ? 'containment' : query.view === 'connector-index' || query.view === 'connector-detail' ? 'connectors' : 'not_implemented', order: 'creation_ordinal' },
        project: state.project,
        snapshot: token,
        revision: state.project.revision,
        expiresAt: state.expiresAt,
        availability,
        budgetUnit: 'utf8_bytes',
        totalItems: items.length,
        fidelity,
        ...(target ? { target } : {}),
        summary: null,
      },
      items,
      start,
      query.budget,
      view,
    );
  }
}

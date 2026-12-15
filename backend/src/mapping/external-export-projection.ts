import type Database from 'better-sqlite3';
import type { ProjectState } from './contracts.js';
import type { ExportFrameMember, SharedExportScene } from './external-export-contracts.js';
import { objectKey, spatialKey, spatialMember, type projectSharedObjects, type shareObjects } from './external-share-projection.js';
import type { CanvasObjectRef } from './card-reference.js';
import { DEFAULT_CONNECTOR_STYLE, type ConnectorEndpoint } from './connector-contracts.js';
import { editableBlock, type TableCell } from './general-blocks.js';
import { groupOutlineBounds } from './container-endpoints.js';
import { readRetainedBody } from './versions.js';
import { requireThat } from '../domain/errors.js';
import { EXPORT_SIZE_MESSAGE } from './external-export-contracts.js';
import { DEFAULT_APPEARANCE, TITLE_COLORS } from './presentation-values.js';

export type ExportGap = 'restricted_relations' | 'deleted_objects' | 'restricted_materials' | 'unsupported_body' | 'unavailable_tags' | 'unsaved_cover';
export const exportGapLabels: Record<ExportGap, string> = {
  restricted_relations: '超出分享范围的关系已省略。',
  deleted_objects: '此快照中已删除的分享对象无法导出。',
  restricted_materials: '正文图片、卡片附件、来源原件和外部链接未获此成品授权。',
  unsupported_body: '部分正文块只能保留可读文字，或未能安全展开。',
  unavailable_tags: '已删除或缺失的标签未展开。',
  unsaved_cover: '部分视频没有已保存封面，图像使用占位。',
};

// The project package keeps unknown stored fields intact. This projection
// intentionally reads only named display fields even on typed live rows.
function fields<T extends object, K extends keyof T>(value: T, ...keys: K[]): Pick<T, K> {
  return Object.fromEntries(keys.map(key => [key, value[key]])) as Pick<T, K>;
}

type Rect = ProjectState['cards'][number]['item']['pose'];
const rect = (value: Rect) => fields(value, 'x', 'y', 'width', 'height');
type ItemKeys = 'id' | 'versionId' | 'createdOrder';
function nodeItem<T extends { id: string; versionId: string; createdOrder?: number; pose: Rect }>(item: T): Pick<T, ItemKeys> & { pose: Rect } {
  return { ...fields<T, ItemKeys>(item, 'id', 'versionId', 'createdOrder'), pose: rect(item.pose) };
}
const lineEndpoint = (end: ConnectorEndpoint): ConnectorEndpoint => end.kind === 'free'
  ? { kind: end.kind, point: fields(end.point, 'x', 'y') } : fields(end, 'kind', 'targetKind', 'itemId', 'side');
const canvasColor = (color: string | null | undefined) => color && /^#[0-9a-f]{6}$/i.test(color) ? color : undefined;
const titleColors = new Set<string>(Object.values(TITLE_COLORS));

export function captureExportSelection(db: Database.Database, state: ProjectState,
  index: ReturnType<typeof shareObjects>, view: ReturnType<typeof projectSharedObjects>) {
  const visible = new Set([...view.rows].filter(([, row]) => row.availability === 'available').map(([key]) => key));
  const includes = (kind: CanvasObjectRef['kind'], id: string) => visible.has(objectKey({ kind, id }));
  const gaps = new Set<ExportGap>();
  if ([...view.rows.values()].some(row => row.availability === 'deleted')) gaps.add('deleted_objects');
  if ([...view.rows.values()].some(row => row.gap) || [...view.neighbors.values()].some(row => row.restricted))
    gaps.add('restricted_relations');

  const liveTags = new Set((state.tags ?? []).filter(row => !row.deleted).map(row => row.id));
  const cards = state.cards.filter(row => includes('card', row.id)).map(card => {
    if (card.attachments?.items.length || card.verificationOrigin ||
      card.aiOrigin && ('chat' in card.aiOrigin || 'external' in card.aiOrigin)) gaps.add('restricted_materials');
    const { id, title, versionId, item, cardTags, body, appearance } = card;
    const tagIds = cardTags?.tagIds.filter(id => liveTags.has(id)) ?? [];
    if (cardTags && cardTags.tagIds.length !== tagIds.length) gaps.add('unavailable_tags');
    return { id, title, versionId, item: nodeItem(item),
      ...(cardTags && { cardTags: { ...fields(cardTags, 'id', 'versionId'), tagIds } }),
      ...(appearance && { appearance: { ...fields(appearance, 'id', 'versionId', 'showPreview'),
        titleColor: titleColors.has(appearance.titleColor) ? appearance.titleColor : DEFAULT_APPEARANCE.titleColor } }),
      body: { id: body.id, versionId: body.versionId, blocks: [] },
      ...(card.aiOrigin && { aiOrigin: { mode: card.aiOrigin.mode } }) };
  });
  const tagIds = new Set(cards.flatMap(row => row.cardTags?.tagIds ?? []));
  const tags = (state.tags ?? []).filter(row => tagIds.has(row.id) && !row.deleted)
    .map(row => ({ ...fields(row, 'id', 'versionId', 'name', 'deleted'), color: canvasColor(row.color) ?? '#dceee2' }));
  const texts = (state.texts ?? []).filter(row => includes('text', row.id)).map(({ id, kind, versionId, item, content }) => ({
    id, kind, versionId, item: nodeItem(item), content: {
      ...fields(content, 'fontSize', 'lineHeight', 'align', 'widthMode', 'width'),
      runs: content.runs.map(run => ({ ...fields(run, 'text', 'bold'), color: canvasColor(run.color) })),
    },
  }));
  const shapes = (state.shapes ?? []).filter(row => includes('shape', row.id)).map(({ id, kind, versionId, item, content }) => ({
    id, kind, versionId, item: nodeItem(item), content: { ...fields(content, 'shapeType', 'shortText', 'strokeWidth', 'opacity'),
      fill: canvasColor(content.fill), stroke: canvasColor(content.stroke) },
  }));
  const images = (state.images ?? []).filter(row => includes('image', row.id)).map(({ id, kind, versionId, item, content }) => ({
    id, kind, versionId, item: { ...nodeItem(item), pose: { ...rect(item.pose), rotation: item.pose.rotation } },
    content: { assetId: content.assetId, crop: rect(content.crop) },
  }));
  const strokes = (state.strokes ?? []).filter(row => includes('stroke', row.id)).map(({ id, kind, versionId, item, content }) => ({
    id, kind, versionId, item: nodeItem(item),
    content: { ...fields(content, 'penKind', 'width', 'opacity'), color: canvasColor(content.color) ?? '#626e81',
      path: content.path.map(point => fields(point, 'x', 'y')) },
  }));
  const videos = (state.videos ?? []).filter(row => includes('video', row.id)).map(({ id, versionId, item, kind, content }) => {
    gaps.add('restricted_materials');
    const { site, title, coverAssetId } = content;
    if (!coverAssetId) gaps.add('unsaved_cover');
    return { id, versionId, item: nodeItem(item), kind, content: { site, title, coverAssetId } };
  });
  const containWithin = (kind: 'frame' | 'group', id: string, memberId: string) => {
    const member = spatialMember(index.spatial, memberId);
    const parent = member && view.rows.get(objectKey(member))?.containment?.parent;
    return parent?.kind === kind && parent.id === id;
  };
  const frames = (state.frames ?? []).filter(row => includes('frame', row.id)).map(row => ({
    ...fields(row, 'id', 'kind', 'name', 'versionId'), pose: rect(row.pose), background: canvasColor(row.background) ?? null,
    memberItemIds: row.memberItemIds.filter(id => containWithin('frame', row.id, id)),
  }));
  const poses = new Map([...cards, ...texts, ...shapes, ...images, ...strokes, ...videos].map(row => [row.item.id, row.item.pose]));
  const groups = (state.groups ?? []).filter(row => includes('group', row.id)).flatMap(row => {
    const memberItemIds = row.memberItemIds.filter(id => containWithin('group', row.id, id) && poses.has(id));
    if (!memberItemIds.length) {
      gaps.add('restricted_relations');
      return [];
    }
    const bounds = groupOutlineBounds(memberItemIds.map(id => poses.get(id)!));
    return [{ ...fields(row, 'id', 'kind', 'itemId', 'versionId', 'createdOrder'), memberItemIds, bounds }];
  });
  const containment = (state.containment ?? []).flatMap(({ id, versionId, parent }) =>
    parent && containWithin(parent.kind, parent.id, id) ? [{ id, versionId, parent: fields(parent, 'kind', 'id') }] : []);
  const renderableGroups = new Set(groups.map(row => spatialKey('group', row.itemId)));
  const frameMembers = [...view.rows].flatMap(([key, row]): ExportFrameMember[] => {
    const parent = row.containment?.parent;
    if (parent?.kind !== 'frame' || row.availability !== 'available') return [];
    if (row.kind === 'frame') return [{ frameId: parent.id, kind: 'frame', id: row.id }];
    const spatial = index.objects.get(key)?.spatialId;
    if (row.kind === 'group') return spatial && renderableGroups.has(spatialKey('group', spatial))
      ? [{ frameId: parent.id, kind: 'group', id: row.id }] : [];
    return spatial ? [{ frameId: parent.id, kind: 'item', id: spatial }] : [];
  });
  const connectors = (state.connectors ?? []).flatMap(line => {
    const row = view.rows.get(objectKey({ kind: 'connector', id: line.id }));
    if (!row?.endpoints) return [];
    if ([row.endpoints.start, row.endpoints.end].every(endpoint => endpoint.kind !== 'restricted' &&
      (endpoint.kind !== 'bound' || endpoint.target.kind !== 'group' || renderableGroups.has(spatialKey('group', endpoint.itemId))))) {
      const { style, label } = line;
      return [{ ...fields(line, 'id', 'kind', 'versionId', 'path'), start: lineEndpoint(line.start), end: lineEndpoint(line.end),
        ...(style && { style: { ...fields(style, 'startMarker', 'endMarker', 'width', 'dash', 'opacity'),
          color: canvasColor(style.color) ?? DEFAULT_CONNECTOR_STYLE.color } }),
        ...(label && { label: { ...fields(label, 'text', 'position', 'fontSize', 'bold'),
          color: canvasColor(label.color) ?? DEFAULT_CONNECTOR_STYLE.color } }) }];
    }
    gaps.add('restricted_relations');
    return [];
  });
  const attachments = (state.attachments ?? []).flatMap(row => {
    if (!row.target) return [];
    const from = index.spatial.get(spatialKey('item', row.id));
    const to = index.spatial.get(spatialKey('item', row.target.itemId));
    const hasFrom = from && visible.has(objectKey(from)), hasTo = to && visible.has(objectKey(to));
    if (hasFrom !== hasTo && (hasFrom || hasTo)) gaps.add('restricted_relations');
    return hasFrom && hasTo ? [{ ...fields(row, 'id', 'versionId'), target: fields(row.target, 'itemId') }] : [];
  });
  const scene: SharedExportScene = { project: fields(state.project, 'id', 'name', 'versionId', 'revision'),
    cards, tags, texts, shapes, images, strokes, videos, frames, groups, containment, connectors, attachments };
  const assetIds = new Set([...images.map(row => row.content.assetId), ...videos.flatMap(row => row.content.coverAssetId ?? [])]);
  const findHash = db.prepare("SELECT json_extract(value, '$.hash') AS hash FROM mapping_assets WHERE project_id=? AND id=?");
  const assets = [...assetIds].map(id => {
    const row = findHash.get(state.project.id, id) as { hash: string | null } | undefined;
    return { id, hash: row?.hash ?? null };
  });
  const targets = [...view.rows.values()].map(({ kind, id, versionId, poseVersion, bodyVersion }) =>
    ({ kind, id, versionId, poseVersion, bodyVersion }));
  const rendered = cards.length + texts.length + shapes.length + images.length + strokes.length + videos.length +
    frames.length + renderableGroups.size + connectors.length;
  return { scene, gaps: [...gaps], assets, targets, rendered, frameMembers };
}

export function readExportBodies(db: Database.Database, fixed: ReturnType<typeof captureExportSelection>, budget: number) {
  const gaps = new Set(fixed.gaps);
  const cards = fixed.scene.cards.map(card => {
    const retained = readRetainedBody(db, fixed.scene.project.id, card.body);
    const blocks = retained.blocks.flatMap((block): ProjectState['cards'][number]['body']['blocks'] => {
      const { id, type, text } = block;
      if (type === 'image' || type === 'imageTask' || type === 'pendingImage') {
        gaps.add('restricted_materials');
        // An explicitly written caption is visible text, separate from the image, alt text and filename.
        return type === 'image' && editableBlock(block) && typeof block.caption === 'string'
          ? [{ id, type: 'text', text: block.caption }] : [];
      }
      if (!editableBlock(block)) {
        gaps.add('unsupported_body');
        return [];
      }
      if (type === 'table')
        return [{ id, type, rows: (block.rows as TableCell[][]).map(row => row.map(cell => ({ text: cell.text }))) }];
      if (type === 'divider') return [{ id, type }];
      return [{ id, type, ...(typeof text === 'string' && { text }),
        ...(type === 'code' && typeof block.language === 'string' && { language: block.language }) }];
    });
    budget -= Buffer.byteLength(JSON.stringify(blocks));
    requireThat(budget >= 0, 'EXPORT_SIZE_LIMIT', EXPORT_SIZE_MESSAGE, 413);
    return { ...card, body: { ...card.body, blocks } };
  });
  return { scene: { ...fixed.scene, cards }, gaps: [...gaps] };
}

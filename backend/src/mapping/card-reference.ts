import { DomainError, requireThat } from '../domain/errors.js';
import type { ProjectState } from './contracts.js';
import { pdfTextNormalizer, type PdfSegmentRange } from './pdf-segment-contracts.js';

export const canvasObjectKinds = ['card', 'connector', 'group', 'frame', 'text', 'shape', 'stroke', 'image', 'video'] as const;
export type CanvasObjectKind = (typeof canvasObjectKinds)[number];
export type CanvasObjectRef = { kind: CanvasObjectKind; id: string };

export function formatCardReference(projectId: string, cardId: string) {
  return `forkwise:card/${encodeURIComponent(projectId)}/${encodeURIComponent(cardId)}`;
}

function parseReference(reference:string | undefined, kind:CanvasObjectKind | 'pdf') {
  const [prefix, encodedProjectId, encodedCardId, extra] = reference?.split('/') ?? [];
  if (prefix === 'forkwise:'+kind && encodedProjectId && encodedCardId && extra === undefined) {
    try {
      const projectId = decodeURIComponent(encodedProjectId);
      const cardId = decodeURIComponent(encodedCardId);
      if (projectId.length <= 160 && cardId.length <= 160 &&
          encodeURIComponent(projectId) === encodedProjectId && encodeURIComponent(cardId) === encodedCardId) {
        return { projectId, cardId };
      }
    } catch {
      // 无效的 URI 转义或字符编码。
    }
  }
  if (kind === 'card') throw new DomainError('INVALID_CARD_REFERENCE', '卡片引用格式无效', 400);
  if (kind === 'pdf') throw new DomainError('INVALID_PDF_REFERENCE', 'PDF 引用格式无效', 400);
  throw new DomainError('INVALID_OBJECT_REFERENCE', '画布对象引用格式无效', 400);
}

export function parseCardReference(reference:string | undefined) {
  return parseReference(reference,'card');
}
export function formatPdfReference(projectId:string,assetId:string) {
  return 'forkwise:pdf/'+encodeURIComponent(projectId)+'/'+encodeURIComponent(assetId);
}
export function parsePdfReference(reference:string) {
  const {projectId,cardId:assetId} = parseReference(reference,'pdf');
  return {projectId,assetId};
}

export function formatPdfSegmentReference(projectId: string, assetId: string, version: string, page: number, range: PdfSegmentRange) {
  return formatPdfReference(projectId, assetId) + `#${pdfTextNormalizer}/${version}/${page}/${range.start}/${range.end}`;
}

export function parsePdfSegmentReference(reference: string) {
  const [base, fragment, extra] = reference.split('#');
  const { projectId, assetId } = parsePdfReference(base!);
  const [, version, pageField, startField, endField] = fragment?.split('/') ?? [];
  const page = Number(pageField), start = Number(startField), end = Number(endField);
  requireThat(version && /^[a-f0-9]{64}$/.test(version) && extra === undefined &&
    Number.isSafeInteger(page) && page > 0 && Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(end) && start < end &&
    formatPdfSegmentReference(projectId, assetId, version, page, { start, end }) === reference,
    'INVALID_PDF_REFERENCE', 'PDF 页段引用格式无效', 400);
  return { projectId, assetId, version, page, range: { start, end } };
}

export function formatCanvasReference(projectId: string, target: CanvasObjectRef) {
  return `forkwise:${target.kind}/${encodeURIComponent(projectId)}/${encodeURIComponent(target.id)}`;
}

export function parseCanvasReference(reference: string | undefined) {
  const kind = canvasObjectKinds.find(kind => reference?.startsWith(`forkwise:${kind}/`));
  if (!kind) throw new DomainError('INVALID_OBJECT_REFERENCE', '画布对象引用格式无效', 400);
  const { projectId, cardId: id } = parseReference(reference, kind);
  return { projectId, kind, id };
}

const objectCollections = {
  card: 'cards', connector: 'connectors', group: 'groups', frame: 'frames',
  text: 'texts', shape: 'shapes', stroke: 'strokes', image: 'images', video: 'videos',
} as const;

export function canvasObjectRows<K extends CanvasObjectKind>(state: ProjectState, kind: K) {
  return state[objectCollections[kind]] ?? [];
}

export function objectForCanvasItem(state: ProjectState, itemId: string): CanvasObjectRef | undefined {
  for (const kind of ['card', 'text', 'shape', 'stroke', 'image', 'video'] as const) {
    const object = canvasObjectRows(state, kind).find(row => row.item.id === itemId);
    if (object) return { kind, id: object.id };
  }
}

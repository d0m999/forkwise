import { DomainError } from '../domain/errors.js';

export function formatCardReference(projectId: string, cardId: string) {
  return `forkwise:card/${encodeURIComponent(projectId)}/${encodeURIComponent(cardId)}`;
}

function parseReference(reference:string | undefined, kind:'card'|'pdf') {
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
  throw new DomainError(kind === 'card' ? 'INVALID_CARD_REFERENCE' : 'INVALID_PDF_REFERENCE',kind === 'card' ? '卡片引用格式无效' : 'PDF 引用格式无效',400);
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
